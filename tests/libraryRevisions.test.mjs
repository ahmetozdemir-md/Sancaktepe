import { test } from 'node:test'
import assert from 'node:assert/strict'
import { libraryRevisionChanges } from '../src/library/revisionDiff.ts'
import { newLibraryEntry } from '../src/library/model.ts'
const section = (title, text, sid = crypto.randomUUID()) => [{ id: sid, type: 'section', title }, { id: crypto.randomUUID(), type: 'text', text }]
const entry = () => ({ ...newLibraryEntry(), title: 'Antibiyotikler', blocks: [...section('Vankomisin', 'A'), ...section('Meropenem', 'B')] })
test('comparison identifies only changed subtopic and retains before/after identity', () => {
 const before = entry(), after = structuredClone(before)
 after.blocks[3].text = 'New dose text'
 const changes = libraryRevisionChanges(before, after)
 assert.equal(changes.length, 1);assert.equal(changes[0].label, 'Meropenem');assert.equal(changes[0].sectionId, before.blocks[2].id)
 assert.equal(before.blocks[3].text, 'B')
})
test('formatting-only table changes are visible to reviewer', () => {
 const before = entry();before.blocks[1] = { id: crypto.randomUUID(), type: 'table', caption: '', headers: ['A'], rows: [['B']], headerColor: '#ffffff' }
 const after = structuredClone(before);after.blocks[1].headerColor = '#000000'
 assert.equal(libraryRevisionChanges(before, after)[0].label, 'Vankomisin')
})
test('removed sections, metadata, links and reordered topics are not hidden', () => {
 const before = entry(), after = structuredClone(before);after.blocks = after.blocks.slice(0, 2);after.title = 'Yeni başlık'
 const changes = libraryRevisionChanges(before, after)
 assert(changes.some(c => c.id === 'title'));assert(changes.some(c => c.label === 'Meropenem' && c.after === 'Alt konu kaldırılıyor'))
 const moved = structuredClone(before);moved.blocks = [...before.blocks.slice(2), ...before.blocks.slice(0, 2)]
 assert(libraryRevisionChanges(before, moved).some(c => c.id === 'order'))
 const link = { ...newLibraryEntry(), title: 'Drive', entryType: 'link', externalUrl: 'https://drive.google.com/example' }
 assert(libraryRevisionChanges(null, link).some(c => c.id === 'externalUrl'))
})

test('review metadata uses Turkish labels for content types and pinning', () => {
 const before = entry(), after = { ...entry(), blocks: [], entryType: 'link', externalUrl: 'https://example.org', pinned: true }
 const changes = libraryRevisionChanges(before, after)
 assert.deepEqual(changes.find(change => change.id === 'entryType'), { id: 'entryType', label: 'Rehber türü', before: 'İçerik', after: 'Bağlantı' })
 assert.deepEqual(changes.find(change => change.id === 'pinned'), { id: 'pinned', label: 'Üstte sabitle', before: 'Hayır', after: 'Evet' })
 assert.equal(libraryRevisionChanges(null, after).find(change => change.id === 'entryType').before, '')
})
