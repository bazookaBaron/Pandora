// The amounts of the "Add money" sheet. Pure; tested in test/newui-aapages.test.mjs. The server checks the amount again.
import { AUTO_APPLY } from '../../../../config/tiers.js'
import { rupees } from '../jobs/format.js'

const FALLBACK = AUTO_APPLY.wallet

/** Limits and the amounts to offer. What is missing (rounded up to whole rupees) comes first, so paying it is enough to start. */
export function amounts(wallet, shortfallPaise = 0) {
    const min = wallet?.min_topup_paise ?? FALLBACK.min_topup_paise
    const max = wallet?.max_topup_paise ?? FALLBACK.max_topup_paise
    const base = wallet?.presets_paise || FALLBACK.topup_presets_paise
    const exact = shortfallPaise > 0 ? Math.min(max, Math.max(min, Math.ceil(shortfallPaise / 100) * 100)) : null
    return { min, max, presets: exact ? [exact, ...base.filter((p) => p > exact)].slice(0, 3) : base }
}

/** What was typed -> { paise, error }. paise is null until it can be paid; nothing typed is not an error yet. */
export function typed(text, { min, max }) {
    if (text === '') return { paise: null, error: '' }
    const n = Number(text)
    const paise = Math.round(n * 100)
    const error = !Number.isFinite(n) ? 'Enter a number.'
        : n <= 0 ? 'Enter an amount above zero.'
            : !Number.isInteger(n) ? 'Use whole rupees, no decimals.'
                : paise < min ? `The minimum is ${rupees(min)}.`
                    : paise > max ? `The maximum is ${rupees(max)} per top-up.` : ''
    return { paise: error ? null : paise, error }
}
