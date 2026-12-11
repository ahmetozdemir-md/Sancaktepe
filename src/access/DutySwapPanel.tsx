import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { validateAssignment } from '../../public/nobet-planlayici/domain.js'
import { approveDutySwap, announceDutySwapChange, createDutySwap, dutyDateLabel, dutySwapStatusLabel, listDutySwaps, previewDutySwap, respondDutySwap, type DutySwap, type DutySwapList, type DutySwapPreview } from './dutySwaps'
import './dutySwaps.css'
import DutySwapRoster from './DutySwapRoster'
import { PersonalAccessError } from './client'
import { useRequestPanelGuard } from './useRequestPanelGuard'

interface Props { actorId?: string; canApprove?: boolean; onChanged?: () => void; selectedRequestId?: string | null; onBusyChange?: (busy: boolean) => void; onDirtyChange?: (dirty: boolean) => void }
const errorText = (error: unknown) => error instanceof Error ? error.message : 'İşlem tamamlanamadı. Yeniden dene.'
const pending = (request: DutySwap) => request.status === 'awaiting_partner' || request.status === 'awaiting_admin'

function ReviewDialog({ preview, busy, error, onClose, onApprove }: { preview: DutySwapPreview; busy: boolean; error: string; onClose(): void; onApprove(): void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [confirmed, setConfirmed] = useState(false)
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close() }, [])
  const warnings = useMemo(() => {
    const messages = new Set(preview.warnings)
    const assignments = preview.draft.assignments as Array<{ id: string; personId: string; date: string; site: string }>
    for (const assignment of assignments.filter(item => [preview.request.requester_assignment_id, preview.request.partner_assignment_id].includes(item.id))) {
      const result = validateAssignment(preview.draft, assignment, assignment.id)
      for (const warning of result.warnings) messages.add(warning.message)
    }
    return [...messages]
  }, [preview])
  return <dialog ref={dialog} className="duty-swap-dialog" aria-labelledby="swap-review-title" onCancel={event => { if (busy) event.preventDefault(); else onClose() }}>
    <header><div><p className="eyebrow">YÖNETİCİ ONAYI</p><h2 id="swap-review-title">Nöbet değişikliğini incele</h2></div><button type="button" className="ghost-button" disabled={busy} onClick={onClose} aria-label="Önizlemeyi kapat">×</button></header>
    <p>Onayladığında aşağıdaki iki görev hem çalışma listesinde hem nöbet programında birlikte güncellenir.</p>
    <div className="duty-swap-table-wrap"><table><thead><tr><th>Tarih / hastane</th><th>Şu an</th><th>Onaydan sonra</th></tr></thead><tbody>{preview.duties.map((duty, index) => <tr key={`${duty.date}-${index}`}><td>{dutyDateLabel(duty.date)}<small>{duty.site}</small></td><td>{duty.before}</td><td><strong>{duty.after}</strong></td></tr>)}</tbody></table></div>
    <DutySwapRoster request={preview.request} days={preview.rosterDays ?? []} />
    <h3>Günlük çalışma planına etkisi</h3>
    {preview.dailyChanges.length ? <ul className="duty-swap-change-list">{preview.dailyChanges.map((change, index) => <li key={index}><strong>{change.name}</strong> · {dutyDateLabel(change.date)}<span>{change.site} / {change.location} görevi kaldırılacak. {change.reason}.</span></li>)}</ul> : <p>Günlük çalışma listesinden kaldırılması gereken oda görevi bulunmuyor.</p>}
    <p className="hint-text">{preview.note}</p>
    {warnings.length ? <div className="duty-swap-warning"><strong>Onaydan önce kontrol et</strong><ul>{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></div> : null}
    <label className="duty-swap-confirm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} /><span>Nöbetleri, günlük görev değişikliklerini ve varsa uyarıları inceledim.</span></label>
    {error ? <p className="duty-swap-error" role="alert">{error}</p> : null}
    <footer><button type="button" className="ghost-button" disabled={busy} onClick={onClose}>Vazgeç</button><button type="button" disabled={busy || !confirmed} onClick={onApprove}>{busy ? 'Uygulanıyor…' : 'Onayla ve iki listeye uygula'}</button></footer>
  </dialog>
}

export default function DutySwapPanel(props: Props) {
  return <DutySwapContent key={`${props.actorId ?? 'native-admin'}:${Boolean(props.canApprove)}`} {...props} />
}

function DutySwapContent({ actorId, canApprove, onChanged, selectedRequestId, onBusyChange, onDirtyChange }: Props) {
  const [data, setData] = useState<DutySwapList | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [ownDate, setOwnDate] = useState('')
  const [partnerId, setPartnerId] = useState('')
  const [partnerDate, setPartnerDate] = useState('')
  const [filter, setFilter] = useState<'pending' | 'all'>('pending')
  const [preview, setPreview] = useState<DutySwapPreview | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [declining, setDeclining] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const dirty = Boolean(ownDate || partnerId || partnerDate || declining && reason)
  const [busy, setBusy] = useRequestPanelGuard(dirty, onBusyChange, onDirtyChange)
  const locked = useRef(false)
  const requestNumber = useRef({ value: 0 })
  const changed = useRef(onChanged)
  useEffect(() => { changed.current = onChanged }, [onChanged])
  const refresh = useCallback(async () => {
    const requests = requestNumber.current
    const number = ++requests.value
    setLoading(true)
    try { const next = await listDutySwaps(); if (number === requests.value) { setData(next); setError('') } }
    catch (cause) { if (number === requests.value) {
      if (cause instanceof PersonalAccessError && ['42501', 'PGRST301', 'PGRST302'].includes(cause.code)) setData(null)
      setError(errorText(cause))
    } }
    finally { if (number === requests.value) setLoading(false) }
  }, [])
  useEffect(() => {
    const requests = requestNumber.current
    void refresh()
    const handle = () => { if (!locked.current) void refresh() }
    window.addEventListener('focus', handle)
    window.addEventListener('portal-requests-changed', handle)
    return () => { requests.value++; window.removeEventListener('focus', handle); window.removeEventListener('portal-requests-changed', handle) }
  }, [refresh, actorId])
  useEffect(() => {
    if (!selectedRequestId || !data) return
    const element = document.getElementById(`duty-swap-${selectedRequestId}`)
    element?.scrollIntoView({ behavior: 'smooth', block: 'center' }); element?.focus({ preventScroll: true })
  }, [selectedRequestId, data, filter])
  const identity = data?.actorId ?? actorId
  const manager = data?.canApprove ?? canApprove ?? false
  const own = data?.people.find(person => person.id === identity)
  const partner = data?.people.find(person => person.id === partnerId)
  const partners = (data?.people ?? []).filter(person => person.id !== identity && person.duties.length)
  const requests = (data?.requests ?? []).filter(request => filter === 'all' || pending(request) || request.id === selectedRequestId)
  const validDates = Boolean(own?.duties.some(duty => duty.date === ownDate) && partner?.duties.some(duty => duty.date === partnerDate))
  const acceptRequest = (request: DutySwap) => setData(previous => previous && { ...previous, requests: [request, ...previous.requests.filter(item => item.id !== request.id)] })
  const run = async (operation: () => Promise<void>) => {
    if (locked.current) return
    locked.current = true; setBusy(true); setError(''); setNotice('')
    try { await operation() } catch (cause) {
      if (cause instanceof PersonalAccessError && ['42501', 'PGRST301', 'PGRST302'].includes(cause.code)) setData(null)
      setError(errorText(cause))
    }
    finally { locked.current = false; setBusy(false) }
  }
  const afterMutation = async () => { await refresh(); announceDutySwapChange(); changed.current?.() }
  const respond = async (request: DutySwap, action: 'accept' | 'reject' | 'cancel', note = '') => run(async () => {
    const result = await respondDutySwap(request.id, action, note)
    acceptRequest(result)
    setDeclining(null); setReason(''); setFilter('all')
    setNotice(result.status === 'conflict' ? result.review_note : action === 'accept' ? 'Kabul ettin. Talep yönetici onayına gönderildi.' : action === 'reject' ? 'Talep reddedildi.' : 'Talebin iptal edildi.')
    await afterMutation()
  })
  const review = async (id: string) => run(async () => { setPreviewError(''); setPreview(await previewDutySwap(id)) })
  const approve = async () => {
    if (!preview || locked.current) return
    locked.current = true; setBusy(true); setPreviewError('')
    try {
      const result = await approveDutySwap(preview)
      acceptRequest(result.request)
      setPreview(null); setFilter('all'); setNotice(result.applied ? 'Nöbet değişikliği onaylandı. Çalışma listesi ve nöbet programı birlikte güncellendi.' : result.request.review_note)
      await afterMutation()
    } catch (cause) {
      if (cause instanceof PersonalAccessError && ['42501', 'PGRST301', 'PGRST302'].includes(cause.code)) {
        setPreview(null); setData(null); setError(errorText(cause))
      } else setPreviewError(errorText(cause))
    }
    finally { locked.current = false; setBusy(false) }
  }
  return <section className="card duty-swap-panel" aria-labelledby="duty-swap-title">
    <div className="duty-swap-heading"><div><p className="eyebrow">TALEPLER</p><h2 id="duty-swap-title">Nöbet değişikliği</h2><p>Kayıtlı nöbetler arasından seç. Önce karşı taraf kabul eder, ardından yönetici onaylar.</p></div><button className="ghost-button" type="button" disabled={loading || busy} onClick={() => void refresh()}>Yenile</button></div>
    {error ? <p className="duty-swap-error" role="alert">{error}</p> : null}
    {notice ? <p className="duty-swap-notice" role="status">{notice}</p> : null}
    {loading && !data ? <p role="status">Nöbetler ve talepler yükleniyor…</p> : null}
    {own ? <form className="duty-swap-form" onSubmit={event => { event.preventDefault(); void run(async () => { if (!validDates) return; acceptRequest(await createDutySwap(partnerId, ownDate, partnerDate)); setOwnDate(''); setPartnerId(''); setPartnerDate(''); setNotice('Talebin gönderildi. Karşı tarafın kabulü bekleniyor.'); setFilter('all'); await afterMutation() }) }}>
      <div className="duty-swap-person"><span className="duty-swap-step">1</span><h3>Senin nöbetin</h3><p>{own.name}</p><label>Nöbet değiştirmek istediğiniz tarih<select value={ownDate} disabled={busy || !own.duties.length} required onChange={event => setOwnDate(event.target.value)}><option value="">Tarih seç</option>{own.duties.map(duty => <option key={`${duty.date}-${duty.site}`} value={duty.date}>{dutyDateLabel(duty.date)} · {duty.site}</option>)}</select></label>{!own.duties.length ? <small>Bugün ve sonrasına ait yayımlanmış nöbetin bulunmuyor.</small> : null}</div>
      <div className="duty-swap-person"><span className="duty-swap-step">2</span><h3>Karşı tarafın nöbeti</h3><label>Nöbet değiştireceğiniz kişi<select value={partnerId} disabled={busy || !partners.length} required onChange={event => { setPartnerId(event.target.value); setPartnerDate('') }}><option value="">Asistan seç</option>{partners.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label><label>Nöbet değiştireceğiniz kişinin tarihi<select value={partnerDate} disabled={busy || !partner} required onChange={event => setPartnerDate(event.target.value)}><option value="">Tarih seç</option>{partner?.duties.map(duty => <option key={`${duty.date}-${duty.site}`} value={duty.date}>{dutyDateLabel(duty.date)} · {duty.site}</option>)}</select></label></div>
      <div className="duty-swap-submit"><p>Onaylanana kadar mevcut nöbetler değişmez. Farklı hastaneler ve kıdemler arasında talep oluşturabilirsin.</p><button type="submit" disabled={busy || !validDates}>{busy ? 'İşleniyor…' : 'Nöbet değişikliği talep et'}</button></div>
    </form> : null}
    <div className="duty-swap-list-head"><h3>{manager ? 'Nöbet değişikliği talepleri' : 'Gönderdiğin ve sana gelen talepler'}</h3><div className="duty-swap-filters" role="group" aria-label="Talep görünümü"><button type="button" className={filter === 'pending' ? 'active' : 'ghost-button'} disabled={busy} onClick={() => setFilter('pending')}>Bekleyenler</button><button type="button" className={filter === 'all' ? 'active' : 'ghost-button'} disabled={busy} onClick={() => setFilter('all')}>Tümü</button></div></div>
    {data && !requests.length ? <p className="duty-swap-empty">{filter === 'pending' ? 'Bekleyen nöbet değişikliği talebi yok.' : 'Henüz nöbet değişikliği talebi yok.'}</p> : null}
    <div className="duty-swap-requests">{requests.map(request => <article className={`duty-swap-request${request.actionRequired ? ' action-required' : ''}`} key={request.id} id={`duty-swap-${request.id}`} tabIndex={-1}>
      <div className="duty-swap-request-top"><span className={`duty-swap-status status-${request.status}`}>{dutySwapStatusLabel[request.status]}</span><small>{new Date(request.created_at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}</small></div>
      <div className="duty-swap-pair"><div><strong>{request.requester_name}</strong><span>{dutyDateLabel(request.requester_date)}</span><small>{request.requester_site}</small></div><span className="duty-swap-arrow" aria-label="ile değiştirilecek">⇄</span><div><strong>{request.partner_name}</strong><span>{dutyDateLabel(request.partner_date)}</span><small>{request.partner_site}</small></div></div>
      {manager ? <DutySwapRoster request={request} days={data?.rosterDays ?? []} /> : null}
      {request.review_note ? <p className="duty-swap-note">{request.review_note}</p> : null}
      {pending(request) ? <div className="duty-swap-actions">
        {request.status === 'awaiting_partner' && request.partner_id === identity ? <button type="button" disabled={busy} onClick={() => void respond(request, 'accept')}>Kabul et ve yöneticiye gönder</button> : null}
        {request.status === 'awaiting_admin' && manager ? <button type="button" disabled={busy} onClick={() => void review(request.id)}>İncele ve onayla</button> : null}
        {(request.partner_id === identity || manager && request.status === 'awaiting_admin') ? <button className="ghost-button" type="button" disabled={busy} onClick={() => { setDeclining(declining === request.id ? null : request.id); setReason('') }}>Reddet</button> : null}
        {request.requester_id === identity ? <button className="ghost-button" type="button" disabled={busy} onClick={() => { if (window.confirm('Bekleyen nöbet değişikliği talebin iptal edilsin mi?')) void respond(request, 'cancel') }}>Talebi iptal et</button> : null}
      </div> : null}
      {declining === request.id ? <div className="duty-swap-rejection"><label>Ret açıklaması <small>(isteğe bağlı)</small><textarea value={reason} maxLength={1000} disabled={busy} onChange={event => setReason(event.target.value)} /></label><button className="secondary" type="button" disabled={busy} onClick={() => void respond(request, 'reject', reason)}>Reddetmeyi onayla</button><button className="ghost-button" type="button" disabled={busy} onClick={() => setDeclining(null)}>Vazgeç</button></div> : null}
    </article>)}</div>
    {preview ? <ReviewDialog preview={preview} busy={busy} error={previewError} onClose={() => setPreview(null)} onApprove={() => void approve()} /> : null}
  </section>
}
