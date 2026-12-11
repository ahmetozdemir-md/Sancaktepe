import type { LocationWeekday, LocationWeekdayFeatures, WorkLocation } from './plannerTypes'

export const LOCATION_WEEKDAY_FEATURE_MAX_LENGTH = 80
export const LOCATION_WEEKDAYS: ReadonlyArray<{ value: LocationWeekday; label: string }> = [
  { value: '1', label: 'Pazartesi' },
  { value: '2', label: 'Salı' },
  { value: '3', label: 'Çarşamba' },
  { value: '4', label: 'Perşembe' },
  { value: '5', label: 'Cuma' },
]

const normalizeText = (text: string) => text.replace(/\s+/g, ' ').trim()
const isWeekday = (value: string): value is LocationWeekday => /^[1-5]$/.test(value)

/** Keep only plain weekday labels; older locations without a map remain valid. */
export function sanitizeWeekdayFeatures(raw: unknown): LocationWeekdayFeatures {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const source = raw as Record<string, unknown>
  const result: LocationWeekdayFeatures = {}
  for (const { value } of LOCATION_WEEKDAYS) {
    if (!Object.hasOwn(source, value) || typeof source[value] !== 'string') continue
    const text = normalizeText(source[value]).slice(0, LOCATION_WEEKDAY_FEATURE_MAX_LENGTH)
    if (text) result[value] = text
  }
  return result
}

/** Calendar dates are interpreted without depending on the device's timezone. */
export function getLocationWeekdayFeature(location: Pick<WorkLocation, 'weekdayFeatures'>, dateISO: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) return ''
  const date = new Date(`${dateISO}T12:00:00Z`)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== dateISO) return ''
  const weekday = String(date.getUTCDay())
  return isWeekday(weekday) ? sanitizeWeekdayFeatures(location.weekdayFeatures)[weekday] ?? '' : ''
}

/** Empty text clears only the selected day; all other location metadata is retained. */
export function withLocationWeekdayFeature<T extends WorkLocation>(location: T, weekday: string, text: string): T {
  if (!isWeekday(weekday)) throw new Error('Pazartesi ile cuma arasında bir gün seç.')
  const normalized = normalizeText(text)
  if (normalized.length > LOCATION_WEEKDAY_FEATURE_MAX_LENGTH) throw new Error(`Oda özelliği en fazla ${LOCATION_WEEKDAY_FEATURE_MAX_LENGTH} karakter olabilir.`)
  const weekdayFeatures = sanitizeWeekdayFeatures(location.weekdayFeatures)
  if (normalized) weekdayFeatures[weekday] = normalized
  else delete weekdayFeatures[weekday]
  const next = { ...location }
  if (Object.keys(weekdayFeatures).length) next.weekdayFeatures = weekdayFeatures
  else delete next.weekdayFeatures
  return next
}

/** Build one update for all selected days so cloud persistence stays atomic. */
export function withLocationWeekdayFeatures<T extends WorkLocation>(location: T, weekdays: readonly string[], text: string): T {
  const selected = [...new Set(weekdays)]
  if (!selected.length || selected.some(day => !isWeekday(day))) throw new Error('Pazartesi ile cuma arasında en az bir gün seç.')
  return selected.reduce((next, day) => withLocationWeekdayFeature(next, day, text), location)
}
