import { libraryExternalUrl, externalLinkHost, librarySections, type LibraryEntry } from './model'

interface Props {
  entries: LibraryEntry[]
  admin: boolean
  proposalMode?: boolean
  busy: boolean
  favorites: Set<string>
  expanded: Set<string>
  onExpand: (id: string) => void
  onFavorite: (id: string) => void
  onOpen: (entry: LibraryEntry, sectionId?: string) => void
  onEdit: (entry: LibraryEntry) => void
  onArchive: (entry: LibraryEntry, restore?: boolean) => void
}

export default function LibraryDirectory({ entries, admin, proposalMode = false, busy, favorites, expanded, onExpand, onFavorite, onOpen, onEdit, onArchive }: Props) {
  return <div className="library-index">{entries.map((entry) => {
    const link = libraryExternalUrl(entry)
    const topics = entry.entryType === 'link' ? [] : librarySections(entry.blocks).filter((section) => section.id)
    const open = expanded.has(entry.id)
    const pending = entry.reviewStatus === 'pending'
    const rowContent = <>
          <span className="library-index-symbol" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 3h11l3 3v15H5zM9 8h6M9 12h6" />{topics.length ? <path d="M9 16h6" /> : null}</svg></span>
          <span className="library-index-copy"><span className="library-index-title">{entry.title}{entry.entryType === 'link' ? <span className="library-pinned">Bağlantı</span> : null}{entry.pinned ? <span className="library-pinned">Sabit</span> : null}</span>{entry.summary ? <span className="library-index-summary">{entry.summary}</span> : null}{link ? <span className="library-index-link-host">{externalLinkHost(link)} · Yeni sekmede açılır</span> : null}</span>
          <span className="library-index-arrow" aria-hidden="true">{link ? '↗' : topics.length ? open ? '−' : '+' : '→'}</span>
    </>
    return <article key={entry.id} className={`library-index-item${entry.pinned ? ' is-pinned' : ''}`}>
      <div className="library-index-row">
        {link && !admin ? <a id={`library-open-${entry.id}`} className="library-index-open" href={link} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{rowContent}</a> : <button id={`library-open-${entry.id}`} type="button" className="library-index-open" aria-expanded={topics.length ? open : undefined} aria-controls={topics.length ? `library-topics-${entry.id}` : undefined} onClick={() => topics.length ? onExpand(entry.id) : onOpen(entry)}>{rowContent}</button>}
        <button type="button" className="library-star" aria-label={`${entry.title}: ${favorites.has(entry.id) ? 'yıldızı kaldır' : 'yıldızla'}`} aria-pressed={favorites.has(entry.id)} onClick={() => onFavorite(entry.id)}>{favorites.has(entry.id) ? '★' : '☆'}</button>
        {admin ? <div className="library-index-admin"><span className={`library-status ${entry.archivedAt ? 'archived' : entry.published ? 'published' : pending ? 'pending' : 'draft'}`}>{entry.archivedAt ? entry.reviewStatus === 'rejected' ? 'Reddedildi' : 'Arşiv' : entry.published ? 'Yayında' : pending ? 'Onay bekliyor' : 'Taslak'}</span>{entry.archivedAt ? <button type="button" className="library-small-button" disabled={busy} onClick={() => onArchive(entry, true)}>Geri al</button> : <><button type="button" className="library-small-button" disabled={busy} aria-label={`${entry.title}: düzenle`} onClick={() => onEdit(entry)}>{pending ? 'İncele / düzenle' : 'Düzenle'}</button><button type="button" className="library-small-button" disabled={busy} aria-label={`${entry.title}: ${pending ? 'reddet' : 'arşivle'}`} onClick={() => onArchive(entry)}>{proposalMode ? 'Kaldırma isteği' : pending ? 'Reddet' : 'Arşivle'}</button></>}</div> : null}
      </div>
      {topics.length ? <div id={`library-topics-${entry.id}`} className="library-index-topics" hidden={!open}><button type="button" className="library-topic-overview" onClick={() => onOpen(entry)}>Rehberin tamamını aç <span aria-hidden="true">↗</span></button><ul>{topics.map((topic) => <li key={topic.id}><button type="button" onClick={() => onOpen(entry, topic.id!)}><span>{topic.title}</span><span aria-hidden="true">→</span></button></li>)}</ul></div> : null}
    </article>
  })}</div>
}
