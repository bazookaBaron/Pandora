import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { apiFetch } from './apiClient'

const opts = { staleTime: 10 * 60_000, gcTime: 30 * 60_000, retry: (n, e) => n < 1 && e?.status !== 404 }
export const useMarketOverview = (country) => useQuery({
    ...opts, queryKey: ['market', 'overview', country], enabled: !!country, placeholderData: keepPreviousData,
    queryFn: () => apiFetch(`/api/market/overview?country=${country}`),
})
export const useMarketRole = (slug, country) => useQuery({
    ...opts, queryKey: ['market', 'role', slug, country], enabled: !!country,
    queryFn: () => apiFetch(`/api/market/role/${encodeURIComponent(slug)}?country=${country}`),
})
