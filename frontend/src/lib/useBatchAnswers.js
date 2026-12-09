import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, apiFetch } from './apiClient'

// "Your answers" for one batch (routes/autoapplyAnswers.js): every question the bot answered, once per question,
// with the site's own options. A change is saved as the user's answer and used from the next batch.

const BASE = '/api/autoapply/batches'

async function call(path, opts) {
    try {
        return await apiFetch(BASE + path, opts)
    } catch (err) {
        if (err instanceof ApiError && err.body && typeof err.body.error === 'object' && err.body.error) {
            const { code, message } = err.body.error
            throw new ApiError(message || code || `Request failed (${err.status})`, { status: err.status, code: code || null, body: err.body })
        }
        throw err
    }
}

export const batchAnswersKey = (id) => ['aa', 'batch-answers', id]

export function useBatchAnswers(id) {
    return useQuery({ queryKey: batchAnswersKey(id), queryFn: () => call(`/${encodeURIComponent(id)}/answers`), enabled: !!id })
}

export function useSaveBatchAnswer(id, { meta } = {}) {
    const qc = useQueryClient()
    return useMutation({
        mutationFn: ({ key, answer }) => call(`/${encodeURIComponent(id)}/answers/${encodeURIComponent(key)}`, { method: 'PUT', json: { answer } }),
        meta,
        onSuccess: () => Promise.all([
            qc.invalidateQueries({ queryKey: batchAnswersKey(id) }),
            qc.invalidateQueries({ queryKey: ['aa', 'answers'] }),
        ]),
    })
}
