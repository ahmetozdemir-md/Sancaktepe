import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { filterLibrary, newLibraryEntry, type LibraryEntry } from './model'
import { libraryIsLocal, listLibraryEntries, saveLibraryEntry, uploadLibraryAsset } from './repository'
import { cancelLibraryRevision, listLibraryRevisions, proposeLibraryRevision, reviewLibraryRevision, type LibraryRevision } from './revisions'
import LibraryReviewQueue from './LibraryReviewQueue'
import LibraryContent from './LibraryContent'
import LibraryDirectory from './LibraryDirectory'
import './library.css'

const LibraryEditor = lazy(() => import('./LibraryEditor'))
const formatDate = (value: string) => value ? new Date(value).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' }) : ''
const FAVORITES_KEY = 'klinik-atlas-library-favorites-v1'
interface Props {
  admin?: boolean; access?: 'reader' | 'editor' | 'admin'; active?: boolean
  onBusyChange?: (busy: boolean) => void; openRevisionId?: string
  onDirtyChange?: (dirty: boolean) => void
  /** Retained temporarily for old caller compatibility; no shared contributor login is rendered. */
  contributorIdentity?: unknown
}
const notifyRequests = () => window.dispatchEvent(new Event('portal-requests-changed'))

export default function LibraryPanel({ admin: legacyAdmin = false, access, active = true, onBusyChange, onDirtyChange, openRevisionId }: Props) {
  const level = access ?? (legacyAdmin ? 'admin' : 'reader')
  const admin = level === 'admin', canEdit = level !== 'reader'
  const [entries, setEntries] = useState<LibraryEntry[]>([])
  const [revisions, setRevisions] = useState<LibraryRevision[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [status, setStatus] = useState('all')
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const [favorites, setFavorites] = useState<Set<string>>(() => {
    try { const saved = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? '[]'); return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []) } catch { return new Set() }
  })
  const [selected, setSelected] = useState<string | null>(null)
  const [selectedSection, setSelectedSection] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<LibraryEntry | null>(null)
  const [editingRevision, setEditingRevision] = useState<LibraryRevision | null>(null)
  const [reviewNote, setReviewNote] = useState('')
  const [busy, setBusy] = useState(false)
  const reviewQueueDirty = useRef(false)
  const onReviewQueueDirtyChange = useCallback((dirty: boolean) => { reviewQueueDirty.current = dirty; onDirtyChange?.(dirty) }, [onDirtyChange])
  const operationLock = useRef(false), requestNumber = useRef(0), lastOpened = useRef<string | null>(null)
  const detailHeading = useRef<HTMLHeadingElement>(null)
  const refresh = useCallback(async () => {
    const request = ++requestNumber.current
    setLoading(true); setError('')
    try {
      const [result, reviews] = await Promise.all([listLibraryEntries(admin), canEdit && !libraryIsLocal ? listLibraryRevisions() : Promise.resolve([])])
      if (request !== requestNumber.current) return
      setEntries(result); setRevisions(reviews); setLoaded(true)
    } catch (failure) { if (request === requestNumber.current) setError(failure instanceof Error ? failure.message : 'Rehberler yüklenemedi. Yeniden dene.') }
    finally { if (request === requestNumber.current) setLoading(false) }
  }, [admin, canEdit])
  useEffect(() => {
    if (!active) return
    const requestCounter = requestNumber
    void refresh()
    const focus = () => { if (!operationLock.current) void refresh() }
    window.addEventListener('focus', focus)
    return () => { requestCounter.current++; window.removeEventListener('focus', focus) }
  }, [active, refresh])
  useEffect(() => {
    if (selected) detailHeading.current?.focus()
    else if (lastOpened.current) document.getElementById(`library-open-${lastOpened.current}`)?.focus()
  }, [selected, selectedSection])
  useEffect(() => { if (openRevisionId) { setSelected(null); setSelectedSection(null) } }, [openRevisionId])
  useEffect(() => { if (!editing) onDirtyChange?.(false) }, [editing, onDirtyChange])
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])
  const favorite = (id: string) => setFavorites(previous => {
    const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id)
    try { localStorage.setItem(FAVORITES_KEY, JSON.stringify([...next])) } catch { /* Device-only preference. */ }
    return next
  })
  const withBusy = async (action: () => Promise<void>) => {
    if (operationLock.current) return
    operationLock.current = true; setBusy(true); onBusyChange?.(true); setError(''); setNotice('')
    try { await action() } finally { operationLock.current = false; setBusy(false); onBusyChange?.(false) }
  }
  const save = async (entry: LibraryEntry, files: Map<string, File>) => withBusy(async () => {
    const blocks = []
    for (const block of entry.blocks) {
      const file = files.get(block.id)
      if ((block.type === 'image' || block.type === 'pdf') && file) blocks.push({ ...block, path: await uploadLibraryAsset(entry.id, file) })
      else blocks.push(block)
    }
    const proposed = { ...entry, blocks }
    if (editingRevision && admin) {
      await reviewLibraryRevision(editingRevision.id, 'approve', proposed, reviewNote)
      setNotice('Düzenleme onaylandı ve yayınlandı.')
    } else if (admin) {
      const saved = await saveLibraryEntry(proposed)
      setNotice(saved.published ? 'Rehber yayınlandı.' : 'Taslak kaydedildi.')
    } else {
      if (libraryIsLocal) throw new Error('Rehber isteği göndermek için çevrimiçi kişisel giriş gerekli.')
      await proposeLibraryRevision(proposed, entry.updatedAt ? 'update' : 'create')
      setNotice('İsteğin onaya gönderildi. Mevcut yayın onay verilene kadar değişmez.')
    }
    setEditing(null); setEditingRevision(null); setSelected(null); notifyRequests(); await refresh()
  })
  const review = async (id: string, decision: 'approve' | 'reject', note: string) => {
    try { await withBusy(async () => {
      await reviewLibraryRevision(id, decision, undefined, note)
      setNotice(decision === 'approve' ? 'İstek onaylandı ve uygulandı.' : 'İstek reddedildi. Yayındaki içerik değişmedi.')
      notifyRequests(); await refresh()
    }) } catch (failure) { setError(failure instanceof Error ? failure.message : 'İşlem tamamlanamadı.') }
  }
  const cancel = async (id: string) => {
    try { await withBusy(async () => { await cancelLibraryRevision(id); setNotice('İsteğin iptal edildi.'); notifyRequests(); await refresh() }) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'İstek iptal edilemedi.') }
  }
  const archive = async (entry: LibraryEntry, restore = false) => {
    if (!restore && !window.confirm(admin ? `“${entry.title}” kullanıcı görünümünden kaldırılsın mı?` : `“${entry.title}” için kaldırma isteği gönderilsin mi? Onaya kadar yayında kalacak.`)) return
    try { await withBusy(async () => {
      if (admin) {
        await saveLibraryEntry({ ...entry, published: false, archivedAt: restore ? null : new Date().toISOString() })
        setNotice(restore ? 'Rehber taslağa geri alındı.' : 'Rehber arşivlendi.')
      } else {
        await proposeLibraryRevision(entry, 'archive'); setNotice('Kaldırma isteğin onaya gönderildi.')
      }
      notifyRequests(); await refresh(); setSelected(null)
    }) } catch (failure) { setError(failure instanceof Error ? failure.message : 'İşlem tamamlanamadı.') }
  }
  const confirmLeaveReviewQueue = () => !reviewQueueDirty.current || window.confirm('Kaydedilmemiş inceleme notu var. Not silinerek devam edilsin mi?')
  const startEdit = (entry: LibraryEntry) => { if (!confirmLeaveReviewQueue()) return; setEditingRevision(null); setEditing(entry); setNotice('') }
  const visible = filterLibrary(entries, { query: '', category: 'all', favorites, onlyFavorites, admin, status })
  const current = entries.find(entry => entry.id === selected && (admin || (entry.published && !entry.archivedAt)))
  if (editing) return <Suspense fallback={<section className="card" role="status">Rehber editörü açılıyor…</section>}><LibraryEditor key={editingRevision?.id ?? editing.id} initial={editing} onClose={() => { setEditing(null); setEditingRevision(null) }} onSave={save} busy={busy} contributionMode={!admin} reviewMode={!!editingRevision} reviewNote={reviewNote} onReviewNoteChange={setReviewNote} onDirtyChange={onDirtyChange} /></Suspense>
  if (current) return <section className="card library-detail">
    <div className="library-detail-toolbar"><button type="button" className="ghost-button" onClick={() => { if (selectedSection) setExpanded(previous => new Set(previous).add(current.id)); setSelected(null); setSelectedSection(null) }}>← {selectedSection ? `${current.title} alt konularına dön` : 'Tüm başlıklar'}</button><div>{canEdit && !current.archivedAt ? <button type="button" className="secondary" onClick={() => startEdit(current)}>Düzenle</button> : null}<button type="button" className="ghost-button" aria-pressed={favorites.has(current.id)} onClick={() => favorite(current.id)}>{favorites.has(current.id) ? '★ Yıldızlı' : '☆ Yıldızla'}</button></div></div>
    <div className="library-detail-head"><h2 ref={detailHeading} tabIndex={-1}>{current.title}</h2>{current.summary ? <p>{current.summary}</p> : null}<small>Son güncelleme: {formatDate(current.updatedAt)}</small></div><LibraryContent entry={current} sectionId={selectedSection} />
  </section>
  return <div className="library-workspace">
    {notice ? <p className="notice success" role="status">{notice}</p> : null}{error ? <p className="notice warning" role="alert">{error}</p> : null}
    {canEdit && !libraryIsLocal ? <LibraryReviewQueue revisions={revisions} canReview={admin} busy={busy} openRevisionId={openRevisionId} onReview={review} onCancel={cancel} onEdit={(revision, note) => { setEditingRevision(revision); setReviewNote(note); setEditing(revision.proposed) }} onDirtyChange={onReviewQueueDirtyChange} /> : null}
    <section className="card library-directory" aria-labelledby="library-directory-title">
      <header className="library-section-heading"><div><p className="eyebrow">KLİNİK BAŞVURU</p><h2 id="library-directory-title">Rehberler</h2><p>{admin ? 'Rehberleri düzenle, gönderilen değişiklikleri incele ve yayınla.' : canEdit ? 'Rehber ekle veya düzenle; değişikliklerini yönetici onayına gönder.' : 'İhtiyacın olan bilgiye başlıktan veya alt konudan ulaş.'}</p></div>{canEdit ? <button type="button" onClick={() => startEdit(newLibraryEntry())}>+ Yeni Rehber</button> : null}</header>
      {libraryIsLocal ? <p className="hint-text library-local-note">Yerel önizleme · İçerikler ve dosyalar yalnız bu cihazda saklanır.</p> : null}
      <div className="library-filter-row"><div className="library-view-filters" role="group" aria-label="Rehber görünümü"><button type="button" aria-pressed={!onlyFavorites} className={!onlyFavorites ? 'active' : ''} onClick={() => setOnlyFavorites(false)}>Tüm rehberler</button><button type="button" aria-pressed={onlyFavorites} className={onlyFavorites ? 'active' : ''} onClick={() => setOnlyFavorites(true)}>☆ Yıldızlılar</button></div><div className="library-filter-tools">{admin ? <select aria-label="Yayın durumu" value={status} onChange={event => setStatus(event.target.value)}><option value="all">Aktif rehberler</option><option value="published">Yayında</option><option value="draft">Taslaklar</option><option value="archived">Arşiv</option></select> : null}<button type="button" className="ghost-button" disabled={loading || busy} onClick={() => void refresh()}>Yenile</button></div></div>
      {loading && !loaded ? <div className="library-empty" role="status">Rehberler yükleniyor…</div> : loaded && !visible.length ? <div className="library-empty"><h3>{entries.length ? 'Bu görünümde rehber yok' : 'Henüz rehber eklenmedi'}</h3><p>{onlyFavorites ? 'Bir rehberi yıldızlayarak buraya ekleyebilirsin.' : 'Yayınlanan rehberler burada görünecek.'}</p></div> : null}
      {visible.length ? <LibraryDirectory entries={visible} admin={canEdit} proposalMode={!admin} busy={busy} favorites={favorites} expanded={expanded}
        onExpand={id => setExpanded(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next })}
        onFavorite={favorite} onEdit={startEdit} onArchive={(entry, restore) => void archive(entry, restore)}
        onOpen={(entry, sectionId) => { if (!confirmLeaveReviewQueue()) return; lastOpened.current = entry.id; setSelectedSection(sectionId ?? null); setSelected(entry.id) }} /> : null}
    </section>
  </div>
}
