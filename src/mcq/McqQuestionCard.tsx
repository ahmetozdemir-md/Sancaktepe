import { useState } from 'react'
import { scoreQuestion, type Attempt, type McqQuestion } from './model'

interface Props {
  question: McqQuestion
  subjectName: string
  attempt: Attempt
  review: boolean
  onChange: (attempt: Attempt) => void
}

export default function McqQuestionCard({ question, subjectName, attempt, review, onChange }: Props) {
  const [explanationOpen, setExplanationOpen] = useState(true)
  const revealed = review || attempt.revealed
  const score = scoreQuestion(question, attempt.choices)
  const answers = new Map(question.answers.map(answer => [answer.label, answer.value]))
  return <article className="mcq-question" aria-labelledby={`mcq-question-${question.id}`}>
    <header className="mcq-question-heading">
      <span className="mcq-question-label">{subjectName} <span aria-hidden="true">/</span> Soru {question.number}</span>
      {revealed && !review ? <span className="mcq-result" role="status">{score.correct} / {score.total} doğru{score.answered < score.total ? ` · ${score.total - score.answered} boş` : ''}</span> : null}
    </header>
    <h3 id={`mcq-question-${question.id}`}>{question.questionText}</h3>
    <p className="mcq-answer-hint">Her ifadeyi ayrı ayrı doğru veya yanlış olarak değerlendir.</p>
    <div className="mcq-options">
      {question.options.map(option => {
        const answer = answers.get(option.label)!
        const chosen = attempt.choices[option.label]
        const isAnswered = typeof chosen === 'boolean'
        const result = revealed && !review ? !isAnswered ? 'empty' : chosen === answer ? 'correct' : 'incorrect' : ''
        return <fieldset key={option.label} className={`mcq-option ${result}`} disabled={revealed}>
          <legend><span className="mcq-option-letter">{option.label.toLocaleUpperCase('tr-TR')}</span> {option.text}</legend>
          <div className="mcq-option-controls">
            <div className="mcq-choice-pair">
              {[true, false].map(value => <label key={String(value)} className={`mcq-choice${chosen === value && !review ? ' selected' : ''}${revealed && answer === value ? ' answer' : ''}`}>
                <input type="radio" name={`mcq-${question.id}-${option.label}`} checked={!review && chosen === value}
                  aria-label={`${option.label.toUpperCase()}: ${value ? 'Doğru' : 'Yanlış'}`}
                  onChange={() => onChange({ choices: { ...attempt.choices, [option.label]: value }, revealed: false })} />
                <span>{value ? 'Doğru' : 'Yanlış'}</span>
              </label>)}
            </div>
            {revealed ? <span className={`mcq-option-result ${result}`}>
              {!review ? result === 'correct' ? '✓ Doğru yanıtladın. ' : result === 'incorrect' ? 'Yanıtın yanlış. ' : 'Boş bıraktın. ' : ''}
              Doğru yanıt: <strong>{answer ? 'Doğru' : 'Yanlış'}</strong>
            </span> : null}
          </div>
        </fieldset>
      })}
    </div>
    {!review ? <div className="mcq-question-actions">
      <button type="button" className={revealed ? 'ghost-button' : ''} onClick={() => {
        setExplanationOpen(true)
        onChange(revealed ? { choices: {}, revealed: false } : { ...attempt, revealed: true })
      }}>{revealed ? 'Yeniden çöz' : score.answered ? 'Cevapları kontrol et' : 'Yanıtları göster'}</button>
      {!revealed ? <span>{score.answered} / {score.total} ifade yanıtlandı</span> : null}
    </div> : null}
    {revealed ? <section className="mcq-explanation">
      <button type="button" className="mcq-explanation-toggle" aria-expanded={explanationOpen} aria-controls={`mcq-explanation-${question.id}`} onClick={() => setExplanationOpen(!explanationOpen)}>
        <span>Açıklama</span><span aria-hidden="true">{explanationOpen ? '−' : '+'}</span>
      </button>
      <div id={`mcq-explanation-${question.id}`} hidden={!explanationOpen}>
        {question.explanationFigures?.map(figure => <figure key={figure.src}>
          <a href={figure.src} target="_blank" rel="noopener noreferrer" aria-label={`${figure.alt || 'Soru görseli'}: büyük aç`}>
            <img src={figure.src} alt={figure.alt || `${subjectName} ${question.number}. soru görseli`} loading="lazy" />
          </a>
          {figure.caption ? <figcaption>{figure.caption}</figcaption> : null}
        </figure>)}
        {question.explanation.split(/\r?\n\s*\n/).map((paragraph, i) => <p key={i}>{paragraph}</p>)}
      </div>
    </section> : null}
  </article>
}
