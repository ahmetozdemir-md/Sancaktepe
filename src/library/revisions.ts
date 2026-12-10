import { portalRpc } from '../access/client'
import { libraryRow, parseLibraryRow, type LibraryEntry } from './model'

export interface LibraryRevision {
  id: string; entryId: string; action: 'create' | 'update' | 'archive'
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  before: LibraryEntry | null; proposed: LibraryEntry
  authorId: string; authorName: string; createdAt: string
  reviewedAt: string; reviewerName: string; note: string
}
function parseRevision(row: Record<string, unknown>): LibraryRevision {
  const str = (key: string) => typeof row[key] === 'string' ? row[key] as string : ''
  return { id: str('id'), entryId: str('entry_id'), action: row.action as LibraryRevision['action'], status: row.status as LibraryRevision['status'],
    before: row.before_entry && typeof row.before_entry === 'object' ? parseLibraryRow(row.before_entry as Record<string, unknown>) : null,
    proposed: parseLibraryRow(row.proposed_entry as Record<string, unknown>), authorId: str('author_id'), authorName: str('author_name'),
    createdAt: str('created_at'), reviewedAt: str('reviewed_at'), reviewerName: str('reviewer_name'), note: str('review_note') }
}
export async function listLibraryRevisions(): Promise<LibraryRevision[]> {
  const rows = await portalRpc<Record<string, unknown>[]>('portal_library_revisions_list', {})
  return rows.map(parseRevision)
}
export async function proposeLibraryRevision(entry: LibraryEntry, action: LibraryRevision['action']): Promise<LibraryRevision> {
  return parseRevision(await portalRpc('portal_library_propose', { p_entry: libraryRow(entry), p_expected: entry.updatedAt || null, p_action: action }))
}
export async function reviewLibraryRevision(id: string, decision: 'approve' | 'reject', entry?: LibraryEntry, note = ''): Promise<void> {
  await portalRpc('portal_library_review', { p_id: id, p_decision: decision, p_entry: entry ? libraryRow(entry) : null, p_note: note })
}
export async function cancelLibraryRevision(id: string): Promise<void> {
  await portalRpc('portal_library_cancel', { p_id: id })
}

/** Small pending summaries for the global notification poll. */
export type LibraryRevisionNotification = Pick<LibraryRevision, 'id' | 'action' | 'status' | 'authorName'> & { proposed: Pick<LibraryEntry, 'title'> }
export async function listLibraryRevisionNotifications(): Promise<LibraryRevisionNotification[]> {
  return portalRpc<LibraryRevisionNotification[]>('portal_library_revision_notifications')
}
