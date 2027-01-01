// What the steps ask the server for.
import { useState } from 'react'
import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query'
import { PROFILE_KEYS } from '../../../../lib/autoapply/setupOptions.js'
import { apiFetch } from '../../../lib/apiClient'
import { jobsParams } from '../../../lib/useJobs'
import { useSaveAnswers, useSaveProfile, useUploadResume } from '../../../lib/useAutoApply'
import { completedDegree, HIGHEST_BY_LEVEL, LEVEL } from '../../../pages/apply/resumeFacts'
import { errorText } from '../../kit'
import { pickPlan, plansFor } from './answers'

const once = { staleTime: 5 * 60_000, retry: (n, e) => n < 1 && !(e?.status >= 400 && e.status < 500) }
const facet = (name, filters, signal) => apiFetch(`/api/jobs/facets?${jobsParams(filters, { only: name })}`, { signal })

/** { Pune: 'pune-in', Nowhere: null }: the filter values of city names. Missing while unknown. */
function useCitySlugs(country, cities) {
    return useQueries({
        queries: cities.map((city) => ({
            ...once, queryKey: ['jobs', 'city-slug', country, city.toLowerCase()],
            queryFn: async ({ signal }) => (await facet('city', { country, find: city }, signal)).facets.city?.find((c) => c.label.toLowerCase() === city.toLowerCase())?.value || null,
        })),
        combine: (list) => ({ slugs: Object.fromEntries(cities.map((c, i) => [c, list[i].data])), ready: list.every((q) => !q.isPending || q.fetchStatus === 'paused') }),
    })
}
/** The jobs for these answers now: { data: { total, what, where, filters, exact }, isFetching }. No data = no number is shown. */
export function useMatch(answers) {
    const { slugs, ready } = useCitySlugs(answers.country, answers.cities)
    const plans = plansFor(answers, slugs)
    const q = useQuery({
        ...once, enabled: ready, placeholderData: keepPreviousData, queryKey: ['jobs', 'onboarding', JSON.stringify(plans.map((p) => p.filters))],
        queryFn: ({ signal }) => pickPlan(plans, async (f) => (await facet('mode', f, signal)).total),
    })
    return { ...q, data: q.isError ? undefined : q.data, busy: !ready || q.isFetching, plan: plans[0] }
}
export const useFieldCounts = (country) => useQuery({ ...once, queryKey: ['jobs', 'onboarding-fields', country], queryFn: async ({ signal }) => Object.fromEntries((await facet('field', { country }, signal)).facets.field.map((f) => [f.value, f.count])) })
export const useCityList = (country, field, find) => useQuery({ ...once, placeholderData: keepPreviousData, queryKey: ['jobs', 'onboarding-cities', country, field, find], queryFn: async ({ signal }) => ((await facet('city', { country, field: find ? '' : field, find }, signal)).facets.city || []).filter((c) => c.value !== 'none') })

// ── resume ──
const QUIET = { meta: { inlineError: true, success: null } }
/** Sends the file, keeps what was read in the Auto Apply profile (as its setup page does) and gives it back. null = not sent, see error. */
export function useResume() {
    const upload = useUploadResume(QUIET)
    const profile = useSaveProfile(QUIET)
    const facts = useSaveAnswers(QUIET)
    const [error, setError] = useState('')
    async function send(file) {
        if (!file) return null
        const wrong = !/\.(pdf|docx)$/i.test(file.name) ? 'Choose a PDF or DOCX file.' : file.size > 5 * 1024 * 1024 ? 'That file is over 5 MB.' : !file.size ? 'That file is empty.' : ''
        setError(wrong)
        if (wrong) return null
        try {
            const parsed = (await upload.mutateAsync(file))?.parsed || {}
            // the file is saved by now: what could not be kept is asked again in the Auto Apply setup
            const known = Object.fromEntries(Object.entries(parsed).filter(([k]) => PROFILE_KEYS.has(k)))
            const ed = completedDegree(parsed.education)
            const jobs = []
            if (Object.keys(known).length) jobs.push(profile.mutateAsync({ profile: known }))
            if (ed?.degree && ed.school && ed.end_year) jobs.push(facts.mutateAsync({ 'facts.highest_degree': HIGHEST_BY_LEVEL[LEVEL(ed.degree)], 'fields.degree': ed.degree, 'fields.school': ed.school, 'facts.graduation_year': String(ed.end_year), ...(ed.field ? { 'facts.education_branch': ed.field } : {}) }))
            await Promise.allSettled(jobs)
            return parsed
        } catch (e) { setError(errorText(e)); return null }
    }
    return { send, error, busy: upload.isPending || profile.isPending || facts.isPending }
}
