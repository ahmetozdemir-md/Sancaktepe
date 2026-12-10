import { assistantDailyEnabled, assistantIdentityForName } from './assistantIdentity.js'
import type { PlannerState } from './plannerTypes'

type DailyState = Pick<PlannerState, 'assistants' | 'assistantRegistry'>

export function canAddDailyAssistant(state: DailyState, name: string): boolean {
  return state.assistants.includes(name) && assistantDailyEnabled(assistantIdentityForName(state.assistantRegistry ?? {}, name))
}

export function dailyAssignableAssistants(state: DailyState): string[] {
  return state.assistants.filter(name => canAddDailyAssistant(state, name))
}

// Eligibility governs additions only. Keep an existing record in the same slot,
// even when its assistant is now excluded from new daily assignments.
export function retainDailyNames(state: DailyState, names: string[], existing: string[] = []): string[] {
  return names.filter(name => state.assistants.includes(name) && (existing.includes(name) || canAddDailyAssistant(state, name)))
}

export function blockedDailyAdditions(state: DailyState, proposed: Record<string, string[]>, existing: Record<string, string[]> = {}): string[] {
  return [...new Set(Object.entries(proposed).flatMap(([slot, names]) =>
    names.filter(name => !existing[slot]?.includes(name) && !canAddDailyAssistant(state, name)),
  ))]
}
