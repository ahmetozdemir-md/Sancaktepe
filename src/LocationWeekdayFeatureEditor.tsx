import { useId, useRef, useState } from 'react'
import type { WorkLocation } from './plannerTypes'
import { LOCATION_WEEKDAYS, LOCATION_WEEKDAY_FEATURE_MAX_LENGTH, sanitizeWeekdayFeatures } from './locationWeekdayFeatures'
import './LocationWeekdayFeatureEditor.css'

interface Props {
  location: WorkLocation
  disabled?: boolean
  onSave(days: string[], text: string): Promise<void>
}

export default function LocationWeekdayFeatureEditor({ location, disabled, onSave }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [days, setDays] = useState<string[]>(['1'])
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null)
  const saving = useRef(false)
  const saved = sanitizeWeekdayFeatures(location.weekdayFeatures)
  const selected = LOCATION_WEEKDAYS.filter(item => days.includes(item.value))
  const values = [...new Set(selected.map(item => saved[item.value] ?? ''))]
  const mixed = values.length > 1
  const value = draft ?? (mixed ? '' : values[0] ?? '')
  const needsInput = mixed && draft === null
  const canSave = selected.length > 0 && !needsInput && !busy && !disabled
  const toggleDay = (day: string) => {
    setDays(previous => previous.includes(day) ? previous.filter(item => item !== day) : [...previous, day])
    setFeedback(null)
  }
  const save = async () => {
    if (saving.current || !canSave) return
    saving.current = true; setBusy(true); setFeedback(null)
    try {
      await onSave(selected.map(item => item.value), value)
      setDraft(null)
      setFeedback({ error: false, text: `${selected.map(item => item.label).join(', ')}: özellik ${value.trim() ? 'kaydedildi' : 'kaldırıldı'}.` })
    } catch (error) {
      setFeedback({ error: true, text: error instanceof Error ? error.message : 'Kaydedilemedi. Yazdığın metin korundu.' })
    } finally { saving.current = false; setBusy(false) }
  }
  return <div className="location-weekday-editor">
    <button type="button" className="ghost-button location-weekday-toggle" aria-expanded={open} aria-controls={`${id}-form`} disabled={busy} onClick={() => { setOpen(!open); setFeedback(null) }}>
      <span aria-hidden="true">{open ? '−' : '+'}</span> Günlük özellik ata
    </button>
    {open ? <div id={`${id}-form`} className="location-weekday-form">
      <p className="location-weekday-hint">Bir veya birden fazla gün seç. Ayar, değiştirene kadar her hafta geçerlidir.</p>
      <fieldset className="location-weekday-day-picker" disabled={busy}>
        <legend>Günler</legend>
        <div>{LOCATION_WEEKDAYS.map(option => <label className={days.includes(option.value) ? 'selected' : ''} key={option.value}><input type="checkbox" checked={days.includes(option.value)} onChange={() => toggleDay(option.value)} /><span>{option.label}</span></label>)}</div>
      </fieldset>
      <div className="location-weekday-fields">
        <label htmlFor={`${id}-text`}>Oda / birim özelliği<input id={`${id}-text`} type="text" value={value} maxLength={LOCATION_WEEKDAY_FEATURE_MAX_LENGTH} placeholder={needsInput ? 'Seçili günler için ortak özellik gir' : 'Örn. KVC odası'} disabled={busy || !selected.length} onChange={event => { setDraft(event.target.value); setFeedback(null) }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void save() } }} /></label>
        <button type="button" disabled={!canSave} onClick={() => void save()}>{busy ? 'Kaydediliyor…' : 'Kaydet'}</button>
      </div>
      {needsInput ? <p className="location-weekday-hint location-weekday-mixed">Seçili günlerin mevcut özellikleri farklı. Yazacağın özellik seçili günlerin tümüne uygulanır.</p> : null}
      {!selected.length ? <p className="location-weekday-hint">En az bir gün işaretle.</p> : <div className="location-weekday-clear"><p className="location-weekday-hint">Boş kaydetmek seçili günlerin özelliğini kaldırır.</p><button type="button" className="ghost-button" disabled={busy || (!value && !needsInput)} onClick={() => { setDraft(''); setFeedback(null) }}>Metni temizle</button></div>}
      {disabled && !busy ? <p className="location-weekday-hint">Kaydetmeden önce açık düzenlemeleri bitir ve bulut kaydının tamamlanmasını bekle.</p> : null}
      {feedback ? <p className={`location-weekday-feedback${feedback.error ? ' error' : ''}`} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p> : null}
    </div> : null}
    {Object.keys(saved).length ? <ul className="location-weekday-summary" aria-label={`${location.name} günlük özellikleri`}>{LOCATION_WEEKDAYS.filter(option => saved[option.value]).map(option => <li key={option.value}><button type="button" disabled={busy} onClick={() => { setOpen(true); setDays([option.value]); setDraft(null); setFeedback(null) }}><span>{option.value === '1' ? 'Pzt' : option.label.slice(0, 3)}</span><em>{saved[option.value]}</em></button></li>)}</ul> : null}
  </div>
}
