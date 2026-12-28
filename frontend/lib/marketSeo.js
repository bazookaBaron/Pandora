// What the server puts in the <head> of /market pages. Thin pages, unknown roles and the switched-off state are noindex.
import { COUNTRY_NAME, ENOUGH_JOBS, count } from './marketMath.js'

export async function marketHead({ service, classify, enabled, sample = false }) {
    if (!enabled) return { noindex: true }
    try {
        const role = classify.key === 'marketRole'
        const head = await service.head(role ? classify.slug : '*')
        // nothing collected yet: the overview waits, a role address is unknown (404 once there is data to compare with)
        if (!head) return { noindex: true, status: role && await service.head('*') ? 404 : 200 }
        if (!role) return { noindex: sample }
        return {
            noindex: sample || head.open < ENOUGH_JOBS,
            title: `${head.label} Jobs: Demand, Pay and Skills | Vloombox`,
            description: `${count(head.open, head.country)} open ${head.label} jobs in ${COUNTRY_NAME[head.country]} on the company job boards we check. ${head.basis === 'past' ? 'See how demand moved week by week.' : 'See demand, pay, skills, cities and companies.'}`,
        }
    } catch (e) {
        console.warn('[seo] market head failed', String((e && e.message) || e).slice(0, 200))
        return { noindex: false }
    }
}
