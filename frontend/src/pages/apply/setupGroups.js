import { SCHEMA_BY_KEY, isRequired, isShown } from '../../../lib/autoapply/setupOptions.js'

// The common job-form questions, a few per screen. GitHub and website are left out: other fields rarely have them.
const GROUPS = [
    { id: 'you', title: 'About you', keys: ['fields.first_name', 'fields.last_name', 'fields.preferred_name', 'fields.phone', 'facts.gender', 'facts.date_of_birth'] },
    { id: 'home', title: 'Where you live', keys: ['fields.country', 'fields.state', 'fields.city', 'fields.address_line1', 'fields.postal_code', 'facts.nationality', 'facts.languages'] },
    { id: 'work', title: 'Your work now', keys: ['facts.currently_employed', 'fields.current_company', 'fields.current_title', 'facts.serving_notice', 'facts.last_working_day', 'facts.total_experience_years', 'facts.relevant_experience_years'] },
    { id: 'pay', title: 'Notice period and salary', keys: ['facts.notice_period_days', 'facts.earliest_start_days', 'facts.current_ctc_lpa', 'facts.expected_ctc_lpa', 'facts.last_bonus_lpa'] },
    { id: 'study', title: 'Education', keys: ['facts.highest_degree', 'fields.degree', 'facts.education_branch', 'fields.school', 'facts.graduation_year'] },
    { id: 'permit', title: 'Where and how you can work', keys: ['facts.work_authorized_in', 'facts.visa_status', 'facts.needs_sponsorship', 'facts.willing_to_relocate', 'facts.willing_wfo', 'facts.willing_shifts'] },
    { id: 'field', title: 'For your field', field: true, keys: ['fields.linkedin'] },
    { id: 'forms', title: 'Questions most forms ask', sub: 'We filled in the usual answers. Change any that are wrong for you, and answer the empty ones.', keys: ['facts.how_did_you_hear', 'facts.previously_worked_here', 'facts.has_referral', 'facts.background_check', 'facts.non_compete', 'facts.disciplinary_action', 'facts.marital_status', 'facts.disability', 'facts.veteran', 'facts.ethnicity'] },
]
const LEFT_OUT = new Set(['fields.github', 'fields.website', 'facts.has_linkedin'])
// The applier answers "No" when this is empty, so the user must state it here; it is never pre-filled.
export const MUST_STATE = 'facts.disciplinary_action'
export const mustAnswer = (q, values) => q.key === MUST_STATE || (q.key !== 'fields.linkedin' && isRequired(q, values))
const placed = new Set(GROUPS.flatMap((g) => g.keys))
// a question added to the schema later still gets asked
const rest = [...SCHEMA_BY_KEY.keys()].filter((k) => !placed.has(k) && !LEFT_OUT.has(k))
export const SETUP_GROUPS = [...GROUPS.map((g) => (g.id === 'forms' ? { ...g, keys: [...g.keys, ...rest] } : g)), { id: 'finish', title: 'Ready to apply', keys: [] }]

// "Current employer" is not asked of someone who said they are not employed
const applies = (q, values) => !q.requiredIf || LEFT_OUT.has(q.requiredIf.key) || String(values[q.requiredIf.key] ?? '').toLowerCase() === String(q.requiredIf.equals).toLowerCase()
export const questionsOf = (group, values) => group.keys.map((k) => SCHEMA_BY_KEY.get(k)).filter((q) => q && isShown(q, values) && applies(q, values))
/** The first screen that still misses a required answer in what is SAVED (guesses do not count). */
export function firstOpenGroup(saved, { done } = {}) {
    const g = SETUP_GROUPS.find((x) => questionsOf(x, saved).some((q) => mustAnswer(q, saved) && !saved[q.key]))
    return g ? g.id : done ? SETUP_GROUPS[0].id : 'finish'
}
