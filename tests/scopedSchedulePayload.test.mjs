import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scopedSchedulePayload, mergeSavedScheduleView } from '../src/access/scopedSchedulePayload.ts'
const original = () => ({ plannerState: { assistants: ['A'], assistantRegistry: { a: { name: 'A' } }, manualAssignments: { '2026-12-11': { room: ['A'] } }, dutyRoster: {}, specialistDutyRoster: {}, weekStartISO: '2026-11-02', locations: [{ id: 'room', kind: 'normal' }], futureMetadata: { keep: true } }, userBindings: { legacy: 'A' }, futureTopLevel: 'keep' })
test('duty-only saves preserve raw ungranted fields despite client normalization and derived cleanup', () => {
 const raw = original(), view = structuredClone(raw)
 view.plannerState.assistantRegistry.a.dutyHistory = [{ from: '2026-12', enabled: true }]
 view.plannerState.manualAssignments['2026-12-11'].room = []
 view.plannerState.weekStartISO = '2026-12-07'
 view.plannerState.dutyRoster['2026-12-10'] = [{ name: 'A', site: 'Sancaktepe' }]
 view.userBindings = {}
 delete view.futureTopLevel; delete view.plannerState.futureMetadata
 const saved = scopedSchedulePayload(raw, view, { full: false, daily: false, duty: true })
 assert.deepEqual(saved, { ...raw, plannerState: { ...raw.plannerState, dutyRoster: view.plannerState.dutyRoster } })
 assert.equal(raw.plannerState.manualAssignments['2026-12-11'].room.length, 1)
})
test('daily-only saves cannot send duty, staff or user binding changes', () => {
 const raw = original(), view = structuredClone(raw)
 view.plannerState.manualAssignments = { day: { room: ['B'] } }
 view.plannerState.dutyRoster = { day: [{ name: 'B' }] };view.plannerState.assistants = ['B'];view.userBindings = {}
 const saved = scopedSchedulePayload(raw, view, { full: false, daily: true, duty: false })
 assert.deepEqual(saved.plannerState.manualAssignments, view.plannerState.manualAssignments)
 assert.deepEqual(saved.plannerState.dutyRoster, raw.plannerState.dutyRoster)
 assert.deepEqual(saved.plannerState.assistants, raw.plannerState.assistants)
 assert.deepEqual(saved.userBindings, raw.userBindings)
})
test('full access keeps full payload; scoped writes require a committed snapshot', () => {
 const view = original()
 assert.equal(scopedSchedulePayload(null, view, { full: true, daily: true, duty: true }), view)
 assert.throws(() => scopedSchedulePayload(null, view, { full: false, daily: false, duty: true }), /liste yüklenmeden/)
})
test('server cleanup is adopted while newer local edits survive an in-flight save', () => {
 const sent = original(), saved = structuredClone(sent), current = structuredClone(sent)
 saved.plannerState.manualAssignments['2026-12-11'].room = []
 current.plannerState.dutyRoster['2026-12-20'] = [{ name: 'A', site: 'Feriha Öz' }]
 const merged = mergeSavedScheduleView(sent, saved, current)
 assert.deepEqual(merged.plannerState.manualAssignments, saved.plannerState.manualAssignments)
 assert.deepEqual(merged.plannerState.dutyRoster, current.plannerState.dutyRoster)
 assert.deepEqual(sent.plannerState.manualAssignments['2026-12-11'].room, ['A'])
})
test('newer local daily edits are not replaced by an earlier save response', () => {
 const sent = original(), saved = structuredClone(sent), current = structuredClone(sent)
 saved.plannerState.manualAssignments['2026-12-11'].room = []
 current.plannerState.manualAssignments['2026-12-12'] = { room: ['B'] }
 const merged = mergeSavedScheduleView(sent, saved, current)
 assert.deepEqual(merged.plannerState.manualAssignments, current.plannerState.manualAssignments)
})
