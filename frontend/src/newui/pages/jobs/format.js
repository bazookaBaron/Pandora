// Words and numbers of a job. Pure; tested in test/newui-jobs.test.mjs.
const SIGN = { INR: '₹', USD: '$', EUR: '€', GBP: '£' }
const nf = (n) => n.toLocaleString('en-IN')
export const count = (n, word = 'job') => `${nf(n)} ${word}${n === 1 ? '' : 's'}`
export const rupees = (paise) => `₹${nf(paise / 100)}`

const short = (n) => String(Math.round(n * 10) / 10)
/** { min, max, currency } -> "₹14–22 L", "$120–150k", "From €40k"; null when nothing is stated. long: "₹14–22 lakh". */
export function payText(pay, long = false) {
    const a = pay?.min || null
    const b = pay?.max || null
    if (!a && !b) return null
    const sign = SIGN[pay.currency] || `${pay.currency || ''} `
    const big = Math.max(a || 0, b || 0)
    const [div, unit] = pay.currency === 'INR' ? (big >= 1e7 ? [1e7, ' Cr'] : [1e5, long ? ' lakh' : ' L']) : big >= 1000 ? [1000, 'k'] : [1, '']
    const one = (n) => `${sign}${short(n / div)}${unit}`
    if (a && b && short(a / div) !== short(b / div)) return `${sign}${short(a / div)}–${short(b / div)}${unit}`
    return a && b ? one(b) : a ? `From ${one(a)}` : `Up to ${one(b)}`
}

/** Scale of the small pay bar: lowest and highest shown, and the lines, in the unit of `div`. */
export const PAY_SCALE = {
    IN: { lo: 2, hi: 70, div: 1e5, ticks: [3, 10, 30], mark: 'L', title: '₹ lakh a year', rate: { INR: 1 } },
    US: { lo: 30, hi: 300, div: 1e3, ticks: [50, 100, 200], mark: 'k', title: '$ thousand a year', rate: { USD: 1 } },
    EU: { lo: 20, hi: 160, div: 1e3, ticks: [30, 50, 100], mark: 'k', title: '€ thousand a year, £ converted', rate: { EUR: 1, GBP: 1.15 } },
}
export const payAt = (v, region) => { const s = PAY_SCALE[region]; return Math.max(0, Math.min(100, Math.log(v / s.lo) / Math.log(s.hi / s.lo) * 100)) }
/** [left %, width %] or null */
export function payBar(pay, region) {
    const s = PAY_SCALE[region]
    const rate = s.rate[pay?.currency]
    if (!rate || (!pay.min && !pay.max)) return null
    const a = payAt((pay.min || pay.max) * rate / s.div, region)
    return [a, payAt((pay.max || pay.min) * rate / s.div, region) - a]
}

const hoursSince = (iso, now) => Math.max(0, (now - Date.parse(iso)) / 3_600_000)
/** "3h", "5d", "2mo" */
export function age(iso, now = Date.now()) {
    if (!iso) return ''
    const h = hoursSince(iso, now)
    return h < 1 ? 'now' : h < 24 ? `${Math.floor(h)}h` : h < 24 * 60 ? `${Math.floor(h / 24)}d` : `${Math.floor(h / 24 / 30)}mo`
}
export function ageLong(iso, now = Date.now()) {
    if (!iso) return ''
    const h = hoursSince(iso, now)
    return h < 1 ? 'Less than an hour ago' : h < 24 ? `${count(Math.floor(h), 'hour')} ago` : h < 24 * 60 ? `${count(Math.floor(h / 24), 'day')} ago` : `${count(Math.floor(h / 24 / 30), 'month')} ago`
}

const OLD_MS = 30 * 86_400_000
/** What to say about the date of a job -> { short, long }: its age, "30+ days ago" when it was already open then, when we found it, or that there is no date. */
export function posted(job, now = Date.now()) {
    if (job.date_is_exact && job.posted_at) return { short: age(job.posted_at, now), long: ageLong(job.posted_at, now) }
    if (job.posted_before && now - Date.parse(job.posted_before) >= OLD_MS) return { short: '30+ days ago', long: '30+ days ago', words: true }
    // the employer gives no date: say when we first saw the job (the API sends that as posted_at, unless it knows an older day)
    if (!job.posted_before && job.posted_at) return { short: `Found ${age(job.posted_at, now)}`, long: `Found ${ageLong(job.posted_at, now).replace(/^L/, 'l')}, no posting date given`, words: true }
    return { short: 'Date not stated', long: 'Date not stated', words: true }
}

export const MODE = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On site' }
export const GROUP = { tech: 'Tech', product_design: 'Product and design', corporate: 'Corporate', other: 'Other work' }
export const LEVEL = { entry: 'Entry level', mid: 'Mid level', senior: 'Senior', lead: 'Lead', manager: 'Manager', director: 'Director or above' }
export const TYPE = { full_time: 'Full time', part_time: 'Part time', contract: 'Contract', internship: 'Internship', temporary: 'Temporary' }
const BOARD = { smartrecruiters: 'SmartRecruiters', successfactors: 'SuccessFactors', linkedin: 'LinkedIn', icims: 'iCIMS', rss: 'Company site', tcs: 'TCS', bamboohr: 'BambooHR', oracle: 'Oracle', turbohire: 'TurboHire' }
export const board = (s) => BOARD[s] || (s ? s[0].toUpperCase() + s.slice(1) : '')
export const experience = (job) => (job.years ? `${job.years}+ years` : LEVEL[job.level] || null)

/** "green-health-america" -> "Green health america": the label of a chosen value the API did not name yet. */
export const fromSlug = (v) => { const t = v.replace(/[-_]+/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1) }
/** Only web addresses are opened. */
export const webUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null)
