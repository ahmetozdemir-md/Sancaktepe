import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import subjects from './data/subjects.json'
import { loadQuestions } from './questionBank'
import { EMPTY_ATTEMPT, filterQuestions, shuffledQuestions, type Attempt, type McqQuestion, type ViewMode } from './model'
import McqQuestionCard from './McqQuestionCard'
import './mcq.css'

function ExamClock({ startedAt, active }: { startedAt: number; active: boolean }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000))
  return <span className="mcq-clock" aria-label="Geçen süre">Süre <strong>{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</strong></span>
}

export default function McqPanel({ active = true }: { active?: boolean }) {
  const [subjectId, setSubjectId] = useState(subjects[0].id)
  const [loaded, setLoaded] = useState<{ subjectId: string; questions: McqQuestion[]; error: string }>({ subjectId: '', questions: [], error: '' })
  const [retry, setRetry] = useState(0)
  const [mode, setMode] = useState<ViewMode>('study')
  const [query, setQuery] = useState('')
  const [position, setPosition] = useState(0)
  const [jump, setJump] = useState('')
  const [jumpError, setJumpError] = useState('')
  const [attempts, setAttempts] = useState<Record<string, Attempt>>({})
  const [examAttempts, setExamAttempts] = useState<Record<string, Attempt>>({})
  const [exam, setExam] = useState<{ ids: string[]; startedAt: number }>({ ids: [], startedAt: 0 })
  const subjectButtons = useRef<(HTMLButtonElement | null)[]>([])
  const questionRegion = useRef<HTMLDivElement>(null)
  const subject = subjects.find(item => item.id === subjectId)!
  const ready = loaded.subjectId === subjectId
  const questions = useMemo(() => ready ? loaded.questions : [], [ready, loaded.questions])

  useEffect(() => {
    let cancelled = false
    loadQuestions(subjectId).then(questions => {
      if (!cancelled) setLoaded({ subjectId, questions, error: '' })
    }).catch(() => {
      if (!cancelled) setLoaded({ subjectId, questions: [], error: 'Sorular yüklenemedi. Bağlantını kontrol edip yeniden dene.' })
    })
    return () => { cancelled = true }
  }, [subjectId, retry])

  const visible = useMemo(() => {
    if (mode !== 'exam') return filterQuestions(questions, query)
    const byId = new Map(questions.map(question => [question.id, question]))
    return exam.ids.map(id => byId.get(id)).filter((q): q is McqQuestion => Boolean(q))
  }, [questions, query, mode, exam.ids])
  const single = mode === 'study' || mode === 'exam'
  const pageSize = single ? 1 : mode === 'review' ? 5 : 10
  const maxPosition = Math.max(0, Math.ceil(visible.length / pageSize) - 1)
  const currentPosition = Math.min(position, maxPosition)
  const displayed = visible.slice(currentPosition * pageSize, (currentPosition + 1) * pageSize)
  const activeAttempts = mode === 'exam' ? examAttempts : attempts
  const setActiveAttempts = mode === 'exam' ? setExamAttempts : setAttempts

  function chooseSubject(id: string) {
    if (id === subjectId) return
    setSubjectId(id); setMode('study'); setQuery(''); setPosition(0); setJump(''); setJumpError('')
    setExam({ ids: [], startedAt: 0 }); setExamAttempts({})
  }
  function navigate(next: number) {
    setPosition(next); setJumpError(''); setJump('')
    questionRegion.current?.focus({ preventScroll: true })
    questionRegion.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }
  function subjectKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === 'ArrowRight' ? (index + 1) % subjects.length : event.key === 'ArrowLeft' ? (index + subjects.length - 1) % subjects.length : event.key === 'Home' ? 0 : event.key === 'End' ? subjects.length - 1 : -1
    if (next < 0) return
    event.preventDefault(); chooseSubject(subjects[next].id); subjectButtons.current[next]?.focus()
  }
  function chooseMode(next: ViewMode) {
    if (next === 'exam' && !exam.ids.length) setExam({ ids: shuffledQuestions(questions), startedAt: Date.now() })
    setMode(next); setPosition(0); setQuery(''); setJump(''); setJumpError('')
  }
  const navigation = <nav className="mcq-navigation" aria-label={single ? 'Sorular arasında gezinme' : 'Soru sayfaları'}>
    <button type="button" className="ghost-button" disabled={currentPosition === 0} onClick={() => navigate(currentPosition - 1)}>← Önceki</button>
    <span aria-live="polite">{single ? `${currentPosition + 1} / ${visible.length}` : `${currentPosition * pageSize + 1}–${Math.min((currentPosition + 1) * pageSize, visible.length)} / ${visible.length}`}</span>
    <button type="button" className="ghost-button" disabled={currentPosition >= maxPosition} onClick={() => navigate(currentPosition + 1)}>Sonraki →</button>
  </nav>

  return <section className="card mcq-panel" aria-labelledby="mcq-title">
    <header className="mcq-heading"><div><p className="eyebrow">ÇALIŞMA ALANI</p><h2 id="mcq-title">MCQ</h2><p>Dersini seç, soruları çöz ve açıklamalarla tekrar et.</p></div><span className="mcq-heading-icon" aria-hidden="true">Q</span></header>
    <div className="mcq-subjects" role="tablist" aria-label="MCQ dersleri">
      {subjects.map((item, index) => <button key={item.id} type="button" role="tab" id={`mcq-tab-${item.id}`} aria-selected={subjectId === item.id} aria-controls="mcq-subject-content" tabIndex={subjectId === item.id ? 0 : -1}
        ref={element => { subjectButtons.current[index] = element }} onKeyDown={event => subjectKey(event, index)} onClick={() => chooseSubject(item.id)}>{item.name}</button>)}
    </div>
    <div id="mcq-subject-content" role="tabpanel" aria-labelledby={`mcq-tab-${subjectId}`}>
      <div className="mcq-toolbar">
        <div className="mcq-subject-title"><h3>{subject.name}</h3>{ready && !loaded.error ? <span>{questions.length} soru</span> : null}</div>
        <label className="mcq-view-select">Görünüm<select value={mode} disabled={!ready || Boolean(loaded.error)} onChange={event => chooseMode(event.target.value as ViewMode)}>
          <option value="study">Soru çöz</option><option value="list">Liste</option><option value="review">Hızlı tekrar</option><option value="exam">Karışık sınav</option>
        </select></label>
      </div>
      {mode === 'exam' ? <div className="mcq-search-row"><p>Bu dersteki sorular karışık sırada. Yanıtlarını her soruda kontrol edebilirsin.</p><ExamClock startedAt={exam.startedAt} active={active} /><button type="button" className="ghost-button" onClick={() => {
        if (Object.keys(examAttempts).length && !window.confirm('Bu sınavdaki yanıtlar temizlenip yeni bir sıra oluşturulsun mu?')) return
        setExam({ ids: shuffledQuestions(questions), startedAt: Date.now() }); setExamAttempts({}); setPosition(0); setJump(''); setJumpError('')
      }}>Yeni sınav</button></div> : <div className="mcq-search-row"><label className="mcq-search"><span>Soru bul</span><input type="search" aria-label="Soru bul" value={query} onChange={event => { setQuery(event.target.value); setPosition(0); setJumpError('') }} placeholder="Kelime veya soru numarası…" autoComplete="off" /></label>
        {query ? <button type="button" className="ghost-button" onClick={() => { setQuery(''); setPosition(0) }}>Aramayı temizle</button> : null}
      </div>}
      {!ready ? <div className="mcq-empty" role="status">{subject.name} soruları yükleniyor…</div> : loaded.error ? <div className="mcq-empty" role="alert"><p>{loaded.error}</p><button type="button" onClick={() => { setLoaded({ subjectId: '', questions: [], error: '' }); setRetry(value => value + 1) }}>Yeniden dene</button></div> : !visible.length ? <div className="mcq-empty" role="status"><h3>Soru bulunamadı</h3><p>Başka bir kelime veya soru numarası dene.</p></div> : <>
        <div className="mcq-position-bar"><p>{mode === 'review' ? 'Yanıtlar ve açıklamalar açık.' : 'Her soruda beş doğru / yanlış ifadesi bulunur.'}</p>
          {single ? <form className="mcq-jump" onSubmit={event => {
            event.preventDefault(); const number = Number(jump)
            const index = mode === 'exam' ? number - 1 : visible.findIndex(q => q.number === number)
            if (!Number.isInteger(number) || number < 1 || index < 0 || index >= visible.length) { setJumpError('Geçerli bir soru numarası gir. Arama açıksa soru sonuçlarda bulunmalı.'); return }
            navigate(index)
          }}><label htmlFor="mcq-jump">{mode === 'exam' ? 'Sıraya git' : 'Soruya git'}</label><input id="mcq-jump" type="number" min="1" step="1" value={jump} onChange={event => setJump(event.target.value)} aria-describedby={jumpError ? 'mcq-jump-error' : undefined} aria-invalid={Boolean(jumpError)} /><button type="submit" className="ghost-button">Git</button></form> : null}
        </div>
        {jumpError ? <p id="mcq-jump-error" className="mcq-error" role="alert">{jumpError}</p> : null}
        <div className="mcq-question-region" ref={questionRegion} tabIndex={-1} aria-label={`${subject.name} soruları`}>
          {displayed.map(question => <McqQuestionCard key={question.id} question={question} subjectName={subject.name} attempt={activeAttempts[question.id] ?? EMPTY_ATTEMPT} review={mode === 'review'} onChange={attempt => setActiveAttempts(previous => ({ ...previous, [question.id]: attempt }))} />)}
        </div>
        {navigation}
      </>}
    </div>
  </section>
}
