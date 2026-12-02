import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { validateQuestionBank, filterQuestions, scoreQuestion, shuffledQuestions } from '../src/mcq/model.ts'

const read = path => JSON.parse(fs.readFileSync(new URL(path, import.meta.url), 'utf8'))
const manifest = read('../src/mcq/data/source-manifest.json')
const banks = manifest.subjects.map(subject => validateQuestionBank(read(`../src/mcq/data/${subject.id}.json`), subject.id))
const all = banks.flat()
const hash = value => crypto.createHash('sha256').update(value).digest('hex')

test('all 1000 questions, answers and explanations match the original MCQ bank exactly', () => {
  assert.equal(all.length, 1000)
  assert.equal(new Set(all.map(q => q.id)).size, all.length)
  for (const [i, subject] of manifest.subjects.entries()) assert.equal(banks[i].length, subject.count)
  const original = structuredClone(all).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  for (const q of original) for (const figure of q.explanationFigures ?? []) figure.src = figure.src.replace(/^\/mcq/, '')
  assert.equal(hash(JSON.stringify(original)), manifest.questionSha256)
})

test('every referenced diagram is copied without modification and remains a PNG under 1 MiB', () => {
  assert.equal(manifest.figures.length, 10)
  const referenced = new Set(all.flatMap(q => (q.explanationFigures ?? []).map(f => f.src)))
  for (const figure of manifest.figures) {
    assert.ok(referenced.has(figure.path))
    const content = fs.readFileSync(new URL(`../public${figure.path}`, import.meta.url))
    assert.equal(hash(content), figure.sha256)
    assert.equal(content.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.ok(content.length <= 1024 * 1024)
  }
})

test('false answers score correctly and unanswered statements are not counted as false', () => {
  const q = all.find(question => question.answers.some(a => a.value === false))
  assert.deepEqual(scoreQuestion(q, {}), { correct: 0, answered: 0, total: 5 })
  const choices = Object.fromEntries(q.answers.map(a => [a.label, a.value]))
  assert.deepEqual(scoreQuestion(q, choices), { correct: 5, answered: 5, total: 5 })
  const falseAnswer = q.answers.find(a => !a.value)
  assert.deepEqual(scoreQuestion(q, { [falseAnswer.label]: false }), { correct: 1, answered: 1, total: 5 })
})

test('question search supports numbers and Turkish letters without searching the answer key', () => {
  const q = { ...all[0], number: 80, questionText: 'İŞİTME, dolaşım ve çocuk', options: all[0].options.map(o => ({ ...o, text: 'Örnek ifade' })), tags: [], explanation: 'Gizli anahtar' }
  for (const term of ['80', '#80', 'İşitme', 'isitme', 'dolasim', 'cocuk']) assert.equal(filterQuestions([q], term).length, 1)
  assert.equal(filterQuestions([q], 'Gizli anahtar').length, 0)
  assert.equal(filterQuestions([q], '8').length, 0)
})

test('random exam order contains each subject question once and never mutates the bank', () => {
  const before = banks[0].map(q => q.id)
  const order = shuffledQuestions(banks[0], () => .25)
  assert.deepEqual(new Set(order), new Set(before))
  assert.notDeepEqual(order, before)
  assert.deepEqual(banks[0].map(q => q.id), before)
})

test('invalid answer keys, duplicate ids and external diagram URLs fail explicitly', () => {
  const q = structuredClone(all[0])
  assert.throws(() => validateQuestionBank([q, q], q.subjectId))
  assert.throws(() => validateQuestionBank([{ ...q, subjectId: 'wrong' }], q.subjectId))
  assert.throws(() => validateQuestionBank([{ ...q, answers: q.answers.map(() => q.answers[0]) }], q.subjectId))
  assert.throws(() => validateQuestionBank([{ ...q, explanationFigures: [{ src: 'https://example.org/tracker.png' }] }], q.subjectId))
})
