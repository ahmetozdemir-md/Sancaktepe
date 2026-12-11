import { useEffect, useRef, useState } from 'react'
import { librarySections, type LibraryEntry } from './model'
import { libraryRevisionChanges } from './revisionDiff'
import type { LibraryRevision } from './revisions'
import LibraryContent from './LibraryContent'

const statuses = { pending: 'Beklemede', approved: 'Onaylandı', rejected: 'Reddedildi', cancelled: 'İptal edildi' }
const actions = { create: 'Yeni rehber', update: 'Düzenleme', archive: 'Kaldırma isteği' }
function sectionEntry(entry: LibraryEntry, id: string | null): LibraryEntry {
  const section = librarySections(entry.blocks).find(value => value.id === id)
  return { ...entry, sourceLabel: '', sourceUrl: '', blocks: section?.blocks ?? [] }
}
interface Props { revisions: LibraryRevision[]; canReview: boolean; busy: boolean; openRevisionId?: string; onReview: (id: string, decision: 'approve' | 'reject', note: string) => Promise<void>; onEdit: (revision: LibraryRevision, note: string) => void; onCancel: (id: string) => Promise<void>; onDirtyChange?: (dirty: boolean) => void }
export default function LibraryReviewQueue({ revisions, canReview, busy, openRevisionId, onReview, onEdit, onCancel, onDirtyChange }: Props) {
  const [selected, setSelected] = useState<string | null>(openRevisionId ?? null)
  const [note, setNote] = useState('')
  const [history, setHistory] = useState(false)
  const detail = useRef<HTMLDivElement>(null)
  useEffect(() => { if (openRevisionId) { setSelected(openRevisionId); setHistory(true) } }, [openRevisionId])
  useEffect(() => { setNote(''); if (selected) detail.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [selected])
  const pending = revisions.filter(r => r.status === 'pending')
  const visible = history ? revisions : pending
  const current = revisions.find(r => r.id === selected)
  const dirty = canReview && current?.status === 'pending' && note !== ''
  useEffect(() => { onDirtyChange?.(dirty); return () => onDirtyChange?.(false) }, [dirty, onDirtyChange])
  const selectRevision = (id: string) => {
    if (dirty && !window.confirm('Kaydedilmemiş inceleme notu var. Not silinerek devam edilsin mi?')) return
    setSelected(selected === id ? null : id); setNote('')
  }
  return <section className="library-review-queue" aria-labelledby="guide-review-title">
    <div className="library-review-heading"><div><p className="eyebrow">{canReview ? 'YAYIN KONTROLÜ' : 'GÖNDERİLERİM'}</p><h3 id="guide-review-title">{canReview ? 'Onay bekleyenler' : 'Rehber isteklerim'} <span>{pending.length}</span></h3><p>{canReview ? 'Eklenen ve değiştirilen bölümleri karşılaştır, ardından yayınla.' : 'Değişikliklerin yönetici onayından sonra görünür. Mevcut yayın korunur.'}</p></div><button type="button" className="ghost-button" aria-pressed={history} onClick={() => setHistory(value => !value)}>{history ? 'Yalnız bekleyenler' : 'Geçmişi göster'}</button></div>
    {!visible.length ? <p className="hint-text">{history ? 'Henüz rehber isteği yok.' : 'Onay bekleyen istek yok.'}</p> : <ul className="library-review-list">{visible.map(r => <li key={r.id}><button type="button" className={selected === r.id ? 'active' : ''} onClick={() => selectRevision(r.id)}><span><strong>{r.proposed.title}</strong><small>{actions[r.action]} · {r.authorName} · {new Date(r.createdAt).toLocaleString('tr-TR')}</small></span><span className={`library-status ${r.status}`}>{statuses[r.status]}</span></button></li>)}</ul>}
    {current ? <div ref={detail} className="library-revision-detail" id={`library-revision-${current.id}`}>
      <h4>{current.proposed.title} · {actions[current.action]}</h4>
      <p>{current.authorName} tarafından gönderildi. {current.status === 'pending' ? 'Henüz yayına uygulanmadı.' : `${statuses[current.status]}${current.reviewerName ? ` · ${current.reviewerName}` : ''}`}</p>
      {current.note ? <p className="library-review-note">İnceleme notu: {current.note}</p> : null}
      {current.action === 'archive' ? <p className="notice warning">Onaylandığında bu rehber kullanıcı görünümünden kaldırılacak; arşivden geri alınabilecek.</p> : libraryRevisionChanges(current.before, current.proposed).map(change => <details key={change.id} className="library-revision-change" open={change.sectionId === undefined}><summary>{change.label}{change.sectionId !== undefined ? ' · değişen bölümü göster' : ''}</summary><div className="library-revision-columns"><div><h5>Önceki{change.sectionId !== undefined && current.before ? ` · ${librarySections(current.before.blocks).find(section => section.id === change.sectionId)?.title || 'Genel içerik'}` : ''}</h5>{change.sectionId !== undefined ? current.before && sectionEntry(current.before, change.sectionId).blocks.length ? <LibraryContent entry={sectionEntry(current.before, change.sectionId)} /> : <p>Bu bölüm yoktu.</p> : <p>{change.before || '—'}</p>}</div><div><h5>Önerilen{change.sectionId !== undefined ? ` · ${librarySections(current.proposed.blocks).find(section => section.id === change.sectionId)?.title || 'Genel içerik'}` : ''}</h5>{change.sectionId !== undefined ? sectionEntry(current.proposed, change.sectionId).blocks.length ? <LibraryContent entry={sectionEntry(current.proposed, change.sectionId)} /> : <p>Bu bölüm kaldırılıyor.</p> : <p>{change.after || '—'}</p>}</div></div></details>)}
      {current.status === 'pending' ? canReview ? <div className="library-review-controls"><label>İnceleme notu <span className="library-optional">İsteğe bağlı</span><textarea maxLength={1000} rows={2} value={note} onChange={event => setNote(event.target.value)} /></label><div><button type="button" disabled={busy} onClick={() => void onReview(current.id, 'approve', note)}>Onayla{current.action === 'archive' ? ' ve kaldır' : ' ve yayınla'}</button>{current.action !== 'archive' ? <button type="button" className="secondary" disabled={busy} onClick={() => onEdit(current, note)}>Düzenleyerek onayla</button> : null}<button type="button" className="ghost-button" disabled={busy} onClick={() => void onReview(current.id, 'reject', note)}>Reddet</button></div></div> : <button type="button" className="ghost-button" disabled={busy} onClick={() => { if (window.confirm('Bekleyen rehber isteğin iptal edilsin mi?')) void onCancel(current.id) }}>İsteğimi iptal et</button> : null}
    </div> : null}
  </section>
}
