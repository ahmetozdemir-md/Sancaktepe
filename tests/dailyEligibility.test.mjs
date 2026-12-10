import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blockedDailyAdditions, canAddDailyAssistant, dailyAssignableAssistants, retainDailyNames } from '../src/dailyEligibility.ts'

const state = {
  assistants: ['Ayşe', 'Burak', 'Cem'],
  assistantRegistry: {
    a: { name: 'Ayşe', dutyEnabled: true, dailyExcluded: true },
    b: { name: 'Burak', dutyEnabled: false },
    c: { name: 'Cem', dutyEnabled: true, dailyExcluded: false },
    old: { name: 'Eski', dutyEnabled: true, archived: true },
  },
}

test('daily exclusion is independent of duty membership and rejects unknown people', () => {
  assert.deepEqual(dailyAssignableAssistants(state), ['Burak', 'Cem'])
  assert.equal(canAddDailyAssistant(state, 'Ayşe'), false)
  assert.equal(canAddDailyAssistant(state, 'Burak'), true)
  assert.equal(canAddDailyAssistant(state, 'Eski'), false)
  assert.equal(canAddDailyAssistant(state, 'Bilinmeyen'), false)
  assert.deepEqual(dailyAssignableAssistants({ assistants: ['Yeni'] }), ['Yeni'])
})

test('copying into a new slot omits excluded assistants and preserves source data', () => {
  const source = Object.freeze(['Ayşe', 'Burak'])
  assert.deepEqual(retainDailyNames(state, source), ['Burak'])
  assert.deepEqual(source, ['Ayşe', 'Burak'])
})

test('editing an existing slot keeps excluded historical records but prevents moving to another slot', () => {
  assert.deepEqual(retainDailyNames(state, ['Ayşe', 'Burak'], ['Ayşe']), ['Ayşe', 'Burak'])
  assert.deepEqual(blockedDailyAdditions(state, { room1: ['Ayşe', 'Burak'] }, { room1: ['Ayşe'] }), [])
  assert.deepEqual(blockedDailyAdditions(state, { room1: [], room2: ['Ayşe'] }, { room1: ['Ayşe'] }), ['Ayşe'])
  assert.deepEqual(blockedDailyAdditions(state, { room1: [] }, { room1: ['Ayşe'] }), [])
})
