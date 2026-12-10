import { useCallback, useEffect, useState } from 'react'
import { listPersonalAccounts, provisionPersonalAccounts, resetAccountPin, setAccountPermissions } from './client'
import './access.css'

type Permissions = { library: boolean; daily: boolean; duty: boolean; full: boolean }
type Account = { id: string; name: string; permissions: Permissions; enabled?: boolean; must_change_password?: boolean }
export type TemporaryCredential = { id: string; name: string; temporaryPin: string }

function downloadCredentials(credentials: TemporaryCredential[]) {
  const content = '\uFEFFASİSTAN GİRİŞ ŞİFRELERİ\n' +
    'Bu şifrelerin süre sınırı yoktur; kişi yeni şifresini belirleyene kadar geçerlidir. İlk girişte yeni dört haneli şifre oluşturulması zorunludur.\n' +
    'Her kişiye yalnız kendi şifresini iletin.\n\n' + credentials.map(item => `${item.name}\t${item.temporaryPin}`).join('\n') + '\n'
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a'); link.href = url; link.download = 'asistan-gecici-sifreleri.txt'; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function CredentialNotice({ credentials, onClose }: { credentials: TemporaryCredential[]; onClose: () => void }) {
  if (!credentials.length) return null
  return <section className="card access-credentials" role="status"><h3>Yeni giriş şifreleri hazır</h3>
    <p>Bu şifreler yalnız şimdi gösterilir; kişi değiştirene kadar geçerlidir. İlk girişte yeni kişisel şifre belirlenir.</p>
    <ul>{credentials.map(item => <li key={item.id}><strong>{item.name}</strong><code>{item.temporaryPin}</code></li>)}</ul>
    <div className="access-actions"><button type="button" onClick={() => downloadCredentials(credentials)}>Şifre dosyasını indir</button><button type="button" className="ghost-button" onClick={onClose}>Kapat</button></div>
  </section>
}

function PermissionRow({ account, onSaved }: { account: Account; onSaved: () => void }) {
  const [permissions, setPermissions] = useState(account.permissions)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const changed = JSON.stringify(permissions) !== JSON.stringify(account.permissions)
  const save = async () => {
    if (busy || !changed) return
    setBusy(true); setError('')
    try { await setAccountPermissions(account.id, permissions); onSaved() }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Yetkiler kaydedilemedi.') }
    finally { setBusy(false) }
  }
  return <tr><th scope="row">{account.name}{error ? <span className="access-error" role="alert">{error}</span> : null}</th>
    {(['library', 'daily', 'duty', 'full'] as const).map((permission, index) => <td key={permission}>
      <label className="access-check"><input type="checkbox" checked={permissions.full && permission !== 'full' || permissions[permission]} disabled={busy || permission !== 'full' && permissions.full}
        aria-label={`${account.name} — ${['Rehberler', 'Günlük liste', 'Nöbet listesi', 'Tüm yetkiler'][index]}`}
        onChange={event => setPermissions(value => ({ ...value, [permission]: event.target.checked }))} /><span className="access-mobile-label">{['Rehberler', 'Günlük liste', 'Nöbet listesi', 'Tüm yetkiler'][index]}</span></label>
    </td>)}
    <td><button type="button" className="compact-action" disabled={!changed || busy} onClick={() => void save()}>{busy ? 'Kaydediliyor…' : changed ? 'Kaydet' : 'Kayıtlı'}</button></td>
  </tr>
}

export default function AccountManagement({ mode = 'permissions' }: { mode?: 'permissions' | 'reset' }) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [selected, setSelected] = useState('')
  const [credentials, setCredentials] = useState<TemporaryCredential[]>([])
  const refresh = useCallback(async () => {
    setLoading(true); setError('')
    try { setAccounts((await listPersonalAccounts()).filter(item => item.enabled !== false)) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Asistan hesapları yüklenemedi.') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void refresh() }, [refresh])
  const provision = async () => {
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try { const result = await provisionPersonalAccounts(); setCredentials(previous => [...previous.filter(item => !result.credentials.some(next => next.id === item.id)), ...result.credentials]); setNotice(result.incomplete ? 'Oluşturulan şifreler aşağıda korunuyor. Kalan hesaplar için Eksik hesapları tamamla seçeneğini yeniden kullan. Şifresi görünmeyen hazır hesapları Şifreler bölümünden sıfırla.' : result.credentials.length ? 'Yeni hesaplar için geçici şifreler oluşturuldu.' : 'Bütün asistanların hesabı hazır. Mevcut şifreler değiştirilmedi.'); await refresh() }
    catch (cause) { setError(`${cause instanceof Error ? cause.message : 'Hesaplar oluşturulamadı.'} Hesap oluşturulmuş ancak şifresi görünmüyorsa Şifreler bölümünden sıfırla.`) }
    finally { setBusy(false) }
  }
  const reset = async () => {
    const account = accounts.find(item => item.id === selected)
    if (!account || busy || !window.confirm(`${account.name} için şifre sıfırlansın mı? Açık oturumları kapatılır ve yeni geçici şifre oluşturulur.`)) return
    setBusy(true); setError(''); setNotice('')
    try { const credential = await resetAccountPin(selected); setCredentials(previous => [...previous.filter(item => item.id !== credential.id), credential]); setNotice('Şifre sıfırlandı. Asistan ilk girişte yeni şifresini belirleyecek.') }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Şifre sıfırlanamadı.') }
    finally { setBusy(false) }
  }
  return <><section className="card access-management"><div className="access-heading"><div><p className="eyebrow">Kişisel hesaplar</p><h2>{mode === 'permissions' ? 'Yetkilendirme' : 'Asistan Şifresi Sıfırla'}</h2></div><button type="button" className="ghost-button" disabled={loading || busy} onClick={() => void refresh()}>Yenile</button></div>
    <p className="subtext">{mode === 'permissions' ? 'Birden fazla asistana yetki verebilirsin. Günlük ve nöbet listesi yetkileri ilgili alanın tamamını yönetir. Rehber değişiklikleri onaya gider; tüm yetkililer yayımlayabilir ve talepleri onaylayabilir.' : 'Asistanı seçip yeni dört haneli geçici şifre oluştur. Bu şifre, kişi değiştirene kadar geçerlidir. Önceki şifresi ve açık oturumları geçersiz olur.'}</p>
    {error ? <p className="notice warning" role="alert">{error}</p> : null}{notice ? <p className="notice success" role="status">{notice}</p> : null}
    {loading && !accounts.length ? <p role="status">Hesaplar yükleniyor…</p> : mode === 'permissions' ? <div className="access-table-wrap"><table className="access-table"><thead><tr><th scope="col">Asistan</th><th scope="col">Rehberler</th><th scope="col">Günlük liste</th><th scope="col">Nöbet listesi</th><th scope="col">Tüm yetkiler</th><th scope="col">İşlem</th></tr></thead><tbody>{accounts.map(account => <PermissionRow key={`${account.id}-${JSON.stringify(account.permissions)}`} account={account} onSaved={() => { setNotice(`${account.name} için yetkiler kaydedildi.`); void refresh(); window.dispatchEvent(new Event('portal-access-changed')) }} />)}</tbody></table>{!accounts.length ? <p>Henüz kişisel hesap bulunmuyor.</p> : null}</div> : <div className="access-reset"><label>Asistan<select value={selected} onChange={event => { setSelected(event.target.value); setNotice('') }}><option value="">Asistan seç</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label><button type="button" disabled={!selected || busy} onClick={() => void reset()}>{busy ? 'Sıfırlanıyor…' : 'Şifreyi sıfırla'}</button></div>}
    {mode === 'permissions' ? <div className="access-provision"><p className="hint-text">Yeni eklenen asistanların hesapları otomatik hazırlanır. Eksik hesap varsa mevcut şifreleri değiştirmeden tamamlayabilirsin.</p><button type="button" className="ghost-button" disabled={busy || loading} onClick={() => void provision()}>Eksik hesapları tamamla</button></div> : null}
  </section><CredentialNotice credentials={credentials} onClose={() => setCredentials([])} /></>
}
