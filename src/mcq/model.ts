export interface McqQuestion {
  id: string
  subjectId: string
  number: number
  questionText: string
  options: { label: string; text: string }[]
  answers: { label: string; value: boolean }[]
  explanation: string
  tags: string[]
  explanationFigures?: { src: string; alt?: string; caption?: string }[]
}

export interface Attempt { choices: Record<string, boolean>; revealed: boolean }
export const EMPTY_ATTEMPT: Attempt = { choices: {}, revealed: false }
export type ViewMode = 'study' | 'list' | 'review' | 'exam'

export function validateQuestionBank(value: unknown, subjectId: string): McqQuestion[] {
  if (!Array.isArray(value) || !value.length) throw new Error('Soru içeriği okunamadı.')
  const ids = new Set<string>()
  for (const q of value) {
    if (!q || typeof q.id !== 'string' || ids.has(q.id) || q.subjectId !== subjectId || !Number.isInteger(q.number) || q.number < 1
      || typeof q.questionText !== 'string' || !q.questionText.trim() || typeof q.explanation !== 'string'
      || !Array.isArray(q.options) || q.options.length !== 5 || !Array.isArray(q.answers) || q.answers.length !== 5
      || !q.options.every((o: { label?: unknown; text?: unknown }) => typeof o.label === 'string' && typeof o.text === 'string')
      || new Set(q.options.map((o: { label: string }) => o.label)).size !== 5
      || !q.answers.every((a: { label?: unknown; value?: unknown }) => typeof a.value === 'boolean' && q.options.some((o: { label: string }) => o.label === a.label))
      || new Set(q.answers.map((a: { label: string }) => a.label)).size !== 5
      || !Array.isArray(q.tags) || !q.tags.every((tag: unknown) => typeof tag === 'string')
      || (q.explanationFigures !== undefined && (!Array.isArray(q.explanationFigures) || !q.explanationFigures.every((f: { src?: unknown; alt?: unknown; caption?: unknown }) =>
        typeof f.src === 'string' && /^\/mcq\/figures\/originals\/[a-z0-9-]+\.png$/.test(f.src)
        && (f.alt === undefined || typeof f.alt === 'string') && (f.caption === undefined || typeof f.caption === 'string'))))) {
      throw new Error('Soru içeriği doğrulanamadı.')
    }
    ids.add(q.id)
  }
  return [...value].sort((a, b) => a.number - b.number)
}

const normalize = (text: string) => text.toLocaleLowerCase('tr-TR').normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i')
export function filterQuestions(questions: McqQuestion[], query: string): McqQuestion[] {
  const term = normalize(query.trim())
  if (!term) return questions
  if (/^#?\d+$/.test(term)) return questions.filter(q => q.number === Number(term.replace('#', '')))
  return questions.filter(q => normalize([q.questionText, ...q.options.map(o => o.text), ...q.tags].join(' ')).includes(term))
}

export function scoreQuestion(question: McqQuestion, choices: Attempt['choices']) {
  let correct = 0, answered = 0
  for (const answer of question.answers) {
    if (typeof choices[answer.label] === 'boolean') {
      answered++
      if (choices[answer.label] === answer.value) correct++
    }
  }
  return { correct, answered, total: question.options.length }
}

export function shuffledQuestions(questions: McqQuestion[], random = Math.random): string[] {
  const ids = questions.map(q => q.id)
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
  }
  return ids
}
