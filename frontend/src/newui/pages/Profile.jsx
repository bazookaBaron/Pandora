// One profile for everyone: what Auto Apply fills in, in separate panels that each edit in place, and the account below them.
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Icon, Page, Sk, State, errorText, toast } from '../kit'
import { useAuth } from '../../contexts/AuthContext'
import { useAnswers, useAutoApplyMe, useUploadResume } from '../../lib/useAutoApply'
import { useFieldQuestions, useOnboarding } from '../../lib/allRoles'
import { anywhereFor } from '../../../lib/autoapply/setupOptions.js'
import { NEXT } from './autoapply/setupLinks'
import { Account, CONSENT, useConsent } from './profile/Account'
import Avatar from './profile/Avatar'
import { Answer } from './profile/Fields'
import { FillForm, Form, Prefs, Roles, View, fillKeys, gist } from './profile/Panels'
import Review from './profile/Review'
import { PANELS, anyRoleAllowed, buildSave, cap, hasWork, isEmpty, labelOf, missingAnswers, missingRest, origin, panelOf, profileJson, readAll, tidy, unconfirmed, undoOf, withAnswer } from './profile/model'
import { serverErrors, useSaver } from './profile/useSaver'
import './Profile.css'

const COLS = { 3: [['contact', 'resume', 'skills'], ['want', 'work'], ['study', 'answers']], 2: [['contact', 'resume', 'work', 'skills'], ['want', 'study', 'answers']], 1: [['contact', 'resume', 'want', 'work', 'study', 'skills', 'answers']] }
const colsNow = () => (window.innerWidth >= 1120 ? 3 : window.innerWidth >= 720 ? 2 : 1)
const ALL_KEYS = Object.values(PANELS).flatMap((p) => p.keys)
const BASICS = ['fields.first_name', 'fields.last_name', 'fields.phone', 'fields.city', 'facts.total_experience_years']
const QUIET = { meta: { inlineError: true, success: false, successMessage: false } }

// An edit that was not saved stays here while the page is away. Memory only: these are private details.
let kept = null
let pages = 0

/** One message at a time: a stack of them would cover the Save button. */
let last
const say = (kind, ...args) => { if (last) toast.dismiss(last); last = (kind ? toast[kind] : toast)(...args) }

const changed = (e) => !!e && JSON.stringify(tidy(e.d)) !== JSON.stringify(e.from)
const scopeOf = (e) => (e.id === 'fill' ? { keys: fillKeys(e.keys, e.d), parts: e.prefs && (e.d.titles.length || e.d.locations.length) ? ['prefs'] : [] }
    : e.id === 'start' ? { keys: BASICS, parts: ['prefs'] } : PANELS[e.id])

export default function Profile() {
    const { user, logout } = useAuth()
    const me = useAutoApplyMe(), answers = useAnswers(), onboarding = useOnboarding()
    const questions = useFieldQuestions({ enabled: !!onboarding.data?.enabled })
    const name = user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || ''
    const off = me.error?.status === 404 || me.error?.code === 'not_enabled'
    const failed = !off && ((me.isError && !me.data) || (answers.isError && !answers.data))
    const guard = useRef(() => true)
    const ready = me.data && answers.data && !onboarding.isLoading && !questions.isLoading
    return (
        <Page name="profile" title="Profile">
            <div className="pf-w">
                {off ? <><Head user={user} name={name} /><section className="pf-p"><State title="Auto Apply is not open for this account yet.">Your account settings are below.</State></section></>
                    : failed ? <><Head user={user} name={name} /><section className="pf-p"><State error title="Your profile did not load." onRetry={() => { if (me.isError) me.refetch(); if (answers.isError) answers.refetch() }} /></section></>
                        : !ready ? <Loading />
                            : <Body user={user} me={me.data} saved={answers.data.answers || {}} onboarding={onboarding.data} field={questions.data} guard={guard} name={name} />}
                {(ready || off || failed) && <Account user={user} me={me.data} name={name} logout={logout} mayLeave={() => guard.current()} />}
            </div>
        </Page>
    )
}

const Head = ({ user, name }) => <section className="pf-p" aria-label="Summary"><div className="pf-id"><Avatar user={user} name={name} /><div><h1>{name}</h1></div></div></section>

function Loading() {
    const cols = COLS[colsNow()]
    return (
        <div className="pf-load" role="status" aria-label="Loading your profile">
            <section className="pf-p"><div className="pf-id"><Sk w={44} h={44} /><div><Sk w={160} h={18} /><Sk w={220} h={12} style={{ marginTop: 8 }} /></div></div></section>
            <div className="pf-cols">{cols.map((c, i) => <div className="pf-col" key={i}>{c.map((id) => <section className="pf-p" key={id}><header><h2>{PANELS[id].title}</h2></header>{cols.length > 1 && <div className="pf-b">{[70, 90, 55].map((w) => <Sk key={w} w={`${w}%`} h={12} style={{ marginBottom: 12 }} />)}</div>}</section>)}</div>)}</div>
        </div>
    )
}

function useCols() {
    const [n, setN] = useState(colsNow)
    useEffect(() => { const f = () => setN(colsNow()); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f) }, [])
    return n
}

/** "your file.pdf" from the stored path; generated names say nothing to a person. */
const fileName = (path) => { const n = String(path || '').split('/').pop() || ''; return /^(resume[_-]?)?[\d_-]*[0-9a-f-]{12,}|^(resume[_-]?)?\d{8,}/i.test(n) || !n ? `Your resume${/\.(pdf|docx)$/i.test(n) ? `, ${n.split('.').pop().toUpperCase()}` : ''}` : n }

function Body({ user, me, saved, onboarding, field, guard, name }) {
    const nav = useNavigate()
    const cols = useCols()
    const all = useMemo(() => readAll({ me, saved, onboarding, field }), [me, saved, onboarding, field])
    const list = field?.questions || []
    const ctx = { me, saved, onboarding, questions: list }
    const send = useSaver()
    const upload = useUploadResume(QUIET)
    const consent = useConsent(me, user.email)
    const root = useRef(null), aim = useRef(null)
    const [edit, setEdit] = useState(() => (kept?.uid === user.id ? kept.edit : null))
    const [errors, setErrors] = useState({})
    const [busy, setBusy] = useState(false)
    const [fail, setFail] = useState('')
    const [open, setOpen] = useState(() => new Set(kept?.uid === user.id ? [kept.edit.id] : []))
    const [fileErr, setFileErr] = useState('')
    const [review, setReview] = useState(null)
    const [drag, setDrag] = useState(false)
    const [query, setQuery] = useSearchParams()
    const [asked] = useState(() => ({ open: query.get('open'), field: query.get('field'), next: query.get('next') }))
    const p = profileJson(me)
    const empty = isEmpty(me, saved)
    const needA = useMemo(() => missingAnswers(all), [all]), needB = missingRest(me, all)
    const need = [...needB, ...needA]

    // ── one open form at a time ──
    const dirty = changed(edit)
    const live = useRef(null)
    live.current = { edit, dirty }
    useEffect(() => {
        pages++
        kept = null
        const ask = (e) => { if (live.current.dirty) { e.preventDefault(); e.returnValue = '' } }
        window.addEventListener('beforeunload', ask)
        return () => {
            pages--
            window.removeEventListener('beforeunload', ask)
            const { edit: e, dirty: d } = live.current
            if (!d) return
            kept = { uid: user.id, edit: e }
            setTimeout(() => { if (!pages && kept) say(null, 'Your profile change is not saved', { action: { label: 'Go back', onClick: () => nav('/profile') }, duration: 9000 }) }, 0)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user.id])

    const focusLater = (q) => { aim.current = q }
    useLayoutEffect(() => {
        if (!aim.current) return
        const el = [].concat(aim.current).map((q) => root.current?.querySelector(q)).find(Boolean)
        aim.current = null
        if (!el) return
        el.focus({ preventScroll: true })
        ;(el.closest('.pf-fd') || el).scrollIntoView({ block: 'nearest' })
    })
    const field1 = (k) => [`[data-key="${k}"] :is(input,select,textarea)`, `[data-key^="${k}."] :is(input,select,textarea)`]

    const shut = (focus = true) => { if (focus && edit) focusLater([`[data-edit="${edit.id}"]`, 'h1']); setEdit(null); setErrors({}); setFail('') }

    async function commit(e) {
        const d = tidy(e.d)
        const s = buildSave(d, { ...ctx, from: e.from }, scopeOf(e))
        const bad = Object.keys(s.errors)
        if (bad.length) { setEdit({ ...e, d }); setErrors(s.errors); setFail(''); focusLater(bad.flatMap(field1)); return false }
        if (!hasWork(s)) { shut(); return true }
        setBusy(true); setFail(''); setErrors({})
        try { await send(s) } catch (x) {
            const from = serverErrors(x), keys = Object.keys(from)
            setErrors(from)
            setFail(keys.length ? '' : errorText(x))
            if (keys.length) focusLater(keys.flatMap(field1))
            return false
        } finally { setBusy(false) }
        shut()
        const back = undoOf(s, { ...ctx, from: e.from })
        say('success', e.id === 'fill' ? 'Answers saved' : e.id === 'start' ? 'Profile started' : `${PANELS[e.id].title} saved`, back ? { action: { label: 'Undo', onClick: () => send(back).then(() => say(null, 'Put back'), (x) => say('error', errorText(x))) }, duration: 8000 } : undefined)
        return true
    }
    /** Saves what is open first; false when that could not be done. */
    async function leave() {
        if (busy) return false
        if (!edit || !dirty) return true
        const ok = await commit(edit)
        if (!ok) say('error', `${edit.id === 'fill' ? 'Your answers are' : `${PANELS[edit.id]?.title || 'Your profile'} is`} not saved. Fix it first, or cancel.`)
        return ok
    }
    async function start(id, key) {
        if (edit?.id === id) { if (key) { focusLater(field1(key)); setEdit({ ...edit }) } return }
        if (!(await leave())) return
        setOpen((o) => new Set(o).add(id))
        setErrors({}); setFail('')
        setEdit({ id, d: all, from: tidy(all), ...(id === 'fill' ? { keys: needA, prefs: needB.some((k) => k !== 'resume') } : {}) })
        focusLater(key ? field1(key) : id === 'fill' ? '#pf-fill' : `#pf-h-${id}`)
    }
    const cancel = () => {
        const was = edit
        shut()
        if (changed(was)) say(null, 'Changes dropped', { action: { label: 'Bring back', onClick: () => { setOpen((o) => new Set(o).add(was.id)); setEdit(was) } }, duration: 8000 })
    }
    const go = (k) => {
        if (k !== 'resume') return start(panelOf(k), k)
        setOpen((o) => new Set(o).add('resume'))
        focusLater('[data-file]')
    }
    // a link to one panel or one answer: /profile?open=want, /profile?field=fields.phone, ?open=finish for the agreement
    useEffect(() => {
        if (!asked.open && !asked.field) return
        setQuery(asked.next ? { next: asked.next } : {}, { replace: true })
        if (empty) return
        if (asked.field) go(asked.field)
        else if (asked.open === 'finish') { if (need.length || turnOn) focusLater('.pf-need button'); else document.getElementById('account')?.scrollIntoView() }
        else if (asked.open === 'resume') go('resume')
        else if (PANELS[asked.open]) start(asked.open)
        setErrors({}) // draws again, so the focus is set
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    guard.current = () => {
        if (!dirty || empty) return true
        say('error', 'Save or cancel your change first.')
        focusLater('.pf-bar button'); setEdit({ ...edit })
        return false
    }

    // ── resume file ──
    const take = useCallback(async (file) => {
        setFileErr('')
        if (!file) return
        if (!/\.(pdf|docx)$/i.test(file.name)) return setFileErr('Choose a PDF or DOCX file.')
        if (file.size > 5 * 1024 * 1024) return setFileErr('The file must be under 5 MB.')
        try {
            const r = await upload.mutateAsync(file)
            setOpen((o) => new Set(o).add('resume'))
            setReview({ parsed: r?.parsed || {} })
        } catch (x) { setFileErr(errorText(x)) }
    }, [upload])
    const pick = async (e) => { const file = e.target.files?.[0]; e.target.value = ''; if (await leave()) { if (edit && !empty) shut(false); take(file) } }
    const drop = {
        onDragOver: (e) => { e.preventDefault(); if (!drag) setDrag(true) },
        onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false) },
        onDrop: async (e) => { e.preventDefault(); setDrag(false); const file = e.dataTransfer.files?.[0]; if (file && (await leave())) { if (edit && !empty) shut(false); take(file) } },
    }
    const chooser = (text, filled) => (
        <label className={`nui-btn pf-pick${filled ? '' : ' is-line'}`} aria-disabled={upload.isPending || undefined}>{upload.isPending ? 'Reading it' : text}<input className="vh" data-file="" type="file" accept=".pdf,.docx" disabled={upload.isPending} onChange={pick} /></label>
    )
    async function addFacts(items) {
        const scope = { keys: ALL_KEYS, parts: ['experience', 'education', 'skills', 'extra'], loose: true }
        const make = (d) => buildSave(d, { ...ctx, from: all }, scope)
        let d = all
        const not = []
        for (const i of items) { const n = i.apply(d); if (Object.keys(make(n).errors).length) not.push(i.label); else d = n }
        const s = make(d)
        setReview({ ...review, busy: true, error: '' })
        try {
            if (hasWork(s)) await send(s)
            const n = items.length - not.length
            const done = `${n} ${n === 1 ? 'fact' : 'facts'} added`
            if (not.length) say('error', `${n ? `${done}. ` : ''}Type these in yourself, they did not fit: ${not.join(', ')}.`)
            else say('success', done)
            setReview(null)
        } catch (x) { setReview({ ...review, busy: false, error: Object.values(serverErrors(x))[0] || errorText(x) }) }
    }
    const sheet = review && <Review all={all} saved={saved} me={me} parsed={review.parsed} busy={review.busy} error={review.error} onAdd={addFacts} onClose={() => setReview(null)} />

    const set = (d) => { setEdit((e) => ({ ...e, d })); if (Object.keys(errors).length) setErrors({}) }
    const keys = (ev) => { if (ev.key === 'Escape' && !busy) { ev.stopPropagation(); cancel() } }
    const bar = (text) => (
        <div className="pf-bar">
            <button className="nui-btn" disabled={busy}>{busy ? 'Saving' : text}</button>
            <button type="button" className="nui-btn is-text" disabled={busy} onClick={cancel}>Cancel</button>
            {(fail || Object.keys(errors).length > 0) && <p className="pf-h is-bad" role="alert">{fail || 'Check the marked fields.'}</p>}
        </div>
    )
    const submit = (ev) => { ev.preventDefault(); if (!busy) commit(edit) }

    // ── nothing yet: a file or five answers ──
    if (empty) {
        const e = edit?.id === 'start' ? edit : { id: 'start', d: { ...all, locations: all.locations.length ? all.locations : [anywhereFor(all.country)] }, from: tidy(all) }
        const put = (d) => { setEdit({ ...e, d }); if (Object.keys(errors).length) setErrors({}) }
        return (
            <div className="pf-start" ref={root}>
                <header><h1 tabIndex={-1}>Start your profile</h1><p>Auto Apply fills job forms from this page.</p></header>
                <section className={`pf-p${drag ? ' is-drag' : ''}`} aria-labelledby="pf-s1" {...drop}>
                    <header><h2 id="pf-s1">From a resume</h2></header>
                    <div className="pf-b"><p>We list what we find. You accept it before it is added.</p>{chooser('Choose a file', true)}<p className={`pf-h${fileErr ? ' is-bad' : ''}`} role={fileErr ? 'alert' : undefined}>{fileErr || 'Or drop it here. PDF or DOCX, 5 MB.'}</p></div>
                </section>
                <section className="pf-p" aria-labelledby="pf-s2">
                    <header><h2 id="pf-s2">Type the basics</h2></header>
                    <div className="pf-b">
                        <form className="pf-form" noValidate onSubmit={(ev) => {
                            ev.preventDefault()
                            const gaps = Object.fromEntries(BASICS.filter((k) => !e.d.a[k]).map((k) => [k, 'Fill this in.']))
                            if (!e.d.titles.length) gaps.titles = 'Pick at least one role.'
                            if (Object.keys(gaps).length) { setErrors(gaps); setEdit(e); focusLater(Object.keys(gaps).slice(0, 1).flatMap(field1)) } else if (!busy) commit(e)
                        }}>
                            <div className="pf-grid">
                                {BASICS.slice(0, 4).map((k) => <Answer key={k} k={k} a={e.d.a} error={errors[k]} set={(x, v) => put({ ...e.d, a: withAnswer(e.d.a, x, v) })} />)}
                                <Roles d={e.d} set={put} errors={errors} free={anyRoleAllowed(me, onboarding)} />
                                <Answer k={BASICS[4]} label="Experience" a={e.d.a} error={errors[BASICS[4]]} set={(x, v) => put({ ...e.d, a: withAnswer(e.d.a, x, v) })} />
                            </div>
                            <button className="nui-btn is-line" disabled={busy}>{busy ? 'Saving' : 'Make my profile'}</button>
                            {(fail || errors.locations) && <p className="pf-h is-bad" role="alert">{fail || errors.locations}</p>}
                        </form>
                    </div>
                </section>
                {sheet}
            </div>
        )
    }

    // ── the panels ──
    const c = { all, missing: needA, login: user.email, questions: list, go, origin: (k) => origin(k, saved, p) }
    const counts = (id) => need.filter((k) => panelOf(k) === id).length
    const panel = (id) => {
        const on = edit?.id === id, folds = cols === 1, show = on || !folds || open.has(id), n = counts(id)
        const title = <span className="t">{PANELS[id].title}{n > 0 && <em>{n} missing</em>}</span>
        const extra = [['summary', 'summary'], ['projects', 'projects'], ['certifications', 'certificates'], ['achievements', 'achievements']].filter(([k]) => (Array.isArray(p[k]) ? p[k].length : p[k])).map(([, w]) => w)
        return (
            <section key={id} className={`pf-p${on ? ' is-edit' : ''}${show ? '' : ' is-shut'}${id === 'resume' && drag ? ' is-drag' : ''}`} aria-labelledby={`pf-h-${id}`} {...(id === 'resume' ? drop : {})}>
                <header>
                    <h2 id={`pf-h-${id}`} tabIndex={-1}>{folds && !on ? <button type="button" aria-expanded={show} onClick={() => setOpen((o) => { const s = new Set(o); if (!s.delete(id)) s.add(id); return s })}>{title}{!show && <span className="g">{gist(id, all, me) || 'Nothing added'}</span>}<Icon name="down" /></button> : title}</h2>
                    {show && !on && id !== 'resume' && <button type="button" className="pf-edit" data-edit={id} aria-label={`Edit ${PANELS[id].title.toLowerCase()}`} onClick={() => start(id)}>Edit</button>}
                </header>
                {show && <div className="pf-b">
                    {on ? <form className="pf-form" noValidate onSubmit={submit} onKeyDown={keys}><Form id={id} d={edit.d} set={set} errors={errors} free={anyRoleAllowed(me, onboarding)} questions={list} />{bar('Save')}</form>
                        : id === 'resume' ? <>
                            {me.resume_path ? <p className="pf-file"><Icon name="file" /><span>{fileName(me.resume_path)}</span></p> : <p className="pf-none">Auto Apply needs one file to send with each application.</p>}
                            {extra.length > 0 && <dl className="pf-dl"><div><dt>Kept from it</dt><dd>{cap(extra.join(', '))}</dd></div></dl>}
                            <div className="pf-drop">{chooser(me.resume_path ? 'Replace the file' : 'Choose a file')}<Link className="pf-lk" to="/optimizer">Check it against a job</Link></div>
                            <p className={`pf-h${fileErr ? ' is-bad' : ''}`} role={fileErr ? 'alert' : undefined}>{fileErr || 'PDF or DOCX, 5 MB. You can drop it here.'}</p>
                        </> : <View id={id} c={c} />}
                </div>}
            </section>
        )
    }
    const few = need.length > 6 ? need.slice(0, 5) : need
    const fills = needA.length + needB.filter((k) => k !== 'resume').length
    const turnOn = !me.consent_at || !me.onboarding_done
    const guesses = unconfirmed(all, saved)
    async function confirm() {
        if (!(await leave())) return
        const s = buildSave(all, { ...ctx, from: all }, { keys: ALL_KEYS })
        const bad = Object.keys(s.errors)[0]
        if (bad) { await start(panelOf(bad), bad); setErrors(s.errors); return }
        setBusy(true)
        try { if (hasWork(s)) await send(s) } catch (x) { say('error', Object.values(serverErrors(x))[0] || errorText(x)); return } finally { setBusy(false) }
        if (turnOn) { if ((await consent.agree()) && NEXT[asked.next]) nav(NEXT[asked.next]) }
        else say('success', 'Answers saved')
    }
    const full = [all.a['fields.first_name'], all.a['fields.last_name']].filter(Boolean).join(' ') || p.name || name
    return (
        <div className="pf-body" ref={root}>
            <section className="pf-p" aria-label="Summary">
                <div className="pf-id">
                    <Avatar user={user} name={full} />
                    <div><h1 tabIndex={-1}>{full}</h1><p>{all.titles.join(', ') || 'No role chosen yet'}</p></div>
                </div>
                {edit?.id === 'fill' ? (
                    <form className="pf-form pf-fill" noValidate aria-labelledby="pf-fill" onSubmit={submit} onKeyDown={keys}>
                        <h2 id="pf-fill" tabIndex={-1}>Answers Auto Apply still needs</h2>
                        <p className="pf-h">Answer once. Auto Apply uses these on every form.</p>
                        {edit.prefs && <fieldset><legend>{PANELS.want.title}</legend><div className="pf-grid is-two"><Prefs d={edit.d} set={set} errors={errors} free={anyRoleAllowed(me, onboarding)} /></div></fieldset>}
                        <FillForm keys={edit.keys} d={edit.d} set={set} errors={errors} />
                        {bar('Save answers')}
                    </form>
                ) : need.length > 0 ? (
                    <div className="pf-need">
                        <p><Icon name="alert" /><span><b>Auto Apply needs {need.length} more {need.length === 1 ? 'answer' : 'answers'}:</b> {few.map((k, i) => <Fragment key={k}><span className="pf-nb"><button type="button" onClick={() => go(k)}>{labelOf(k)}</button>{i < few.length - 1 ? ',' : ''}</span>{' '}</Fragment>)}{few.length < need.length ? `and ${need.length - few.length} more` : ''}</span></p>
                        {fills > 0 && <button type="button" data-edit="fill" className={`nui-btn${edit ? ' is-line' : ''}`} onClick={() => start('fill')}>{fills === 1 ? 'Fill it in' : `Fill in ${needB.includes('resume') ? fills : `all ${fills}`}`}</button>}
                    </div>
                ) : turnOn || guesses.length > 0 ? (
                    <div className="pf-need is-ok">
                        <p><Icon name="check" /><span><b>{guesses.length ? `Check ${guesses.length} ${guesses.length === 1 ? 'answer' : 'answers'} below, marked as usual or from your resume.` : 'Every answer is here.'}</b>{turnOn && ` ${CONSENT}`}</span></p>
                        <button type="button" className={`nui-btn${edit ? ' is-line' : ''}`} disabled={consent.busy || busy} onClick={confirm}>{consent.busy || busy ? 'Saving' : turnOn ? 'Agree and turn on' : 'They are right'}</button>
                    </div>
                ) : <div className="pf-need is-ok"><p><Icon name="check" /><span><b>Ready for Auto Apply.</b> Every answer forms usually ask for is here.</span></p>{NEXT[asked.next] && <Link className="nui-btn is-line" to={NEXT[asked.next]}>Continue</Link>}</div>}
            </section>
            <div className={`pf-cols${edit && edit.id !== 'fill' ? ' has-edit' : ''}`}>{COLS[cols].map((l, i) => <div className="pf-col" key={i}>{l.map(panel)}</div>)}</div>
            {sheet}
        </div>
    )
}
