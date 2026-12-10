import { useCallback, useEffect, useRef, useState } from 'react'
import { listLibraryRevisionNotifications } from '../library/revisions'
import { dutyDateLabel, listDutySwaps } from './dutySwaps'
import './access.css'

type Notification = { id: string; kind: 'guide' | 'duty'; title: string; detail: string }

export default function NotificationHub({ canApprove, onOpen }: { canApprove: boolean; onOpen: (kind: 'guide' | 'duty', id: string) => void }) {
  const [items, setItems] = useState<Notification[]>([])
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const popupShown = useRef(false)
  const requestNumber = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++requestNumber.current
    setLoading(true)
    const [swaps, guides] = await Promise.allSettled([listDutySwaps(), canApprove ? listLibraryRevisionNotifications() : Promise.resolve([])])
    if (request !== requestNumber.current) return
    const notifications: Notification[] = []
    if (swaps.status === 'fulfilled') for (const item of swaps.value.requests) {
      if (item.actionRequired) notifications.push({ id: item.id, kind: 'duty', title: 'Nöbet değişikliği isteği', detail: `${item.requester_name} (${dutyDateLabel(item.requester_date)}) ⇄ ${item.partner_name} (${dutyDateLabel(item.partner_date)}) · ${item.status === 'awaiting_partner' ? 'Kabulün bekleniyor.' : 'Yönetici onayı bekleniyor.'}` })
    }
    if (guides.status === 'fulfilled') for (const item of guides.value) {
      if (item.status === 'pending') notifications.push({ id: item.id, kind: 'guide', title: item.proposed.title, detail: `${item.authorName} · ${item.action === 'create' ? 'Yeni rehber' : item.action === 'archive' ? 'Rehber kaldırma' : 'Rehber değişikliği'} onayını bekliyor.` })
    }
    setItems(notifications)
    setError(swaps.status === 'rejected' || guides.status === 'rejected' ? 'Bazı bildirimler yüklenemedi. Yeniden deneyebilirsin.' : '')
    setLoading(false)
    if (!popupShown.current && notifications.length) { popupShown.current = true; setOpen(true) }
  }, [canApprove])
  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 30000)
    const focus = () => { void refresh() }
    const cancelPending = () => { requestNumber.current++ }
    window.addEventListener('focus', focus); window.addEventListener('portal-requests-changed', focus)
    return () => { cancelPending(); window.clearInterval(timer); window.removeEventListener('focus', focus); window.removeEventListener('portal-requests-changed', focus) }
  }, [refresh])
  useEffect(() => { if (open && !dialog.current?.open) dialog.current?.showModal(); else if (!open && dialog.current?.open) dialog.current?.close() }, [open])
  return <><button type="button" className="ghost-button access-bell" aria-label={`Bildirimler${items.length ? `, ${items.length} bekleyen işlem` : ''}`} onClick={() => { setOpen(true); void refresh() }}>
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z"/><path d="M10 21h4"/></svg><span>Bildirimler</span>{items.length ? <span className="access-bell-count">{items.length}</span> : null}
  </button><dialog ref={dialog} className="access-notification-dialog" aria-labelledby="notification-title" onCancel={() => setOpen(false)} onClose={() => setOpen(false)}>
    <div className="access-heading"><div><p className="eyebrow">İşlem bekleyenler</p><h2 id="notification-title">Bildirimler</h2></div><button type="button" className="ghost-button access-dialog-close" aria-label="Bildirimleri kapat" onClick={() => setOpen(false)}>×</button></div>
    {error ? <p className="notice warning" role="alert">{error}</p> : null}
    <div className="access-notification-list">{items.map(item => <button type="button" className="access-notification-item" key={`${item.kind}-${item.id}`} onClick={() => { setOpen(false); onOpen(item.kind, item.id) }}><strong>{item.title}</strong><small>{item.detail}</small><span>İncele →</span></button>)}</div>
    {!items.length ? <p className="access-notification-empty">{loading ? 'Bildirimler kontrol ediliyor…' : 'Şu anda işlem bekleyen bildirimin yok.'}</p> : null}
    <button type="button" className="ghost-button" disabled={loading} onClick={() => void refresh()}>{loading ? 'Kontrol ediliyor…' : 'Yenile'}</button>
  </dialog></>
}
