import { useId, useRef, useState } from 'react'
import type { WorkLocation } from './plannerTypes'
import { LOCATION_WEEKDAYS, LOCATION_WEEKDAY_FEATURE_MAX_LENGTH, sanitizeWeekdayFeatures } from './locationWeekdayFeatures'
import './LocationWeekdayFeatureEditor.css'

interface Props {
  location: WorkLocation
  disabled?: boolean
  onSave(day: string, text: string): Promise<void>
}

export default function LocationWeekdayFeatureEditor({ location, disabled, onSave }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [day, setDay] = useState('1')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null)
  const saving = useRef(false)
  const saved = sanitizeWeekdayFeatures(location.weekdayFeatures)
  const selected = LOCATION_WEEKDAYS.find(item => item.value === day)!
  const value = drafts[day] ?? saved[selected.value] ?? ''
  const selectDay = (next: string) => { setDay(next); setFeedback(null) }
  const save = async () => {
    if (saving.current || disabled) return
    saving.current = true; setBusy(true); setFeedback(null)
    try {
      await onSave(day, value)
      setDrafts(previous => { const next = { ...previous }; delete next[day]; return next })
      setFeedback({ error: false, text: `${selected.label} özelliği ${value.trim() ? 'kaydedildi' : 'kaldırıldı'}.` })
    } catch (error) {
      setFeedback({ error: true, text: error instanceof Error ? error.message : 'Kaydedilemedi. Yazdığın metin korundu.' })
    } finally { saving.current = false; setBusy(false) }
  }
  return <div className="location-weekday-editor">
    <button type="button" className="ghost-button location-weekday-toggle" aria-expanded={open} aria-controls={`${id}-form`} disabled={busy} onClick={() => { setOpen(!open); setFeedback(null) }}>
      <span aria-hidden="true">{open ? '−' : '+'}</span> Günlük özellik ata
    </button>
    {open ? <div id={`${id}-form`} className="location-weekday-form">
      <p className="location-weekday-hint">Her hafta seçilen gün için geçerlidir.</p>
      <div className="location-weekday-fields">
        <label htmlFor={`${id}-day`}>Gün<select id={`${id}-day`} value={day} disabled={busy} onChange={event => selectDay(event.target.value)}>{LOCATION_WEEKDAYS.map(option => <option value={option.value} key={option.value}>{option.label}</option>)}</select></label>
        <label htmlFor={`${id}-text`}>Oda / birim özelliği<input id={`${id}-text`} type="text" value={value} maxLength={LOCATION_WEEKDAY_FEATURE_MAX_LENGTH} placeholder="Örn. KVC odası" disabled={busy} onChange={event => { setDrafts(previous => ({ ...previous, [day]: event.target.value })); setFeedback(null) }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void save() } }} /></label>
        <button type="button" disabled={busy || disabled} onClick={() => void save()}>{busy ? 'Kaydediliyor…' : 'Kaydet'}</button>
      </div>
      <p className="location-weekday-hint">Kaldırmak için alanı boş bırakıp kaydet.</p>
      {disabled && !busy ? <p className="location-weekday-hint">Kaydetmeden önce açık düzenlemeleri bitir ve bulut kaydının tamamlanmasını bekle.</p> : null}
      {feedback ? <p className={`location-weekday-feedback${feedback.error ? ' error' : ''}`} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p> : null}
    </div> : null}
    {Object.keys(saved).length ? <ul className="location-weekday-summary" aria-label={`${location.name} günlük özellikleri`}>{LOCATION_WEEKDAYS.filter(option => saved[option.value]).map(option => <li key={option.value}><button type="button" disabled={busy} onClick={() => { setOpen(true); selectDay(option.value) }}><span>{option.value === '1' ? 'Pzt' : option.label.slice(0, 3)}</span><em>{saved[option.value]}</em></button></li>)}</ul> : null}
  </div>
}
