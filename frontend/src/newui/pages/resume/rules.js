// What the resume check shows, without React or network: test/newui-account.test.mjs runs these.
export const MAX_MB = 10
/** '' or why this file cannot be used. */
export const fileProblem = (f) => (!f ? 'Add your resume as a PDF.' : !/\.pdf$/i.test(f.name) ? 'Choose a PDF. Word and image files do not work here.' : f.size > MAX_MB * 1048576 ? `This file is over ${MAX_MB} MB. Choose a smaller one.` : '')
export const JD_MAX = 20000 // routes: /api/generate refuses more
export const adProblem = (t) => (!t.trim() ? 'Paste the job ad.' : t.length > JD_MAX ? `This is too long. Keep it under ${JD_MAX.toLocaleString('en-US')} characters.` : '')

// Same as the server: letters, digits and hyphens stay, spaces become "_"
const part = (v) => v.trim().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '_')
/** The name of the PDF before it exists. Only a hint: the real one comes with the answer. */
export const fileName = (name, company) => `${part(name) || 'Your_Name'}_Resume_${part(company) || 'Company'}.pdf`

const pct = (v) => (Number.isFinite(Number(v)) && v !== null && v !== undefined ? Math.max(0, Math.min(100, Math.round(Number(v)))) : null)
const LINES = [['keywordMatchPercent', 'Words from the ad'], ['atsPassChancePercent', 'Chance to pass the screening software'], ['humanScreenChancePercent', 'Chance to pass a first look by a recruiter']]
/** [{ label, now, was }], was is null without a "before". */
export const scores = (now, was) => LINES.map(([k, label]) => ({ label, now: pct(now?.[k]) ?? 0, was: was ? pct(was[k]) : null }))

const list = (a) => [...new Set((Array.isArray(a) ? a : []).map((x) => String(x || '').trim()).filter(Boolean))]
export const words = (m) => ({ have: list(m?.matchedKeywords), miss: list(m?.missingRequiredKeywords), gaps: list(m?.hardGaps), notes: String(m?.notes || '').trim() })

/** { left, limit } this month, or null when there is no limit or it is not known. */
export function checksLeft(usage, limit) {
    if (!Number.isFinite(limit) || !Number.isFinite(Number(usage?.used ?? NaN))) return null
    return { left: Math.max(0, limit - Number(usage.used)), limit }
}
