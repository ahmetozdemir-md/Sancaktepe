import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_BLOCKS, MAX_CONTRIBUTION_BLOCKS, MAX_LIBRARY_CONTENT_BYTES, newLibraryEntry, validateLibraryEntry, libraryRow, parseLibraryRow, librarySections } from '../src/library/model.ts'
import { normalizeContribution } from '../src/library/contributionContent.ts'

const text = (value = 'Klinik not') => ({ id: crypto.randomUUID(), type: 'text', text: value })
const entry = (blocks) => ({ ...newLibraryEntry(), title: 'Kapsamlı rehber', blocks })

test('a 37-topic administrator guide round-trips all sections and tables', () => {
  const guide = entry(Array.from({ length: 37 }, (_, i) => [
    { id: crypto.randomUUID(), type: 'section', title: `İlaç ${i + 1}` },
    text(),
    { id: crypto.randomUUID(), type: 'table', caption: 'Doz', headers: ['Durum', 'Doz'], rows: [['Örnek', 'Doz bilgisi']], compact: true, align: 'left', rowColors: [null] },
  ]).flat())
  assert.deepEqual(validateLibraryEntry(guide), [])
  const parsed = parseLibraryRow(libraryRow(guide))
  assert.equal(parsed.blocks.length, 111)
  assert.equal(librarySections(parsed.blocks).filter(section => section.id).length, 37)
})

test('admin capacity is bounded by both block count and UTF-8 payload size', () => {
  assert.equal(MAX_BLOCKS, 256)
  assert.deepEqual(validateLibraryEntry(entry(Array.from({ length: MAX_BLOCKS }, () => text()))), [])
  assert.ok(validateLibraryEntry(entry(Array.from({ length: MAX_BLOCKS + 1 }, () => text()))).some(issue => issue.includes('256')))
  const blocks = Array.from({ length: 30 }, () => text('ğ'.repeat(20000)))
  assert.ok(JSON.stringify(blocks).length < MAX_LIBRARY_CONTENT_BYTES)
  assert.ok(validateLibraryEntry(entry(blocks)).some(issue => issue.includes('1 MB')))
})

test('contributors still cannot submit more than 20 blocks or publish directly', () => {
  assert.equal(MAX_CONTRIBUTION_BLOCKS, 20)
  const allowed = entry(Array.from({ length: 20 }, () => text()))
  const normalized = normalizeContribution({ ...allowed, published: true, reviewStatus: 'approved' })
  assert.equal(normalized.published, false)
  assert.equal(normalized.reviewStatus, 'pending')
  const oversized = entry([...allowed.blocks, text()])
  assert.deepEqual(validateLibraryEntry(oversized), [])
  assert.ok(validateLibraryEntry(oversized, undefined, MAX_CONTRIBUTION_BLOCKS).length)
  assert.throws(() => normalizeContribution(oversized), /invalid-content/)
})
