import test from 'node:test'
import assert from 'node:assert/strict'
import { isSessionUnexpired, readPasskeyRequest } from '../supabase/functions/assistant-passkey/accessGuards.mjs'

const now = Date.parse('2030-01-01T12:00:00Z')
test('remembered sessions remain valid while expired and malformed sessions are denied', () => {
  assert.equal(isSessionUnexpired(null, now), true)
  assert.equal(isSessionUnexpired('2030-01-01T12:00:01Z', now), true)
  assert.equal(isSessionUnexpired('2030-01-01T12:00:00Z', now), false)
  assert.equal(isSessionUnexpired('2030-01-01T11:59:59Z', now), false)
  assert.equal(isSessionUnexpired('invalid', now), false)
  assert.equal(isSessionUnexpired(undefined, now), false)
})

const request = (body, headers = { 'content-type': 'application/json' }) => new Request('https://example.test/passkey', { method: 'POST', headers, body })
test('valid passkey JSON requests parse without changing their fields', async () => {
  const body = { action: 'authentication-verify', challengeId: 'example', response: { id: 'credential' } }
  assert.deepEqual(await readPasskeyRequest(request(JSON.stringify(body))), body)
})
test('missing or inaccurate Content-Length cannot bypass the actual byte limit', async () => {
  for (const extra of [{}, { 'content-length': '1' }]) {
    await assert.rejects(readPasskeyRequest(request(JSON.stringify({ message: 'x'.repeat(80) }), { 'content-type': 'application/json', ...extra }), 32), /request-too-large/)
  }
})
test('chunked requests are cancelled once their accumulated bytes exceed the limit', async () => {
  let cancelled = false
  const chunks = [new TextEncoder().encode('{"a":"'), new TextEncoder().encode('x'.repeat(40)), new TextEncoder().encode('"}')]
  const stream = new ReadableStream({ pull(controller) { const value = chunks.shift(); if (value) controller.enqueue(value); else controller.close() }, cancel() { cancelled = true } })
  const input = new Request('https://example.test/passkey', { method: 'POST', headers: { 'content-type': 'application/json' }, body: stream, duplex: 'half' })
  await assert.rejects(readPasskeyRequest(input, 32), /request-too-large/)
  assert.equal(cancelled, true)
})
test('invalid JSON, non-object payloads and other media types fail before authentication', async () => {
  for (const body of ['', '{', 'null', '[]', '"text"']) await assert.rejects(readPasskeyRequest(request(body)), /invalid-request/)
  await assert.rejects(readPasskeyRequest(request('{}', { 'content-type': 'text/plain' })), /invalid-request/)
})
