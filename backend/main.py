
import re
import sqlite3
from datetime import date, datetime, time, timedelta
from contextlib import asynccontextmanager
from zoneinfo import ZoneInfo

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from database import get_connection, initialize_database
from models import (
    CustomerCreate,
    BookingCreate,
    AppointmentChange,
    AppointmentCancel,
    HandoffCreate,
    AssistantMessage,
)


# ---------------------------------------------------------
# CONFIGURATION
# ---------------------------------------------------------

TZ = ZoneInfo("Asia/Kolkata")

BUSINESS = {
    "name": "SlotWise Demo Clinic",
    "hours": "Monday to Saturday, 9 AM to 6 PM",
    "services": [
        "General Consultation",
        "Dental Consultation",
        "Follow-up Consultation",
    ],
    "timezone": "Asia/Kolkata",
}

SLOT_INTERVAL_MINUTES = 30
OPENING_TIME = time(9, 0)
CLOSING_TIME = time(18, 0)


# ---------------------------------------------------------
# APP INITIALIZATION
# ---------------------------------------------------------

@asynccontextmanager
async def lifespan(app: FastAPI):
    initialize_database()
    yield


app = FastAPI(
    title="SlotWise AI API",
    description="AI-assisted appointment scheduling system",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------
# DATABASE HELPERS
# ---------------------------------------------------------

def get_db():
    conn = get_connection()
    conn.row_factory = sqlite3.Row
    return conn


def verify_customer(conn, phone, code):
    return conn.execute(
        """
        SELECT *
        FROM customers
        WHERE phone = ? AND verification_code = ?
        """,
        (phone, code),
    ).fetchone()


def get_customer_appointments(conn, customer_id):
    return conn.execute(
        """
        SELECT *
        FROM appointments
        WHERE customer_id = ?
        ORDER BY appointment_date DESC, appointment_time DESC
        """,
        (customer_id,),
    ).fetchall()


def get_now():
    return datetime.now(TZ)


# ---------------------------------------------------------
# APPOINTMENT VALIDATION
# ---------------------------------------------------------

def validate_appointment(appointment_date, appointment_time):
    try:
        selected_date = date.fromisoformat(appointment_date)
        selected_time = time.fromisoformat(appointment_time)
    except (ValueError, TypeError):
        raise HTTPException(
            status_code=400,
            detail="Invalid appointment date or time format.",
        )

    now = get_now()

    if selected_date < now.date():
        raise HTTPException(
            status_code=400,
            detail="You cannot book an appointment in the past.",
        )

    if selected_date.weekday() == 6:
        raise HTTPException(
            status_code=400,
            detail="The clinic is closed on Sundays.",
        )

    if selected_time < OPENING_TIME or selected_time >= CLOSING_TIME:
        raise HTTPException(
            status_code=400,
            detail="Appointments are available between 9 AM and 6 PM.",
        )

    if (
        selected_time.minute not in (0, 30)
        or selected_time.second != 0
        or selected_time.microsecond != 0
    ):
        raise HTTPException(
            status_code=400,
            detail="Appointments must be booked in 30-minute intervals.",
        )

    if selected_date == now.date():
        selected_datetime = datetime.combine(
            selected_date,
            selected_time,
            tzinfo=TZ,
        )

        if selected_datetime <= now:
            raise HTTPException(
                status_code=400,
                detail="Please select a future appointment time.",
            )

    return selected_date, selected_time


# ---------------------------------------------------------
# AVAILABLE SLOT GENERATOR
# ---------------------------------------------------------

def get_available_slots(conn, selected_date):
    try:
        parsed_date = date.fromisoformat(selected_date)
    except (ValueError, TypeError):
        raise HTTPException(
            status_code=400,
            detail="Invalid date. Use YYYY-MM-DD format.",
        )

    if parsed_date.weekday() == 6:
        return []

    now = get_now()

    booked_rows = conn.execute(
        """
        SELECT appointment_time
        FROM appointments
        WHERE appointment_date = ?
        AND LOWER(status) NOT IN ('cancelled', 'canceled')
        """,
        (selected_date,),
    ).fetchall()

    booked_slots = {
        row["appointment_time"][:5]
        for row in booked_rows
    }

    slots = []

    current = datetime.combine(parsed_date, OPENING_TIME)
    closing = datetime.combine(parsed_date, CLOSING_TIME)

    while current < closing:
        slot = current.strftime("%H:%M")

        slot_datetime = datetime.combine(
            parsed_date,
            current.time(),
            tzinfo=TZ,
        )

        if (
            slot not in booked_slots
            and (
                parsed_date > now.date()
                or slot_datetime > now
            )
        ):
            slots.append(slot)

        current += timedelta(minutes=SLOT_INTERVAL_MINUTES)

    return slots


# ---------------------------------------------------------
# BUSINESS AND HEALTH ROUTES
# ---------------------------------------------------------

@app.get("/")
def home():
    return {
        "success": True,
        "message": "Welcome to SlotWise AI API",
        "business": BUSINESS["name"],
    }


@app.get("/health")
def health():
    return {
        "success": True,
        "status": "healthy",
        "service": "SlotWise AI",
    }


@app.get("/api/business")
def get_business():
    return {
        "success": True,
        **BUSINESS,
    }


# ---------------------------------------------------------
# CUSTOMER REGISTRATION
# ---------------------------------------------------------

@app.post("/api/customers")
def create_customer(data: CustomerCreate):
    conn = get_db()

    try:
        existing = conn.execute(
            "SELECT id FROM customers WHERE phone = ?",
            (data.phone,),
        ).fetchone()

        if existing:
            raise HTTPException(
                status_code=409,
                detail="Phone number already registered.",
            )

        cursor = conn.execute(
            """
            INSERT INTO customers
            (name, phone, verification_code)
            VALUES (?, ?, ?)
            """,
            (
                data.name.strip(),
                data.phone,
                data.verification_code,
            ),
        )

        conn.commit()

        return {
            "success": True,
            "message": "Customer registered successfully.",
            "customer": {
                "id": cursor.lastrowid,
                "name": data.name.strip(),
                "phone": data.phone,
            },
        }

    except HTTPException:
        raise
    except sqlite3.Error:
        conn.rollback()
        raise HTTPException(
            status_code=500,
            detail="Could not register customer.",
        )
    finally:
        conn.close()


# ---------------------------------------------------------
# BOOK APPOINTMENT
# ---------------------------------------------------------

@app.post("/api/appointments/book")
def book_appointment(data: BookingCreate):
    if data.service not in BUSINESS["services"]:
        raise HTTPException(
            status_code=400,
            detail="Please select a valid clinic service.",
        )

    validate_appointment(
        data.appointment_date,
        data.appointment_time,
    )

    conn = get_db()

    try:
        conn.execute("BEGIN IMMEDIATE")

        customer = verify_customer(
            conn,
            data.phone,
            data.verification_code,
        )

        if not customer:
            raise HTTPException(
                status_code=401,
                detail="Invalid phone number or verification code.",
            )

        available_slots = get_available_slots(
            conn,
            data.appointment_date,
        )

        if data.appointment_time not in available_slots:
            raise HTTPException(
                status_code=409,
                detail="This appointment slot is no longer available.",
            )

        cursor = conn.execute(
            """
            INSERT INTO appointments
            (
                customer_id,
                service,
                appointment_date,
                appointment_time,
                status
            )
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                customer["id"],
                data.service,
                data.appointment_date,
                data.appointment_time,
                "confirmed",
            ),
        )

        appointment = conn.execute(
            """
            SELECT *
            FROM appointments
            WHERE id = ?
            """,
            (cursor.lastrowid,),
        ).fetchone()

        conn.commit()

        return {
            "success": True,
            "message": "Appointment booked successfully.",
            "appointment": dict(appointment),
        }

    except HTTPException:
        conn.rollback()
        raise
    except sqlite3.Error:
        conn.rollback()
        raise HTTPException(
            status_code=500,
            detail="Could not book appointment. Please try again.",
        )
    finally:
        conn.close()


# ---------------------------------------------------------
# GET AVAILABLE APPOINTMENT SLOTS
# ---------------------------------------------------------

@app.get("/api/appointments/available")
def available_appointments(appointment_date: str):
    conn = get_db()

    try:
        slots = get_available_slots(
            conn,
            appointment_date,
        )

        return {
            "success": True,
            "appointment_date": appointment_date,
            "available_slots": slots,
        }
    finally:
        conn.close()


# ---------------------------------------------------------
# GET CUSTOMER APPOINTMENTS
# ---------------------------------------------------------

@app.get("/api/appointments/my")
def my_appointments(phone: str, verification_code: str):
    conn = get_db()

    try:
        customer = verify_customer(
            conn,
            phone,
            verification_code,
        )

        if not customer:
            raise HTTPException(
                status_code=401,
                detail="Invalid phone number or verification code.",
            )

        appointments = get_customer_appointments(
            conn,
            customer["id"],
        )

        return {
            "success": True,
            "appointments": [
                dict(appointment)
                for appointment in appointments
            ],
        }

    finally:
        conn.close()


# ---------------------------------------------------------
# RESCHEDULE APPOINTMENT
# ---------------------------------------------------------

@app.post("/api/appointments/{appointment_id}/reschedule")
def reschedule_appointment(
    appointment_id: int,
    data: AppointmentChange,
):
    validate_appointment(
        data.new_date,
        data.new_time,
    )

    conn = get_db()

    try:
        conn.execute("BEGIN IMMEDIATE")

        customer = verify_customer(
            conn,
            data.phone,
            data.verification_code,
        )

        if not customer:
            raise HTTPException(
                status_code=401,
                detail="Invalid phone number or verification code.",
            )

        appointment = conn.execute(
            """
            SELECT *
            FROM appointments
            WHERE id = ? AND customer_id = ?
            """,
            (appointment_id, customer["id"]),
        ).fetchone()

        if not appointment:
            raise HTTPException(
                status_code=404,
                detail="Appointment not found.",
            )

        if appointment["status"].lower() in ("cancelled", "canceled"):
            raise HTTPException(
                status_code=400,
                detail="Cancelled appointments cannot be rescheduled.",
            )

        slots = get_available_slots(
            conn,
            data.new_date,
        )

        # The appointment's current slot should not block itself.
        if (
            appointment["appointment_date"] == data.new_date
            and appointment["appointment_time"][:5] == data.new_time
        ):
            slots.append(data.new_time)

        if data.new_time not in slots:
            raise HTTPException(
                status_code=409,
                detail="The selected new slot is not available.",
            )

        conn.execute(
            """
            UPDATE appointments
            SET appointment_date = ?,
                appointment_time = ?
            WHERE id = ? AND customer_id = ?
            """,
            (
                data.new_date,
                data.new_time,
                appointment_id,
                customer["id"],
            ),
        )

        updated = conn.execute(
            """
            SELECT *
            FROM appointments
            WHERE id = ?
            """,
            (appointment_id,),
        ).fetchone()

        conn.commit()

        return {
            "success": True,
            "message": "Appointment rescheduled successfully.",
            "appointment": dict(updated),
        }

    except HTTPException:
        conn.rollback()
        raise
    except sqlite3.Error:
        conn.rollback()
        raise HTTPException(
            status_code=500,
            detail="Could not reschedule appointment.",
        )
    finally:
        conn.close()


# ---------------------------------------------------------
# CANCEL APPOINTMENT
# ---------------------------------------------------------

@app.post("/api/appointments/{appointment_id}/cancel")
def cancel_appointment(
    appointment_id: int,
    data: AppointmentCancel,
):
    if not data.confirm:
        raise HTTPException(
            status_code=400,
            detail="Please confirm before cancelling the appointment.",
        )

    conn = get_db()

    try:
        conn.execute("BEGIN IMMEDIATE")

        customer = verify_customer(
            conn,
            data.phone,
            data.verification_code,
        )

        if not customer:
            raise HTTPException(
                status_code=401,
                detail="Invalid phone number or verification code.",
            )

        appointment = conn.execute(
            """
            SELECT *
            FROM appointments
            WHERE id = ? AND customer_id = ?
            """,
            (appointment_id, customer["id"]),
        ).fetchone()

        if not appointment:
            raise HTTPException(
                status_code=404,
                detail="Appointment not found.",
            )

        if appointment["status"].lower() in ("cancelled", "canceled"):
            raise HTTPException(
                status_code=400,
                detail="This appointment is already cancelled.",
            )

        conn.execute(
            """
            UPDATE appointments
            SET status = 'cancelled'
            WHERE id = ? AND customer_id = ?
            """,
            (appointment_id, customer["id"]),
        )

        conn.commit()

        return {
            "success": True,
            "message": "Appointment cancelled successfully.",
            "appointment_id": appointment_id,
        }

    except HTTPException:
        conn.rollback()
        raise
    except sqlite3.Error:
        conn.rollback()
        raise HTTPException(
            status_code=500,
            detail="Could not cancel appointment.",
        )
    finally:
        conn.close()


# ---------------------------------------------------------
# HUMAN SUPPORT HANDOFF
# ---------------------------------------------------------

@app.post("/api/handoff")
def create_handoff(data: HandoffCreate):
    conn = get_db()

    try:
        customer = verify_customer(
            conn,
            data.phone,
            None,
        )

        # A support request is still recorded if the customer
        # has not provided a verification code in this workflow.
        # The phone number and summary are stored for staff review.

        conn.execute(
            """
            INSERT INTO human_handoffs
            (customer_phone, summary)
            VALUES (?, ?)
            """,
            (
                data.phone,
                data.summary.strip(),
            ),
        )

        conn.commit()

        return {
            "success": True,
            "message": "Your request has been forwarded to the support team.",
        }

    except sqlite3.Error:
        conn.rollback()
        raise HTTPException(
            status_code=500,
            detail="Could not forward your request.",
        )
    finally:
        conn.close()


# ---------------------------------------------------------
# LOCAL AI ASSISTANT - DATE UNDERSTANDING
# ---------------------------------------------------------

def extract_date_from_message(message):
    text = message.lower()
    today = get_now().date()

    if any(word in text for word in ["day after tomorrow", "परसों"]):
        return today + timedelta(days=2)

    if any(word in text for word in ["tomorrow", "कल"]):
        return today + timedelta(days=1)

    if "today" in text or "आज" in text:
        return today

    numeric_date = re.search(
        r"\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b",
        text,
    )

    if numeric_date:
        day, month, year = map(int, numeric_date.groups())

        try:
            return date(year, month, day)
        except ValueError:
            return None

    iso_date = re.search(
        r"\b(20\d{2})-(\d{1,2})-(\d{1,2})\b",
        text,
    )

    if iso_date:
        year, month, day = map(int, iso_date.groups())

        try:
            return date(year, month, day)
        except ValueError:
            return None

    weekdays = {
        "monday": 0,
        "tuesday": 1,
        "wednesday": 2,
        "thursday": 3,
        "friday": 4,
        "saturday": 5,
        "sunday": 6,
    }

    for weekday_name, weekday_number in weekdays.items():
        if weekday_name in text:
            days_ahead = (
                weekday_number - today.weekday()
            ) % 7

            if days_ahead == 0:
                days_ahead = 7

            return today + timedelta(days=days_ahead)

    return None


# ---------------------------------------------------------
# LOCAL AI ASSISTANT - TIME UNDERSTANDING
# ---------------------------------------------------------

def extract_time_from_message(message):
    text = message.lower().strip()

    patterns = [
        r"\b(\d{1,2})(?:\s*:\s*([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)\b",
        r"\b(\d{1,2})\s*:\s*([0-5]\d)\b",
    ]

    for index, pattern in enumerate(patterns):
        match = re.search(pattern, text)

        if not match:
            continue

        hour = int(match.group(1))
        minute = int(match.group(2) or 0)

        if index == 0:
            meridiem = match.group(3).replace(".", "")

            if hour < 1 or hour > 12:
                return None

            if meridiem == "pm" and hour != 12:
                hour += 12
            elif meridiem == "am" and hour == 12:
                hour = 0

        if hour > 23:
            return None

        return f"{hour:02d}:{minute:02d}"

    simple_time = re.search(
        r"\b(\d{1,2})\s*(?:o'clock|baje|bajey)\b",
        text,
    )

    if simple_time:
        hour = int(simple_time.group(1))

        if 9 <= hour <= 17:
            return f"{hour:02d}:00"

    return None


# ---------------------------------------------------------
# LOCAL AI ASSISTANT - SERVICE UNDERSTANDING
# ---------------------------------------------------------

def extract_service_from_message(message):
    text = message.lower()

    if any(
        word in text
        for word in ["dental", "tooth", "teeth", "दांत"]
    ):
        return "Dental Consultation"

    if any(
        word in text
        for word in ["follow up", "follow-up", "review"]
    ):
        return "Follow-up Consultation"

    if any(
        word in text
        for word in ["general", "doctor", "consultation", "checkup"]
    ):
        return "General Consultation"

    return None


# ---------------------------------------------------------
# LOCAL AI ASSISTANT - INTENT UNDERSTANDING
# ---------------------------------------------------------

def extract_intent_from_message(message):
    text = message.lower()

    if any(
        word in text
        for word in ["cancel", "cancellation", "रद्द"]
    ):
        return "cancel"

    if any(
        word in text
        for word in ["reschedule", "change appointment", "shift appointment"]
    ):
        return "reschedule"

    if any(
        word in text
        for word in ["book", "appointment", "schedule", "slot"]
    ):
        return "book"

    if any(
        word in text
        for word in ["timing", "hours", "open", "close", "कब खुल"]
    ):
        return "hours"

    if any(
        word in text
        for word in ["service", "services", "treatment", "consultation"]
    ):
        return "services"

    if any(
        word in text
        for word in ["human", "agent", "support", "staff", "person"]
    ):
        return "human_support"

    return "general"


# ---------------------------------------------------------
# LOCAL ASSISTANT RESPONSE
# ---------------------------------------------------------

def local_understand_message(message):
    intent = extract_intent_from_message(message)

    if intent == "hours":
        return {
            "success": True,
            "intent": "hours",
            "ready_to_confirm": False,
            "message": (
                f"{BUSINESS['name']} is open "
                f"{BUSINESS['hours']}. "
                "The clinic is closed on Sundays."
            ),
            "requires_confirmation": False,
            "booked": False,
        }

    if intent == "services":
        services = ", ".join(BUSINESS["services"])

        return {
            "success": True,
            "intent": "services",
            "ready_to_confirm": False,
            "message": f"We currently offer: {services}.",
            "requires_confirmation": False,
            "booked": False,
        }

    if intent == "cancel":
        return {
            "success": True,
            "intent": "cancel",
            "ready_to_confirm": False,
            "message": (
                "I can help with cancellation. "
                "Please open your appointment dashboard, "
                "select the appointment, and confirm cancellation."
            ),
            "requires_confirmation": True,
            "booked": False,
        }

    if intent == "reschedule":
        return {
            "success": True,
            "intent": "reschedule",
            "ready_to_confirm": False,
            "message": (
                "I can help you reschedule. "
                "Please use the reschedule option in your dashboard "
                "to select a new date and time."
            ),
            "requires_confirmation": True,
            "booked": False,
        }

    if intent == "human_support":
        return {
            "success": True,
            "intent": "human_support",
            "ready_to_confirm": False,
            "message": (
                "I can forward your request to our human support team. "
                "Use the support option on your dashboard."
            ),
            "requires_confirmation": False,
            "booked": False,
        }

    if intent != "book":
        return {
            "success": True,
            "intent": "general",
            "ready_to_confirm": False,
            "message": (
                "Hello! I am SlotWise AI. "
                "I can help you check clinic timings, "
                "explore services, and prepare an appointment booking. "
                "What would you like help with?"
            ),
            "requires_confirmation": False,
            "booked": False,
        }

    selected_date = extract_date_from_message(message)
    selected_time = extract_time_from_message(message)
    selected_service = extract_service_from_message(message)

    missing = []

    if not selected_service:
        missing.append("which consultation you need")

    if not selected_date:
        missing.append("your preferred appointment date")

    if not selected_time:
        missing.append("your preferred appointment time")

    if missing:
        return {
            "success": True,
            "intent": "book",
            "ready_to_confirm": False,
            "service": selected_service,
            "appointment_date": (
                selected_date.isoformat()
                if selected_date else None
            ),
            "appointment_time": selected_time,
            "message": (
                "I can help arrange your appointment. "
                "Please tell me " + ", ".join(missing) + "."
            ),
            "requires_confirmation": False,
            "booked": False,
        }

    if selected_date.weekday() == 6:
        return {
            "success": True,
            "intent": "book",
            "ready_to_confirm": False,
            "service": selected_service,
            "appointment_date": selected_date.isoformat(),
            "appointment_time": selected_time,
            "message": (
                "The clinic is closed on Sundays. "
                "Please choose another date."
            ),
            "requires_confirmation": False,
            "booked": False,
        }

    try:
        validate_appointment(
            selected_date.isoformat(),
            selected_time,
        )
    except HTTPException as error:
        return {
            "success": True,
            "intent": "book",
            "ready_to_confirm": False,
            "service": selected_service,
            "appointment_date": selected_date.isoformat(),
            "appointment_time": selected_time,
            "message": str(error.detail),
            "requires_confirmation": False,
            "booked": False,
        }

    return {
        "success": True,
        "intent": "book",
        "ready_to_confirm": True,
        "service": selected_service,
        "appointment_date": selected_date.isoformat(),
        "appointment_time": selected_time,
        "message": (
            f"I understood your request for a {selected_service} "
            f"on {selected_date.strftime('%d %B %Y')} "
            f"at {selected_time}. "
            "Please check the details and confirm the booking."
        ),
        "requires_confirmation": True,
        "booked": False,
    }


# ---------------------------------------------------------
# AI ASSISTANT ENDPOINT - MULTI-TURN CONVERSATION
# ---------------------------------------------------------

@app.post("/api/assistant/understand")
def understand_message(data: AssistantMessage):
    message = data.message.strip()

    if not message:
        raise HTTPException(
            status_code=400,
            detail="Please enter a message.",
        )

    if len(message) > 1000:
        raise HTTPException(
            status_code=400,
            detail="Message is too long.",
        )

    # Read recent user messages from conversation history.
    history = getattr(data, "history", []) or []

    previous_user_messages = []

    for item in history[-10:]:
        if not isinstance(item, dict):
            continue

        if (
            item.get("role") == "user"
            and isinstance(item.get("content"), str)
        ):
            previous_user_messages.append(
                item["content"].strip()
            )

    # Combine previous user messages with the latest message.
    combined_message = " ".join(
        previous_user_messages + [message]
    )

    result = local_understand_message(combined_message)

    # Verify requested slot against the database.
    if (
        result.get("intent") == "book"
        and result.get("ready_to_confirm")
    ):
        conn = get_db()

        try:
            slots = get_available_slots(
                conn,
                result["appointment_date"],
            )

            result["available_slots"] = slots

            result["requested_slot_available"] = (
                result["appointment_time"] in slots
            )

            if not result["requested_slot_available"]:
                result["ready_to_confirm"] = False
                result["message"] = (
                    "That time slot is not available. "
                    "Please choose one of the available slots."
                )

        finally:
            conn.close()

    return result
