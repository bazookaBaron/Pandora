// The applications of several batches at once. Same cache as useBatch / useCartBatch, so nothing is asked for twice.
import { useQueries } from '@tanstack/react-query'
import { useAuth } from '../../../contexts/AuthContext'
import { apiFetch } from '../../../lib/apiClient'
import { aaKeys } from '../../../lib/useAutoApply'
import { lanes, tally } from './data'

const retry = (n, e) => n < 1 && !(e?.status >= 400 && e.status < 500)
export function useRuns(batches) {
    const { user } = useAuth()
    const uid = user?.id ?? null
    const details = useQueries({
        queries: batches.map((b) => ({ queryKey: [...aaKeys.batch(b.id), uid], queryFn: () => apiFetch(`/api/autoapply/batches/${b.id}`), enabled: !!uid, staleTime: 60_000, retry })),
    })
    const carts = batches.filter((b) => b.cart_request)
    const jobs = useQueries({
        queries: carts.map((b) => ({ queryKey: ['cart', 'batch', b.id], queryFn: ({ signal }) => apiFetch(`/api/cart/batches/${b.id}`, { signal }), enabled: !!uid, staleTime: 30_000, retry })),
    })
    const out = new Map()
    batches.forEach((b, i) => {
        const detail = details[i].data
        const j = carts.indexOf(b)
        // without the chosen jobs the batch still shows its applications
        const view = detail ? (() => { const l = lanes(detail, j < 0 ? null : jobs[j].data?.jobs); return { detail, lanes: l, n: tally(detail, l) } })() : null
        out.set(b.id, { view, error: details[i].error, refetch: () => details[i].refetch(), again: () => (j < 0 ? null : jobs[j].refetch()) })
    })
    return out
}
