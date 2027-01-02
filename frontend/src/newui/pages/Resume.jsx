// Resume check: a PDF and a job ad in, a resume written for that job out (POST /api/generate). Demo: design/v3/pages/login.js
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { EVENTS, track } from '../../lib/analytics'
import { apiFetch, isUsageLimit } from '../../lib/apiClient'
import { resetText } from '../../lib/format'
import { authPathFor } from '../../lib/returnTo'
import { track as trackUi, TRACK } from '../../lib/track'
import { useEntitlements } from '../../lib/useEntitlements'
import { errorText, Icon, Page, Sk, State, toast } from '../kit'
import { adProblem, checksLeft, fileName, fileProblem, scores, words } from './resume/rules'
import './Resume.css'

const PROVIDER = 'gemini'

export default function Resume() {
    const { limits, usage, resolved, failed, refetch } = useEntitlements()
    const limit = limits.resume_optimizer_per_month
    return (
        <Page name="resume" title="Resume check">
            {!resolved ? <Loading /> : failed ? <State title="Your plan did not load" onRetry={refetch}>Check your connection, then try again.</State> : limit > 0 ? <Check limit={limit} usage={usage.resume_optimizer} /> : <Gate />}
        </Page>
    )
}

const Loading = () => <div className="rs rs-start" role="status" aria-label="Loading"><header className="rs-head"><h1>Resume check</h1></header><div className="rs-two"><div className="rs-sk"><Sk w="40%" /><Sk h={92} /></div><div className="rs-sk"><Sk w="30%" /><Sk h={196} /></div></div></div>

function Gate() {
    const { user } = useAuth()
    const at = useLocation()
    return (
        <div className="rs rs-gate">
            <h1>Resume check needs Pro</h1>
            <p>Add your resume and a job ad. You get a PDF written for that job, and a list of what is still missing.</p>
            <div className="rs-btns"><Link className="nui-btn" to="/pricing">See plans</Link>{!user && <Link className="rs-tx" to={authPathFor(at)}>Sign in</Link>}</div>
        </div>
    )
}

function Check({ limit, usage }) {
    const client = useQueryClient()
    const [file, setFile] = useState(null)
    const [jd, setJd] = useState('')
    const [name, setName] = useState('')
    const [company, setCompany] = useState('')
    const [bad, setBad] = useState({})
    const [busy, setBusy] = useState(false)
    const [err, setErr] = useState('')
    const [full, setFull] = useState(null) // the server said the month is used up: { used, limit, resetsAt }
    const [out, setOut] = useState(null)

    const go = async () => {
        setBusy(true); setErr(''); setFull(null)
        window.scrollTo(0, 0)
        trackUi(TRACK.CTA_CLICK, { id: 'resume_generate', section: 'me' })
        track(EVENTS.RESUME_OPTIMIZER_STARTED, { provider: PROVIDER })
        try {
            const form = new FormData()
            form.append('resume', file)
            form.append('jd', jd)
            form.append('provider', PROVIDER)
            if (name.trim()) form.append('name', name.trim())
            if (company.trim()) form.append('companyName', company.trim())
            const data = await apiFetch('/api/generate', { formData: form, timeout: 180_000 })
            download(data.pdfBase64, data.filename)
            setOut({ ...data, from: file.name, company: company.trim() })
            toast('Your new resume is downloaded')
            track(EVENTS.RESUME_OPTIMIZER_COMPLETED, { provider: PROVIDER, keyword_match: data?.metrics?.keywordMatchPercent ?? null, ats: data?.metrics?.atsPassChancePercent ?? null })
        } catch (e) {
            if (isUsageLimit(e)) setFull({ limit: e.limit, resetsAt: e.resetsAt })
            else setErr(errorText(e))
        } finally {
            setBusy(false)
            client.invalidateQueries({ queryKey: ['entitlements'] })
        }
    }

    if (busy) return <Wait />
    if (out) return <Result out={out} onBack={() => { setOut(null); window.scrollTo(0, 0) }} />

    const pick = (f) => { if (!f) return; const p = fileProblem(f); setBad((b) => ({ ...b, file: p })); if (!p) setFile(f) }
    const submit = (e) => {
        e.preventDefault()
        const b = { file: bad.file && !file ? bad.file : fileProblem(file), jd: adProblem(jd) }
        setBad(b)
        if (b.file || b.jd) return document.getElementById(b.file ? 'rs-file' : 'rs-jd')?.focus()
        go()
    }
    const left = checksLeft(usage, limit)
    return (
        <div className="rs rs-start">
            <header className="rs-head"><h1>Resume check</h1><p className="rs-q">Get your resume written for one job.</p></header>
            {err && <div className="rs-alert" role="alert"><Icon name="alert" /><p>{err}</p></div>}
            <form className="rs-two" noValidate onSubmit={submit}>
                <section aria-labelledby="rs-h1">
                    <h2 id="rs-h1">Your resume</h2>
                    <Drop file={file} bad={bad.file} onPick={pick} onClear={() => setFile(null)} />
                    <p className="rs-err" id="rs-fe" role="alert">{bad.file}</p>
                    <details className="rs-more">
                        <summary>File name</summary>
                        <label htmlFor="rs-n">Your name</label><input id="rs-n" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
                        <label htmlFor="rs-c">Company</label><input id="rs-c" value={company} onChange={(e) => setCompany(e.target.value)} autoComplete="off" />
                        <p>{fileName(name, company)}</p>
                        {!name.trim() && <p>Without a name we use the one in your resume.</p>}
                    </details>
                </section>
                <section aria-labelledby="rs-h2">
                    <h2 id="rs-h2"><label htmlFor="rs-jd">The job ad</label></h2>
                    <textarea id="rs-jd" placeholder="Paste the whole ad here" value={jd} aria-invalid={bad.jd ? true : undefined} aria-describedby="rs-je"
                        onChange={(e) => { setJd(e.target.value); if (bad.jd && !adProblem(e.target.value)) setBad({ ...bad, jd: '' }) }} />
                    <p className="rs-err" id="rs-je" role="alert">{bad.jd}</p>
                </section>
                <div className="rs-act">
                    {full ? <p role="alert"><b>You used all {full.limit ?? limit} checks this month.</b>{full.resetsAt && <> New ones come {resetText(full.resetsAt)}.</>} <Link to="/pricing">See plans</Link></p>
                        : <><button className="nui-btn">Write my resume</button>{left && <span className="num">{left.left} of {left.limit} left this month</span>}</>}
                </div>
            </form>
        </div>
    )
}

function Drop({ file, bad, onPick, onClear }) {
    const [over, setOver] = useState(false)
    const input = useRef(null)
    const choose = (e) => { onPick(e.target.files[0]); e.target.value = '' }
    return (
        <div onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); onPick(e.dataTransfer.files[0]) }}>
            {file && <div className="rs-file"><Icon name="file" /><b>{file.name}</b><button type="button" className="nui-ic" aria-label={`Remove ${file.name}`} onClick={() => { onClear(); input.current?.focus() }}><Icon name="x" /></button></div>}
            <label className={`rs-up${over ? ' is-over' : ''}${file ? ' is-small' : ''}`}>
                <Icon name="plus" /><span>{file ? 'Use another PDF' : 'Add a PDF'}</span>
                <input ref={input} id="rs-file" type="file" accept=".pdf,application/pdf" className="vh" aria-invalid={bad ? true : undefined} aria-describedby="rs-fe" onChange={choose} />
            </label>
        </div>
    )
}

// The paper being read, line by line. It takes 15 to 30 seconds.
const STEPS = [[0, 'Reading your resume'], [5, 'Comparing it with the ad'], [12, 'Writing the new version'], [35, 'Still working. Almost there']]
function Wait() {
    const [sec, setSec] = useState(0)
    useEffect(() => { const t = setInterval(() => setSec((s) => s + 1), 1000); return () => clearInterval(t) }, [])
    return (
        <div className="rs rs-wait">
            <div className="rs-say"><b role="status">{STEPS.findLast(([at]) => sec >= at)[1]}</b><span>About 30 seconds</span></div>
            <div className="rs-paper" aria-hidden="true">{[34, 62, 88, 74, 92, 80, 66, 90, 58, 84, 70].map((w, i) => <i key={w} style={{ width: `${w}%`, '--i': i }} />)}</div>
        </div>
    )
}

const Words = ({ title, icon, cls, items }) => items.length > 0 && (
    <section className={`rs-list ${cls}`}><h3>{title}</h3><ul>{items.map((t) => <li key={t}><Icon name={icon} /><span>{t}</span></li>)}</ul></section>
)

function Result({ out, onBack }) {
    const head = useRef(null)
    useEffect(() => { head.current?.focus({ preventScroll: true }) }, [])
    const w = words(out.metrics)
    const all = w.have.length + w.miss.length
    const rows = scores(out.metrics, out.beforeMetrics)
    return (
        <div className="rs rs-res">
            <header className="rs-head"><h1 ref={head} tabIndex={-1}>{out.company ? `Your resume for ${out.company}` : 'Your new resume'}</h1><p className="rs-q">Made from {out.from}. <button type="button" className="rs-tx" onClick={onBack}>Check another job</button></p></header>
            <section className="rs-mid" aria-label="Result">
                <div className="rs-get"><Icon name="file" /><p><b>{out.filename}</b><small>Downloaded</small></p><button type="button" className="nui-btn" onClick={() => { download(out.pdfBase64, out.filename); toast('Your new resume is downloaded') }}>Download again</button></div>
                <div className="rs-scores">
                    {rows.map((r) => (
                        <div key={r.label} className="rs-score">
                            <span>{r.label}</span>
                            <p className="num">{r.was !== null && <small><span className="vh">before </span>{r.was}%</small>}<b><span className="vh">now </span>{r.now}%</b></p>
                            <div className="rs-track" aria-hidden="true"><i style={{ width: `${r.now}%` }} />{r.was !== null && <em style={{ left: `${r.was}%` }} />}</div>
                        </div>
                    ))}
                </div>
                <p className="rs-est">Estimates{out.beforeMetrics && '. The line marks your old resume'}.</p>
                {w.notes && <section className="rs-notes"><h3>Notes</h3><p>{w.notes}</p></section>}
            </section>
            <section className="rs-asks" aria-label="What the job asks for">
                {all > 0 && <p className="rs-sum"><b className="num">{w.have.length} of {all}</b> <span>things this job asks for are in your new resume.</span></p>}
                <Words title="Needed, and you may not have it" icon="alert" cls="is-gap" items={w.gaps} />
                <Words title="Not in your resume" icon="x" cls="is-no" items={w.miss} />
                {w.miss.length > 0 && <p className="rs-est">If you have one of these, add it to your resume and check again.</p>}
                <Words title="In your resume" icon="check" cls="is-in" items={w.have} />
            </section>
        </div>
    )
}

function download(base64, filename) {
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: 'application/pdf' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: filename })
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
}
