// The search in other countries; everything else is in lib/useMarket.js.
import { useEffect, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { apiFetch } from '../../../lib/apiClient'

/** What was typed, once the person stops for a moment. */
export function useSettled(text, ms = 180) {
    const [v, setV] = useState(text)
    useEffect(() => { const t = setTimeout(() => setV(text), ms); return () => clearTimeout(t) }, [text, ms])
    return v
}
/** Asked only when the words mean nothing in this country (the page has every role of its own country already). */
export const useElsewhere = (q, countries) => useQueries({
    queries: countries.map((c) => ({
        queryKey: ['market', 'suggest', q, c], enabled: q.length > 1, staleTime: 10 * 60_000, retry: false,
        queryFn: () => apiFetch(`/api/market/suggest?country=${c}&limit=5&q=${encodeURIComponent(q)}`),
    })),
})
