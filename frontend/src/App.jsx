
import VoiceAssistant from './VoiceAssistant'
import { useEffect, useState } from 'react'
import {
  Activity,
  CalendarDays,
  Clock,
  ShieldCheck,
  Mic,
  Plus,
  RefreshCw,
  XCircle,
  CheckCircle2,
  Stethoscope,
  ArrowRight,
  Sparkles,
  Headphones,
  LogOut,
  CalendarCheck,
  Users,
  AlertCircle
} from 'lucide-react'

const API = 'http://127.0.0.1:8000'

function App() {
  const [backend, setBackend] = useState('Checking')
  const [business, setBusiness] = useState(null)
  const [customer, setCustomer] = useState(null)
  const [appointments, setAppointments] = useState([])
  const [slots, setSlots] = useState([])
  const [rescheduleSlots, setRescheduleSlots] = useState([])

  const [loading, setLoading] = useState(false)
  const [restoring, setRestoring] = useState(true)
  const [notice, setNotice] = useState(null)

  // Customer details
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')

  // Manual booking
  const [service, setService] = useState('General Consultation')
  const [appointmentDate, setAppointmentDate] = useState('')
  const [appointmentTime, setAppointmentTime] = useState('')

  // Rescheduling
  const [rescheduleId, setRescheduleId] = useState(null)
  const [newDate, setNewDate] = useState('')
  const [newTime, setNewTime] = useState('')

  // AI assistant
  const [assistantResult, setAssistantResult] = useState(null)
  const [assistantLoading, setAssistantLoading] = useState(false)
  const [assistantHistory, setAssistantHistory] = useState('')

  // API request helper
  async function request(path, options = {}) {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    })

    const data = await response.json().catch(() => ({}))

    if (!response.ok) {
      throw new Error(
        typeof data.detail === 'string'
          ? data.detail
          : `Request failed (${response.status})`
      )
    }

    return data
  }

  // Load customer appointments
  async function loadAppointments(identity = customer) {
    if (!identity) return

    const query = new URLSearchParams({
      phone: identity.phone,
      verification_code: identity.code
    })

    const data = await request(`/api/appointments/my?${query}`)
    setAppointments(data.appointments || [])
  }

  // Backend and business status
  useEffect(() => {
    fetch(`${API}/health`)
      .then(res => {
        if (!res.ok) throw new Error('Backend unavailable')
        return res.json()
      })
      .then(data => {
        setBackend(data.status === 'ok' ? 'Connected' : 'Error')
      })
      .catch(() => setBackend('Disconnected'))

    fetch(`${API}/api/business`)
      .then(res => {
        if (!res.ok) throw new Error('Business information unavailable')
        return res.json()
      })
      .then(setBusiness)
      .catch(() => setBusiness(null))
  }, [])

  // Restore customer session
  useEffect(() => {
    let cancelled = false

    async function restoreSession() {
      const savedSession = sessionStorage.getItem('slotwise_customer')

      if (!savedSession) {
        setRestoring(false)
        return
      }

      try {
        const identity = JSON.parse(savedSession)

        if (!identity.phone || !identity.code) {
          throw new Error('Invalid saved session')
        }

        await loadAppointments(identity)

        if (cancelled) return

        setCustomer(identity)
        setName(identity.name || '')
        setPhone(identity.phone)
        setCode(identity.code)
      } catch {
        if (cancelled) return

        sessionStorage.removeItem('slotwise_customer')
        setCustomer(null)
        setAppointments([])

        setNotice({
          type: 'error',
          text: 'Your session could not be restored. Please connect again.'
        })
      } finally {
        if (!cancelled) setRestoring(false)
      }
    }

    restoreSession()

    return () => {
      cancelled = true
    }
  }, [])

  // Load available booking slots
  useEffect(() => {
    let cancelled = false

    async function fetchSlots() {
      if (!appointmentDate) {
        setSlots([])
        return
      }

      try {
        const data = await request(
          `/api/appointments/available?appointment_date=${appointmentDate}`
        )

        if (!cancelled) {
          setSlots(data.available_slots || [])
        }
      } catch (error) {
        if (!cancelled) {
          setSlots([])
          setNotice({
            type: 'error',
            text: error.message
          })
        }
      }
    }

    fetchSlots()
    setAppointmentTime('')

    return () => {
      cancelled = true
    }
  }, [appointmentDate])

  // Load reschedule slots
  useEffect(() => {
    let cancelled = false

    async function fetchRescheduleSlots() {
      if (!newDate) {
        setRescheduleSlots([])
        return
      }

      try {
        const data = await request(
          `/api/appointments/available?appointment_date=${newDate}`
        )

        if (!cancelled) {
          setRescheduleSlots(data.available_slots || [])
        }
      } catch (error) {
        if (!cancelled) {
          setRescheduleSlots([])
          setNotice({
            type: 'error',
            text: error.message
          })
        }
      }
    }

    fetchRescheduleSlots()

    return () => {
      cancelled = true
    }
  }, [newDate])

  // Customer registration / login
  async function connectCustomer(event) {
    event.preventDefault()

    setLoading(true)
    setNotice(null)

    const identity = { name, phone, code }

    try {
      try {
        await request('/api/customers', {
          method: 'POST',
          body: JSON.stringify({
            name,
            phone,
            verification_code: code
          })
        })
      } catch (error) {
        if (!error.message.toLowerCase().includes('already registered')) {
          throw error
        }
      }

      const query = new URLSearchParams({
        phone,
        verification_code: code
      })

      await request(`/api/appointments/my?${query}`)

      sessionStorage.setItem(
        'slotwise_customer',
        JSON.stringify(identity)
      )

      setCustomer(identity)
      await loadAppointments(identity)

      setNotice({
        type: 'success',
        text: 'Your account is connected successfully.'
      })
    } catch (error) {
      setNotice({
        type: 'error',
        text: error.message
      })
    } finally {
      setLoading(false)
    }
  }

  // Manual appointment booking
  async function bookAppointment(event) {
    event.preventDefault()

    if (!customer || !appointmentDate || !appointmentTime) {
      setNotice({
        type: 'error',
        text: 'Please select a date and available time.'
      })
      return
    }

    setLoading(true)
    setNotice(null)

    try {
      const result = await request('/api/appointments/book', {
        method: 'POST',
        body: JSON.stringify({
          phone: customer.phone,
          verification_code: customer.code,
          service,
          appointment_date: appointmentDate,
          appointment_time: appointmentTime
        })
      })

      setNotice({
        type: 'success',
        text: `Booking confirmed! Appointment #${result.appointment.id}`
      })

      setAppointmentTime('')

      await loadAppointments(customer)

      const updatedSlots = await request(
        `/api/appointments/available?appointment_date=${appointmentDate}`
      )

      setSlots(updatedSlots.available_slots || [])
    } catch (error) {
      setNotice({
        type: 'error',
        text: error.message
      })
    } finally {
      setLoading(false)
    }
  }

  // Cancel appointment
  async function cancelAppointment(id) {
    if (!window.confirm('Are you sure you want to cancel this appointment?')) {
      return
    }

    setLoading(true)
    setNotice(null)

    try {
      await request(`/api/appointments/${id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({
          phone: customer.phone,
          verification_code: customer.code,
          confirm: true
        })
      })

      setNotice({
        type: 'success',
        text: 'Appointment cancellation confirmed.'
      })

      await loadAppointments(customer)

      if (appointmentDate) {
        const updatedSlots = await request(
          `/api/appointments/available?appointment_date=${appointmentDate}`
        )

        setSlots(updatedSlots.available_slots || [])
      }
    } catch (error) {
      setNotice({
        type: 'error',
        text: error.message
      })
    } finally {
      setLoading(false)
    }
  }

  // Reschedule appointment
  async function saveReschedule(id) {
    if (!newDate || !newTime) {
      setNotice({
        type: 'error',
        text: 'Please select a new date and available time.'
      })
      return
    }

    setLoading(true)
    setNotice(null)

    try {
      await request(`/api/appointments/${id}/reschedule`, {
        method: 'POST',
        body: JSON.stringify({
          phone: customer.phone,
          verification_code: customer.code,
          new_date: newDate,
          new_time: newTime
        })
      })

      setRescheduleId(null)
      setNewDate('')
      setNewTime('')
      setRescheduleSlots([])

      setNotice({
        type: 'success',
        text: 'Appointment rescheduled successfully.'
      })

      await loadAppointments(customer)
    } catch (error) {
      setNotice({
        type: 'error',
        text: error.message
      })
    } finally {
      setLoading(false)
    }
  }

  // Human support handoff with context
  async function createHandoff() {
    if (!customer || loading) return

    const summary = window.prompt(
      'Briefly describe what you need help with:'
    )

    if (!summary?.trim()) return

    setLoading(true)
    setNotice(null)

    try {
      const handoffSummary = [
        `Customer: ${customer.name}`,
        `Recent customer message: ${assistantHistory || 'No recent conversation'}`,
        `Support request: ${summary.trim()}`
      ].join('\n')

      await request('/api/handoff', {
        method: 'POST',
        body: JSON.stringify({
          phone: customer.phone,
          summary: handoffSummary.slice(0, 1000)
        })
      })

      setNotice({
        type: 'success',
        text: 'Support request added successfully.'
      })
    } catch (error) {
      setNotice({
        type: 'error',
        text: error.message
      })
    } finally {
      setLoading(false)
    }
  }

  // AI voice message integration
  async function handleVoiceMessage(message) {
    const latestMessage = message?.trim()

    if (!latestMessage || assistantLoading) return

    setAssistantLoading(true)
    setAssistantResult(null)
    setNotice(null)

    try {
      const result = await request('/api/assistant/understand', {
        method: 'POST',
        body: JSON.stringify({
          message: latestMessage
        })
      })

      setAssistantResult(result)
      setAssistantHistory(latestMessage)
    } catch (error) {
      setAssistantResult({
        success: false,
        ready_to_confirm: false,
        message: error.message || 'I could not process that request. Please try again.'
      })
    } finally {
      setAssistantLoading(false)
    }
  }

  // Confirm AI-generated appointment
  async function confirmAssistantBooking() {
    if (
      !customer ||
      !assistantResult?.ready_to_confirm ||
      !assistantResult?.service ||
      !assistantResult?.appointment_date ||
      !assistantResult?.appointment_time ||
      loading
    ) {
      return
    }

    setLoading(true)
    setNotice(null)

    try {
      const bookedDate = assistantResult.appointment_date

      const result = await request('/api/appointments/book', {
        method: 'POST',
        body: JSON.stringify({
          phone: customer.phone,
          verification_code: customer.code,
          service: assistantResult.service,
          appointment_date: bookedDate,
          appointment_time: assistantResult.appointment_time
        })
      })

      setNotice({
        type: 'success',
        text: `AI booking successful! Appointment #${result.appointment.id}`
      })

      setService(assistantResult.service)
      setAppointmentDate(bookedDate)
      setAppointmentTime('')

      setAssistantResult(null)
      setAssistantHistory('')

      await loadAppointments(customer)

      const updatedSlots = await request(
        `/api/appointments/available?appointment_date=${bookedDate}`
      )

      setSlots(updatedSlots.available_slots || [])
    } catch (error) {
      setNotice({
        type: 'error',
        text: error.message
      })
    } finally {
      setLoading(false)
    }
  }

  // Refresh appointments
  async function refreshAppointments() {
    if (!customer || loading) return

    setLoading(true)

    try {
      await loadAppointments(customer)

      setNotice({
        type: 'success',
        text: 'Appointment history refreshed.'
      })
    } catch (error) {
      setNotice({
        type: 'error',
        text: error.message
      })
    } finally {
      setLoading(false)
    }
  }

  // Logout
  function logout() {
    sessionStorage.removeItem('slotwise_customer')

    setCustomer(null)
    setAppointments([])
    setName('')
    setPhone('')
    setCode('')
    setNotice(null)
    setRescheduleId(null)

    setAssistantResult(null)
    setAssistantHistory('')
    setAssistantLoading(false)
  }

  // Derived data
  const activeAppointments = appointments.filter(
    item => item.status === 'booked'
  )

  const today = new Date()

  const minDate = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0')
  ].join('-')

  // Session restoring screen
  if (restoring) {
    return (
      <div className="account-panel">
        <div
          className="panel"
          style={{
            maxWidth: 400,
            margin: '100px auto',
            textAlign: 'center'
          }}
        >
          <div
            className="brand-mark"
            style={{
              margin: '0 auto 18px',
              width: 48,
              height: 48,
              display: 'grid',
              placeItems: 'center'
            }}
          >
            <Activity size={24} />
          </div>

          <h3>Restoring your workspace...</h3>
          <p>Please wait while we load your appointments.</p>
        </div>
      </div>
    )
  }

  // Login / registration screen
  if (!customer) {
    return (
      <div className="account-panel">
        <div className="account-brand">
          <div className="brand-mark">
            <Activity size={24} />
          </div>

          <h2>
            SlotWise<span style={{ color: '#b96d52' }}> AI</span>
          </h2>

          <p>Thoughtful scheduling, made simple.</p>
        </div>

        <div className="panel">
          <div className="panel-heading">
            <div>
              <h3>Welcome to SlotWise</h3>
              <p>Register or connect your existing demo account.</p>
            </div>

            <ShieldCheck color="#713b43" />
          </div>

          {notice && (
            <div className={`notice ${notice.type}`}>
              {notice.type === 'success'
                ? <CheckCircle2 size={17} />
                : <AlertCircle size={17} />}

              {notice.text}
            </div>
          )}

          <form onSubmit={connectCustomer}>
            <div className="field">
              <label>Full name</label>

              <input
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Enter your name"
                minLength={2}
                maxLength={80}
                required
              />
            </div>

            <div className="field">
              <label>Phone number</label>

              <input
                type="tel"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="9876543210"
                pattern="^\+?[0-9]{10,15}$"
                required
              />
            </div>

            <div className="field">
              <label>Demo verification code</label>

              <input
                value={code}
                onChange={e => setCode(e.target.value)}
                placeholder="Enter your verification code"
                minLength={4}
                maxLength={12}
                required
              />
            </div>

            <button
              className="primary-button full-button"
              type="submit"
              disabled={loading}
            >
              {loading ? 'Connecting...' : 'Continue to dashboard'}
              <ArrowRight size={16} />
            </button>
          </form>

          <p
            style={{
              fontSize: 10,
              marginTop: 16,
              color: '#92948b'
            }}
          >
            Hackathon demonstration account. This is not a real OTP login.
          </p>
        </div>

        <div className="footer">
          SlotWise AI · Intelligent Appointment Management
        </div>
      </div>
    )
  }

  // Main dashboard
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Activity size={22} />
          </div>

          <div>
            <div className="brand-name">
              SlotWise<span> AI</span>
            </div>

            <div className="brand-caption">
              APPOINTMENT INTELLIGENCE
            </div>
          </div>
        </div>

        <div className="sidebar-label">WORKSPACE</div>

        <a href="#overview" className="nav-link active">
          <Activity size={17} /> Overview
        </a>

        <a href="#booking" className="nav-link">
          <CalendarDays size={17} /> Book appointment
        </a>

        <a href="#appointments" className="nav-link">
          <Clock size={17} /> My appointments
        </a>

        <div className="sidebar-bottom">
          <div className="support-card">
            <Headphones size={21} color="#713b43" />

            <strong>Need assistance?</strong>

            <p>
              Send a request to the human support queue.
            </p>

            <button onClick={createHandoff} disabled={loading}>
              Contact support <ArrowRight size={13} />
            </button>
          </div>

          <div className="connection">
            <span
              className={`status-dot ${
                backend === 'Connected' ? 'online' : ''
              }`}
            />

            Backend {backend}
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <p className="eyebrow">YOUR SCHEDULE, SIMPLIFIED</p>
            <h1 className="page-title">Appointment Dashboard</h1>
          </div>

          <div className="top-actions">
            <div className="secure-pill">
              <ShieldCheck size={14} /> Demo environment
            </div>

            <button className="profile-button" onClick={logout}>
              <LogOut size={14} /> Sign out
            </button>
          </div>
        </header>

        {/* Overview */}
        <section id="overview">
          <div className="welcome-banner">
            <div>
              <p className="eyebrow">WELCOME BACK</p>

              <h2>Hello, {customer.name}</h2>

              <p>
                Manage your appointments and find a time that works for you.
                {business ? ` ${business.name} is ready to assist.` : ''}
              </p>
            </div>

            <div className="welcome-decoration">
              <CalendarCheck size={55} strokeWidth={1.2} />
            </div>
          </div>

          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-top">
                Active appointments

                <div className="stat-icon">
                  <CalendarDays size={18} />
                </div>
              </div>

              <div className="stat-number">
                {activeAppointments.length}
              </div>

              <div className="stat-note">Currently booked</div>
            </div>

            <div className="stat-card">
              <div className="stat-top">
                Total records

                <div className="stat-icon">
                  <Users size={18} />
                </div>
              </div>

              <div className="stat-number">
                {appointments.length}
              </div>

              <div className="stat-note">All your appointments</div>
            </div>

            <div className="stat-card">
              <div className="stat-top">
                System status

                <div className="stat-icon">
                  <Activity size={18} />
                </div>
              </div>

              <div className="stat-number" style={{ fontSize: 19 }}>
                {backend}
              </div>

              <div className="stat-note">Live backend connection</div>
            </div>
          </div>
        </section>

        {/* Global notice */}
        {notice && (
          <div className={`notice ${notice.type}`}>
            {notice.type === 'success'
              ? <CheckCircle2 size={17} />
              : <AlertCircle size={17} />}

            {notice.text}
          </div>
        )}

        <div className="content-grid">
          <div>
            {/* Manual booking */}
            <section className="panel" id="booking">
              <div className="panel-heading">
                <div>
                  <h3>Book an appointment</h3>
                  <p>Choose a service, date and available time.</p>
                </div>

                <div className="stat-icon">
                  <Plus size={19} />
                </div>
              </div>

              <form onSubmit={bookAppointment}>
                <div className="field">
                  <label>Choose a service</label>

                  <select
                    value={service}
                    onChange={e => setService(e.target.value)}
                  >
                    {(business?.services || [
                      'General Consultation',
                      'Dental Consultation',
                      'Follow-up Consultation'
                    ]).map(item => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label>Appointment date</label>

                  <input
                    type="date"
                    min={minDate}
                    value={appointmentDate}
                    onChange={e => setAppointmentDate(e.target.value)}
                    required
                  />
                </div>

                <div className="field">
                  <label>Available time slots</label>

                  {!appointmentDate ? (
                    <div className="empty-state">
                      Select a date to view available times.
                    </div>
                  ) : slots.length === 0 ? (
                    <div className="empty-state">
                      No available slots for this date.
                    </div>
                  ) : (
                    <div className="slot-grid">
                      {slots.map(slot => (
                        <button
                          type="button"
                          key={slot}
                          className={`slot-button ${
                            appointmentTime === slot ? 'selected' : ''
                          }`}
                          onClick={() => setAppointmentTime(slot)}
                        >
                          {slot}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  className="primary-button full-button"
                  type="submit"
                  disabled={loading || !appointmentTime}
                >
                  {loading ? 'Processing...' : 'Confirm appointment'}
                  <ArrowRight size={15} />
                </button>
              </form>
            </section>

            {/* Appointment history */}
            <section className="panel" id="appointments">
              <div className="panel-heading">
                <div>
                  <h3>My appointments</h3>
                  <p>Your booking history and upcoming visits.</p>
                </div>

                <button
                  className="secondary-button"
                  onClick={refreshAppointments}
                  disabled={loading}
                >
                  <RefreshCw size={13} /> Refresh
                </button>
              </div>

              {appointments.length === 0 ? (
                <div className="empty-state">
                  <CalendarDays
                    size={24}
                    style={{ marginBottom: 9 }}
                  />

                  <div>No appointments yet.</div>

                  <div style={{ marginTop: 5 }}>
                    Your bookings will appear here.
                  </div>
                </div>
              ) : (
                appointments.map(item => (
                  <div className="appointment-item" key={item.id}>
                    <div className="appointment-row">
                      <div>
                        <div className="appointment-name">
                          {item.service}
                        </div>

                        <div className="appointment-meta">
                          Appointment #{item.id}
                          <br />
                          {item.appointment_date} · {item.appointment_time}
                        </div>
                      </div>

                      <span
                        className={`status-badge ${
                          item.status === 'cancelled' ? 'cancelled' : ''
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>

                    {item.status === 'booked' && (
                      <div className="item-actions">
                        <button
                          onClick={() => {
                            setRescheduleId(
                              rescheduleId === item.id ? null : item.id
                            )

                            setNewDate('')
                            setNewTime('')
                            setRescheduleSlots([])
                          }}
                        >
                          <RefreshCw size={12} /> Reschedule
                        </button>

                        <button
                          className="cancel-action"
                          onClick={() => cancelAppointment(item.id)}
                          disabled={loading}
                        >
                          <XCircle size={12} /> Cancel
                        </button>
                      </div>
                    )}

                    {rescheduleId === item.id && (
                      <div
                        style={{
                          marginTop: 15,
                          padding: 14,
                          background: '#f8f8f3',
                          borderRadius: 9
                        }}
                      >
                        <div className="field">
                          <label>New date</label>

                          <input
                            type="date"
                            min={minDate}
                            value={newDate}
                            onChange={e => {
                              setNewDate(e.target.value)
                              setNewTime('')
                            }}
                          />
                        </div>

                        <div className="field">
                          <label>New time</label>

                          <select
                            value={newTime}
                            onChange={e => setNewTime(e.target.value)}
                            disabled={!newDate || rescheduleSlots.length === 0}
                          >
                            <option value="">
                              Select available time
                            </option>

                            {rescheduleSlots.map(slot => (
                              <option key={slot} value={slot}>
                                {slot}
                              </option>
                            ))}
                          </select>

                          {newDate && rescheduleSlots.length === 0 && (
                            <p style={{ fontSize: 11, color: '#a44c45' }}>
                              No available slots for this date.
                            </p>
                          )}
                        </div>

                        <button
                          className="primary-button"
                          onClick={() => saveReschedule(item.id)}
                          disabled={loading || !newTime}
                        >
                          {loading ? 'Saving...' : 'Save new appointment'}
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </section>
          </div>

          <div>
            {/* Voice assistant */}
            <VoiceAssistant onSend={handleVoiceMessage} />

            {/* AI thinking */}
            {assistantLoading && (
              <section className="panel" style={{ marginTop: 14 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10
                  }}
                >
                  <Sparkles size={20} color="#713b43" />

                  <div>
                    <strong>SlotWise AI is thinking...</strong>

                    <p style={{ margin: '4px 0 0', fontSize: 12 }}>
                      Understanding your appointment request.
                    </p>
                  </div>
                </div>
              </section>
            )}

            {/* AI response and confirmation */}
            {assistantResult && (
              <section className="panel" style={{ marginTop: 14 }}>
                <div className="panel-heading">
                  <div>
                    <h3>AI Assistant Response</h3>
                    <p>Appointment request analysis</p>
                  </div>

                  <Sparkles color="#713b43" size={21} />
                </div>

                <p
                  style={{
                    fontSize: 13,
                    lineHeight: 1.7,
                    color: '#45483f'
                  }}
                >
                  {assistantResult.message}
                </p>

                {assistantResult.success && assistantResult.service && (
                  <div
                    style={{
                      background: '#f8f8f3',
                      borderRadius: 9,
                      padding: 14,
                      marginTop: 12
                    }}
                  >
                    <div className="appointment-meta">
                      <strong>Service:</strong> {assistantResult.service}
                    </div>

                    {assistantResult.appointment_date && (
                      <div
                        className="appointment-meta"
                        style={{ marginTop: 8 }}
                      >
                        <strong>Date:</strong> {assistantResult.appointment_date}
                      </div>
                    )}

                    {assistantResult.appointment_time && (
                      <div
                        className="appointment-meta"
                        style={{ marginTop: 8 }}
                      >
                        <strong>Time:</strong> {assistantResult.appointment_time}
                      </div>
                    )}
                  </div>
                )}

                {/* AI slot selection */}
                {assistantResult.available_slots?.length > 0 &&
                  !assistantResult.ready_to_confirm && (
                    <div style={{ marginTop: 14 }}>
                      <strong style={{ fontSize: 12 }}>
                        Choose an available time
                      </strong>

                      <div
                        className="slot-grid"
                        style={{ marginTop: 10 }}
                      >
                        {assistantResult.available_slots.map(slot => (
                          <button
                            type="button"
                            key={slot}
                            className={`slot-button ${
                              assistantResult.appointment_time === slot
                                ? 'selected'
                                : ''
                            }`}
                            onClick={() => {
                              setAssistantResult(previous => ({
                                ...previous,
                                appointment_time: slot,
                                ready_to_confirm: true,
                                requested_slot_available: true,
                                message: `You selected ${slot}. Please confirm if you want to book this appointment.`
                              }))
                            }}
                          >
                            {slot}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                {/* AI booking confirmation */}
                {assistantResult.ready_to_confirm && (
                  <div style={{ marginTop: 16 }}>
                    <div
                      style={{
                        fontSize: 12,
                        color: '#638066',
                        marginBottom: 12
                      }}
                    >
                      <ShieldCheck
                        size={14}
                        style={{
                          display: 'inline',
                          verticalAlign: 'middle',
                          marginRight: 5
                        }}
                      />

                      Slot available. Your confirmation is required.
                    </div>

                    <button
                      className="primary-button full-button"
                      onClick={confirmAssistantBooking}
                      disabled={loading}
                    >
                      {loading ? 'Confirming...' : 'Confirm AI appointment'}
                      <CheckCircle2 size={16} />
                    </button>
                  </div>
                )}

                <button
                  className="secondary-button"
                  style={{ marginTop: 12 }}
                  onClick={() => {
                    setAssistantResult(null)
                    setAssistantHistory('')
                  }}
                >
                  Clear conversation
                </button>
              </section>
            )}

            {/* Business information */}
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h3>Business information</h3>
                  <p>Service provider details.</p>
                </div>

                <Stethoscope color="#713b43" size={21} />
              </div>

              {business ? (
                <>
                  <h3 style={{ fontSize: 14, margin: '0 0 8px' }}>
                    {business.name}
                  </h3>

                  <p style={{ margin: 0 }}>
                    <Clock
                      size={13}
                      style={{
                        display: 'inline',
                        marginRight: 6
                      }}
                    />

                    {business.hours}
                  </p>

                  <div style={{ marginTop: 17 }}>
                    <strong style={{ fontSize: 11 }}>
                      Available services
                    </strong>

                    {(business.services || []).map(item => (
                      <div
                        key={item}
                        className="appointment-meta"
                        style={{
                          padding: '9px 0',
                          borderBottom: '1px solid #eeeeea'
                        }}
                      >
                        <CheckCircle2
                          size={12}
                          style={{
                            display: 'inline',
                            marginRight: 7,
                            color: '#638066'
                          }}
                        />

                        {item}
                      </div>
                    ))}
                  </div>

                  <p style={{ fontSize: 10 }}>
                    Timezone: {business.timezone}
                  </p>
                </>
              ) : (
                <p>Business information is unavailable.</p>
              )}
            </section>

            {/* Assistant information */}
            <section className="assistant-card">
              <div className="assistant-icon">
                <Sparkles size={20} />
              </div>

              <h3>Your appointment assistant</h3>

              <p>
                SlotWise AI helps customers understand appointment
                requests, check available slots and manage bookings
                through voice input and appointment workflows.
              </p>

              <span className="assistant-tag">
                <Mic
                  size={11}
                  style={{
                    display: 'inline',
                    marginRight: 5
                  }}
                />

                Voice assistant enabled
              </span>
            </section>
          </div>
        </div>

        <footer className="footer">
          SlotWise AI · Reliable Appointment Management · Hackathon Demo
        </footer>
      </main>
    </div>
  )
}

export default App
