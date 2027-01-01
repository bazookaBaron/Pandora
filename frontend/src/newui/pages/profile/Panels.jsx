import { useMemo, useRef } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../../kit'
import { APPLY_COUNTRY_OPTIONS, MAX_LOCATIONS, MAX_SKILLS, MAX_TITLES, SKILLS, TITLE_OPTIONS, locationUiOptions } from '../../../../lib/autoapply/setupOptions.js'
import { useRoleCatalog } from '../../../lib/allRoles'
import { Answer, Field, ItemEdit, Tokens } from './Fields'
import { BLANK_DEGREE, BLANK_JOB, DIVERSITY, PANELS, applies, degreeText, labelOf, placeText, spanOf, textOf, withAnswer, withCountry, withEducation, withExperience, withPlaces } from './model'

// ── reading ──
const Missing = ({ k, go, what }) => <button type="button" className="pf-miss" onClick={() => go(k)} aria-label={`Add ${what || labelOf(k).toLowerCase()}`}>Missing</button>

/** rows: [label, [answer keys], text?] ; a row without a value says "Missing" when forms need it, "Not added" when they do not. */
function Rows({ rows, c }) {
    return (
        <dl className="pf-dl">
            {rows.filter(Boolean).map(([label, keys, text]) => {
                const shown = keys.filter((k) => applies(k, c.all.a) || k === 'fields.state')
                if (!shown.length) return null
                const miss = shown.find((k) => c.missing.includes(k))
                const words = text === undefined ? shown.map((k) => textOf(k, c.all.a[k])).filter(Boolean).join(', ') : text
                const from = shown.length === 1 && words ? c.origin(shown[0]) : null
                if (!words && !miss) return null
                return <div key={label}><dt>{label}</dt><dd>{words}{words && miss ? ' ' : ''}{miss && <Missing k={miss} go={c.go} what={labelOf(miss).toLowerCase()} />}{from && <small> {from === 'found' ? 'from your resume' : 'usual answer'}</small>}</dd></div>
            })}
        </dl>
    )
}
const link = (u) => u && <a href={u} target="_blank" rel="noopener noreferrer">{u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</a>

export function View({ id, c }) {
    const { a } = c.all
    if (id === 'contact') {
        const where = [a['fields.address_line1'], a['fields.city'], a['fields.state'] !== 'Outside India' && a['fields.state'], a['fields.postal_code'], a['fields.country']].filter(Boolean).join(', ')
        return <>
            <Rows c={c} rows={[
                ['Name', ['fields.first_name', 'fields.last_name'], [a['fields.first_name'], a['fields.last_name']].filter(Boolean).join(' ')],
                a['fields.preferred_name'] && a['fields.preferred_name'] !== a['fields.first_name'] && ['Called', ['fields.preferred_name']],
                ['Phone', ['fields.phone']],
                ['Lives in', ['fields.city', 'fields.state', 'fields.country'], where],
                ['Born', ['facts.date_of_birth']],
                a['facts.has_linkedin'] === 'no' ? ['LinkedIn', ['facts.has_linkedin'], 'None'] : a['fields.linkedin'] && ['LinkedIn', ['fields.linkedin'], link(a['fields.linkedin'])],
                a['fields.github'] && ['Work online', ['fields.github'], link(a['fields.github'])],
                a['fields.website'] && ['Website', ['fields.website'], link(a['fields.website'])],
            ]} />
            <dl className="pf-dl"><div><dt>E-mail on forms</dt><dd>{c.all.email || c.login}</dd></div></dl>
        </>
    }
    if (id === 'skills') return (
        <dl className="pf-dl">
            <div><dt>Skills</dt><dd>{c.all.skills.length ? c.all.skills.join(', ') : <span className="pf-none">None added</span>}</dd></div>
            <div><dt>Languages</dt><dd>{textOf('facts.languages', a['facts.languages'])}{c.origin('facts.languages') === 'usual' && <small> usual answer</small>}</dd></div>
        </dl>
    )
    if (id === 'want') return <>
        <dl className="pf-dl">
            <div><dt>Roles</dt><dd>{c.all.titles.length ? c.all.titles.join(', ') : <Missing k="titles" go={c.go} />}</dd></div>
            <div><dt>Country</dt><dd>{APPLY_COUNTRY_OPTIONS.find((o) => o.value === c.all.country)?.label}</dd></div>
            <div><dt>Places</dt><dd>{c.all.locations.length ? c.all.locations.map((l) => placeText(l, c.all.country)).join(', ') : <Missing k="locations" go={c.go} />}</dd></div>
        </dl>
        <Rows c={c} rows={PANELS.want.keys.map((k) => [labelOf(k), [k]])} />
    </>
    if (id === 'work') return <>
        {c.all.experience.length > 0 && <Items list={c.all.experience} line={(e) => e.title || e.company} sub={(e) => (e.title ? e.company : '')} />}
        <Rows c={c} rows={[
            a['facts.currently_employed'] === 'yes' ? ['Now', ['fields.current_title', 'fields.current_company']] : ['Employed now', ['facts.currently_employed']],
            a['facts.serving_notice'] === 'yes' && ['Last day', ['facts.last_working_day']],
            ...PANELS.work.keys.filter((k) => /_(years|days|lpa)$/.test(k)).map((k) => [labelOf(k), [k]]),
        ]} />
    </>
    if (id === 'study') return <>
        {c.all.education.length > 0 && <Items list={c.all.education} line={(e) => [e.degree, e.field].filter(Boolean).join(', ') || e.school} sub={(e) => [e.degree || e.field ? e.school || e.institution : '', e.score].filter(Boolean).join(', ')} />}
        <Rows c={c} rows={[
            ['Highest level', ['facts.highest_degree']],
            // the list above already says it
            ...(c.all.education.some((e) => e && e.degree === a['fields.degree'] && (e.school || '') === (a['fields.school'] || '') && c.all.education.length === 1) ? PANELS.study.keys.slice(1).filter((k) => c.missing.includes(k)) : PANELS.study.keys.slice(1)).map((k) => [labelOf(k), [k]]),
        ]} />
    </>
    if (id === 'answers') {
        const quiet = DIVERSITY.filter((k) => a[k] === 'decline')
        return <>
            <Rows c={c} rows={PANELS.answers.keys.filter((k) => !quiet.includes(k)).map((k) => [labelOf(k), [k]])} />
            <dl className="pf-dl">
                {quiet.length > 0 && <div><dt>Not shared</dt><dd>{quiet.map((k, i) => (i ? labelOf(k).toLowerCase() : labelOf(k))).join(', ')}</dd></div>}
                {c.questions.map((q) => <div key={q.key}><dt>{q.label.replace(/\?$/, '')}</dt><dd>{c.all.field[q.key] ? textOf(q.key, c.all.field[q.key], q) : <span className="pf-none">Not added</span>}</dd></div>)}
            </dl>
            <p className="pf-foot"><Link className="pf-lk" to="/autoapply/saved-answers">Other answers Auto Apply has used</Link></p>
        </>
    }
    return null
}

const Items = ({ list, line, sub }) => (
    <ul className="pf-list">
        {list.map((e, i) => (typeof e === 'string' ? <li key={i}><span className="b">{e}</span></li> : <li key={i}><b>{line(e)}</b><span className="d num">{spanOf(e)}</span>{sub(e) && <span className="b">{sub(e)}</span>}</li>))}
    </ul>
)

/** What a closed panel says on a phone. */
export function gist(id, all, me) {
    const { a } = all
    if (id === 'contact') return [a['fields.phone'], a['fields.city']].filter(Boolean).join(', ')
    if (id === 'resume') return me?.resume_path ? 'On file' : 'No file'
    if (id === 'skills') return all.skills.slice(0, 4).join(', ') || textOf('facts.languages', a['facts.languages'])
    if (id === 'want') return [...all.titles, ...all.locations.map((l) => placeText(l, all.country))].join(', ')
    if (id === 'work') return [a['fields.current_title'], a['fields.current_company']].filter(Boolean).join(', ') || textOf('facts.total_experience_years', a['facts.total_experience_years'])
    if (id === 'study') return a['fields.degree'] ? [a['fields.degree'], a['fields.school']].filter(Boolean).join(', ') : all.education.map(degreeText).find(Boolean) || ''
    return 'Work permit, checks, diversity'
}

// ── editing ──
const values = (list) => list.map((o) => o.value)
function useRoles(free) {
    const cat = useRoleCatalog()
    return useMemo(() => [...new Set([...values(TITLE_OPTIONS), ...(free ? (cat.data?.fields || []).flatMap((f) => f.roles || []).map((r) => (typeof r === 'string' ? r : r.name || r.title)) : [])])].filter(Boolean), [free, cat.data])
}

export function Roles({ d, set, errors, free }) {
    const roles = useRoles(free)
    return <Field of="titles" label="Roles" error={errors.titles} help={`Up to ${MAX_TITLES}.`} wide>{(p) => <Tokens {...p} label="Roles" options={roles} free={free} max={MAX_TITLES} value={d.titles} onChange={(titles) => set({ ...d, titles })} />}</Field>
}

/** Roles, country and places: the same three the first questions ask. */
export const Prefs = ({ d, set, errors, free }) => (
    <>
        <Roles d={d} set={set} errors={errors} free={free} />
        <Field of="country" label="Country">{(p) => <select {...p} value={d.country} onChange={(e) => set(withCountry(d, e.target.value))}>{APPLY_COUNTRY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>}</Field>
        <Field of="locations" label="Places" error={errors.locations}>{(p) => <Tokens {...p} label="Places" options={locationUiOptions(d.country)} free max={MAX_LOCATIONS} value={d.locations} onChange={(l) => set(withPlaces(d, l))} />}</Field>
    </>
)

/** The fields of a panel. d: edited values; set(next). */
export function Form({ id, d, set, errors, free, questions }) {
    const put = (k, v) => set({ ...d, a: withAnswer(d.a, k, v) })
    const q = (k) => applies(k, d.a) && <Answer key={k} k={k} a={d.a} set={put} error={errors[k]} />
    const added = useRef(-1)
    const list = (key, kind, blank, put2, line) => <>
        {d[key].length > 0 && <ul className="pf-items">{d[key].map((e, i) => <ItemEdit key={i} kind={kind} i={i} item={e} errors={errors} open={added.current === i} set={(n) => set(put2(d, d[key].map((o, j) => (j === i ? n : o))))} remove={() => { added.current = -1; set({ ...d, [key]: d[key].filter((_, j) => j !== i) }) }} />)}</ul>}
        {errors[key] && <p className="pf-h is-bad">{errors[key]}</p>}
        <button type="button" className="pf-add" onClick={() => { added.current = d[key].length; set({ ...d, [key]: [...d[key], { ...blank }] }) }}><Icon name="plus" />{line}</button>
    </>
    if (id === 'skills') return <div className="pf-rows">
        <Field of="skills" label="Skills" error={errors.skills}>{(p) => <Tokens {...p} label="Skills" options={SKILLS} free max={MAX_SKILLS} value={d.skills} onChange={(skills) => set({ ...d, skills })} />}</Field>
        {q('facts.languages')}
    </div>
    if (id === 'want') return <div className="pf-rows">
        <Prefs d={d} set={set} errors={errors} free={free} />
        {PANELS.want.keys.map(q)}
    </div>
    if (id === 'contact') return <div className="pf-rows">
        {PANELS.contact.keys.slice(0, 4).map(q)}
        <Field of="email" label="E-mail on forms" error={errors.email}>{(p) => <input {...p} type="email" autoComplete="email" maxLength={320} value={d.email} onChange={(e) => set({ ...d, email: e.target.value })} />}</Field>
        {PANELS.contact.keys.slice(4).map(q)}
    </div>
    if (id === 'work') return <>
        <div className="pf-rows">{PANELS.work.keys.map(q)}</div>
        <h3 className="pf-leg">Jobs</h3>
        {list('experience', 'job', BLANK_JOB, withExperience, 'Add a job')}
    </>
    if (id === 'study') return <>
        {list('education', 'degree', BLANK_DEGREE, withEducation, 'Add a degree')}
        <h3 className="pf-leg">What job forms get</h3>
        <div className="pf-rows">{PANELS.study.keys.map(q)}</div>
    </>
    return <>
        <div className="pf-rows">{PANELS.answers.keys.filter((k) => !DIVERSITY.includes(k)).map(q)}</div>
        {questions.length > 0 && <>
            <h3 className="pf-leg">For your field</h3>
            <div className="pf-rows">{questions.filter((x) => !x.showWith || d.field[x.showWith]).map((x) => <Answer key={x.key} k={x.key} q={x} a={d.field} set={(k, v) => set({ ...d, field: { ...d.field, [k]: v } })} error={errors[x.key]} />)}</div>
        </>}
        <h3 className="pf-leg">Diversity, asked by some employers</h3>
        <div className="pf-rows">{DIVERSITY.map(q)}</div>
    </>
}

/** Only the unanswered questions, grouped by panel. */
export function FillForm({ keys, d, set, errors }) {
    const put = (k, v) => set({ ...d, a: withAnswer(d.a, k, v) })
    // a "yes" here can need one more answer
    const all = Object.values(PANELS).map((p) => [p.title, p.keys.filter((k) => applies(k, d.a) && (keys.includes(k) || errors[k] || (keys.includes('facts.currently_employed') && ['fields.current_title', 'fields.current_company'].includes(k))))])
    const draw = (l) => l.map((k) => <Answer key={k} k={k} a={d.a} set={put} error={errors[k]} />)
    if (all.flatMap(([, l]) => l).length <= 8) return <div className="pf-grid is-flat">{draw(all.flatMap(([, l]) => l))}</div>
    return all.filter(([, l]) => l.length).map(([t, l]) => <fieldset key={t}><legend>{t}</legend><div className="pf-grid">{draw(l)}</div></fieldset>)
}
export const fillKeys = (keys, d) => [...new Set([...keys, ...(keys.includes('facts.currently_employed') && d.a['facts.currently_employed'] === 'yes' ? ['fields.current_title', 'fields.current_company'] : [])])]
