import { portalRpc } from './client'
import type { PreferenceDraft } from './dutyPreferenceCalendar'

export type DutyPreferenceStatus = 'pending' | 'approved' | 'rejected' | 'changes_requested'
export interface DutyPreference {
  id: string; account_id: string; account_name: string; month: string
  wanted_dates: string[]; avoided_dates: string[]; note: string
  status: DutyPreferenceStatus; version: number; review_note: string
  reviewed_at: string | null; reviewed_by: string | null; submitted_at: string; updated_at: string
  applied_version: number | null; applied_at: string | null
}
export interface DutyPreferenceFinalization {
  month: string; finalized_at: string; finalized_by: string; approved_count: number
  unresolved_count: number; planner_revision: number; stale: boolean
}
export interface DutyPreferenceList {
  actorId: string; canManage: boolean; month: string; months: string[]; nextMonths: string[]
  canSubmit: boolean; requests: DutyPreference[]; finalization: DutyPreferenceFinalization | null
}
export interface DutyPreferencePreview {
  month: string; previewToken: string; approved: DutyPreference[]; unresolved: DutyPreference[]
  blockers: Array<{ id: string; account_name: string; message: string }>
  approvedCount: number; entryCount: number; unresolvedCount: number
  plannerRevision: number | null; willCreateMonth: boolean; finalization: DutyPreferenceFinalization | null
}
export interface DutyPreferenceTransfer {
  month: string; appliedCount: number; entryCount: number; skippedCount: number
  plannerRevision: number; finalizedAt: string; changed: boolean
}

export const preferenceStatusLabel: Record<DutyPreferenceStatus, string> = {
  pending: 'Onay bekliyor', approved: 'Onaylandı', rejected: 'Reddedildi', changes_requested: 'Düzenleme istendi',
}
export function listDutyPreferences(month: string | null = null, requestId: string | null = null): Promise<DutyPreferenceList> {
  return portalRpc('portal_duty_preferences_list', { p_month: month, p_request_id: requestId })
}
export function submitDutyPreference(month: string, draft: PreferenceDraft): Promise<DutyPreference> {
  return portalRpc('portal_duty_preferences_submit', { p_month: month, p_wanted_dates: draft.wanted, p_avoided_dates: draft.avoided, p_note: draft.note.trim(), p_expected_version: draft.version })
}
export function reviewDutyPreference(request: DutyPreference, action: 'approve' | 'reject' | 'request_changes', note: string): Promise<DutyPreference> {
  return portalRpc('portal_duty_preferences_review', { p_id: request.id, p_action: action, p_note: note.trim(), p_expected_version: request.version })
}
export function previewDutyPreferenceMonth(month: string): Promise<DutyPreferencePreview> {
  return portalRpc('portal_duty_preferences_preview_month', { p_month: month })
}
export function finalizeDutyPreferenceMonth(preview: DutyPreferencePreview, allowUnresolved: boolean): Promise<DutyPreferenceTransfer> {
  return portalRpc('portal_duty_preferences_finalize', { p_month: preview.month, p_preview_token: preview.previewToken, p_allow_unresolved: allowUnresolved })
}
export function preferenceDraft(request?: DutyPreference): PreferenceDraft {
  return { wanted: [...(request?.wanted_dates ?? [])], avoided: [...(request?.avoided_dates ?? [])], note: request?.note ?? '', version: request?.version ?? null }
}
export function announceDutyPreferenceChange() {
  window.dispatchEvent(new Event('portal-requests-changed'))
  window.dispatchEvent(new Event('portal-duty-preferences-changed'))
}
