// The browser's check of one answer, same rules as the server. Pure; tested in test/newui-aapages.test.mjs.
import { checkAnswer, SCHEMA_BY_KEY } from '../../../../lib/autoapply/setupOptions.js'
import { checkKind, splitChoices } from '../../../../lib/autoapply/answerTypes.js'

const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase()

/** A question from a form (GET needs-you form). null = fine or blank. */
export function fieldError(field, raw) {
    const v = String(raw ?? '').trim()
    if (!v) return null
    const std = SCHEMA_BY_KEY.get(field.key)
    if (std) { const r = checkAnswer(std, v); return r.ok ? null : r.message }
    const opts = field.options || []
    if (['select', 'radio', 'yesno'].includes(field.type) && opts.length && !field.allow_other && !opts.some((o) => same(o.value, v))) return 'Choose one of the options.'
    if (field.type === 'multiselect' && opts.length && !splitChoices(v, opts)) return 'Choose from the options.'
    const r = checkKind(field.type === 'radio' ? 'select' : field.type, v, {
        min: field.min ?? undefined, max: field.max ?? undefined, options: opts, allowOther: !!field.allow_other, maxLength: field.max_length, pattern: field.pattern || undefined,
    })
    return r.ok ? null : r.message
}
/** An answer that is already saved and is being changed. */
export function savedError(a, value) {
    const v = String(value ?? '').trim()
    if (!v) return 'Enter an answer, or delete it.'
    const r = checkKind(a.kind, v, { min: a.min ?? undefined, max: a.max ?? undefined, options: a.options || [] })
    return r.ok ? null : r.message
}
/** An answer we used in a batch. `control` comes from the server. */
export function usedError(q, value) {
    const v = String(value ?? '').trim()
    if (q.control === 'multiselect') return splitChoices(v, q.options)?.length ? null : 'Choose at least one.'
    if (q.control === 'select') return q.options.includes(v) ? null : 'Choose one of the options.'
    if (q.control === 'number') return v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0 ? null : 'Enter a number.'
    return !v ? 'Enter an answer.' : v.length > 500 ? 'At most 500 characters.' : null
}
