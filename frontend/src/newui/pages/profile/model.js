// The profile page's data, without React: what each panel holds, what is missing, and exactly what a save sends.
import {
    EMAIL_RE, MAX_LOCATIONS, MAX_TITLES, PROFILE_KEYS, QUESTIONS, SCHEMA_BY_KEY, anywhereFor, checkAnswer, closestOption, fmtNum,
    isRequired, isShown, locationUiOptions, missingRequired, optionsOf, validateProfileDraft,
} from '../../../../lib/autoapply/setupOptions.js'
import { countryNameFor, workAuthDefault } from '../../../../lib/autoapply/applyCountry.js'
import { checkFieldAnswer } from '../../../../lib/autoapply/fieldQuestions.js'
import { HIGHEST_BY_LEVEL, LEVEL, completedDegree } from '../../../pages/apply/resumeFacts.js'
import { MUST_STATE, startAnswers, unasked, withAnswer } from '../../../pages/apply/setupGroups.js'

export { MUST_STATE, withAnswer }

// ── panels ──
const f = (...k) => k.map((x) => `fields.${x}`)
const x = (...k) => k.map((y) => `facts.${y}`)
export const PANELS = {
    contact: { title: 'Contact', keys: [...f('first_name', 'last_name', 'preferred_name', 'phone'), 'facts.date_of_birth', ...f('country', 'state', 'city', 'address_line1', 'postal_code'), 'facts.has_linkedin', ...f('linkedin', 'github', 'website')], parts: ['email'] },
    resume: { title: 'Resume', keys: [], parts: [] },
    skills: { title: 'Skills and languages', keys: x('languages'), parts: ['skills'] },
    want: { title: 'Job preferences', keys: x('expected_ctc_lpa', 'willing_to_relocate', 'willing_wfo', 'willing_shifts'), parts: ['prefs'] },
    work: { title: 'Work', keys: [...x('currently_employed'), ...f('current_title', 'current_company'), ...x('serving_notice', 'last_working_day', 'notice_period_days', 'earliest_start_days', 'total_experience_years', 'relevant_experience_years', 'current_ctc_lpa', 'last_bonus_lpa')], parts: ['experience'] },
    study: { title: 'Education', keys: ['facts.highest_degree', 'fields.degree', 'facts.education_branch', 'fields.school', 'facts.graduation_year'], parts: ['education'] },
    answers: { title: 'Answers for job forms', keys: x('nationality', 'work_authorized_in', 'visa_status', 'needs_sponsorship', 'background_check', 'non_compete', 'disciplinary_action', 'previously_worked_here', 'has_referral', 'how_did_you_hear', 'gender', 'marital_status', 'disability', 'veteran', 'ethnicity'), parts: ['field'] },
}
// a question added to the schema later still shows up here
const placed = new Set(Object.values(PANELS).flatMap((p) => p.keys))
PANELS.answers.keys.push(...QUESTIONS.map((q) => q.key).filter((k) => !placed.has(k)))
export const panelOf = (key) => ({ titles: 'want', locations: 'want', prefs: 'want', resume: 'resume', email: 'contact' }[key] || Object.keys(PANELS).find((id) => PANELS[id].keys.includes(key)) || 'answers')
export const DIVERSITY = x('gender', 'marital_status', 'disability', 'veteran', 'ethnicity')

const SHORT = {
    'fields.phone': 'Phone', 'fields.linkedin': 'LinkedIn', 'fields.github': 'GitHub or portfolio', 'facts.has_linkedin': 'On LinkedIn', 'facts.date_of_birth': 'Date of birth',
    'facts.expected_ctc_lpa': 'Expected pay', 'facts.current_ctc_lpa': 'Current pay', 'facts.last_bonus_lpa': 'Last bonus', 'facts.willing_to_relocate': 'Can move city', 'facts.willing_wfo': 'Work from office', 'facts.willing_shifts': 'Shift work',
    'facts.currently_employed': 'Employed now', 'fields.current_title': 'Job title', 'fields.current_company': 'Employer', 'facts.serving_notice': 'Resigned already', 'facts.total_experience_years': 'Experience', 'facts.relevant_experience_years': 'In these roles',
    'facts.highest_degree': 'Highest level', 'facts.work_authorized_in': 'Can work in', 'facts.visa_status': 'Visas abroad', 'facts.needs_sponsorship': 'Visa sponsorship', 'facts.background_check': 'Background check', 'facts.non_compete': 'Non-compete',
    'facts.disciplinary_action': 'Disciplinary action', 'facts.previously_worked_here': 'Past employee', 'facts.has_referral': 'Referred', 'facts.how_did_you_hear': 'Found jobs on', titles: 'Roles', locations: 'Places', resume: 'Resume', email: 'E-mail',
}
export const labelOf = (key) => SHORT[key] || SCHEMA_BY_KEY.get(key)?.label || key

// ── values ──
const blank = (v) => v === undefined || v === null || String(v).trim() === ''
export const listOf = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((s) => String(s).trim()).filter(Boolean)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const sameText = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()
export const profileJson = (me) => (me?.profile && (me.profile.profile || me.profile)) || {}
const nameOf = (s) => (typeof s === 'string' ? s : s?.name || '')
const jobNow = (list) => (list || []).find((e) => e && typeof e === 'object' && (e.current || !e.end || e.end === 'Present'))

/** A value as the question stores it; '' when it does not fit. */
function fit(q, raw) {
    if (blank(raw)) return ''
    const r = checkAnswer(q, raw)
    if (r.ok) return r.value
    return q.type === 'select' ? closestOption(optionsOf(q), raw)?.value || '' : ''
}

/** Answers a resume draft gives (the rules of the Auto Apply setup page). */
export function answersFromDraft(d = {}) {
    const out = {}
    const sg = d.suggested_answers && typeof d.suggested_answers === 'object' ? d.suggested_answers : {}
    const put = (key, ...raws) => { const v = fit(SCHEMA_BY_KEY.get(key), raws.find((r) => !blank(r))); if (v) out[key] = v }
    const parts = String(d.name || '').trim().split(/\s+/).filter(Boolean)
    put('fields.first_name', d.first_name, parts[0])
    put('fields.last_name', d.last_name, parts.slice(1).join(' '))
    for (const k of ['phone', 'linkedin', 'github', 'website', 'state']) put(`fields.${k}`, d[k])
    put('fields.city', d.city, String(d.location || '').split(',')[0].trim())
    const jobs = (Array.isArray(d.experience) ? d.experience : []).filter((e) => e && typeof e === 'object')
    const job = jobNow(jobs) || jobs[0] || {}
    if (jobs.some((e) => e.current)) out['facts.currently_employed'] = 'yes'
    put('fields.current_company', d.current_company, job.company)
    put('fields.current_title', d.current_title, job.title)
    Object.assign(out, answersFromDegrees(d.education, sg))
    const yrs = Number(d.total_experience_years ?? sg['facts.total_experience_years'])
    if (!blank(d.total_experience_years ?? sg['facts.total_experience_years']) && Number.isFinite(yrs) && yrs >= 0) put('facts.total_experience_years', fmtNum(Math.min(50, yrs), 1))
    if (Array.isArray(d.languages)) put('facts.languages', d.languages.map((l) => nameOf(l)).join(', '))
    return out
}

/** Job forms get the highest degree that is finished. */
export function answersFromDegrees(list, sg = {}) {
    const out = {}
    const ed = completedDegree(list) || {}
    const put = (key, raw) => { const v = fit(SCHEMA_BY_KEY.get(key), raw); if (v) out[key] = v }
    put('fields.school', ed.school || sg['fields.school'])
    put('fields.degree', ed.degree || sg['fields.degree'])
    put('facts.education_branch', ed.field || sg['facts.education_branch'])
    put('facts.graduation_year', ed.end_year || sg['facts.graduation_year'])
    if (ed.degree) put('facts.highest_degree', HIGHEST_BY_LEVEL[LEVEL(ed.degree)])
    return out
}

/** Saved answers, with the blanks filled from the resume and the usual answers. Nothing here is saved until a panel is. */
function seed(saved, draft, prefs, geo) {
    const out = {}
    for (const [k, v] of Object.entries(saved)) if (!blank(v)) out[k] = String(v)
    // an older save may hold "No" for "no": a radio needs the stored form
    for (const [k, v] of Object.entries(out)) { const q = SCHEMA_BY_KEY.get(k); if (q && ['select', 'yesno', 'number'].includes(q.type)) out[k] = fit(q, v) || (q.allowOther ? v : '') }
    const found = answersFromDraft(draft)
    for (const [k, v] of Object.entries(found)) if (!out[k]) out[k] = v
    if (!out['facts.relevant_experience_years'] && found['facts.total_experience_years']) out['facts.relevant_experience_years'] = found['facts.total_experience_years']
    if (!out['fields.current_company'] && prefs.current_employer) out['fields.current_company'] = prefs.current_employer
    const usual = (k, v) => { if (!out[k] && v) out[k] = fit(SCHEMA_BY_KEY.get(k), v) }
    usual('fields.country', countryNameFor(geo.applyCountry, geo.profileCountry))
    usual('facts.work_authorized_in', workAuthDefault(geo.applyCountry, geo.profileCountry))
    for (const q of QUESTIONS) {
        if (geo.applyCountry !== 'IN' && ['fields.country', 'facts.work_authorized_in'].includes(q.key)) continue
        if (!out[q.key] && q.default != null) out[q.key] = fit(q, q.default)
    }
    return startAnswers(out, saved)
}

/** Everything the panels show, from the four requests. */
export function readAll({ me, saved = {}, onboarding, field }) {
    const p = profileJson(me)
    const prefs = me?.prefs || {}
    const row = onboarding?.enabled ? onboarding.row : null
    const country = prefs.apply_country || row?.country || me?.apply_country || 'IN'
    const fromRow = !(prefs.titles || []).length && !!row?.roles?.length
    const titles = fromRow ? row.roles : prefs.titles || []
    const places = (prefs.locations || []).length ? prefs.locations : row?.country === country ? [...(row.cities?.length ? row.cities : [anywhereFor(country)]), ...(row.remote ? ['Remote'] : [])] : []
    return {
        a: seed(saved, p, prefs, { applyCountry: country, profileCountry: me?.profile_country }),
        country, titles: [...titles], locations: [...places],
        experience: Array.isArray(p.experience) ? p.experience : [],
        education: Array.isArray(p.education) ? p.education : [],
        skills: (Array.isArray(p.skills) ? p.skills : []).map(nameOf).filter(Boolean),
        email: me?.email?.contact_email || '',
        field: { ...(field?.answers || {}) },
        extra: {},
    }
}

// ── which questions apply ──
const INDIA_ONLY = new Set(['fields.state', 'fields.postal_code'])
const abroad = (a) => !!a['fields.country'] && a['fields.country'] !== 'India'
export function applies(key, a) {
    const q = SCHEMA_BY_KEY.get(key)
    if (!q || !isShown(q, a) || (INDIA_ONLY.has(key) && abroad(a))) return false
    return !q.requiredIf || sameText(a[q.requiredIf.key], q.requiredIf.equals)
}
const must = (key, a) => key === MUST_STATE || key === 'facts.date_of_birth' || (key !== 'fields.linkedin' && key !== 'facts.has_linkedin' && isRequired(SCHEMA_BY_KEY.get(key), a))
/** Questions job forms ask that have no answer yet, in panel order. */
export const missingAnswers = (all) => Object.values(PANELS).flatMap((p) => p.keys).filter((k) => applies(k, all.a) && must(k, all.a) && blank(all.a[k]))
/** Needed answers on show that nobody saved yet: taken from the resume, or the usual one. */
export const unconfirmed = (all, saved) => Object.values(PANELS).flatMap((p) => p.keys).filter((k) => applies(k, all.a) && must(k, all.a) && !blank(all.a[k]) && blank(saved[k]))
/** What else Auto Apply waits for. */
export const missingRest = (me, all) => [!me?.resume_path && 'resume', !all.titles.length && 'titles', !all.locations.length && 'locations'].filter(Boolean)
/** Where a shown answer comes from while it is not saved: 'usual', 'found' or null. */
export function origin(key, saved, p) {
    if (!blank(saved[key])) return null
    return answersFromDraft(p)[key] ? 'found' : 'usual'
}

/** Nothing typed and no file: the page starts with the two ways to fill it. */
export function isEmpty(me, saved = {}) {
    const p = profileJson(me)
    return !me?.resume_path && !p.name && !p.first_name && !(p.experience || []).length && !(p.education || []).length && blank(saved['fields.first_name']) && blank(saved['fields.phone'])
}

// ── changes inside a form ──
/** The degree list changed: the answers forms get follow it. */
export function withEducation(d, education) {
    return { ...d, education, a: { ...d.a, ...answersFromDegrees(education) } }
}
/** The job list changed: employer and title follow the current job while they were the same as it, or empty. */
export function withExperience(d, experience) {
    const was = jobNow(d.experience) || {}, now = jobNow(experience)
    const a = { ...d.a }
    if (now) for (const [key, k] of [['fields.current_company', 'company'], ['fields.current_title', 'title']]) if (blank(a[key]) || a[key] === was[k]) a[key] = now[k] || ''
    if (now && blank(a['facts.currently_employed'])) a['facts.currently_employed'] = 'yes'
    return { ...d, experience, a }
}
export function withCountry(d, country) {
    return country === d.country ? d : { ...d, country, locations: [anywhereFor(country)] }
}
/** "Anywhere" and single places exclude each other. */
export function withPlaces(d, list) {
    const any = anywhereFor(d.country), added = list.find((l) => !d.locations.includes(l))
    const next = added === any ? list.filter((l) => l === any || l === 'Remote') : added && added !== 'Remote' ? list.filter((l) => l !== any) : list
    return { ...d, locations: next }
}
export const BLANK_JOB = { company: '', title: '', location: '', start: '', end: '', current: false, description: '' }
export const BLANK_DEGREE = { degree: '', field: '', school: '', start_year: '', end_year: '', score: '', pursuing: false }
const isBlankItem = (e) => e && typeof e === 'object' && !Object.values(e).some((v) => (Array.isArray(v) ? v.length : v && v !== true))

/** Empty rows somebody added and left are dropped, not complained about. */
export const tidy = (d) => ({ ...d, experience: d.experience.filter((e) => !isBlankItem(e)), education: d.education.filter((e) => !isBlankItem(e)) })

// ── saving ──
/**
 * What one save sends. d: the edited values; saved: answers in the account; scope: { keys, parts, loose }.
 * loose: only what differs from `from` (used for a resume), not also the unsaved usual answers on show.
 * -> { errors, answers, profile, prefs, onboarding, email, field }; a missing part means nothing to send.
 */
export function buildSave(d, { me, saved = {}, onboarding, questions = [], from }, { keys = [], parts = [], loose = false }) {
    const out = { errors: {} }
    const err = (k, m) => { if (m && !out.errors[k]) out.errors[k] = m }
    const answers = {}
    const merged = { ...saved }
    for (const key of keys) {
        const q = SCHEMA_BY_KEY.get(key)
        const shown = applies(key, d.a)
        if (loose && from && same(d.a[key], from.a[key])) continue
        // "Yes" is only the usual answer here, and it makes the link required: sent when it says something
        if (key === 'facts.has_linkedin' && d.a[key] === 'yes' && blank(d.a['fields.linkedin']) && blank(saved[key])) continue
        if (!shown) {
            const v = unasked(key, d.a)
            if (!sameText(saved[key], v)) answers[key] = v || null
            continue
        }
        if (blank(d.a[key])) { if (!blank(saved[key])) answers[key] = null; continue } // still missing: allowed, it stays marked
        const r = checkAnswer(q, d.a[key], { answers: d.a })
        if (!r.ok) { err(key, r.message); continue }
        if (!same(String(saved[key] ?? ''), r.value || '')) answers[key] = r.value || null
    }
    for (const [k, v] of Object.entries(answers)) { if (v === null) delete merged[k]; else merged[k] = v }
    for (const [k, m] of Object.entries(missingRequired(Object.keys(answers), merged, { whole: false }))) err(k, m === 'Required.' ? 'Needed on job forms.' : m)
    for (const [k, v] of Object.entries(answers)) if (v === null && !out.errors[k] && applies(k, d.a) && isRequired(SCHEMA_BY_KEY.get(k), merged)) err(k, 'Needed on job forms.')
    if (Object.keys(answers).length) out.answers = answers

    const p = profileJson(me)
    const change = {}
    for (const k of ['experience', 'education', 'skills']) if (parts.includes(k) && !same(d[k], k === 'skills' ? (Array.isArray(p.skills) ? p.skills : []).map(nameOf).filter(Boolean) : p[k] || [])) change[k] = d[k]
    if (parts.includes('extra')) Object.assign(change, d.extra)
    if (Object.keys(change).length) {
        // the server keeps exactly what is sent, so everything already stored goes with it
        out.profile = Object.fromEntries(Object.entries({ ...p, ...change }).filter(([k]) => PROFILE_KEYS.has(k)))
        for (const [k, m] of Object.entries(validateProfileDraft(change))) err(k, m)
    }

    if (parts.includes('prefs')) {
        const sp = me?.prefs || {}
        if (!d.titles.length) err('titles', 'Pick at least one role.')
        else if (d.titles.length > MAX_TITLES) err('titles', `Pick at most ${MAX_TITLES} roles.`)
        if (!d.locations.length) err('locations', 'Pick at least one place.')
        else if (d.locations.filter((l) => l !== 'Remote').length > MAX_LOCATIONS - 1) err('locations', `Pick at most ${MAX_LOCATIONS - 1} places.`)
        if (!same(d.titles, sp.titles || []) || !same(d.locations, sp.locations || []) || d.country !== sp.apply_country) {
            out.prefs = { titles: d.titles, locations: d.locations, apply_country: d.country, ...(sp.current_employer !== undefined ? { current_employer: sp.current_employer } : {}) }
            out.onboarding = onboardingSteps(d, onboarding)
        }
    }
    if (parts.includes('email')) {
        const now = me?.email?.contact_email || ''
        const v = d.email.trim()
        if (v && !EMAIL_RE.test(v)) err('email', 'Enter a full e-mail address.')
        else if (v !== now) out.email = v
    }
    if (parts.includes('field') && questions.length) {
        const change2 = {}
        for (const q of questions) {
            const was = from?.field[q.key] || ''
            if (same(was, d.field[q.key] || '')) continue
            const r = checkFieldAnswer(q, d.field[q.key])
            if (!r.ok) err(q.key, r.message)
            else if (r.value !== was) change2[q.key] = r.value || null
        }
        if (Object.keys(change2).length) out.field = change2
    }
    return out
}
export const hasWork = (s) => !!(s.answers || s.profile || s.prefs || s.email !== undefined || s.field)

/** The first questions (/welcome) ask roles and places too: they get the same answers, as their own steps 3 and 4. */
export function onboardingSteps(d, onboarding) {
    const row = onboarding?.enabled && onboarding.finished ? onboarding.row : null
    if (!row) return []
    const steps = []
    if (!same(row.roles, d.titles)) steps.push({ step: 3, roles: d.titles })
    const any = anywhereFor(d.country)
    const cities = d.locations.filter((l) => l !== 'Remote' && l !== any), remote = d.locations.includes('Remote')
    if (row.years && (row.country !== d.country || !same(row.cities || [], cities) || row.remote !== remote)) steps.push({ step: 4, years: row.years, country: d.country, cities, remote })
    return steps
}
/** A role outside the Auto Apply list can only be saved together with the first questions. */
export function anyRoleAllowed(me, onboarding) {
    if (!(onboarding?.enabled && onboarding.finished && onboarding.row)) return false
    const t = me?.prefs?.titles || [], low = (l) => [...l].map((s) => s.toLowerCase()).sort()
    return !t.length || same(low(t), low(onboarding.row.roles))
}

/** The save that puts everything back, or null when the server would not take it (a needed answer cannot be emptied again). */
export function undoOf(s, { me, saved = {}, onboarding, from }) {
    const out = {}
    if (s.answers) {
        out.answers = Object.fromEntries(Object.keys(s.answers)
            // a usual answer that was on show and is now saved reads the same: nothing to put back
            .filter((k) => !(blank(saved[k]) && from.a[k] === s.answers[k])).map((k) => [k, blank(saved[k]) ? null : saved[k]]))
        if (!Object.keys(out.answers).length) delete out.answers
    }
    if (out.answers) {
        const before = Object.fromEntries(Object.entries({ ...saved, ...s.answers, ...out.answers }).filter(([, v]) => !blank(v)))
        for (const [k, v] of Object.entries(out.answers)) if (v === null && isRequired(SCHEMA_BY_KEY.get(k), before)) return null
        if (Object.keys(missingRequired(Object.keys(out.answers), before, { whole: false })).length) return null
    }
    if (s.profile) out.profile = Object.fromEntries(Object.entries(profileJson(me)).filter(([k]) => PROFILE_KEYS.has(k)))
    if (s.prefs) {
        const sp = me?.prefs || {}
        if (!(sp.titles || []).length || !(sp.locations || []).length) return null
        out.prefs = { titles: sp.titles, locations: sp.locations, apply_country: sp.apply_country || from.country, ...(sp.current_employer !== undefined ? { current_employer: sp.current_employer } : {}) }
        // remote: null makes step 4 count as changed, which it is after the save being undone
        out.onboarding = onboardingSteps({ titles: sp.titles, locations: sp.locations, country: out.prefs.apply_country }, onboarding?.row ? { ...onboarding, row: { ...onboarding.row, roles: s.prefs.titles, remote: null } } : null)
    }
    if (s.email !== undefined) out.email = me?.email?.contact_email || ''
    if (s.field) out.field = Object.fromEntries(Object.keys(s.field).map((k) => [k, from.field[k] || null]))
    return out
}

// ── resume ──
const jobLine = (e) => (typeof e === 'string' ? e : [e.title, e.company].filter(Boolean).join(', '))
const degreeLine = (e) => (typeof e === 'string' ? e : [[e.degree, e.field].filter(Boolean).join(', '), e.school || e.institution].filter(Boolean).join(', '))
const EXTRA = { summary: 'summary', headline: 'headline', projects: 'projects', certifications: 'certificates', achievements: 'achievements' }
const READ = [...f('first_name', 'last_name', 'phone', 'state', 'city', 'linkedin', 'github', 'website'), ...x('total_experience_years', 'languages')]

/** What the uploaded file says next to what is in the profile -> { differs, fresh, same }; each item has apply(values). */
export function resumeDiff(all, saved, me, parsed = {}) {
    const p = profileJson(me)
    const out = { differs: [], fresh: [], same: [] }
    const found = answersFromDraft(parsed), had = answersFromDraft(p)
    for (const key of READ) {
        const v = found[key]
        if (!v) continue
        const now = blank(saved[key]) ? had[key] || '' : all.a[key]
        const item = { id: key, label: labelOf(key), found: textOf(key, v), now: now && textOf(key, now), apply: (d) => ({ ...d, a: { ...withAnswer(d.a, key, v), ...(key === 'fields.linkedin' ? { 'facts.has_linkedin': 'yes' } : {}) } }) }
        if (sameText(now, v)) out.same.push(item.label)
        else out[now ? 'differs' : 'fresh'].push(item)
    }
    const lists = [
        ['experience', 'Job', jobLine, (a, b) => sameText(a.company, b.company) && sameText(a.title, b.title), ['start', 'end'], withExperience],
        ['education', 'Degree', degreeLine, (a, b) => sameText(a.degree, b.degree) && (!a.school || !b.school || sameText(a.school, b.school)), ['start_year', 'end_year', 'field', 'school'], withEducation],
    ]
    for (const [key, label, line, match, fields, put] of lists) {
        for (const [i, e] of (Array.isArray(parsed[key]) ? parsed[key] : []).entries()) {
            if (!e || typeof e !== 'object' || !line(e)) continue
            const at = all[key].findIndex((o) => o && typeof o === 'object' && match(o, e))
            const more = at < 0 ? [] : fields.filter((k) => e[k] && !sameText(all[key][at][k], e[k]))
            const span = (o) => [line(o), spanOf(o)].filter(Boolean).join(', ')
            if (at < 0) out.fresh.push({ id: `${key}.${i}`, label, found: span(e), apply: (d) => put(d, [...d[key], e]) })
            else if (!more.length) out.same.push(line(e))
            else out.differs.push({ id: `${key}.${i}`, label, found: span(e), now: span(all[key][at]), apply: (d) => put(d, d[key].map((o) => (o && typeof o === 'object' && match(o, e) ? { ...o, ...Object.fromEntries(more.map((k) => [k, e[k]])) } : o))) })
        }
    }
    const have = new Set(all.skills.map((s) => s.toLowerCase()))
    const skills = (parsed.skills || []).map(nameOf).filter((s) => s && !have.has(s.toLowerCase()))
    if (skills.length) out.fresh.push({ id: 'skills', label: skills.length === 1 ? 'Skill' : `${skills.length} skills`, found: skills.join(', '), apply: (d) => ({ ...d, skills: [...d.skills, ...skills].slice(0, 80) }) })
    else if ((parsed.skills || []).length) out.same.push('Skills')
    const extra = Object.fromEntries(Object.keys(EXTRA).filter((k) => (Array.isArray(parsed[k]) ? parsed[k].length : parsed[k]) && !(Array.isArray(p[k]) ? p[k].length : p[k])).map((k) => [k, parsed[k]]))
    const names = Object.keys(extra).map((k) => EXTRA[k])
    if (names.length) out.fresh.push({ id: 'extra', label: 'Also written there', found: cap(names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]), apply: (d) => ({ ...d, extra: { ...d.extra, ...extra } }) })
    return out
}

// ── words ──
export const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const monthText = (v) => { const m = /^(\d{4})-(\d{2})/.exec(String(v || '')); return m ? `${MONTHS[m[2] - 1]} ${m[1]}` : v === 'Present' ? 'now' : String(v || '') }
export const dateText = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '')); return m ? `${Number(m[3])} ${MONTHS[m[2] - 1]} ${m[1]}` : String(v || '') }
export function spanOf(e) {
    if (!e || typeof e !== 'object') return ''
    if (e.pursuing && !e.end_year) return 'Studying now'
    const [a, b] = 'start_year' in e || 'end_year' in e ? [e.start_year, e.end_year] : [monthText(e.start), e.current || (e.start && !e.end) ? 'now' : monthText(e.end)]
    return a && b ? `${a} to ${b}` : String(a || b || '')
}
const many = (n, one, more) => `${n} ${Number(n) === 1 ? one : more}`
const SAYS = {
    'facts.needs_sponsorship': { yes: 'Needed', no: 'Not needed' }, 'facts.background_check': { yes: 'Fine', no: 'Not fine' },
    'facts.non_compete': { yes: 'Yes, it binds me', no: 'None' }, 'facts.disciplinary_action': { yes: 'Yes', no: 'None' }, 'facts.visa_status': { none: 'None', citizen: 'Citizen, no visa needed' },
    'facts.notice_period_days': { 0: 'None, can join now' }, 'facts.earliest_start_days': { 0: 'Right away' },
    'facts.expected_ctc_lpa': { 0: 'Open to discussion' }, 'facts.current_ctc_lpa': { 0: 'No pay now' }, 'facts.last_bonus_lpa': { 0: 'None' },
}
/** An answer in plain words. */
export function textOf(key, v, q = SCHEMA_BY_KEY.get(key)) {
    if (blank(v)) return ''
    const said = SAYS[key]?.[v]
    if (said) return said
    if (!q) return String(v)
    if (q.type === 'number') return q.unit === 'lpa' ? `₹${v} LPA` : q.unit === 'days' ? many(v, 'day', 'days') : many(v, 'year', 'years')
    if (q.type === 'date') return dateText(v)
    const word = (one) => optionsOf(q).find((o) => String(o.value) === String(one))?.label || String(one)
    return q.type === 'multiselect' ? listOf(v).map(word).join(', ') : q.options ? word(v) : String(v)
}
export const placeText = (v, country) => locationUiOptions(country).find((o) => o.value === v)?.label || v
export const jobText = jobLine
export const degreeText = degreeLine
