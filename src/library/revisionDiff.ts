import { librarySections, type LibraryEntry } from './model.ts'

export interface RevisionChange { id: string; label: string; before: string; after: string; sectionId?: string | null }
/** Compare stable sections and include formatting/ordering changes, not only plain text. */
export function libraryRevisionChanges(before: LibraryEntry | null, after: LibraryEntry): RevisionChange[] {
  const changes: RevisionChange[] = []
  for (const [key, label] of [['title', 'Rehber başlığı'], ['summary', 'Kısa açıklama'], ['entryType', 'Rehber türü'], ['externalUrl', 'Bağlantı'], ['sourceLabel', 'Kaynak adı'], ['sourceUrl', 'Kaynak bağlantısı'], ['pinned', 'Üstte sabitle']] as const) {
    const previous = before?.[key] ?? '', next = after[key] ?? ''
    const display = (value: string | boolean) => value === '' ? '' : key === 'entryType' ? value === 'link' ? 'Bağlantı' : 'İçerik' : key === 'pinned' ? value ? 'Evet' : 'Hayır' : String(value)
    if (previous !== next) changes.push({ id: key, label, before: display(previous), after: display(next) })
  }
  const previous = new Map(librarySections(before?.blocks ?? []).map(section => [section.id ?? 'general', section]))
  const next = new Map(librarySections(after.blocks).map(section => [section.id ?? 'general', section]))
  for (const id of new Set([...previous.keys(), ...next.keys()])) {
    const oldSection = previous.get(id), newSection = next.get(id)
    if (JSON.stringify(oldSection) === JSON.stringify(newSection)) continue
    if (!oldSection?.blocks.length && !newSection?.blocks.length && !oldSection?.id && !newSection?.id) continue
    changes.push({ id: `section:${id}`, sectionId: id === 'general' ? null : id, label: newSection?.title || oldSection?.title || 'Genel içerik', before: oldSection ? 'Önceki içerik' : 'Yeni alt konu', after: newSection ? 'Önerilen içerik' : 'Alt konu kaldırılıyor' })
  }
  const oldOrder = librarySections(before?.blocks ?? []).map(section => section.id)
  const newOrder = librarySections(after.blocks).map(section => section.id)
  if (before && oldOrder.length === newOrder.length && JSON.stringify([...oldOrder].sort()) === JSON.stringify([...newOrder].sort()) && JSON.stringify(oldOrder) !== JSON.stringify(newOrder)) changes.push({ id: 'order', label: 'Alt konu sıralaması', before: librarySections(before.blocks).map(s => s.title).join(' → '), after: librarySections(after.blocks).map(s => s.title).join(' → ') })
  return changes
}
