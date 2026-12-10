import { useId } from 'react'
import { dutyDateLabel, type DutySwap } from './dutySwaps'
import { buildSwapRoster, type SwapRosterAssistant, type SwapRosterDay } from './dutySwapRosterModel'
import './dutySwapRoster.css'

function Person({ person }: { person: SwapRosterAssistant }) {
  return <><span>{person.name}</span>{person.rank !== null ? <small>{person.rank}. kıdem</small> : null}</>
}

export default function DutySwapRoster({ request, days }: { request: DutySwap; days: SwapRosterDay[] }) {
  const headingId = useId()
  const roster = buildSwapRoster(request, days)
  return <section className="duty-swap-roster" aria-labelledby={headingId}>
    <div className="duty-swap-roster-heading"><h3 id={headingId}>{roster.days.length === 1 ? 'Günün nöbet ekibi' : 'İlgili günlerin nöbet ekipleri'}</h3><span>Yayımlanmış nöbet listesi</span></div>
    {roster.previewAvailable ? <p className="duty-swap-roster-hint">Değişecek iki yer aşağıda işaretli. Diğer nöbetçiler aynı kalır.</p> : !roster.pending ? <p className="duty-swap-roster-hint">Günün güncel kayıtları gösteriliyor; bu talep artık onay beklemiyor.</p> : null}
    {roster.mismatch ? <p className="duty-swap-roster-warning" role="status">Talepteki nöbetler güncel listeyle eşleşmiyor. Yanlış bir değişiklik göstermemek için yalnızca mevcut ekip gösteriliyor. Listeyi yenileyip kontrol et.</p> : null}
    <div className="duty-swap-roster-days">{roster.days.map(day => <section className="duty-swap-roster-day" key={day.date} aria-label={dutyDateLabel(day.date)}>
      <header><h4>{dutyDateLabel(day.date)}</h4>{day.available ? <span>{day.assistantCount} asistan</span> : null}</header>
      {day.available ? <div className="duty-swap-roster-sites">{day.groups.map(group => <section className="duty-swap-roster-site" key={group.site} aria-label={group.site}>
        <h5>{group.site}</h5>
        {group.rows.length ? <ul>{group.rows.map((row, index) => <li key={`${row.current.accountId ?? row.current.name}-${index}`} className={row.replacement ? 'duty-swap-roster-change' : 'duty-swap-roster-person'}>
          {row.replacement ? <><span className="duty-swap-roster-change-label">Değişecek</span><div className="duty-swap-roster-before"><span className="duty-swap-roster-caption">Mevcut</span><Person person={row.current} /></div><span className="duty-swap-roster-change-arrow" aria-hidden="true">↓</span><div className="duty-swap-roster-after"><span className="duty-swap-roster-caption">Onay sonrası</span><Person person={row.replacement} /></div></> : <Person person={row.current} />}
        </li>)}</ul> : <p className="duty-swap-roster-empty">Asistan nöbeti yok.</p>}
        {group.specialists.length ? <div className="duty-swap-roster-specialists"><h6>Nöbetçi uzmanlar</h6><ul>{group.specialists.map((person, index) => <li key={`${person.name}-${person.site}-${index}`}><span>{person.name}</span>{person.site !== group.site ? <small>{person.site.replace(/^Feriha\s+/, '')}</small> : null}</li>)}</ul></div> : null}
      </section>)}</div> : <p className="duty-swap-roster-empty">Bu tarihin nöbet listesi alınamadı. Yenile düğmesiyle tekrar yükleyebilirsin.</p>}
    </section>)}</div>
  </section>
}
