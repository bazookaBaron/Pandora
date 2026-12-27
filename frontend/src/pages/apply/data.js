import { useMatches, useIndexSearch, useTitleSet } from '../../lib/allRoles'
import { useAutoApplyMe, useWallet } from '../../lib/useAutoApply'

/** Highest price of one application, in paise, from the server's config. null while unknown. */
export function ratePaise({ me, wallet } = {}) {
    const r = wallet?.rates || me?.config?.wallet?.rate_paise
    if (!r) return null
    const n = Math.max(...Object.values(r).map(Number).filter(Number.isFinite))
    return Number.isFinite(n) && n > 0 ? n : null
}
export function sameRate({ me, wallet } = {}) {
    const r = wallet?.rates || me?.config?.wallet?.rate_paise
    return !r || new Set(Object.values(r).map(Number)).size === 1
}
export const COUNTRY = { IN: 'India', US: 'the United States', EU: 'Europe' }

/** Counts of one batch from the task histogram. */
export function batchNumbers(batch, counts = {}) {
    const n = (k) => Number(counts?.[k]) || 0
    const applied = Math.max(n('applied'), Number(batch?.credits_used) || 0)
    return { applied, needs: n('needs_you'), doing: n('claimed') + n('running') + n('waiting_code') + n('submitting'), total: Number(batch?.credits_total) || Number(batch?.pack_size) || 0 }
}

export function dayLabel(iso, now = new Date()) {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ''
    const day = (x) => Math.floor((x.getTime() - x.getTimezoneOffset() * 60000) / 86400000)
    const ago = day(now) - day(d)
    if (ago <= 0) return 'Today'
    if (ago === 1) return 'Yesterday'
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
}
export function ageLabel(iso) {
    const n = Math.floor((Date.now() - Date.parse(iso)) / 86400000)
    if (!Number.isFinite(n)) return ''
    return n <= 0 ? 'Today' : n === 1 ? '1 day' : `${n} days`
}

/** What is missing before the first batch, from the server's own readiness check. */
export function useReady() {
    const me = useAutoApplyMe()
    const d = me.data
    const missing = d?.readiness?.missing || []
    return { me, ready: !!d && !!d.onboarding_done && !!d.readiness?.ok, missing, startPath: d && (!d.onboarding_done || !d.readiness?.ok) ? '/apply/setup' : '/apply/new' }
}

/**
 * Jobs for these roles and the names close to them, in the whole country (what a run searches): the live index search
 * (with sample jobs), or the daily counts per role when it does not answer.
 * total === null: we do not know, and the page says nothing about a number.
 */
export function useJobCount(row) {
    const roles = row?.roles || []
    const set = useTitleSet({ enabled: roles.length > 0 })
    const names = set.data?.set?.titles?.map((t) => t.t) || roles
    const live = useIndexSearch(names, { wide: true, enabled: roles.length > 0 && !set.isPending })
    const daily = useMatches({ enabled: roles.length > 0 })
    if (live.data) return { loading: false, exact: true, total: live.data.total, byRole: roles.map((r) => ({ role: r, n: live.data.by_title?.[r] ?? null })), sample: live.data.sample || [], refetch: live.refetch }
    const settled = !roles.length || (live.isError && !daily.isLoading)
    const counted = (daily.data?.roles || []).filter((r) => r.n !== null)
    // one job can match two roles: the largest single count is certain, a sum is not
    return { loading: !settled, exact: false, total: counted.length ? Math.max(...counted.map((r) => r.n)) : null, atLeast: counted.length > 1, byRole: daily.data?.roles || [], sample: [], refetch: live.refetch }
}

export { useWallet }
