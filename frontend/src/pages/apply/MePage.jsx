import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowRight, Check, Code, FileText, KeyRound, LifeBuoy, LogOut, Mail, MessageSquareText, Pencil, SunMoon, BadgeCheck } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { useTheme } from '../../contexts/ThemeContext'
import { supabase } from '../../lib/supabase'
import { errorText } from '../../lib/errorText'
import { toast } from '../../lib/toast'
import { useFieldQuestions, useRoleCatalog, useSetExperience } from '../../lib/allRoles'
import { useAnswers, useWallet } from '../../lib/useAutoApply'
import { rememberExperience } from '../../lib/homeRoute'
import { num, rupees } from '../autoapply/ui'
import WalletTopUp from '../autoapply/WalletTopUp'
import AvatarEditor from '../profile/AvatarEditor'
import { Btn, Card, Chevron, Err, Failed, Pill, Skeleton, Stats, Tile, plural } from './kit'
import { COUNTRY, ratePaise, sameRate, useReady } from './data'
import { SETUP_GROUPS, linkForMissing, openIn, summaryOf } from './setupGroups'
import { useResumeFile } from './useResumeFile'
import ForwardCard from './ForwardCard'
import { Page } from './Shell'

const PLAN = { pro: 'Pro', max: 'Max' }
const Row = ({ to, icon, title, end }) => <li><Link className="vr-row" to={to}><Tile icon={icon} tone="quiet" /><span className="vr-row-t">{title}</span>{end && <span className="vr-row-e">{end}</span>}<Chevron /></Link></li>

/** A labelled fact that opens the screen where it is changed. */
function Fact({ to, label, children, open = 0, quiet }) {
    return (
        <li>
            <Link className="vr-fact" to={to}>
                <span className="vr-fact-k">{label}</span>
                <span className="vr-fact-v">{children || (open && !quiet ? <b className="vr-fact-add">Add</b> : !open && <em>Not added</em>)}{open > 0 && (children || quiet) && <span className={`vr-fact-open${quiet ? ' is-quiet' : ''}`}>{open} {quiet ? 'not answered' : 'missing'}</span>}</span>
                <Chevron />
            </Link>
        </li>
    )
}

function Name({ user }) {
    const saved = user?.user_metadata?.full_name || user?.user_metadata?.name || ''
    const [draft, setDraft] = useState(null)
    const [busy, setBusy] = useState(false)
    const [err, setErr] = useState(null)
    async function save(e) {
        e.preventDefault()
        const name = draft.trim()
        if (!name) { setErr('Enter your name.'); return }
        if (name === saved) { setDraft(null); return }
        setBusy(true)
        const { error } = await supabase.auth.updateUser({ data: { full_name: name } }).catch((x) => ({ error: x }))
        setBusy(false)
        if (error) { setErr(errorText(error)); return }
        setDraft(null)
        toast.success('Name updated.')
    }
    if (draft === null) return <div className="vr-me-name"><h2>{saved || 'Add your name'}</h2><button type="button" className="vr-ico" aria-label="Change your name" onClick={() => { setErr(null); setDraft(saved) }}><Pencil size={14} aria-hidden="true" /></button></div>
    return (
        <form className="vr-me-edit" onSubmit={save}>
            <label className="sys-sr" htmlFor="me-name">Your name</label>
            <input id="me-name" className="vr-input" value={draft} maxLength={80} autoComplete="name" autoFocus aria-invalid={!!err} aria-describedby={err ? 'me-name-e' : undefined} onChange={(e) => { setDraft(e.target.value); setErr(null) }} onKeyDown={(e) => { if (e.key === 'Escape') setDraft(null) }} />
            <Btn auto type="submit" busy={busy}>Save</Btn><Btn auto line disabled={busy} onClick={() => setDraft(null)}>Cancel</Btn>
            <Err id="me-name-e">{err}</Err>
        </form>
    )
}

function Password() {
    const [open, setOpen] = useState(false)
    const [pw, setPw] = useState('')
    const [show, setShow] = useState(false)
    const [busy, setBusy] = useState(false)
    const [err, setErr] = useState(null)
    async function save(e) {
        e.preventDefault()
        if (pw.length < 8) { setErr('Use at least 8 characters.'); return }
        setBusy(true)
        const { error } = await supabase.auth.updateUser({ password: pw }).catch((x) => ({ error: x }))
        setBusy(false)
        if (error) { setErr(errorText(error)); return }
        setPw(''); setOpen(false)
        toast.success('Password updated.')
    }
    return (
        <li>
            <button type="button" className="vr-row" aria-expanded={open} onClick={() => { setOpen(!open); setErr(null) }}><Tile icon={KeyRound} tone="quiet" /><span className="vr-row-t">Password</span><span className="vr-row-e">{open ? 'Close' : 'Change'}</span></button>
            {open && (
                <form className="vr-me-pw" onSubmit={save}>
                    <div className="vr-sec-h"><label className="vr-label" htmlFor="me-pw">New password</label><button type="button" className="vr-link" aria-pressed={show} onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button></div>
                    <input id="me-pw" className="vr-input" type={show ? 'text' : 'password'} autoComplete="new-password" autoFocus value={pw} aria-invalid={!!err} aria-describedby={err ? 'me-pw-e' : 'me-pw-h'} onChange={(e) => { setPw(e.target.value); setErr(null) }} />
                    {err ? <Err id="me-pw-e">{err}</Err> : <p className="vr-small" id="me-pw-h">At least 8 characters.</p>}
                    <Btn auto type="submit" busy={busy}>Update password</Btn>
                </form>
            )}
        </li>
    )
}

/** How complete the profile is, and the one thing to do next. */
function Complete({ me, ready, missing }) {
    if (!me) return <div className="vr-me-done"><span className="vr-sk" style={{ height: 14, width: '70%' }} /><span className="vr-sk" style={{ height: 6 }} /></div>
    if (ready) return <div className="vr-me-done"><p className="vr-me-ok"><Check size={16} aria-hidden="true" />Ready to apply</p><p className="vr-small">Everything job forms need is filled in.</p></div>
    const pct = Math.max(0, Math.min(99, Math.round(Number(me.readiness?.pct) || 0)))
    const m = missing.find((x) => linkForMissing(x.key))
    return (
        <div className="vr-me-done">
            <div className="vr-sec-h"><strong>{pct}% complete</strong>{missing.length > 0 && <span className="vr-count">{plural(missing.length, 'thing')} left</span>}</div>
            <div className="vr-bar-line" role="progressbar" aria-label="Profile complete" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>
            <Link className="vr-me-next" to={m ? linkForMissing(m.key, { edit: true }) : '/apply/setup'}>{m ? `Next: ${m.label}` : 'Finish your setup'}<ArrowRight size={14} aria-hidden="true" /></Link>
        </div>
    )
}

/** Balance, what it pays for, and the two things to do with it. */
function WalletBlock({ w }) {
    const [adding, setAdding] = useState(false)
    const d = w.data
    const rate = ratePaise({ wallet: d })
    const n = d && rate ? Math.floor(d.balance_paise / rate) : null
    return (
        <Card id="wallet" title="Wallet" action={<Link className="vr-link" to="/apply/wallet">See history</Link>}>
            {!d ? (w.isError ? <Failed err={w.error} onRetry={w.refetch} title="The wallet did not load" /> : <Skeleton rows={3} />) : (
                <div className="vr-walb">
                    <div><p className="vr-small">Balance</p><p className="vr-big">{rupees(d.balance_paise)}</p></div>
                    <Stats items={[[sameRate({ wallet: d }) ? 'Applications left' : 'Applications, at least', n === null ? '–' : num(n)], ['Set aside', rupees(d.held_paise || 0)]]} />
                    <Btn onClick={() => setAdding(true)}>Add money</Btn>
                    {n === 0 && <p className="vr-small vr-walb-low">Not enough for an application yet.</p>}
                </div>
            )}
            <WalletTopUp open={adding} wallet={d} onClose={() => setAdding(false)} />
        </Card>
    )
}

export default function MePage({ state }) {
    const { user, logout } = useAuth()
    const { theme, toggleTheme } = useTheme()
    const navigate = useNavigate()
    const { hash } = useLocation()
    const file = useResumeFile()
    const swap = useSetExperience()
    const extra = useFieldQuestions()
    const cat = useRoleCatalog()
    const answers = useAnswers()
    const wallet = useWallet()
    const { me, ready, missing } = useReady()
    const [err, setErr] = useState(null)
    const [leaving, setLeaving] = useState(false)
    useEffect(() => { if (hash === '#resume') document.getElementById('resume')?.scrollIntoView({ block: 'center' }) }, [hash])

    const row = state.row
    const saved = answers.data?.answers
    const field = cat.data?.fields.find((f) => f.id === row.field_id)
    const years = row.years ? (row.years === '0' ? 'Entry level' : `${row.years.replace('-', '–')} years`) : null
    const places = [...(row.cities?.length ? row.cities : [COUNTRY[row.country]]), row.remote && 'Remote'].filter(Boolean)
    const plan = me.data?.plan
    const qs = extra.data?.questions || []
    const given = qs.filter((q) => String(extra.data.answers?.[q.key] || '').trim()).length
    const oauth = (user?.app_metadata?.provider || 'email') !== 'email'

    async function toTech() {
        setErr(null)
        try { await swap.mutateAsync('tech'); rememberExperience(user?.id, 'tech'); navigate('/') } catch (e) { setErr(errorText(e)) }
    }
    async function leave() {
        setLeaving(true)
        try { await logout() } finally { setLeaving(false) }
    }
    return (
        <Page title="Profile">
            <h1 className="vr-only-web">Profile</h1>
            <section className="vr-card vr-me" aria-label="You">
                <div className="vr-me-who">
                    <AvatarEditor user={user} />
                    <div><Name key={user?.id} user={user} /><p className="vr-sub">{user?.email}</p>
                        <p className="vr-me-tags">{plan && <Pill tone={PLAN[plan] ? 'pop' : undefined}>{PLAN[plan] || 'Free'} plan</Pill>}{field && <span className="vr-small">{field.label}</span>}</p></div>
                </div>
                <Complete me={me.data} ready={ready} missing={missing} />
            </section>
            <WalletBlock w={wallet} />
            <div className="vr-cols is-two vr-me-cols">
                <div>
                    <Card flush id="wanted" title="Jobs you want">
                        <ul className="vr-facts">
                            <Fact to="/welcome/3?edit=1" label="Roles"><span className="vr-chips is-tight">{row.roles.map((r) => <span className="vr-tag" key={r}>{r}</span>)}</span></Fact>
                            <Fact to="/welcome/4?edit=1" label="Location">{places.join(', ')}</Fact>
                            <Fact to="/welcome/4?edit=1" label="Experience">{years}</Fact>
                            <Fact to="/welcome/2?edit=1" label="Field now">{field?.label}</Fact>
                        </ul>
                    </Card>
                    <Card flush id="details" title="Your details" action={<span className="vr-small">Used to fill job forms</span>}>
                        {!saved ? (answers.isError ? <div className="vr-card-b"><Err>{errorText(answers.error)}</Err><Btn line onClick={() => answers.refetch()}>Try again</Btn></div> : <div className="vr-card-b" role="status" aria-label="Loading">{[70, 55, 80, 60].map((w) => <span key={w} className="vr-sk" style={{ height: 14, width: `${w}%` }} />)}</div>) : (
                            <ul className="vr-facts">
                                {SETUP_GROUPS.filter((g) => FACT[g.id]).map((g) => <Fact key={g.id} to={`/apply/setup?step=${g.id}&edit=1`} label={FACT[g.id]} open={openIn(g, saved)} quiet={ready}>{g.id === 'forms' ? !openIn(g, saved) && 'Answered' : summaryOf(g.id, saved)}</Fact>)}
                                {qs.length > 0 && <Fact to="/apply/questions" label="For your roles">{given ? `${given} of ${qs.length} answered` : 'Licences, tools, shifts (optional)'}</Fact>}
                            </ul>
                        )}
                    </Card>
                </div>
                <div>
                    <Card id="resume" title="Resume" action={file.onFile && <Pill tone="green">Added</Pill>}>
                        <label className={`vr-cv${file.onFile ? '' : ' is-empty'}`} htmlFor="me-cv">
                            <Tile icon={FileText} tone={file.onFile ? 'green' : undefined} />
                            <span className="vr-row-t"><strong>{file.busy ? 'Uploading and reading…' : file.onFile ? `Your resume (${/\.docx$/i.test(me.data?.resume_path || '') ? 'DOCX' : 'PDF'})` : 'Upload your resume'}</strong><small>{file.onFile ? 'Sent with every application' : 'PDF or DOCX, up to 5 MB'}</small></span>
                            <span className="vr-cv-act" aria-hidden="true">{file.busy ? <span className="vr-spin" /> : file.onFile ? 'Replace' : 'Choose file'}</span>
                        </label>
                        <input id="me-cv" className="sys-sr" type="file" accept=".pdf,.docx" disabled={file.busy} aria-label={file.onFile ? 'Replace your resume' : 'Upload your resume'} onChange={(e) => { file.pick(e.target.files?.[0]); e.target.value = '' }} />
                        <Err>{file.error}</Err>
                    </Card>
                    <ForwardCard always />
                    <Card flush title="Activity">
                        <ul className="vr-list">
                            <Row to="/autoapply/answers" icon={MessageSquareText} title="Answers we gave" />
                            <Row to="/autoapply/inbox" icon={Mail} title="Emails from companies" />
                            <Row to="/pricing" icon={BadgeCheck} title="Plan" end={plan && (PLAN[plan] || 'Free')} />
                        </ul>
                    </Card>
                    <Card flush title="Account">
                        <ul className="vr-list">
                            {!oauth && <Password />}
                            <li><button type="button" className="vr-row" onClick={toggleTheme}><Tile icon={SunMoon} tone="quiet" /><span className="vr-row-t">Theme</span><span className="vr-row-e">{theme === 'light' ? 'Light' : 'Dark'}</span></button></li>
                            <li><button type="button" className="vr-row" onClick={toTech} disabled={swap.isPending}><Tile icon={Code} tone="quiet" /><span className="vr-row-t">Switch to interview prep</span><Chevron /></button>{err && <div className="vr-more"><Err>{err}</Err></div>}</li>
                            <Row to="/contact" icon={LifeBuoy} title="Help" />
                            <li><button type="button" className="vr-row is-out" onClick={leave} disabled={leaving}><Tile icon={LogOut} tone="quiet" /><span className="vr-row-t">{leaving ? 'Signing out…' : 'Sign out'}</span></button></li>
                        </ul>
                    </Card>
                </div>
            </div>
        </Page>
    )
}

const FACT = { you: 'Contact', home: 'Home', work: 'Work now', pay: 'Notice and pay', study: 'Education', permit: 'Work permit', forms: 'Form questions' }
