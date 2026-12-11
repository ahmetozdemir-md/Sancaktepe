import test from 'node:test';
import assert from 'node:assert/strict';
import { handleManagement } from '../public/nobet-planlayici/management.js';
import { validateState } from '../public/nobet-planlayici/state-schema.js';

function fixture() {
  return { schemaVersion: 1, updatedAt: '2026-12-11T00:00:00Z',
    groups: [{ id: 'g', order: 1, from: '2026-01', until: '2026-11' }],
    people: ['a', 'b'].map(id => ({ id, name: `Asistan ${id}`, groupId: 'g', from: '2026-01-01', until: '2026-11-01', rosterHistory: [{ from: '2027-01', enabled: true }] })),
    assignments: [], targets: [], requests: [], absences: [], rotations: [], holidays: [], months: { '2027-01': { completedAt: null } },
  };
}
async function together(state, start, end) {
  let modal; const messages = [], commits = [];
  const ctx = { state, month: '2027-01', dialog: value => { modal = value }, toast: value => messages.push(value), commit: mutate => {
    const next = structuredClone(state); mutate(next); const check = validateState(next);
    assert.equal(check.valid, true, check.errors.join('\n')); commits.push(next);
  } };
  await handleManagement('mg-add-together-request', { dataset: {} }, ctx);
  assert(modal, messages.join('\n'));
  const form = new FormData(); form.append('personIds', 'a'); form.append('personIds', 'b');
  form.set('start', start); form.set('end', end); form.set('note', 'Birlikte nöbet');
  await modal.onConfirm(form);
  return { commits, messages };
}

test('a master-reincluded assistant can create a together request without rewriting archived history', async () => {
  const state = fixture(), before = structuredClone(state);
  const result = await together(state, '2027-01-03', '2027-01-31');
  assert.equal(result.commits.length, 1, result.messages.join('\n'));
  assert.deepEqual(result.commits[0].requests[0].personIds, ['a', 'b']);
  assert.deepEqual(state, before);
});

test('together requests reject a disabled intermediate month even when both endpoints are active', async () => {
  const state = fixture();
  state.groups[0].until = null;
  state.people.forEach(person => { person.until = null });
  state.people[0].rosterHistory.push({ from: '2027-02', enabled: false }, { from: '2027-03', enabled: true });
  const result = await together(state, '2027-01-03', '2027-03-05');
  assert.equal(result.commits.length, 0);
  assert.match(result.messages[0], /aralığının tamamında aktif değil/);
});
