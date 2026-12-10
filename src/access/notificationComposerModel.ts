export interface NotificationTarget { id: string; name: string; rank: number }
export interface NotificationDraft {
  title: string
  message: string
  ranks: number[]
  accountIds: string[]
  recipients: NotificationTarget[]
}
export interface NotificationAttempt { fingerprint: string; requestId: string }

export function selectNotificationRecipients(targets: NotificationTarget[], ranks: number[], accountIds: string[]): NotificationTarget[] {
  const selectedRanks = new Set(ranks)
  const selectedIds = new Set(accountIds)
  return [...new Map(targets.filter(person => selectedRanks.has(person.rank) || selectedIds.has(person.id)).map(person => [person.id, person])).values()]
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'tr-TR'))
}

export function prepareNotificationDraft(targets: NotificationTarget[], title: string, message: string, ranks: number[], accountIds: string[]): NotificationDraft {
  const cleanTitle = title.trim()
  const cleanMessage = message.trim()
  if (!cleanTitle) throw new Error('Bildirim başlığını yaz.')
  if (cleanTitle.length > 120) throw new Error('Başlık en fazla 120 karakter olabilir.')
  if (!cleanMessage) throw new Error('Bildirim metnini yaz.')
  if (cleanMessage.length > 4000) throw new Error('Bildirim metni en fazla 4.000 karakter olabilir.')
  const validRanks = [...new Set(ranks)].filter(rank => targets.some(person => person.rank === rank)).sort((a, b) => a - b)
  const validIds = [...new Set(accountIds)].filter(id => targets.some(person => person.id === id)).sort()
  const recipients = selectNotificationRecipients(targets, validRanks, validIds)
  if (!recipients.length) throw new Error('En az bir kıdem veya asistan seç.')
  return { title: cleanTitle, message: cleanMessage, ranks: validRanks, accountIds: validIds, recipients }
}

// A retry after a lost response must address the same server-side send operation.
export function notificationAttempt(previous: NotificationAttempt | null, draft: NotificationDraft, createId: () => string): NotificationAttempt {
  const fingerprint = JSON.stringify([draft.title, draft.message, [...draft.ranks].sort((a, b) => a - b), [...draft.accountIds].sort()])
  return previous?.fingerprint === fingerprint ? previous : { fingerprint, requestId: createId() }
}
