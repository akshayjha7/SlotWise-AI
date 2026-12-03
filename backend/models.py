
from pydantic import BaseModel, Field


class CustomerCreate(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    phone: str = Field(pattern=r"^\+?[0-9]{10,15}$")
    verification_code: str = Field(min_length=4, max_length=12)


class BookingCreate(BaseModel):
    phone: str
    verification_code: str
    service: str
    appointment_date: str
    appointment_time: str


class AppointmentChange(BaseModel):
    phone: str
    verification_code: str
    new_date: str
    new_time: str


class AppointmentCancel(BaseModel):
    phone: str
    verification_code: str
    confirm: bool = False


class HandoffCreate(BaseModel):
    phone: str
    summary: str = Field(min_length=5, max_length=1000)




class AssistantMessage(BaseModel):
    message: str = Field(min_length=2, max_length=1000)
    history: list[dict] = Field(default_factory=list)
