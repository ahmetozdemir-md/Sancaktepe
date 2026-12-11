import test from 'node:test';
import assert from 'node:assert/strict';
import { planRequestAssignments } from '../public/nobet-planlayici/request-assignment.js';
import { planMonthClear, clearMonthPlan } from '../public/nobet-planlayici/plan-clear.js';
import { removeMonth } from '../public/nobet-planlayici/months.js';
import { parseImport } from '../public/nobet-planlayici/imports.js';
import { validateState } from '../public/nobet-planlayici/state-schema.js';

const assignment = (id, personId, date) => ({ id, personId, date, site: 'Sancaktepe', overrides: [] });
const prefer = (id, date, extra = {}) => ({ id, personId: 'a', kind: 'prefer', start: date, end: date, note: '', ...extra });
function fixture() {
  return { schemaVersion: 1, updatedAt: '2026-12-11T00:00:00Z',
    groups: [{ id: 'g', order: 1, from: '2026-01', until: null }],
    people: ['a', 'b'].map(id => ({ id, name: `Asistan ${id}`, groupId: 'g', from: '2026-01-01', until: null })),
    assignments: [], targets: [], requests: [], absences: [], rotations: [], holidays: [],
    months: { '2027-01': { completedAt: null }, '2027-02': { completedAt: null } },
  };
}

test('explicit requested Monday wins over automatic Sunday and no consecutive duties are created', () => {
  const state = fixture(), before = structuredClone(state);
  const plan = planRequestAssignments(state, [prefer('friday', '2027-01-01'), prefer('monday', '2027-01-04')]);
  assert.deepEqual(plan.assignments.map(row => row.date), ['2027-01-01', '2027-01-04']);
  assert(plan.blocked.some(row => row.date === '2027-01-03' && row.codes.includes('consecutive')));
  assert.equal(validateState({ ...state, assignments: plan.assignments }).valid, true);
  assert.deepEqual(state, before);
});

test('duplicate requested dates and repeated application never duplicate an existing duty', () => {
  const state = fixture(), requests = [prefer('one', '2027-01-05'), prefer('two', '2027-01-05')];
  const plan = planRequestAssignments(state, requests);
  assert.equal(plan.assignments.length, 1);
  state.assignments.push(...plan.assignments);
  const retry = planRequestAssignments(state, requests);
  assert.equal(retry.assignments.length, 0);
  assert.equal(retry.alreadyAssigned.length, 1);
});

test('clear keeps requested Friday and Sunday pair, retains every other month and source record', () => {
  const state = fixture();
  state.requests = [prefer('request', '2027-01-01')];
  state.assignments = [assignment('friday', 'a', '2027-01-01'), assignment('sunday', 'a', '2027-01-03'), assignment('manual', 'b', '2027-01-06'), assignment('other', 'b', '2027-02-06')];
  const source = structuredClone(state.requests), plan = planMonthClear(state, '2027-01');
  assert.equal(clearMonthPlan(state, plan), 1);
  assert.deepEqual(state.assignments.map(row => row.id), ['friday', 'sunday', 'other']);
  assert.deepEqual(state.requests, source);
  assert.equal(state.months['2027-01'].weekendPairInitialized, true);
});

test('clear refuses stale and altered previews before deleting anything', () => {
  const state = fixture(); state.assignments = [assignment('one', 'a', '2027-01-05')];
  const stale = planMonthClear(state, '2027-01'); state.requests.push(prefer('new', '2027-01-05'));
  const before = structuredClone(state);
  assert.throws(() => clearMonthPlan(state, stale), /değişti/);
  assert.deepEqual(state, before);
  const altered = planMonthClear(state, '2027-01', { includeRequests: true }); altered.removedAssignments[0].personId = 'b';
  assert.throws(() => clearMonthPlan(state, altered), /önizlemesi geçersiz/);
  assert.deepEqual(state, before);
});

test('a manual month can be deleted without losing its reusable requests or another month', () => {
  const state = fixture(); state.requests = [prefer('manual', '2027-01-05')];
  state.assignments = [assignment('one', 'a', '2027-01-05'), assignment('other', 'b', '2027-02-06')];
  assert.equal(removeMonth(state, '2027-01').removedAssignments, 1);
  assert.deepEqual(state.assignments.map(row => row.id), ['other']);
  assert.deepEqual(Object.keys(state.months), ['2027-02']); assert.equal(state.requests.length, 1);
});

test('managed date and note-only months refuse deletion atomically instead of disappearing then reappearing on save', () => {
  for (const notesOnly of [false, true]) {
    const state = fixture(); state.assignments = [assignment('one', 'a', '2027-01-05')];
    if (notesOnly) state.portalDutyPreferences = { version: 1, notes: [{ month: '2027-01', note: 'Ek istek', requestId: 'r' }] };
    else state.requests = [prefer('portal-pref:r:prefer:2027-01-05', '2027-01-05', { source: 'portal-duty-preference', sourceRequestId: 'r' })];
    const before = structuredClone(state);
    assert.throws(() => removeMonth(state, '2027-01'), /onaylı nöbet istekleri/);
    assert.deepEqual(state, before);
    removeMonth(state, '2027-02'); assert.equal(state.assignments.length, 1);
  }
});

test('a single invalid import date makes the entire batch non-applicable while retaining a review of valid rows', () => {
  const state = fixture(), before = structuredClone(state);
  const result = parseImport('05.01.2027 | Asistan a | Sancaktepe\n30.02.2027 | Asistan b | Sancaktepe', 'duty', state, '2027-01');
  assert.equal(result.errors.length, 1); assert.equal(result.errors[0].line, 2);
  assert.deepEqual(result.records, []); assert.equal(result.preview.length, 1); assert.deepEqual(state, before);
});
