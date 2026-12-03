
import { useEffect, useRef, useState } from 'react'
import { Mic, MicOff, Send, Volume2, AlertCircle } from 'lucide-react'

export default function VoiceAssistant({ onSend }) {
  const [message, setMessage] = useState('')
  const [interim, setInterim] = useState('')
  const [listening, setListening] = useState(false)
  const [error, setError] = useState('')
  const recognitionRef = useRef(null)

  useEffect(() => {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition

    if (!SpeechRecognition) {
      setError('Voice recognition is not supported in this browser. Please use Chrome or Edge.')
      return
    }

    const recognition = new SpeechRecognition()
    recognition.lang = 'en-IN'
    recognition.continuous = false
    recognition.interimResults = true

    recognition.onstart = () => {
      setListening(true)
      setError('')
    }

    recognition.onresult = event => {
      let finalText = ''
      let interimText = ''

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript

        if (event.results[i].isFinal) {
          finalText += transcript
        } else {
          interimText += transcript
        }
      }

      if (finalText) {
        setMessage(previous =>
          `${previous}${previous ? ' ' : ''}${finalText}`.trim()
        )
      }

      setInterim(interimText)
    }

    recognition.onerror = event => {
      setListening(false)

      if (event.error === 'not-allowed') {
        setError('Microphone permission was denied. Allow microphone access in your browser.')
      } else if (event.error !== 'no-speech') {
        setError(`Voice recognition error: ${event.error}`)
      }
    }

    recognition.onend = () => {
      setListening(false)
      setInterim('')
    }

    recognitionRef.current = recognition

    return () => {
      recognition.stop()
      recognitionRef.current = null
    }
  }, [])

  function startListening() {
    if (!recognitionRef.current || listening) return

    try {
      recognitionRef.current.start()
    } catch {
      setError('Voice recognition is already starting. Please try again.')
    }
  }

  function stopListening() {
    recognitionRef.current?.stop()
    setListening(false)
  }

  function submitMessage(event) {
    event.preventDefault()

    const text = message.trim()
    if (!text) return

    onSend?.(text)
    setMessage('')
    setInterim('')
  }

  return (
    <section className="voice-assistant">
      <div className="voice-assistant-heading">
        <div>
          <span className="voice-assistant-label">VOICE EXPERIENCE</span>
          <h3>Talk to SlotWise</h3>
          <p>Speak naturally or type your appointment request.</p>
        </div>

        <div className="voice-assistant-symbol">
          <Volume2 size={21} />
        </div>
      </div>

      <div className={`voice-status ${listening ? 'is-listening' : ''}`}>
        <span className="voice-status-dot" />
        {listening ? 'Listening to you...' : 'Ready when you are'}
      </div>

      <button
        type="button"
        className={`voice-mic-button ${listening ? 'is-listening' : ''}`}
        onClick={listening ? stopListening : startListening}
        disabled={!recognitionRef.current && Boolean(error)}
      >
        {listening ? <MicOff size={22} /> : <Mic size={22} />}
        {listening ? 'Stop listening' : 'Start speaking'}
      </button>

      <form onSubmit={submitMessage}>
        <label className="voice-input-label" htmlFor="voice-message">
          Your message
        </label>

        <textarea
          id="voice-message"
          value={message}
          onChange={event => setMessage(event.target.value)}
          placeholder="For example: I want to book a general consultation tomorrow."
          rows={3}
        />

        {interim && (
          <p className="voice-interim">
            Hearing: {interim}
          </p>
        )}

        {error && (
          <p className="voice-error">
            <AlertCircle size={15} />
            {error}
          </p>
        )}

        <button
          type="submit"
          className="primary-button full-button"
          disabled={!message.trim() || listening}
        >
          Use this message <Send size={15} />
        </button>
      </form>

      <p className="voice-assistant-footnote">
        Microphone access is handled by your browser. You can review and edit
        the recognized text before submitting it.
      </p>
    </section>
  )
}
