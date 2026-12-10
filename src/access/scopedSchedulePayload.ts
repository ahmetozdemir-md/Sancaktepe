const DAILY_FIELDS = ['manualAssignments', 'specialistWorkAssignments', 'rotatorRoster', 'rotatorAssignments', 'locationOwners', 'locationOwnersByMonth', 'postDutyPoolByMonth', 'weekStartISO'] as const
const DUTY_FIELDS = ['dutyRoster', 'specialistDutyRoster'] as const

type SchedulePayload = { plannerState?: unknown; userBindings?: unknown }
type SchedulePermissions = { full: boolean; daily: boolean; duty: boolean }

/** Preserve ungranted fields exactly as received, including legacy metadata the UI normalizes. */
export function scopedSchedulePayload<T extends SchedulePayload>(committed: T | null, proposed: T, permissions: SchedulePermissions): T {
  if (permissions.full) return proposed
  if (!committed?.plannerState || typeof committed.plannerState !== 'object' || Array.isArray(committed.plannerState) || !proposed.plannerState || typeof proposed.plannerState !== 'object' || Array.isArray(proposed.plannerState)) throw new Error('Güncel çevrimiçi liste yüklenmeden kayıt yapılamaz.')
  const plannerState = { ...committed.plannerState } as Record<string, unknown>
  const source = proposed.plannerState as Record<string, unknown>
  const keys = [...(permissions.daily ? DAILY_FIELDS : []), ...(permissions.duty ? DUTY_FIELDS : [])]
  for (const key of keys) {
    if (Object.hasOwn(source, key)) plannerState[key] = source[key]
    else delete plannerState[key]
  }
  return { ...committed, plannerState } as T
}

/** Apply server-derived changes without overwriting edits made while the request was in flight. */
export function mergeSavedScheduleView<T extends SchedulePayload>(submitted: T, saved: T, current: T): T {
  const sent = (submitted.plannerState ?? {}) as Record<string, unknown>
  const latest = (current.plannerState ?? {}) as Record<string, unknown>
  const plannerState = { ...(saved.plannerState as Record<string, unknown> | undefined) }
  for (const key of new Set([...Object.keys(sent), ...Object.keys(latest)])) {
    if (JSON.stringify(latest[key]) !== JSON.stringify(sent[key])) {
      if (Object.hasOwn(latest, key)) plannerState[key] = latest[key]
      else delete plannerState[key]
    }
  }
  return { ...saved, plannerState, userBindings: JSON.stringify(current.userBindings) === JSON.stringify(submitted.userBindings) ? saved.userBindings : current.userBindings } as T
}
