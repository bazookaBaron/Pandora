// The jobs these answers mean right now: the number, what was searched, and the newest of them. Beside the questions from 860px.
import { useJobSearch } from '../../../lib/useJobs'
import { useMediaQuery } from '../../../lib/useMediaQuery'
import { CoLogo, Sk } from '../../kit'
import { posted } from '../jobs/format'
import { levelWords } from './answers'

export const matchWords = (m) => (m.what ? `${m.what}, ${m.where}` : m.where)
/** Why the number is about more than the titles that were chosen. */
const widened = (m) => (m.id === 'roles' || m.id === 'all' ? '' : `${m.exact ? `Only ${m.exact}` : 'None'} under ${m.exactWhat}, so this is the whole profession${m.id === 'wide' ? ' in the whole country' : ''}.`)

export default function Match({ match, a }) {
    const wide = useMediaQuery('(min-width: 860px)')
    const m = match.data
    const q = useJobSearch(m?.filters || {}, 'newest', { enabled: wide && !!m?.total })
    if (!wide) return null
    const jobs = (m?.total && q.data?.pages[0]?.jobs) || []
    return (
        <aside className={`ob-match ${match.busy ? 'is-busy' : ''}`} aria-label="Jobs for your answers">
            {m ? (
                <>
                    <p className="ob-big"><b className="num">{m.total.toLocaleString('en-IN')}</b><span>{m.total === 1 ? 'open job' : 'open jobs'}</span></p>
                    <p className="ob-for">{matchWords(m)}{a.years ? `, ${levelWords(a.years)}` : ''}</p>
                    {widened(m) && <p className="ob-why">{widened(m)}</p>}
                    <ul>
                        {jobs.slice(0, 9).map((j) => (
                            <li key={j.key}><CoLogo company={j.company} slug={j.company_slug} logo={j.companyLogo} domain={j.companyDomain} size={28} /><span><b>{j.title}</b><i>{[j.company, j.city?.label || j.location].filter(Boolean).join(', ')}</i></span><time className="num">{posted(j).short}</time></li>
                        ))}
                        {q.isPending && m.total > 0 && [0, 1, 2, 3, 4, 5].map((i) => <li key={i} aria-hidden="true"><Sk w={28} h={28} /><span><Sk w="70%" /></span></li>)}
                    </ul>
                </>
            ) : match.isError ? <p className="ob-why">The number of jobs could not be loaded. You can still go on.</p> : <div role="status" aria-label="Loading"><Sk w={140} h={40} /></div>}
        </aside>
    )
}
