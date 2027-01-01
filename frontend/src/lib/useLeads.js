import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from './apiClient'

// Hiring contacts (routes/leads.js), for signed-in users. filters: { field, role, company (part of a name) or company_slug, country, type, open: '1' }.
// 404 `not_enabled` = the feature is off; 503 `not_ready` = the database is not prepared. No list holds an address: only useRevealLead gives one.
const opts = { staleTime: 60_000, retry: (n, e) => n < 1 && !(e?.status >= 400 && e.status < 500) }
export function leadParams(filters = {}, extra = {}) {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries({ ...filters, ...extra })) if (v) p.set(k, v)
    return p.toString()
}
// the user's id is in every key, so the next person on this computer never sees what the last one opened
const keys = { quota: (u) => ['leads', u, 'quota'], one: (u, id) => ['leads', u, 'one', id], contacts: (u) => ['leads', u, 'contacts'] }
const nextPage = (last) => (last.page < last.pages ? last.page + 1 : undefined)

/** pages[].rows: { company, contacts, shared, open_jobs, hiring: [{ id, label, n }], pay: [{ field, field_label, country, currency, low, high, kind, label }] }; pages[0].total companies, .contacts. sort: jobs | contacts | name */
export function useLeadCompanies(user, filters, sort = 'jobs', { enabled = true } = {}) {
    const client = useQueryClient()
    const p = leadParams(filters, { sort })
    return useInfiniteQuery({
        ...opts, enabled: !!user && enabled, queryKey: ['leads', user, 'companies', p], initialPageParam: 1, placeholderData: keepPreviousData, getNextPageParam: nextPage,
        queryFn: async ({ pageParam, signal }) => {
            const out = await apiFetch(`/api/leads/companies?${p}&page=${pageParam}`, { signal })
            client.setQueryData(keys.quota(user), out.reveals)
            return out
        },
    })
}
/** { limit, used, remaining } of today, from the newest answer. */
export const useLeadQuota = (user) => useQuery({ queryKey: keys.quota(user), queryFn: () => null, enabled: false, staleTime: Infinity }).data
/** How many contacts each choice gives: { total, field, type, country, company }. */
export const useLeadFacets = (user, filters, { enabled = true } = {}) => useQuery({
    ...opts, enabled: !!user && enabled, placeholderData: keepPreviousData, queryKey: ['leads', user, 'facets', leadParams(filters)], queryFn: ({ signal }) => apiFetch(`/api/leads/facets?${leadParams(filters)}`, { signal }),
})
/** The contacts of one company, without addresses. */
export function useLeadContacts(user, filters) {
    const p = leadParams(filters, { limit: 50 })
    return useInfiniteQuery({ ...opts, enabled: !!user && !!filters.company_slug, queryKey: [...keys.contacts(user), p], initialPageParam: 1, getNextPageParam: nextPage, queryFn: ({ pageParam, signal }) => apiFetch(`/api/leads?${p}&page=${pageParam}`, { signal }) })
}
/** An address that was opened in this visit, or undefined. */
export const useOpenedLead = (user, id) => useQuery({ queryKey: keys.one(user, id), queryFn: () => null, enabled: false, staleTime: Infinity, gcTime: Infinity }).data
/** Counts as one of today's addresses; opening the same contact again is free. 429 `daily_limit` = none left. The caller shows errors. */
export function useRevealLead(user) {
    const client = useQueryClient()
    return useMutation({
        meta: { silent: true },
        mutationFn: (id) => apiFetch(`/api/leads/${id}/reveal`, { method: 'POST' }),
        onSuccess: ({ contact, reveals }, id) => {
            client.setQueryData(keys.one(user, id), contact)
            client.setQueryData(keys.quota(user), reveals)
            client.setQueriesData({ queryKey: keys.contacts(user) }, (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, rows: p.rows.map((r) => (r.id === id ? { ...r, revealed: true } : r)) })) })
        },
        onError: (e) => { if (e?.body?.reveals) client.setQueryData(keys.quota(user), e.body.reveals) },
    })
}
