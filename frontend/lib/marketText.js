// The one plain sentence at the top of each block. Each returns null when the data is unknown or the sample too small.
import { COUNTRY_NAME, MIN_SAMPLE, count, dateLabel, money, percent, share } from './marketMath.js'

export { MIN_SAMPLE }
export const MIN_ADVERTS = 30     // adverts behind a claim about what adverts say
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const n0 = (v) => typeof v === 'number' && Number.isFinite(v)
const plural = (n, one, many = `${one}s`) => (n === 1 ? one : many)
export { WEEKDAYS }

/** change: fair change over `span` (e.g. "18 days"), or null. */
export function headline({ open, change, span, country, label }) {
    if (!n0(open)) return null
    const what = label ? `open ${label} jobs` : 'open jobs'
    const where = `in ${COUNTRY_NAME[country]}`
    if (!n0(change) || !span) return `There ${open === 1 ? 'is' : 'are'} ${count(open, country)} ${open === 1 ? what.replace(/jobs$/, 'job') : what} ${where}.`
    const pct = Math.round(change * 100)
    const start = `${what.charAt(0).toUpperCase()}${what.slice(1)} ${where}`
    return pct === 0 ? `${start} are about the same as ${span} ago.` : `${start} are ${pct > 0 ? 'up' : 'down'} ${Math.abs(pct)}% in ${span}.`
}

/** The headline while only the weekly count exists: the change between two named weeks. */
export function pastHeadline({ last, change, since, country, label }) {
    if (!last) return null
    if (!n0(change)) return `${headline({ open: last.open, country, label }).slice(0, -1)}, counted in the week of ${dateLabel(last.week)}.`
    const pct = Math.round(change * 100)
    const what = label ? `Open ${label} jobs` : 'Open jobs'
    const weeks = `between the weeks of ${dateLabel(since)} and ${dateLabel(last.week)}`
    return `${what} in ${COUNTRY_NAME[country]} ${pct === 0 ? 'stayed about the same' : `${pct > 0 ? 'rose' : 'fell'} ${Math.abs(pct)}%`} ${weeks}.`
}

/** The older count: the change inside its newest part. */
export function pastLine({ change, weeks }) {
    if (!n0(change) || !weeks) return null
    const pct = Math.round(change * 100)
    return pct === 0 ? `Open jobs in this older count stayed about the same over the last ${weeks} weeks.` : `Open jobs in this older count ${pct > 0 ? 'rose' : 'fell'} about ${Math.abs(pct)}% over the last ${weeks} weeks.`
}

export function newJobs({ new7, days, country }) {
    if (!n0(new7) || !days) return null
    const jobs = `${count(new7, country)} new ${plural(new7, 'job')}`
    return days >= 7 ? `${jobs} appeared in the last 7 days.` : `${jobs} appeared since we started counting, ${days} ${plural(days, 'day')} ago.`
}

export function payLine(pay) {
    const mid = pay && money(pay.p50, pay.cur)
    return mid ? `The middle advertised pay is ${mid} a year.` : null
}

export function entryLine({ entryShare, exp }) {
    if (!exp || !(exp.n >= MIN_SAMPLE) || !n0(entryShare)) return null
    const first = `Of the jobs that state years, ${percent(entryShare)} ask for 0 to 2.`
    return n0(exp.median) ? `${first} The typical ask is ${exp.median} ${plural(exp.median, 'year')}.` : first
}

export function skillLine(skills) {
    const top = skills?.top?.[0]
    if (!top || !(skills.n >= MIN_SAMPLE)) return null
    return `${top.k} is asked for most. ${percent(share(top.n, skills.n))} of adverts name it.`
}

export function companyLine({ top5, open, country, companies }) {
    if (!n0(top5) || !(open >= MIN_SAMPLE)) return null
    const spread = top5 < 0.25 ? 'Hiring is spread across many firms.' : top5 < 0.5 ? 'A few large firms hold a fair part of it.' : 'Hiring is concentrated in a few firms.'
    return `${n0(companies) ? `${count(companies, country)} companies are hiring. ` : ''}The top 5 hold ${percent(top5)} of the jobs. ${spread}`
}

export function placeLine({ cities, remoteShare, open }) {
    if (!(open >= MIN_SAMPLE)) return null
    const city = cities?.[0]
    const parts = []
    if (city) parts.push(`${city.k} has the most open jobs.`)
    if (n0(remoteShare)) parts.push(`${percent(remoteShare)} of jobs are marked remote.`)
    return parts.join(' ') || null
}

export function freshLine(fresh) {
    if (!fresh || !(fresh.known >= MIN_SAMPLE) || !n0(fresh.d3)) return null
    return `${percent(share(fresh.d3, fresh.known))} of jobs were posted in the last 3 days.`
}

/** The busiest posting day. Needs 50 dated jobs and a clear winner. */
export function weekdayLine(weekdays) {
    if (!Array.isArray(weekdays) || weekdays.length !== 7) return null
    const total = weekdays.reduce((a, v) => a + (v || 0), 0)
    const top = Math.max(...weekdays)
    if (total < 50 || weekdays.filter((v) => v === top).length > 1) return null
    return `More jobs are posted on ${WEEKDAYS[weekdays.indexOf(top)]} than on any other day.`
}

export function closingLine({ closed7, open, days, country }) {
    if (!n0(closed7) || !(open >= MIN_SAMPLE) || !(days >= 7)) return null
    return `${count(closed7, country)} ${plural(closed7, 'job')} closed in the last 7 days. ${count(open, country)} are open now.`
}

export function titleLine(titles) {
    const total = (titles || []).reduce((a, t) => a + (t.n || 0), 0)
    return titles?.length && total >= MIN_SAMPLE ? `The most common title is “${titles[0].k}”.` : null
}

export function visaLine(visa) {
    if (!visa || !(visa.n >= MIN_ADVERTS) || !n0(visa.yes) || !n0(visa.no)) return null
    return `${percent(share(visa.yes, visa.n))} of adverts offer visa support and ${percent(share(visa.no, visa.n))} refuse it. The rest do not say.`
}

export function degreeLine(degree) {
    if (!degree || !(degree.n >= MIN_ADVERTS) || !n0(degree.required)) return null
    return `${percent(share(degree.required, degree.n))} of adverts ask for a degree.`
}

export function aiLine(ai) {
    if (!ai || !(ai.n >= MIN_ADVERTS) || !n0(ai.yes)) return null
    return `${percent(share(ai.yes, ai.n))} of adverts ask for AI skills.`
}

export function fieldLine(fields) {
    const top = [...(fields || [])].sort((a, b) => b.open - a.open)[0]
    return top ? `${top.label} has the most open jobs.` : null
}
