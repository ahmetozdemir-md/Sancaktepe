import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preferenceMonthCells, preferenceMonthLabel, togglePreferenceDate } from '../src/access/dutyPreferenceCalendar.ts'

test('calendar uses Monday-first rows and valid month lengths including leap years', () => {
  const january = preferenceMonthCells('2027-01')
  assert.equal(january.length % 7, 0)
  assert.deepEqual(january.slice(0, 5), [null, null, null, null, '2027-01-01'])
  assert.equal(january.filter(Boolean).length, 31)
  assert.equal(preferenceMonthCells('2028-02').filter(Boolean).length, 29)
  assert.equal(preferenceMonthCells('2027-02').filter(Boolean).length, 28)
  assert.equal(preferenceMonthCells('2027-02')[0], '2027-02-01')
})
test('invalid month values do not create a misleading calendar', () => {
  for (const month of ['', '2027-00', '2027-13', '2027-1', '0000-01', '2027-01-01']) assert.deepEqual(preferenceMonthCells(month), [])
})
test('date selection remains stable across device time zones', () => {
  const previous = process.env.TZ
  try {
    for (const timezone of ['Europe/Istanbul', 'America/Los_Angeles', 'Pacific/Kiritimati']) {
      process.env.TZ = timezone
      assert.equal(preferenceMonthCells('2027-02')[0], '2027-02-01')
      assert.equal(preferenceMonthLabel('2027-01'), 'Ocak 2027')
    }
  } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous }
})
test('choosing a date moves it between calendars without mutating the original draft', () => {
  const original = { wanted: ['2027-01-04'], avoided: ['2027-01-05'], note: 'Ek not', version: 3 }
  const selected = togglePreferenceDate(original, 'wanted', '2027-01-05')
  assert.deepEqual(selected, { wanted: ['2027-01-04', '2027-01-05'], avoided: [], note: 'Ek not', version: 3 })
  assert.deepEqual(original.avoided, ['2027-01-05'])
  const moved = togglePreferenceDate(selected, 'avoided', '2027-01-04')
  assert.deepEqual(moved.wanted, ['2027-01-05'])
  assert.deepEqual(moved.avoided, ['2027-01-04'])
  const removed = togglePreferenceDate(moved, 'avoided', '2027-01-04')
  assert.deepEqual(removed.avoided, [])
  assert.deepEqual(removed.wanted, ['2027-01-05'])
})
