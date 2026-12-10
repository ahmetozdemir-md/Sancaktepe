import assert from 'node:assert/strict'
import { test } from 'node:test'
import { notificationAttempt, prepareNotificationDraft, selectNotificationRecipients } from '../src/access/notificationComposerModel.ts'

const people = [{ id: 'a', name: 'Ayşe', rank: 1 }, { id: 'b', name: 'Burak', rank: 1 }, { id: 'c', name: 'Cem', rank: 2 }]
test('rank and individual selections form a deduplicated union of current recipients', () => {
  assert.deepEqual(selectNotificationRecipients(people, [1], ['a', 'c', 'deleted']).map(person => person.id), ['a', 'b', 'c'])
  assert.deepEqual(selectNotificationRecipients(people, [], ['c', 'c']).map(person => person.id), ['c'])
})
test('preview rejects empty audience, whitespace text and overlong notifications', () => {
  for (const [title, body, ranks, ids] of [['Başlık', 'Metin', [], []], [' ', 'Metin', [1], []], ['Başlık', '\n', [1], []], ['x'.repeat(121), 'Metin', [1], []], ['Başlık', 'x'.repeat(4001), [1], []]]) {
    assert.throws(() => prepareNotificationDraft(people, title, body, ranks, ids))
  }
  assert.throws(() => prepareNotificationDraft(people, 'Başlık', 'Metin', [99], ['deleted']))
})
test('preview trims content and removes stale targets without interpreting markup', () => {
  const draft = prepareNotificationDraft(people, ' <b>Başlık</b> ', ' <script>örnek</script>\nİkinci satır ', [99, 1, 1], ['deleted', 'c', 'c'])
  assert.equal(draft.title, '<b>Başlık</b>')
  assert.equal(draft.message, '<script>örnek</script>\nİkinci satır')
  assert.deepEqual(draft.ranks, [1]); assert.deepEqual(draft.accountIds, ['c'])
  assert.equal(draft.recipients.length, 3)
})
test('unchanged retry preserves request ID while a changed send intent obtains a new one', () => {
  let ids = 0
  const createId = () => `request-${++ids}`
  const draft = prepareNotificationDraft(people, 'Başlık', 'Metin', [2, 1], ['c', 'a'])
  const first = notificationAttempt(null, draft, createId)
  assert.equal(first.requestId, 'request-1')
  assert.equal(notificationAttempt(first, { ...draft, ranks: [1, 2], accountIds: ['a', 'c'] }, createId), first)
  assert.equal(ids, 1)
  const edited = notificationAttempt(first, { ...draft, message: 'Yeni metin' }, createId)
  assert.equal(edited.requestId, 'request-2')
  assert.equal(notificationAttempt(null, draft, createId).requestId, 'request-3')
})
