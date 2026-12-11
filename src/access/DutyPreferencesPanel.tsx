import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { PersonalAccessError } from './client'
import { announceDutyPreferenceChange, finalizeDutyPreferenceMonth, listDutyPreferences, preferenceDraft, preferenceStatusLabel, previewDutyPreferenceMonth, reviewDutyPreference, submitDutyPreference, type DutyPreference, type DutyPreferenceList, type DutyPreferencePreview } from './dutyPreferences'
import { preferenceDayLabel, preferenceMonthCells, preferenceMonthLabel, togglePreferenceDate, type PreferenceDraft } from './dutyPreferenceCalendar'
import './dutyPreferences.css'
import { useRequestPanelGuard } from './useRequestPanelGuard'

interface Props { actorId?: string; canManage?: boolean; mode?: 'self' | 'manage'; selectedRequestId?: string | null; onChanged?: () => void; onBusyChange?: (busy: boolean) => void; onDirtyChange?: (dirty: boolean) => void }
interface DraftState { value: PreferenceDraft; initial: PreferenceDraft }
const sameDraft = (a: PreferenceDraft, b: PreferenceDraft) => a.note === b.note && JSON.stringify([...a.wanted].sort()) === JSON.stringify([...b.wanted].sort()) && JSON.stringify([...a.avoided].sort()) === JSON.stringify([...b.avoided].sort())
const message = (error: unknown) => error instanceof Error ? error.message : 'İşlem tamamlanamadı. Yeniden dene.'
const dateTime = (value: string) => new Date(value).toLocaleString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' })

function PreferenceStatus({ request }: { request: DutyPreference }) {
  return <span className={`duty-pref-status status-${request.status}`}>{preferenceStatusLabel[request.status]}</span>
}

function PreferenceCalendar({ month, title, kind, dates, opposite = [], disabled = false, onToggle }: {
  month: string; title: string; kind: 'wanted' | 'avoided'; dates: string[]; opposite?: string[]; disabled?: boolean; onToggle?: (date: string) => void
}) {
  const heading = useId()
  return <fieldset className={`duty-pref-calendar ${kind}`} aria-labelledby={heading} disabled={disabled}>
    <legend id={heading}>{title}<span>{dates.length} gün</span></legend>
    <div className="duty-pref-weekdays" aria-hidden="true">{['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'].map(day => <span key={day}>{day}</span>)}</div>
    <div className="duty-pref-calendar-grid">{preferenceMonthCells(month).map((date, index) => date ? <label className={`${dates.includes(date) ? 'is-selected' : ''}${index % 7 >= 5 ? ' is-weekend' : ''}${opposite.includes(date) ? ' has-opposite' : ''}`} key={date} title={`${preferenceDayLabel(date)}${opposite.includes(date) ? ' · Diğer takvimde seçili; buradan seçersen taşınır.' : ''}`}>
      <input type="checkbox" checked={dates.includes(date)} onChange={() => onToggle?.(date)} aria-label={`${title}: ${preferenceDayLabel(date)}`} disabled={disabled || !onToggle} />
      <span>{Number(date.slice(-2))}</span>
    </label> : <span key={`blank-${index}`} className="duty-pref-calendar-blank" aria-hidden="true" />)}</div>
  </fieldset>
}

function DateChips({ dates, kind }: { dates: string[]; kind: 'wanted' | 'avoided' }) {
  return <div className={`duty-pref-date-chips ${kind}`}>{dates.length ? dates.map(date => <span key={date} title={preferenceDayLabel(date)}>{Number(date.slice(-2))}</span>) : <small>Seçilmedi</small>}</div>
}

function RequestNotes({ request }: { request: DutyPreference }) {
  return <>{request.note ? <div className="duty-pref-note"><strong>Kullanıcının notu</strong><p>{request.note}</p></div> : null}
    {request.review_note ? <div className={`duty-pref-note review ${request.status}`}><strong>Yönetici notu</strong><p>{request.review_note}</p>{request.reviewed_at ? <small>{dateTime(request.reviewed_at)}</small> : null}</div> : null}</>
}

function ReviewActions({ request, busy, onReview, onDirtyChange }: { request: DutyPreference; busy: boolean; onReview: (request: DutyPreference, action: 'approve' | 'reject' | 'request_changes', note: string) => Promise<boolean>; onDirtyChange: (dirty: boolean) => void }) {
  const [action, setAction] = useState<'reject' | 'request_changes' | null>(null)
  const [note, setNote] = useState('')
  const noteId = useId()
  const dirty = Boolean(action && note)
  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false) }, [dirty, onDirtyChange])
  return <div className="duty-pref-review-actions">
    <div>{request.status !== 'approved' ? <button type="button" disabled={busy} onClick={() => void onReview(request, 'approve', '')}>Onayla</button> : null}<button type="button" className="ghost-button" disabled={busy} onClick={() => { setAction('request_changes'); setNote('') }}>Düzenleme iste</button><button type="button" className="ghost-button duty-pref-reject" disabled={busy} onClick={() => { setAction('reject'); setNote('') }}>Reddet</button></div>
    {action ? <div className="duty-pref-review-note"><label htmlFor={noteId}>{action === 'request_changes' ? 'İstenen düzenlemeyi açıkla' : 'Ret nedenini açıkla'} <span>(zorunlu)</span></label><textarea id={noteId} value={note} maxLength={2000} disabled={busy} placeholder="Bu not kullanıcının isteğinde ve bildiriminde görünecek." onChange={event => setNote(event.target.value)} /><div><button type="button" disabled={busy || !note.trim()} onClick={async () => { if (await onReview(request, action, note)) { setAction(null); setNote('') } }}>{action === 'request_changes' ? 'Düzenleme isteğini gönder' : 'Reddetmeyi onayla'}</button><button type="button" className="ghost-button" disabled={busy} onClick={() => setAction(null)}>Vazgeç</button></div></div> : null}
  </div>
}

function FinalizeDialog({ preview, busy, error, onClose, onFinalize }: { preview: DutyPreferencePreview; busy: boolean; error: string; onClose: () => void; onFinalize: (allow: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null), titleId = useId()
  const [allowUnresolved, setAllowUnresolved] = useState(false)
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close() }, [])
  return <dialog ref={dialog} className="duty-pref-finalize-dialog" aria-labelledby={titleId} onCancel={event => { if (busy) event.preventDefault(); else onClose() }}>
    <header><div><p className="eyebrow">SON KONTROL</p><h2 id={titleId}>{preferenceMonthLabel(preview.month)} · Programa aktar</h2></div><button type="button" className="ghost-button" aria-label="Aktarım önizlemesini kapat" disabled={busy} onClick={onClose}>×</button></header>
    <p><strong>{preview.approvedCount} onaylı istek</strong> ve <strong>{preview.entryCount} tarih tercihi</strong> nöbet programına aktarılacak.</p>
    <p className="duty-pref-muted">Ek notlar da programa aktarılır. Elle girilen diğer istekler korunur. Bu işlem nöbet çizelgesi oluşturmaz; planlayıcıya onaylanan tercihleri ekler.</p>
    {preview.willCreateMonth ? <p className="duty-pref-notice">Bu ay nöbet programında henüz yok. Aktarım sırasında otomatik oluşturulacak.</p> : null}
    {preview.blockers.length ? <div className="duty-pref-error" role="alert"><strong>Aktarımdan önce düzeltilmesi gerekenler</strong><ul>{preview.blockers.map((item, index) => <li key={`${item.id}-${index}`}><strong>{item.account_name}:</strong> {item.message}</li>)}</ul></div> : null}
    {preview.unresolved.length ? <div className="duty-pref-warning"><strong>{preview.unresolvedCount} istek onaylanmamış</strong><p>Bu kişiler programa aktarılmayacak. İstersen onaylı isteklerle devam edebilirsin.</p><ul>{preview.unresolved.map(item => <li key={item.id}><span>{item.account_name}</span><PreferenceStatus request={item} /></li>)}</ul><label className="duty-pref-confirm"><input type="checkbox" checked={allowUnresolved} disabled={busy} onChange={event => setAllowUnresolved(event.target.checked)} /><span>Bu talepleri aktarmadan, yalnızca onaylıları uygula.</span></label></div> : null}
    {preview.approved.length ? <details className="duty-pref-approved-list"><summary>Aktarılacak kişileri göster</summary><ul>{preview.approved.map(item => <li key={item.id}>{item.account_name}<span>{item.wanted_dates.length} istenen · {item.avoided_dates.length} istenmeyen gün</span></li>)}</ul></details> : null}
    {error ? <p className="duty-pref-error" role="alert">{error}</p> : null}
    <footer><button type="button" className="ghost-button" disabled={busy} onClick={onClose}>Geri dön</button><button type="button" disabled={busy || preview.blockers.length > 0 || preview.unresolved.length > 0 && !allowUnresolved} onClick={() => onFinalize(allowUnresolved)}>{busy ? 'Aktarılıyor…' : 'Ayı kesinleştir ve programa aktar'}</button></footer>
  </dialog>
}

export default function DutyPreferencesPanel(props: Props) {
  return <DutyPreferencesContent key={`${props.actorId ?? 'native-admin'}:${props.mode ?? 'self'}`} {...props} />
}

function DutyPreferencesContent({ actorId, canManage = false, mode = 'self', selectedRequestId, onChanged, onBusyChange, onDirtyChange }: Props) {
  const titleId = useId()
  const [data, setData] = useState<DutyPreferenceList | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(selectedRequestId ?? null)
  const [view, setView] = useState<'detail' | 'list'>('detail')
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({})
  const [reviewDirty, setReviewDirty] = useState(false)
  const dirty = reviewDirty || Object.values(drafts).some(draft => !sameDraft(draft.value, draft.initial))
  const [busy, setBusy] = useRequestPanelGuard(dirty, onBusyChange, onDirtyChange)
  const [preview, setPreview] = useState<DutyPreferencePreview | null>(null), [previewError, setPreviewError] = useState('')
  const sequence = useRef({ value: 0 }), locked = useRef(false), activeMonth = useRef<string | null>(null)
  const changed = useRef(onChanged)
  useEffect(() => { changed.current = onChanged }, [onChanged])
  const load = useCallback(async (month: string | null = activeMonth.current, requestId: string | null = null) => {
    const current = ++sequence.current.value
    setLoading(true)
    try {
      const result = await listDutyPreferences(month, requestId)
      if (current !== sequence.current.value) return
      activeMonth.current = result.month; setData(result); setError('')
      if (requestId) { setSelectedId(requestId); setView('detail') }
    } catch (cause) {
      if (current !== sequence.current.value) return
      if (cause instanceof PersonalAccessError && ['42501', 'PGRST301', 'PGRST302'].includes(cause.code)) setData(null)
      setError(message(cause))
    } finally { if (current === sequence.current.value) setLoading(false) }
  }, [])
  useEffect(() => {
    const requests = sequence.current
    void load(null, selectedRequestId ?? null)
    return () => { requests.value++ }
  }, [load, selectedRequestId])
  useEffect(() => {
    const refresh = () => { if (!locked.current) void load() }
    window.addEventListener('focus', refresh)
    window.addEventListener('portal-duty-preferences-changed', refresh)
    return () => { window.removeEventListener('focus', refresh); window.removeEventListener('portal-duty-preferences-changed', refresh) }
  }, [load])
  const identity = data?.actorId ?? actorId
  const manager = mode === 'manage' && Boolean(data?.canManage ?? canManage)
  const month = data?.month ?? ''
  const own = data?.requests.find(item => item.account_id === identity)
  const draft = drafts[month]?.value
  const form = draft ?? preferenceDraft(own)
  const editing = !own || Boolean(draft)
  const staleDraft = Boolean(draft && draft.version !== (own?.version ?? null))
  const emptyForm = !form.wanted.length && !form.avoided.length && !form.note.trim()
  const requests = data?.requests ?? []
  const monthOptions = data ? manager ? data.months : data.nextMonths : []
  const selected = requests.find(item => item.id === selectedId) ?? requests[0]
  const applied = own?.status === 'approved' && own.applied_version === own.version
  const updateForm = (next: PreferenceDraft) => setDrafts(previous => ({ ...previous, [month]: { value: next, initial: previous[month]?.initial ?? preferenceDraft(own) } }))
  const discardDraft = () => setDrafts(previous => { const next = { ...previous }; delete next[month]; return next })
  const notifyChanged = () => { announceDutyPreferenceChange(); changed.current?.() }
  const acceptRequest = (request: DutyPreference) => setData(previous => previous && previous.month === request.month ? { ...previous, requests: [...previous.requests.filter(item => item.id !== request.id), request] } : previous)
  const run = async (operation: () => Promise<void>): Promise<boolean> => {
    if (locked.current) return false
    locked.current = true; setBusy(true); setError(''); setNotice('')
    try { await operation(); return true } catch (cause) {
      if (cause instanceof PersonalAccessError && ['42501', 'PGRST301', 'PGRST302'].includes(cause.code)) setData(null)
      setError(message(cause)); return false
    }
    finally { locked.current = false; setBusy(false) }
  }
  const submit = () => run(async () => {
    if (emptyForm) { setError('En az bir gün seç veya ek not yaz.'); return }
    acceptRequest(await submitDutyPreference(month, form))
    discardDraft()
    await load(month)
    setNotice('İsteğin gönderildi. Yönetici onayı bekleniyor.')
    notifyChanged()
  })
  const review = (request: DutyPreference, action: 'approve' | 'reject' | 'request_changes', note: string) => run(async () => {
    acceptRequest(await reviewDutyPreference(request, action, note))
    await load(month)
    setNotice(action === 'approve' ? 'İstek onaylandı. Ayı kesinleştirdiğinde programa aktarılacak.' : action === 'reject' ? 'İstek reddedildi ve kullanıcıya bildirildi.' : 'Düzenleme notu kullanıcıya gönderildi.')
    notifyChanged()
  })
  const openPreview = () => run(async () => { setPreviewError(''); setPreview(await previewDutyPreferenceMonth(month)) })
  const finalize = async (allow: boolean) => {
    if (!preview || locked.current) return
    locked.current = true; setBusy(true); setPreviewError('')
    try {
      const result = await finalizeDutyPreferenceMonth(preview, allow)
      setPreview(null)
      await load(month)
      setNotice(`${preferenceMonthLabel(result.month)} için ${result.appliedCount} onaylı istek nöbet programının İzin ve istekler bölümüne aktarıldı.${result.skippedCount ? ` ${result.skippedCount} onaysız istek aktarılmadı.` : ''}`)
      notifyChanged()
    } catch (cause) {
      if (cause instanceof PersonalAccessError && ['42501', 'PGRST301', 'PGRST302'].includes(cause.code)) {
        setPreview(null); setData(null); setError(message(cause))
      } else setPreviewError(`${message(cause)} Gerekirse geri dönüp son kontrolü yeniden aç.`)
    }
    finally { locked.current = false; setBusy(false) }
  }
  const leaveReview = () => !reviewDirty || window.confirm('Gönderilmemiş yönetici notu var. Notu silip devam etmek istiyor musun?')
  const selectMonth = (next: string) => {
    if (locked.current || !leaveReview()) return
    activeMonth.current = next; setData(null); setNotice(''); setError(''); setSelectedId(null); setPreview(null)
    void load(next)
  }
  return <section className="card duty-pref-panel" aria-labelledby={titleId}>
    <div className="duty-pref-heading"><div><p className="eyebrow">AYLIK TERCİHLER</p><h2 id={titleId}>Nöbet istekleri</h2><p>{manager ? 'Ayı seç, istekleri incele ve onaylananları nöbet programına aktar.' : 'Önümüzdeki üç ay için nöbet istediğin ve istemediğin günleri belirt.'}</p></div><button type="button" className="ghost-button" disabled={busy || loading} onClick={() => void load()}>Yenile</button></div>
    {error ? <p className="duty-pref-error" role="alert">{error}</p> : null}
    {notice ? <p className="duty-pref-notice" role="status">{notice}</p> : null}
    {data ? <div className="duty-pref-toolbar"><label>İstek ayı<select aria-label="İstek ayı" value={month} disabled={busy || loading} onChange={event => selectMonth(event.target.value)}>{[...new Set([...monthOptions, month])].sort().map(item => <option value={item} key={item}>{preferenceMonthLabel(item)}{!manager && !data.nextMonths.includes(item) ? ' · Geçmiş kayıt' : ''}</option>)}</select></label>{manager ? <div className="duty-pref-view-toggle" aria-label="Yönetici görünümü"><button type="button" disabled={busy} className={view === 'detail' ? 'active' : 'ghost-button'} aria-pressed={view === 'detail'} onClick={() => setView('detail')}>Kişi detayları</button><button type="button" disabled={busy} className={view === 'list' ? 'active' : 'ghost-button'} aria-pressed={view === 'list'} onClick={() => { if (leaveReview()) setView('list') }}>Tümünü listele</button></div> : null}</div> : null}
    {loading && !data ? <p role="status" className="duty-pref-empty">İstekler yükleniyor…</p> : null}
    {data && !manager ? <div className="duty-pref-self">
      {own ? <div className="duty-pref-own-status"><div><PreferenceStatus request={own} /><small>Son güncelleme: {dateTime(own.updated_at)}</small></div>{data.canSubmit && !editing ? <button type="button" className="secondary" disabled={busy} onClick={() => updateForm(preferenceDraft(own))}>İsteği düzenle</button> : null}</div> : null}
      {own?.review_note ? <div className={`duty-pref-note review ${own.status}`}><strong>Yönetici notu</strong><p>{own.review_note}</p></div> : null}
      {applied ? <p className="duty-pref-applied">✓ Onaylı tercihlerin nöbet programına aktarıldı.</p> : own?.status === 'approved' ? <p className="duty-pref-muted">Onaylandı. Ay kesinleştirildiğinde nöbet programına aktarılacak.</p> : null}
      {editing && own ? <p className="duty-pref-warning">Değişikliği gönderdiğinde istek yeniden onaya döner. Daha önce programa aktarılmış bu isteğe ait tercihler hemen kaldırılır.</p> : null}
      {!data.canSubmit ? <p className="duty-pref-muted">Bu ayın kayıtları görüntülenebilir. Yeni gönderim ve düzenleme yalnız önümüzdeki üç ay için açıktır.</p> : null}
      {staleDraft ? <div className="duty-pref-warning"><p>Bu istek başka bir pencerede güncellendi. Taslağın korundu; göndermeden önce güncel isteği aç.</p><button type="button" className="ghost-button" onClick={discardDraft}>Güncel isteği aç</button></div> : null}
      <div className="duty-pref-calendars"><PreferenceCalendar month={month} title="Nöbet istediğiniz günler" kind="wanted" dates={form.wanted} opposite={form.avoided} disabled={busy || !editing || !data.canSubmit} onToggle={date => updateForm(togglePreferenceDate(form, 'wanted', date))} /><PreferenceCalendar month={month} title="Nöbet istemediğiniz günler" kind="avoided" dates={form.avoided} opposite={form.wanted} disabled={busy || !editing || !data.canSubmit} onToggle={date => updateForm(togglePreferenceDate(form, 'avoided', date))} /></div>
      {editing && data.canSubmit ? <><p className="duty-pref-muted">Aynı gün iki takvimde seçilemez. Diğer takvimden seçersen tercih o takvime taşınır. İşaretlemediğin günler için özel tercih bildirilmez.</p><label className="duty-pref-user-note">Ek isteğin veya açıklaman <span>(isteğe bağlı)</span><textarea value={form.note} maxLength={2000} disabled={busy} placeholder="Nöbet planlamasında dikkate alınmasını istediğin ek bilgileri yazabilirsin." onChange={event => updateForm({ ...form, note: event.target.value })} /></label><div className="duty-pref-submit"><p>{emptyForm ? 'Göndermek için en az bir gün seç veya ek not yaz.' : 'Gönderilen tarihler bir tercihtir; kesin nöbet günlerin yayımlanan listede belli olur.'}</p><div>{own ? <button type="button" className="ghost-button" disabled={busy} onClick={discardDraft}>Düzenlemekten vazgeç</button> : null}<button type="button" disabled={busy || loading || staleDraft || emptyForm} onClick={() => void submit()}>{busy ? 'Gönderiliyor…' : own ? 'Değişiklikleri onaya gönder' : 'Gönder'}</button></div></div></> : own?.note ? <div className="duty-pref-note"><strong>Ek notun</strong><p>{own.note}</p></div> : null}
    </div> : null}
    {data && manager ? <div className="duty-pref-management">
      <div className="duty-pref-manager-summary"><p><strong>{requests.length}</strong> istek · <strong>{requests.filter(item => item.status === 'approved').length}</strong> onaylandı · <strong>{requests.filter(item => ['pending', 'changes_requested'].includes(item.status)).length}</strong> işlem bekliyor</p><button type="button" disabled={busy || loading || !requests.length} onClick={() => void openPreview()}>Son kontrol ve programa aktar</button></div>
      {data.finalization ? <p className={`duty-pref-finalization ${data.finalization.stale ? 'stale' : ''}`}>{data.finalization.stale ? 'Son aktarımdan sonra istekler değişti. Güncel onayları yeniden programa aktar.' : 'Bu ayın onaylı istekleri programa aktarıldı.'}<span>Son aktarım: {dateTime(data.finalization.finalized_at)}</span></p> : null}
      {!requests.length ? <p className="duty-pref-empty">Bu ay için henüz nöbet isteği gönderilmedi.</p> : view === 'list' ? <div className="duty-pref-overview" aria-label="Tüm kullanıcıların istekleri">{requests.map(request => <article key={request.id}><header><button type="button" className="duty-pref-person-link" disabled={busy} onClick={() => { setSelectedId(request.id); setView('detail') }}>{request.account_name} <span aria-hidden="true">→</span></button><PreferenceStatus request={request} /></header><div className="duty-pref-overview-dates"><div><h4>İstediği günler</h4><DateChips dates={request.wanted_dates} kind="wanted" /></div><div><h4>İstemediği günler</h4><DateChips dates={request.avoided_dates} kind="avoided" /></div></div><RequestNotes request={request} /><small>Son güncelleme: {dateTime(request.updated_at)}</small></article>)}</div> : <div className="duty-pref-detail-layout"><nav className="duty-pref-people" aria-label="İstekte bulunan kişiler">{requests.map(request => <button type="button" disabled={busy} className={selected?.id === request.id ? 'selected' : ''} aria-pressed={selected?.id === request.id} key={request.id} onClick={() => { if (selected?.id === request.id || leaveReview()) setSelectedId(request.id) }}><strong>{request.account_name}</strong><PreferenceStatus request={request} /><small>{request.wanted_dates.length} istenen · {request.avoided_dates.length} istenmeyen gün</small></button>)}</nav>{selected ? <article className="duty-pref-detail" id={`duty-preference-${selected.id}`}><header><div><h3>{selected.account_name}</h3><p>{preferenceMonthLabel(selected.month)}</p></div><PreferenceStatus request={selected} /></header><div className="duty-pref-calendars"><PreferenceCalendar month={selected.month} title="Nöbet istediği günler" kind="wanted" dates={selected.wanted_dates} /><PreferenceCalendar month={selected.month} title="Nöbet istemediği günler" kind="avoided" dates={selected.avoided_dates} /></div><RequestNotes request={selected} /><p className="duty-pref-muted">Son güncelleme: {dateTime(selected.updated_at)}{selected.applied_version === selected.version && selected.status === 'approved' ? ' · Programa aktarıldı' : ''}</p><ReviewActions key={selected.id} request={selected} busy={busy || loading} onReview={review} onDirtyChange={setReviewDirty} /></article> : null}</div>}
    </div> : null}
    {preview ? <FinalizeDialog preview={preview} busy={busy} error={previewError} onClose={() => setPreview(null)} onFinalize={allow => void finalize(allow)} /> : null}
  </section>
}
