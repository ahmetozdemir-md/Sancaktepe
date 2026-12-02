import { validateQuestionBank, type McqQuestion } from './model'

const loaders = {
  physiology: () => import('./data/physiology.json'),
  anatomy: () => import('./data/anatomy.json'),
  pharmacology: () => import('./data/pharmacology.json'),
  physics: () => import('./data/physics.json'),
  'clinical-anesthesia': () => import('./data/clinical-anesthesia.json'),
}
const pending = new Map<string, Promise<McqQuestion[]>>()

export function loadQuestions(subjectId: string): Promise<McqQuestion[]> {
  const loader = loaders[subjectId as keyof typeof loaders]
  if (!loader) return Promise.reject(new Error('Ders bulunamadı.'))
  const cached = pending.get(subjectId)
  if (cached) return cached
  const request = loader().then(module => validateQuestionBank(module.default, subjectId)).catch((error: unknown) => {
    pending.delete(subjectId)
    throw error
  })
  pending.set(subjectId, request)
  return request
}
