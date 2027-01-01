import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from './apiClient'

// Jobs search (routes/jobs.js). filters: { q, group, field, role, company, country, city, mode, level, type: a value or a list; posted: '24h' | '3d' | '7d'; pay, auto_apply: true }.
// 404 `not_enabled` = the feature is off; 503 `loading` = the first file is not ready yet.
export function jobsParams(filters = {}, extra = {}) {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries({ ...filters, ...extra })) {
        const value = Array.isArray(v) ? [...v].sort().join(',') : v === true ? '1' : v
        if (value) p.set(k, value)
    }
    return p.toString()
}
const opts = { staleTime: 60_000, retry: (n, e) => n < 1 && !(e?.status >= 400 && e.status < 500) }
const get = (path) => ({ signal }) => apiFetch(path, { signal })

/** data.pages[].jobs; pages[0].total; the last page says why there is no more: more_needs 'sign_in' | 'filters' | null. */
export function useJobSearch(filters, sort, { enabled = true, first } = {}) { // first: the field that sort 'office' starts with
    const p = jobsParams(filters, { sort, first: sort === 'office' ? first : undefined })
    return useInfiniteQuery({
        ...opts, enabled, queryKey: ['jobs', 'search', p], initialPageParam: '', placeholderData: keepPreviousData,
        queryFn: ({ pageParam, signal }) => apiFetch(`/api/jobs/search?${p}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`, { signal }),
        getNextPageParam: (last) => last.next || undefined,
    })
}
/** Every choice with its count under the other filters. */
export const useJobFacets = (filters, { enabled = true } = {}) => useQuery({ ...opts, enabled, placeholderData: keepPreviousData, queryKey: ['jobs', 'facets', jobsParams(filters)], queryFn: get(`/api/jobs/facets?${jobsParams(filters)}`) })
/** Typing inside one filter: name is 'company', 'city', 'role', ... */
export const useJobFacetFind = (filters, name, find) => {
    const p = jobsParams(filters, { only: name, find: find?.trim() })
    return useQuery({ ...opts, enabled: !!name && !!find?.trim(), placeholderData: keepPreviousData, queryKey: ['jobs', 'find', p], queryFn: get(`/api/jobs/facets?${p}`) })
}
/** Pass text that has rested for about 150 ms. */
export function useJobSuggest(text) {
    const q = (text || '').trim()
    return useQuery({ ...opts, staleTime: 300_000, enabled: q.length >= 2, placeholderData: keepPreviousData, queryKey: ['jobs', 'suggest', q.toLowerCase()], queryFn: get(`/api/jobs/suggest?q=${encodeURIComponent(q)}`) })
}
/** The only answer with the advert's address: ask for it when a job is opened. */
export const useJob = (key) => useQuery({ ...opts, enabled: !!key, queryKey: ['jobs', 'one', key], queryFn: get(`/api/jobs/${key}`) })
export const useSavedJobs = (signedIn) => useQuery({ ...opts, enabled: !!signedIn, queryKey: ['jobs', 'saved'], queryFn: get('/api/jobs/saved') })
export function useSaveJob() {
    const client = useQueryClient()
    return useMutation({
        mutationFn: ({ key, save }) => apiFetch(`/api/jobs/${key}/save`, { method: save ? 'POST' : 'DELETE' }),
        onSettled: () => client.invalidateQueries({ queryKey: ['jobs', 'saved'] }),
    })
}
