import { portalRpc } from './client'
import type { RichPlannerState } from '../dutyPlannerCloud'
import type { SwapRosterDay } from './dutySwapRosterModel'

export type DutySwapStatus = 'awaiting_partner' | 'awaiting_admin' | 'approved' | 'rejected' | 'cancelled' | 'conflict'
export interface DutySwap {
  id: string
  requester_id: string
  requester_name: string
  partner_id: string
  partner_name: string
  requester_date: string
  partner_date: string
  requester_site: string
  partner_site: string
  requester_assignment_id: string
  partner_assignment_id: string
  status: DutySwapStatus
  created_at: string
  updated_at: string
  review_note: string
  actionRequired: boolean
}
export interface SwapPerson { id: string; name: string; duties: Array<{ date: string; site: string }> }
export interface DutySwapList { actorId: string; canApprove: boolean; people: SwapPerson[]; requests: DutySwap[]; rosterDays: SwapRosterDay[]; rosterRevision: string | null }
export interface SwapDailyChange { date: string; name: string; locationId: string; location: string; site: string; reason: string; action: 'remove' }
export interface DutySwapPreview {
  request: DutySwap
  portalRevision: string
  draftRevision: number
  duties: Array<{ date: string; site: string; before: string; after: string }>
  dailyChanges: SwapDailyChange[]
  warnings: string[]
  note: string
  draft: RichPlannerState
  rosterDays: SwapRosterDay[]
}
export interface DutySwapApproval { request: DutySwap; applied: boolean; portalRevision?: string; draftRevision?: number; payload?: Record<string, unknown> }

export const dutySwapStatusLabel: Record<DutySwapStatus, string> = {
  awaiting_partner: 'Beklemede · Karşı tarafın onayı',
  awaiting_admin: 'Beklemede · Yönetici onayı',
  approved: 'Onaylandı', rejected: 'Reddedildi', cancelled: 'İptal edildi', conflict: 'Liste değişti · Yeni talep gerekli',
}
export function listDutySwaps(): Promise<DutySwapList> { return portalRpc('portal_duty_swaps_list') }
export function createDutySwap(partnerId: string, ownDate: string, partnerDate: string): Promise<DutySwap> {
  return portalRpc('portal_duty_swaps_create', { p_partner_id: partnerId, p_own_date: ownDate, p_partner_date: partnerDate })
}
export function respondDutySwap(id: string, action: 'accept' | 'reject' | 'cancel', note = ''): Promise<DutySwap> {
  return portalRpc('portal_duty_swaps_respond', { p_id: id, p_action: action, p_note: note })
}
export function previewDutySwap(id: string): Promise<DutySwapPreview> { return portalRpc('portal_duty_swaps_preview', { p_id: id }) }
export function approveDutySwap(preview: DutySwapPreview): Promise<DutySwapApproval> {
  return portalRpc('portal_duty_swaps_approve', { p_id: preview.request.id, p_portal_revision: preview.portalRevision, p_draft_revision: preview.draftRevision, p_confirm_changes: true })
}
export function announceDutySwapChange() { window.dispatchEvent(new Event('portal-requests-changed')) }

export function dutyDateLabel(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'short', timeZone: 'UTC' })
}
