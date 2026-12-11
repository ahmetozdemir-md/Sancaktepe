export interface PreferenceDraft { wanted: string[]; avoided: string[]; note: string; version: number | null }

export function preferenceMonthLabel(month: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return month
  return new Date(`${month}-01T12:00:00Z`).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

export function preferenceDayLabel(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', timeZone: 'UTC' })
}

export function preferenceMonthCells(month: string): Array<string | null> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month.startsWith('0000')) return []
  const first = new Date(`${month}-01T12:00:00Z`)
  if (!Number.isFinite(first.getTime())) return []
  const last = new Date(first)
  last.setUTCMonth(last.getUTCMonth() + 1, 0)
  const offset = (first.getUTCDay() + 6) % 7
  const cells: Array<string | null> = Array.from({ length: offset }, () => null)
  for (let day = 1; day <= last.getUTCDate(); day++) cells.push(`${month}-${String(day).padStart(2, '0')}`)
  while (cells.length % 7) cells.push(null)
  return cells
}

/** Choosing a date in one calendar removes the opposite preference for that date. */
export function togglePreferenceDate(draft: PreferenceDraft, kind: 'wanted' | 'avoided', date: string): PreferenceDraft {
  const opposite = kind === 'wanted' ? 'avoided' : 'wanted'
  const selected = draft[kind].includes(date)
  return { ...draft, [kind]: selected ? draft[kind].filter(item => item !== date) : [...draft[kind], date].sort(), [opposite]: selected ? draft[opposite] : draft[opposite].filter(item => item !== date) }
}
