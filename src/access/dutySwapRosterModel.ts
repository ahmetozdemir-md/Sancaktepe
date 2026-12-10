import type { DutySwap } from './dutySwaps'

export interface SwapRosterAssistant { accountId: string | null; name: string; site: string; rank: number | null }
export interface SwapRosterSpecialist { name: string; site: string }
export interface SwapRosterDay { date: string; assistants: SwapRosterAssistant[]; specialists: SwapRosterSpecialist[] }
export interface SwapRosterRow { current: SwapRosterAssistant; replacement: SwapRosterAssistant | null }
export interface SwapRosterSite { site: string; rows: SwapRosterRow[]; specialists: SwapRosterSpecialist[] }

const sites = ['Sancaktepe', 'Feriha Öz', 'Çekmeköy']
const hospital = (site: string) => /^Feriha(?:\s|$)/.test(site) ? 'Feriha Öz' : site
const comparePeople = (a: SwapRosterAssistant, b: SwapRosterAssistant) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.name.localeCompare(b.name, 'tr')

export function buildSwapRoster(request: DutySwap, rosterDays: SwapRosterDay[]) {
  const dates = [...new Set([request.requester_date, request.partner_date])].sort()
  const pending = request.status === 'awaiting_partner' || request.status === 'awaiting_admin'
  const findSlot = (date: string, site: string, id: string) => {
    const day = rosterDays.find(item => item.date === date)
    // A missing identity can mean an ambiguous name; never infer a swap from a name alone.
    const rows = day?.assistants.filter(person => person.accountId === id) ?? []
    return rows.length === 1 && rows[0].site === site ? rows[0] : null
  }
  const requester = findSlot(request.requester_date, request.requester_site, request.requester_id)
  const partner = findSlot(request.partner_date, request.partner_site, request.partner_id)
  const previewAvailable = pending && requester !== null && partner !== null && requester !== partner
  const days = dates.map(date => {
    const day = rosterDays.find(item => item.date === date)
    const hospitalNames = [...new Set([...sites, ...(day?.assistants.map(person => person.site) ?? []), ...(day?.specialists.map(person => hospital(person.site)) ?? [])])]
    const groups: SwapRosterSite[] = hospitalNames.map(site => ({
      site,
      rows: [...(day?.assistants ?? [])].filter(person => person.site === site).sort(comparePeople).map(current => ({
        current,
        replacement: previewAvailable && current === requester ? partner : previewAvailable && current === partner ? requester : null,
      })),
      specialists: (day?.specialists ?? []).filter(person => hospital(person.site) === site).sort((a, b) => a.site.localeCompare(b.site, 'tr') || a.name.localeCompare(b.name, 'tr')),
    }))
    return { date, available: Boolean(day), assistantCount: day?.assistants.length ?? 0, groups }
  })
  return { days, pending, previewAvailable, mismatch: pending && !previewAvailable }
}
