import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collectProvisionBatches } from '../src/access/provisionBatches.ts'

test('a later network failure preserves every already-issued one-time PIN', async () => {
  let calls = 0
  const issued = [{ id: 'a', temporaryPin: '1234' }, { id: 'b', temporaryPin: '5678' }]
  const result = await collectProvisionBatches(async () => {
    if (++calls === 1) return { accounts: [{ id: 'a' }, { id: 'b' }], credentials: issued, hasMore: true }
    throw new Error('Connection interrupted after committed first batch')
  })
  assert.deepEqual(result, { accounts: [{ id: 'a' }, { id: 'b' }], credentials: issued, incomplete: true })
})

test('multiple batches combine credentials and use the latest account list', async () => {
  let calls = 0
  const result = await collectProvisionBatches(async () => ++calls === 1
    ? { accounts: ['a'], credentials: ['pin-a'], hasMore: true }
    : { accounts: ['a', 'b'], credentials: ['pin-b'], hasMore: false })
  assert.deepEqual(result, { accounts: ['a', 'b'], credentials: ['pin-a', 'pin-b'], incomplete: false })
  assert.equal(calls, 2)
})

test('failure before any account is created remains an actionable error', async () => {
  await assert.rejects(collectProvisionBatches(async () => { throw new Error('Forbidden') }), /Forbidden/)
})

test('a stalled server response ends the loop while preserving prior credentials', async () => {
  let calls = 0
  const result = await collectProvisionBatches(async () => ++calls === 1
    ? { accounts: ['a'], credentials: ['pin-a'], hasMore: true }
    : { accounts: ['a'], credentials: [], hasMore: true })
  assert.equal(calls, 2)
  assert.deepEqual(result, { accounts: ['a'], credentials: ['pin-a'], incomplete: true })
})
