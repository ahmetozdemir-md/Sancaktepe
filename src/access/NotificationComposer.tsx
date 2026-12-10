import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { loadNotificationTargets, loadSentNotifications, sendNotification, type SentNotification } from './notifications'
import { notificationAttempt, prepareNotificationDraft, selectNotificationRecipients, type NotificationAttempt, type NotificationDraft, type NotificationTarget } from './notificationComposerModel'
import './NotificationComposer.css'

type Targets = { assistants: NotificationTarget[]; ranks: Array<{ rank: number; count: number }> }

function SentNotifications() {
  const [items, setItems] = useState<SentNotification[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [visibleCount, setVisibleCount] = useState(10)
  const sequence = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++sequence.current
    setLoading(true); setError('')
    try {
      const result = await loadSentNotifications()
      if (request === sequence.current) setItems(result.items)
    } catch (cause) {
      if (request === sequence.current) setError(cause instanceof Error ? cause.message : 'Gönderilen bildirimler yüklenemedi.')
    } finally { if (request === sequence.current) setLoading(false) }
  }, [])
  useEffect(() => {
    void refresh()
    const changed = () => { void refresh() }
    const cancelPending = () => { sequence.current++ }
    window.addEventListener('portal-notifications-changed', changed)
    return () => { cancelPending(); window.removeEventListener('portal-notifications-changed', changed) }
  }, [refresh])
  return <section className="notification-sent-history" aria-labelledby="notification-sent-title">
    <div className="notification-composer-heading"><div><h3 id="notification-sent-title">Gönderilenler</h3><p className="subtext">Önceki bildirimler ve okunma durumu.</p></div><button type="button" className="ghost-button" disabled={loading} onClick={() => void refresh()}>{loading ? 'Yükleniyor…' : 'Yenile'}</button></div>
    {error ? <p className="notice warning" role="alert">{error}</p> : null}
    <div className="notification-sent-list">{items.slice(0, visibleCount).map(item => <details key={item.id} className="notification-sent-item"><summary><span><strong>{item.title}</strong><small>{item.senderName} · {new Date(item.createdAt).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' })}</small></span><span className="notification-sent-count">{item.readCount} / {item.recipientCount} okundu</span></summary><p>{item.body}</p></details>)}</div>
    {!loading && !error && !items.length ? <p className="notification-target-empty">Henüz gönderilmiş bildirim yok.</p> : null}
    {items.length > visibleCount ? <button type="button" className="ghost-button notification-history-more" onClick={() => setVisibleCount(count => count + 10)}>Daha fazla göster</button> : null}
  </section>
}

export default function NotificationComposer() {
  const formId = useId()
  const [targets, setTargets] = useState<Targets | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [ranks, setRanks] = useState<number[]>([])
  const [accountIds, setAccountIds] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [review, setReview] = useState<NotificationDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState<{ recipientCount: number; title: string } | null>(null)
  const attempt = useRef<NotificationAttempt | null>(null)
  const sending = useRef(false)
  const loadSequence = useRef(0)
  const reviewHeading = useRef<HTMLHeadingElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const refresh = useCallback(async () => {
    const request = ++loadSequence.current
    setLoading(true); setLoadError('')
    try {
      const result = await loadNotificationTargets()
      if (request === loadSequence.current) setTargets(result)
    } catch (cause) {
      if (request === loadSequence.current) setLoadError(cause instanceof Error ? cause.message : 'Alıcı listesi yüklenemedi.')
    } finally { if (request === loadSequence.current) setLoading(false) }
  }, [])
  useEffect(() => { const cancelPending = () => { loadSequence.current++ }; void refresh(); return cancelPending }, [refresh])
  useEffect(() => { if (review) reviewHeading.current?.focus() }, [review])

  const recipients = useMemo(() => selectNotificationRecipients(targets?.assistants ?? [], ranks, accountIds), [targets, ranks, accountIds])
  const visibleAssistants = useMemo(() => {
    const key = query.trim().toLocaleLowerCase('tr-TR')
    return (targets?.assistants ?? []).filter(person => person.name.toLocaleLowerCase('tr-TR').includes(key))
      .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'tr-TR'))
  }, [targets, query])
  const toggleRank = (rank: number) => { setRanks(current => current.includes(rank) ? current.filter(value => value !== rank) : [...current, rank]); setError('') }
  const toggleAccount = (id: string) => { setAccountIds(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]); setError('') }
  const preview = () => {
    if (loading || loadError || !targets || sending.current) return
    try {
      const draft = prepareNotificationDraft(targets.assistants, title, message, ranks, accountIds)
      attempt.current = notificationAttempt(attempt.current, draft, () => crypto.randomUUID())
      setReview(draft); setError('')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Bildirimi ve alıcıları kontrol et.') }
  }
  const send = async () => {
    if (!review || !attempt.current || sending.current) return
    sending.current = true; setBusy(true); setError('')
    try {
      const result = await sendNotification({ title: review.title, message: review.message, ranks: review.ranks, accountIds: review.accountIds, requestId: attempt.current.requestId })
      setSent({ recipientCount: result.recipientCount, title: review.title }); setReview(null)
      window.dispatchEvent(new Event('portal-notifications-changed'))
    } catch (cause) {
      setError(`${cause instanceof Error ? cause.message : 'Gönderim doğrulanamadı.'} Aynı bildirimi yeniden deneyebilirsin; tekrar gönderilmez.`)
    } finally { sending.current = false; setBusy(false) }
  }
  const startNew = () => {
    setSent(null); setTitle(''); setMessage(''); setRanks([]); setAccountIds([]); setQuery(''); setError(''); attempt.current = null
  }

  return <section className="card notification-composer" aria-labelledby="notification-composer-title">
    <header className="notification-composer-heading"><div><p className="eyebrow">Asistanlara ulaş</p><h2 id="notification-composer-title">Bildirim Gönder</h2></div>
      {!review && !sent ? <button type="button" className="ghost-button" disabled={loading || busy} onClick={() => void refresh()}>{loading ? 'Yükleniyor…' : 'Listeyi yenile'}</button> : null}
    </header>
    {sent ? <div className="notification-send-success" role="status"><span className="notification-success-mark" aria-hidden="true">✓</span><h3>Bildirim gönderildi</h3><p><strong>{sent.title}</strong> başlıklı bildirim {sent.recipientCount} asistana iletildi.</p><p className="subtext">Alıcılar bildirimi girişte ve Bildirimler bölümünde görebilir.</p><button type="button" onClick={startNew}>Yeni bildirim oluştur</button></div> : <>
      <p className="subtext">Kıdem gruplarını veya kişileri seç. Birden fazla seçimde yer alan asistana yalnız bir bildirim gider.</p>
      {loadError ? <p className="notice warning" role="alert">{loadError} Listeyi yenileyerek tekrar deneyebilirsin.</p> : null}
      {error ? <p className="notice warning" role="alert">{error}</p> : null}
      {review ? <div className="notification-send-review" aria-labelledby="notification-review-title">
        <h3 id="notification-review-title" ref={reviewHeading} tabIndex={-1}>Göndermeden önce kontrol et</h3>
        <div className="notification-recipient-summary"><strong>{review.recipients.length} alıcı</strong>{review.ranks.map(rank => <span key={rank}>{rank}. kıdem</span>)}{review.accountIds.length ? <span>{review.accountIds.length} kişi seçimi</span> : null}</div>
        <details className="notification-review-recipients"><summary>Alıcıları göster</summary><ul>{review.recipients.map(person => <li key={person.id}>{person.name}<small>{person.rank}. kıdem</small></li>)}</ul></details>
        <article className="notification-message-preview"><p className="eyebrow">Bildirim önizlemesi</p><h4>{review.title}</h4><p>{review.message}</p></article>
        <div className="notification-send-actions"><button type="button" className="ghost-button" disabled={busy} onClick={() => { setReview(null); setError(''); requestAnimationFrame(() => titleInput.current?.focus()) }}>Düzenlemeye dön</button><button type="button" disabled={busy} onClick={() => void send()}>{busy ? 'Gönderiliyor…' : 'Onayla ve gönder'}</button></div>
      </div> : <form onSubmit={event => { event.preventDefault(); preview() }}>
        <div className="notification-compose-grid">
          <fieldset className="notification-targets" disabled={loading || Boolean(loadError) || !targets || busy}><legend>1. Alıcıları seç</legend>
            <div className="notification-target-actions"><span aria-live="polite">{recipients.length} asistan seçildi</span><button type="button" className="ghost-button" disabled={!ranks.length && !accountIds.length} onClick={() => { setRanks([]); setAccountIds([]) }}>Seçimi temizle</button></div>
            <div className="notification-rank-grid" role="group" aria-label="Kıdeme göre alıcı seçimi">{targets?.ranks.map(group => <label key={group.rank} className={`notification-rank-option${ranks.includes(group.rank) ? ' selected' : ''}`}><input type="checkbox" checked={ranks.includes(group.rank)} onChange={() => toggleRank(group.rank)} /><span><strong>{group.rank}. Kıdem</strong><small>{group.count} kişi</small></span></label>)}</div>
            <label className="notification-search-label"><span>Tek tek asistan seç</span><input type="search" value={query} placeholder="İsim ara…" onChange={event => setQuery(event.target.value)} aria-label="Bildirim alıcısı ara" /></label>
            <div className="notification-person-list">{visibleAssistants.map(person => {
              const fromRank = ranks.includes(person.rank)
              const individually = accountIds.includes(person.id)
              return <label className={`notification-person-option${fromRank || individually ? ' selected' : ''}`} key={person.id}><input type="checkbox" checked={fromRank || individually} disabled={fromRank} onChange={() => toggleAccount(person.id)} /><span><strong>{person.name}</strong><small>{person.rank}. kıdem{fromRank ? individually ? ' · Kıdem ve kişi seçimi' : ' · Kıdem seçimi' : ''}</small></span></label>
            })}{!visibleAssistants.length ? <p className="notification-target-empty">{loading ? 'Asistanlar yükleniyor…' : targets?.assistants.length ? 'Bu isimle eşleşen asistan yok.' : 'Bildirim gönderilebilecek asistan bulunmuyor.'}</p> : null}</div>
          </fieldset>
          <fieldset className="notification-content-fields" disabled={busy}><legend>2. Bildirimi yaz</legend>
            <label><span>Başlık</span><input ref={titleInput} value={title} maxLength={120} placeholder="Örn. Aralık ayı toplantısı" onChange={event => { setTitle(event.target.value); setError('') }} required aria-describedby="notification-title-length" /></label><small className="notification-character-count" id="notification-title-length">{title.length} / 120</small>
            <label><span id={`${formId}-message-label`}>Bildirim metni</span><textarea aria-labelledby={`${formId}-message-label`} value={message} maxLength={4000} rows={10} placeholder="İletmek istediğin bilgiyi yaz…" onChange={event => { setMessage(event.target.value); setError('') }} required aria-describedby="notification-message-length" /></label><small className="notification-character-count" id="notification-message-length">{message.length} / 4.000</small>
            <p className="notification-delivery-note">Bildirim, seçilen asistanlar uygulamaya giriş yaptıklarında ve sağ üstteki Bildirimler bölümünde görünür.</p>
            <div className="notification-compose-footer"><span>{recipients.length ? `${recipients.length} asistana gönderilecek` : 'Göndermek için alıcı seç'}</span><button type="submit" disabled={loading || Boolean(loadError) || !targets || !recipients.length || !title.trim() || !message.trim()}>Önizle ve devam et</button></div>
          </fieldset>
        </div>
      </form>}
    </>}
    <SentNotifications />
  </section>
}
