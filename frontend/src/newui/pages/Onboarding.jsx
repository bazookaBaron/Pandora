// The first questions, for everyone: /welcome/work, /experience, /places, /resume. ?edit=1 on a finished account changes one of them and goes back.
// Answers are kept in this browser at once and in the account with every Continue, so a later visit goes on from there.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { fieldErrors, useCompleteOnboarding, useSaveStep } from '../../lib/allRoles'
import { EVENTS, track } from '../../lib/analytics'
import { forgetReturnTo, peekReturnTo } from '../../lib/returnTo'
import { AUTOAPPLY_ENABLED } from '../../lib/sections'
import { useAutoApplyMe } from '../../lib/useAutoApply'
import { errorText, getStored, Icon, Mark, Page, setStored, Sk, State, toast, useStored } from '../kit'
import { useWelcome } from '../onboarding'
import { guessRegion } from './jobs/state'
import { count } from './jobs/format'
import { fillFrom, fromResume, fromRow, jobsLink, openStep, placesText, stepOf, STEPS, yearsText } from './onboarding/answers'
import { useMatch, useResume } from './onboarding/data'
import Match, { matchWords } from './onboarding/Match'
import Work from './onboarding/Work'
import Experience from './onboarding/Experience'
import Places from './onboarding/Places'
import ResumeStep from './onboarding/ResumeStep'
import './Onboarding.css'

const TITLE = { work: 'What work are you looking for?', experience: 'How much experience do you have?', places: 'Where do you want to work?', resume: 'Add your resume' }
const NUMBER = { work: 3, experience: 4, places: 4, resume: 5 }
const here = () => getStored('jobs.region') || guessRegion(Intl.DateTimeFormat().resolvedOptions().timeZone)
const shortOf = { work: (a) => (a.roles.length > 1 ? `${a.roles[0]} +${a.roles.length - 1}` : a.roles[0]), experience: (a) => yearsText(a.years), places: placesText }

const Head = ({ children }) => <header className="ob-head"><span className="ob-logo"><Mark size={24} />Vloombox</span>{children}</header>

// The site puts up a new page for every address, so what one visit knows beyond the saved answers is kept here between the steps.
let visit = null
const visitOf = (uid, hadFile) => (visit?.uid === uid ? visit : (visit = { uid, hadFile, read: null, step: null }))

export default function Onboarding() {
    const w = useWelcome()
    const { user } = useAuth()
    const me = useAutoApplyMe()
    if (w.error?.code === 'not_enabled' && !w.state) return <Navigate to="/jobs" replace />
    if (w.error && !w.state) return <Page name="onboarding" title="Your job search" foot={false}><Head><button type="button" className="nui-btn is-text" onClick={w.leave}>Skip</button></Head><State title="This did not load" error={w.error} onRetry={w.retry} /></Page>
    if (!w.state || (AUTOAPPLY_ENABLED && me.isPending && me.fetchStatus !== 'paused')) return <Page name="onboarding" title="Your job search" foot={false}><Head /><div className="ob-load" role="status" aria-label="Loading"><Sk w="62%" h={22} /><Sk h={42} />{[0, 1, 2, 3, 4, 5].map((i) => <Sk key={i} h={28} />)}</div></Page>
    return <Steps key={user.id} w={w} uid={user.id} canUpload={AUTOAPPLY_ENABLED && !me.isError} onFile={!!me.data?.resume_path} />
}

function Steps({ w, uid, canUpload, onFile }) {
    const { step: param } = useParams()
    const [params] = useSearchParams()
    const navigate = useNavigate()
    const { key } = useLocation()
    const saved = w.state.row
    const edit = params.get('edit') === '1' && !!w.state.finished
    const [draft, setDraft] = useStored(`welcome.draft.${uid}`)
    const a = useMemo(() => draft || fromRow(saved, here()), [draft, saved])
    const save = useSaveStep()
    const complete = useCompleteOnboarding()
    const resume = useResume()
    const [now] = useState(() => visitOf(uid, onFile))
    const { hadFile } = now
    const [read, setRead] = useState(now.read) // what the file sent on this visit says
    const [wrong, setWrong] = useState(null)
    const [busy, setBusy] = useState(false)
    const match = useMatch(a)
    const title = useRef(null)
    const set = (next) => { setDraft(next); setWrong(null) }

    const steps = STEPS.map(([id]) => id).filter((id) => id !== 'resume' || (canUpload && !hadFile))
    const open = openStep(a)
    const reach = open === 'places' ? steps.length - 1 : steps.indexOf(open)
    const asked = stepOf(param)
    const at = asked ? steps.indexOf(asked) : -1
    const step = at >= 0 && (edit || at <= reach) ? asked : null
    const last = at === steps.length - 1

    useEffect(() => {
        if (!step) return
        setWrong(null)
        track(EVENTS.ONBOARDING_STEP_VIEWED, { step: NUMBER[step] })
        const before = visitOf(uid, false).step
        visit.step = step
        if (!before || before === step) return
        window.scrollTo(0, 0)
        title.current?.focus({ preventScroll: true })
    }, [step, uid])

    // a finished account that opens /welcome looks through its answers from the start
    if (!step) return <Navigate to={`/welcome/${w.state.finished && !asked ? 'work' : open}${edit ? '?edit=1' : ''}`} replace />
    const go = (id) => navigate(`/welcome/${id}`)
    const back = () => (key !== 'default' ? navigate(-1) : edit ? navigate('/profile', { replace: true }) : navigate(`/welcome/${steps[at - 1]}`, { replace: true }))

    async function put(id) {
        if (!w.state.enabled) return
        if (id === 'work') {
            if (!saved?.goal) await save.mutateAsync({ step: 1, goal: 'apply' })
            await save.mutateAsync({ step: 2, field_id: a.field })
            await save.mutateAsync({ step: 3, roles: a.roles })
        } else await save.mutateAsync({ step: 4, years: a.years, country: a.country, cities: a.cities, remote: a.remote })
        track(EVENTS.ONBOARDING_STEP_SAVED, { step: NUMBER[id] })
    }
    async function next() {
        if (busy || resume.busy) return
        const missing = step === 'work' ? (!a.roles.length ? 'Choose at least one job title.' : !a.field ? 'Choose the profession this title belongs to.' : '') : step === 'experience' && !a.years ? 'Choose your experience.' : ''
        if (missing) { setWrong(missing); document.querySelector('.p-onboarding [data-first]')?.focus(); return }
        // a save waits for the connection without a word, so say it here; the answers are kept in this browser
        if (!navigator.onLine) { setWrong('You are offline. Your answers are kept, go on when you are back online.'); return }
        setBusy(true); setWrong(null)
        try {
            await put(step)
            // the resume can add a job title on the last step
            if (step === 'resume' && read) await put('work')
            if (!edit && !last) { go(steps[at + 1]); return }
            if (w.state.enabled) {
                const d = await complete.mutateAsync()
                if (!edit) track(EVENTS.ONBOARDING_COMPLETED, { experience: d?.experience || null, goal: 'apply', field: a.field, roles: a.roles.length, has_cv: hadFile || !!read })
            }
            setStored('jobs.region', a.country)
            visit = null
            if (edit) { toast.success('Saved'); back(); setDraft(undefined); return }
            const wanted = peekReturnTo()
            forgetReturnTo()
            navigate(wanted && !wanted.startsWith('/welcome') ? wanted : jobsLink((match.data || match.plan).filters), { replace: true })
            setDraft(undefined)
        } catch (e) { setWrong(Object.values(fieldErrors(e))[0] || errorText(e)) } finally { setBusy(false) }
    }
    async function onResume(file) {
        const parsed = await resume.send(file)
        if (!parsed) return
        const r = { ...fromResume(parsed), file: file.name }
        visitOf(uid, false).read = r
        setRead(r)
        // read again: answers may have changed while the file was on its way
        set(fillFrom(getStored(`welcome.draft.${uid}`) || a, r))
    }
    const cancel = () => { visit = null; setDraft(undefined); back() }

    const total = match.data?.total
    const main = edit ? 'Save' : !last ? 'Continue' : total ? `See ${count(total)}` : 'See jobs'
    const shared = { a, set, resume, read, onResume, canUpload: canUpload && !hadFile, wrong: !!wrong, calm: () => setWrong(null) }
    return (
        <Page name="onboarding" title={TITLE[step]} foot={false}>
            <Head><button type="button" className="nui-btn is-text" disabled={w.skipping} onClick={edit ? cancel : w.skip}>{edit ? 'Cancel' : 'Skip'}</button></Head>
            {!edit && (
                <nav className="ob-steps" aria-label="Steps" style={{ '--n': steps.length, '--at': at + 1 }}>
                    <ol>{steps.map((id, i) => {
                        const name = STEPS.find(([x]) => x === id)[1]
                        const said = i < at && shortOf[id]?.(a)
                        return <li key={id} aria-current={i === at ? 'step' : undefined}>{i !== at && i <= reach ? <button type="button" onClick={() => go(id)}><b>{name}</b>{said && <span>{said}</span>}</button> : <div><b>{name}</b></div>}</li>
                    })}</ol>
                </nav>
            )}
            <div className="ob-body">
                <form className="ob-form" noValidate onSubmit={(e) => { e.preventDefault(); next() }}>
                    <div className="ob-in">
                        <h1 ref={title} tabIndex={-1}>{TITLE[step]}</h1>
                        {step === 'work' && <Work {...shared} />}
                        {step === 'experience' && <Experience {...shared} />}
                        {step === 'places' && <Places {...shared} />}
                        {step === 'resume' && <ResumeStep {...shared} />}
                    </div>
                    <div className="ob-dock">
                        {wrong && <p className="ob-wrong" role="alert"><Icon name="alert" />{wrong}</p>}
                        {at > 0 && !edit && <button type="button" className="ob-back" aria-label="Back" onClick={back}><Icon name="left" /></button>}
                        <p className={`ob-count ${match.busy ? 'is-busy' : ''}`} aria-live="polite">{match.data && <><b className="num">{count(total)}</b><span>{matchWords(match.data)}</span></>}</p>
                        <button type="submit" className="nui-btn ob-go" aria-disabled={busy || resume.busy || undefined}>{busy ? 'Saving' : main}</button>
                    </div>
                </form>
                <Match match={match} a={a} />
            </div>
        </Page>
    )
}
