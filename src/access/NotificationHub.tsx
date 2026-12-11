import { useEffect, useId, useRef, useState } from 'react'
import { notificationKey, type NotificationController, type PortalNotification } from './notifications'
import './access.css'
import './notifications.css'

const KIND_LABELS = { message: 'Mesaj', duty: 'Nöbet değişikliği', guide: 'Rehber', duty_preference: 'Nöbet isteği' }
const STATUS_LABELS: Record<string, string> = {
  pending: 'Onay bekliyor', awaiting_partner: 'Karşı tarafın onayı bekleniyor', awaiting_admin: 'Yönetici onayı bekleniyor',
  approved: 'Onaylandı', rejected: 'Reddedildi', cancelled: 'İptal edildi', conflict: 'Liste değişti', sent: 'Gönderildi',
  changes_requested: 'Düzenleme istendi',
}
function dateLabel(value: string): string {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toLocaleString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' }) : ''
}
function NotificationText({ item }: { item: PortalNotification }) {
  return <>
    {item.detail && item.detail !== item.body ? <p className="notification-detail-summary">{item.detail}</p> : null}
    {item.body ? <p className="notification-message-body">{item.body}</p> : null}
  </>
}
function NotificationMeta({ item }: { item: PortalNotification }) {
  return <div className="notification-meta"><span>{KIND_LABELS[item.kind]}</span>{item.senderName ? <span>{item.senderName}</span> : null}<time dateTime={item.createdAt}>{dateLabel(item.createdAt)}</time></div>
}

export function NotificationBell({ controller, onOpen }: { controller: NotificationController; onOpen: () => void }) {
  return <button type="button" className="ghost-button access-bell" aria-label={`Bildirimler${controller.unreadCount ? `, ${controller.unreadCount} okunmamış` : ''}`} onClick={() => { controller.dismissStartup(); onOpen(); void controller.refresh() }}>
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z"/><path d="M10 21h4"/></svg>
    <span>Bildirimler</span>{controller.unreadCount ? <span className="access-bell-count" aria-hidden="true">{controller.unreadCount > 99 ? '99+' : controller.unreadCount}</span> : null}
  </button>
}

export function NotificationPage({ controller, onBack, onOpenRequest }: {
  controller: NotificationController
  onBack: () => void
  onOpenRequest: (kind: 'guide' | 'duty' | 'duty_preference', id: string) => void
}) {
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [selectedKey, setSelectedKey] = useState('')
  const [feedback, setFeedback] = useState<{ key: string; text: string } | null>(null)
  const feedbackSequence = useRef(0)
  const headingId = useId()
  const filtered = unreadOnly ? controller.items.filter(item => !item.readAt) : controller.items
  const selected = filtered.find(item => notificationKey(item) === selectedKey) ?? filtered[0] ?? null
  const busy = Boolean(controller.pendingKey)
  const clearFeedback = () => { feedbackSequence.current++; setFeedback(null) }
  const actOnSelected = async (action: 'read' | 'later') => {
    if (!selected) return
    const sequence = ++feedbackSequence.current, key = notificationKey(selected)
    setFeedback(null)
    if (await controller.act(selected, action) && action === 'later' && sequence === feedbackSequence.current) {
      setFeedback({ key, text: 'Bir sonraki girişinde tekrar gösterilecek.' })
    }
  }
  return <section className="card notification-page" aria-labelledby={headingId}>
    <div className="notification-page-heading"><div><p className="eyebrow">Gelen kutusu</p><h2 id={headingId}>Bildirimler</h2><p>Mesajların ve işlem bildirimlerin burada saklanır.</p></div><button type="button" className="ghost-button" onClick={onBack}>← Geri dön</button></div>
    <div className="notification-toolbar"><div className="notification-filters" aria-label="Bildirim filtresi"><button type="button" className={!unreadOnly ? 'active' : ''} aria-pressed={!unreadOnly} onClick={() => { clearFeedback(); setUnreadOnly(false) }}>Tümü</button><button type="button" className={unreadOnly ? 'active' : ''} aria-pressed={unreadOnly} onClick={() => { clearFeedback(); setUnreadOnly(true) }}>Okunmamış{controller.unreadCount ? <span>{controller.unreadCount}</span> : null}</button></div><button type="button" className="ghost-button" disabled={controller.loading || busy} onClick={() => void controller.refresh()}>{controller.loading ? 'Yenileniyor…' : 'Yenile'}</button></div>
    {controller.error ? <p className="notice warning" role="alert">{controller.error}</p> : null}
    {filtered.length ? <div className="notification-inbox-layout"><nav className="notification-history" aria-label="Bildirim geçmişi">{filtered.map(item => {
      const key = notificationKey(item), selectedItem = selected && notificationKey(selected) === key
      return <button key={key} type="button" className={`notification-history-item${!item.readAt ? ' is-unread' : ' is-read'}${selectedItem ? ' is-selected' : ''}`} aria-pressed={Boolean(selectedItem)} onClick={() => { clearFeedback(); setSelectedKey(key) }}>
        <span className="notification-history-top"><span>{KIND_LABELS[item.kind]}</span><span className="notification-read-badge">{item.readAt ? 'Okundu' : 'Okunmadı'}</span></span>
        <strong>{item.title}</strong><span className="notification-history-preview">{item.detail || item.body}</span><time dateTime={item.createdAt}>{dateLabel(item.createdAt)}</time>
      </button>
    })}</nav>{selected ? <article className="notification-detail" aria-label="Seçili bildirim"><NotificationMeta item={selected} /><h3>{selected.title}</h3>{selected.kind !== 'message' && STATUS_LABELS[selected.status] ? <span className={`notification-status${selected.actionRequired ? ' needs-action' : ''}`}>{STATUS_LABELS[selected.status]}</span> : null}<NotificationText item={selected} />
      {selected.readAt ? <p className="notification-read-receipt">✓ Okundu · {dateLabel(selected.readAt)}</p> : <p className="notification-read-receipt unread">● Bu bildirim henüz okunmadı.</p>}
      <div className="notification-detail-actions">{!selected.readAt ? <button type="button" disabled={busy} onClick={() => void actOnSelected('read')}>{controller.pendingKey === notificationKey(selected) ? 'Kaydediliyor…' : 'Okudum'}</button> : null}<button type="button" className="ghost-button" disabled={busy} onClick={() => void actOnSelected('later')}>Daha sonra tekrar göster</button>{selected.kind === 'duty' || selected.kind === 'duty_preference' || selected.kind === 'guide' && selected.actionRequired ? <button type="button" className="secondary" disabled={busy} onClick={() => { if (selected.kind !== 'message') onOpenRequest(selected.kind, selected.id) }}>Talebi aç →</button> : null}</div>
      {feedback?.key === notificationKey(selected) ? <p className="notification-action-feedback" role="status">✓ {feedback.text}</p> : null}
      {selected.actionRequired ? <p className="notification-action-hint">İşlemi tamamlamak için talebi ayrıca incele.</p> : null}
    </article> : null}</div> : <div className="notification-empty"><svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M4 4h16v16H4zM4 15h5l1 2h4l1-2h5"/></svg><h3>{controller.loading ? 'Bildirimler yükleniyor…' : unreadOnly ? 'Okunmamış bildirimin yok' : 'Henüz bildirimin yok'}</h3><p>{unreadOnly ? 'Geçmiş mesajların için Tümü bölümünü açabilirsin.' : 'Sana gönderilen mesajlar ve işlem sonuçları burada görünecek.'}</p></div>}
  </section>
}

export function NotificationStartupDialog({ controller, onOpenInbox }: { controller: NotificationController; onOpenInbox: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId(), item = controller.startup, open = Boolean(item), busy = Boolean(controller.pendingKey)
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal()
    else if (!open && dialog.current?.open) dialog.current.close()
  }, [open])
  const later = () => { if (item && !busy) void controller.act(item, 'later') }
  return <dialog ref={dialog} className="notification-startup-dialog" aria-labelledby={headingId} onCancel={event => { event.preventDefault(); later() }}>
    {item ? <><div className="notification-startup-heading"><div><p className="eyebrow">Yeni bildirim</p><span>{controller.startupCount > 1 ? `${controller.startupCount} okunmamış bildirim` : 'Senin için bir bildirim var'}</span></div><button type="button" className="ghost-button notification-close" aria-label="Bildirimi daha sonra göster" disabled={busy} onClick={later}>×</button></div><NotificationMeta item={item} /><h2 id={headingId}>{item.title}</h2><div className="notification-startup-content"><NotificationText item={item} /></div>
      {controller.error ? <p className="notice warning" role="alert">{controller.error}</p> : null}
      <div className="notification-startup-actions"><button type="button" disabled={busy} onClick={() => void controller.act(item, 'read')}>{busy ? 'Kaydediliyor…' : 'Okudum'}</button><button type="button" className="ghost-button" disabled={busy} onClick={later}>Daha sonra tekrar göster</button></div>
      <button type="button" className="notification-inbox-link" disabled={busy} onClick={() => { controller.dismissStartup(); onOpenInbox() }}>Tüm bildirimleri aç →</button>
    </> : null}
  </dialog>
}
