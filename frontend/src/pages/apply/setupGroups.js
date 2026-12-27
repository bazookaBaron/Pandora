import { SCHEMA_BY_KEY, isRequired, isShown } from '../../../lib/autoapply/setupOptions.js'

// The common job-form questions, a few per screen. GitHub and website are left out: other fields rarely have them.
const GROUPS = [
    { id: 'you', title: 'About you', keys: ['fields.first_name', 'fields.last_name', 'fields.preferred_name', 'fields.phone', 'facts.date_of_birth', 'facts.gender'] },
    { id: 'home', title: 'Where you live', keys: ['fields.country', 'fields.state', 'fields.city', 'fields.address_line1', 'fields.postal_code', 'facts.nationality', 'facts.languages'] },
    { id: 'work', title: 'Your work now', keys: ['facts.currently_employed', 'fields.current_company', 'fields.current_title', 'facts.serving_notice', 'facts.last_working_day', 'facts.total_experience_years', 'facts.relevant_experience_years'] },
    { id: 'pay', title: 'Notice period and salary', keys: ['facts.notice_period_days', 'facts.earliest_start_days', 'facts.current_ctc_lpa', 'facts.expected_ctc_lpa', 'facts.last_bonus_lpa'] },
    { id: 'study', title: 'Education', keys: ['facts.highest_degree', 'fields.degree', 'facts.education_branch', 'fields.school', 'facts.graduation_year'] },
    { id: 'permit', title: 'Where and how you can work', keys: ['facts.work_authorized_in', 'facts.visa_status', 'facts.needs_sponsorship', 'facts.willing_to_relocate', 'facts.willing_wfo', 'facts.willing_shifts'] },
    { id: 'field', title: 'For your roles', field: true, keys: ['fields.linkedin'] },
    { id: 'forms', title: 'Questions most forms ask', sub: 'We filled in the usual answers. Change any that are wrong for you, and answer the empty ones.', keys: ['facts.how_did_you_hear', 'facts.previously_worked_here', 'facts.has_referral', 'facts.background_check', 'facts.non_compete', 'facts.disciplinary_action', 'facts.marital_status', 'facts.disability', 'facts.veteran', 'facts.ethnicity'] },
]
const LEFT_OUT = new Set(['fields.github', 'fields.website', 'facts.has_linkedin'])
// The applier answers "No" when this is empty, so the user must state it here; it is never pre-filled.
export const MUST_STATE = 'facts.disciplinary_action'
// Never guessed by the applier either: a job form that requires it could not be submitted.
const DOB = 'facts.date_of_birth'
export const mustAnswer = (q, values) => q.key === MUST_STATE || q.key === DOB || (q.key !== 'fields.linkedin' && isRequired(q, values))
const placed = new Set(GROUPS.flatMap((g) => g.keys))
// a question added to the schema later still gets asked
const rest = [...SCHEMA_BY_KEY.keys()].filter((k) => !placed.has(k) && !LEFT_OUT.has(k))
export const SETUP_GROUPS = [...GROUPS.map((g) => (g.id === 'forms' ? { ...g, keys: [...g.keys, ...rest] } : g)), { id: 'finish', title: 'Ready to apply', keys: [] }]

// "Current employer" is not asked of someone who said they are not employed
const applies = (q, values) => !q.requiredIf || LEFT_OUT.has(q.requiredIf.key) || String(values[q.requiredIf.key] ?? '').toLowerCase() === String(q.requiredIf.equals).toLowerCase()
// The state list and the PIN code rule are India's: nobody else is asked for them
const INDIA_ONLY = new Set(['fields.state', 'fields.postal_code'])
const abroad = (values) => !!values['fields.country'] && values['fields.country'] !== 'India'
export const questionsOf = (group, values) => group.keys.map((k) => SCHEMA_BY_KEY.get(k)).filter((q) => q && isShown(q, values) && applies(q, values) && !(INDIA_ONLY.has(q.key) && abroad(values)))

const OUTSIDE = 'Outside India'
/** One changed answer, with the ones that no longer fit it: another state empties the city, a country abroad has no Indian state. */
export function withAnswer(values, key, v) {
    const out = { ...values, [key]: v }
    if (key === 'fields.state' && values[key] && values[key] !== v) out['fields.city'] = ''
    if (key === 'fields.country' && v !== values[key]) {
        const was = values['fields.state'] || ''
        const state = abroad(out) ? OUTSIDE : was === OUTSIDE ? '' : was
        if (state !== was) { out['fields.state'] = state; if (was) out['fields.city'] = '' }
    }
    return out
}
/** The starting answers: what only the user can state is never pre-filled, and nobody abroad is taken for an Indian national. */
export function startAnswers(seeded, saved = {}) {
    const out = { ...seeded, [MUST_STATE]: saved[MUST_STATE] || '' }
    if (abroad(out)) {
        if (!saved['facts.nationality']) out['facts.nationality'] = ''
        if (!out['fields.state']) out['fields.state'] = OUTSIDE
    }
    return out
}
/** What a screen saves for one key: the state is not asked abroad, but job forms and the readiness check still need one. */
export const unasked = (key, values) => (key === 'fields.state' && abroad(values) ? OUTSIDE : '')
/** The first screen that still misses a required answer in what is SAVED (guesses do not count). */
export function firstOpenGroup(saved, { done } = {}) {
    const g = SETUP_GROUPS.find((x) => questionsOf(x, saved).some((q) => mustAnswer(q, saved) && !saved[q.key]))
    return g ? g.id : done ? SETUP_GROUPS[0].id : 'finish'
}

/** Required answers of a screen that are not saved yet. */
export const openIn = (group, saved) => questionsOf(group, saved).filter((q) => mustAnswer(q, saved) && !saved[q.key]).length

/** Where a missing item from the server's readiness check is filled in; null when it has no screen of ours. `edit`: come back to the profile. */
export function linkForMissing(key, { edit = false } = {}) {
    if (key === 'resume') return '/apply/me#resume'
    if (['consent', 'onboarding', 'email'].includes(key)) return '/apply/setup?step=finish'
    if (['titles', 'prefs'].includes(key)) return '/welcome/3?edit=1'
    if (key === 'locations') return '/welcome/4?edit=1'
    const g = SETUP_GROUPS.find((x) => x.keys.includes(key))
    return g ? `/apply/setup?step=${g.id}${edit ? '&edit=1' : ''}` : null
}

const list = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean)
const labelOf = (key, v) => { const o = SCHEMA_BY_KEY.get(key)?.options; return (Array.isArray(o) && o.find((x) => String(x.value) === String(v))?.label) || String(v) }
const lpa = (v) => (Number(v) > 0 ? `\u20b9${v} LPA` : null)
const join = (...parts) => parts.filter(Boolean).join(' \u00b7 ')

/** One readable line per setup screen from the saved answers; '' when nothing is saved there. */
export function summaryOf(id, a) {
    const f = (k) => a[`fields.${k}`]
    const x = (k) => a[`facts.${k}`]
    const has = (v) => v !== undefined && v !== null && v !== ''
    const years = has(x('total_experience_years')) && (Number(x('total_experience_years')) === 1 ? '1 year of experience' : `${x('total_experience_years')} years of experience`)
    switch (id) {
        case 'you': return join([f('first_name'), f('last_name')].filter(Boolean).join(' '), f('phone'))
        case 'home': return join([f('city'), f('state'), f('country')].filter(Boolean).join(', '), list(x('languages')).join(', '))
        case 'work': return join(x('currently_employed') === 'no' ? 'Not employed now' : [f('current_title'), f('current_company')].filter(Boolean).join(' at '), years)
        case 'pay': return join(has(x('notice_period_days')) && (Number(x('notice_period_days')) === 0 ? 'Can join now' : `${x('notice_period_days')} days notice`), lpa(x('current_ctc_lpa')) && `${lpa(x('current_ctc_lpa'))} now`, lpa(x('expected_ctc_lpa')) && `${lpa(x('expected_ctc_lpa'))} expected`)
        case 'study': return join([f('degree') || (x('highest_degree') && labelOf('facts.highest_degree', x('highest_degree'))), x('education_branch')].filter(Boolean).join(', '), f('school'), x('graduation_year'))
        case 'permit': return join(list(x('work_authorized_in')).map((c) => labelOf('facts.work_authorized_in', c)).join(', '), x('needs_sponsorship') === 'yes' ? 'Needs visa sponsorship' : x('needs_sponsorship') === 'no' ? 'No sponsorship needed' : null, x('willing_to_relocate') === 'yes' && 'Can relocate')
        default: return ''
    }
}
