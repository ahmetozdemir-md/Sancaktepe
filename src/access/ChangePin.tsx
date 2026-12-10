import { useState } from 'react'
import { changePersonalPin, type PersonalActor } from './client'
import './access.css'

export default function ChangePin({ name, onChanged, onLogout }: { name: string; onChanged: (actor: PersonalActor) => void; onLogout: () => void }) {
  const [pin, setPin] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <main className="page-shell access-pin-shell"><section className="card access-pin"><p className="eyebrow">İlk giriş</p><h1>Yeni şifreni oluştur</h1><p>Hoş geldin, <strong>{name}</strong>. Devam etmek için sana verilen geçici şifreden farklı dört haneli kişisel şifreni belirle.</p>
    <form onSubmit={async event => { event.preventDefault(); if (busy) return; if (!/^\d{4}$/.test(pin) || pin !== repeat) { setError('Şifre tam dört rakam olmalı ve iki alanda aynı olmalı.'); return } setBusy(true); setError(''); try { const result = await changePersonalPin(pin); setPin(''); setRepeat(''); onChanged(result.actor) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Şifre değiştirilemedi.') } finally { setBusy(false) } }}>
      <fieldset disabled={busy}><label>Yeni şifre<input type="password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} autoComplete="new-password" required value={pin} onChange={event => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))} autoFocus /></label><label>Yeni şifre tekrar<input type="password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} autoComplete="new-password" required value={repeat} onChange={event => setRepeat(event.target.value.replace(/\D/g, '').slice(0, 4))} /></label>{error ? <p role="alert" className="notice warning">{error}</p> : null}<button type="submit">{busy ? 'Kaydediliyor…' : 'Şifreyi kaydet ve devam et'}</button></fieldset>
    </form><button type="button" className="ghost-button" disabled={busy} onClick={onLogout}>Çıkış yap</button>
  </section></main>
}
