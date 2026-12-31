import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from './apiClient'

// The Auto Apply cart (routes/cart.js). err.code of a refused job: unsupported_board, closed, already_applied, in_batch, tried_before,
// country_not_allowed, cart_full; err.message is ready to show. 404 `not_enabled` = the feature is off; 503 `loading` / `not_ready` = not yet.
const opts = { staleTime: 30_000, retry: (n, e) => n < 1 && !(e?.status >= 400 && e.status < 500) }
const get = (path) => ({ signal }) => apiFetch(path, { signal })
const send = (path, method, body) => apiFetch(path, { method, ...(body ? { json: body } : {}) })

/** { items: [{ key, title, company, location, source, url, ready, reason, message }], count, ready, max } */
export const useCart = (signedIn) => useQuery({ ...opts, enabled: !!signedIn, queryKey: ['cart', 'items'], queryFn: get('/api/cart') })
/** Ask when the cart is open: jobs, price, wallet, limits, missing (what to set up), blockers (no_jobs, applier_not_ready = try later, setup, monthly_cap, insufficient_balance), can_start, request_id. */
export const useCartQuote = (open) => useQuery({ ...opts, staleTime: 0, enabled: !!open, queryKey: ['cart', 'quote'], queryFn: get('/api/cart/quote') })
/** The chosen jobs of a run started from the cart, and what became of each. */
export const useCartBatch = (id) => useQuery({ ...opts, enabled: !!id, queryKey: ['cart', 'batch', id], queryFn: get(`/api/cart/batches/${id}`) })

function useCartChange(mutationFn, more = []) {
    const client = useQueryClient()
    return useMutation({
        mutationFn,
        onSettled: () => Promise.all([['cart'], ...more].map((queryKey) => client.invalidateQueries({ queryKey }))),
    })
}
export const useAddToCart = () => useCartChange((key) => send(`/api/cart/items/${key}`, 'POST'))
/** -> { added, skipped: [{ key, code, message }], count, max } */
export const useAddManyToCart = () => useCartChange((keys) => send('/api/cart/items', 'POST', { keys }))
export const useRemoveFromCart = () => useCartChange((key) => send(`/api/cart/items/${key}`, 'DELETE'))
export const useClearCart = () => useCartChange(() => send('/api/cart', 'DELETE'))
/** Pass the quote the user saw. Sending it twice gives the same run. -> { batch, started, already, left, wallet } */
export const useStartCart = () => useCartChange((quote) => send('/api/cart/start', 'POST', { request_id: quote.request_id, jobs: quote.jobs.ready }), [['aa']])
