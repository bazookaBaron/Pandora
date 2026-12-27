// Billing answers of the server, in words for the user.

/**
 * A subscription that gives no plan any more (halted, or the renewal failed for too long) but can still be charged.
 * The server sends it with plan 'free' and `paid_plan` = the plan it was for.
 */
export const isStopped = (sub) => !!sub && sub.plan === 'free' && !!sub.can_cancel

/** Error for a subscription that could not be started: the server's own sentence, never its raw code. */
export function subscribeError(err) {
    const code = err?.body?.error || ''
    const message = code === 'plan_not_configured' ? 'This plan isn’t available yet.'
        : err?.body?.message
        // timeouts and lost connections already carry a sentence; anything else is a code or "Request failed (500)"
        || (err?.code === 'timeout' && err.message)
        || (err?.code === 'network' ? 'No connection. Check your internet and try again.' : '')
        || (err?.body?.retryable ? 'We could not start the checkout. You have not been charged. Try again in a minute.' : '')
        || 'Could not start the subscription. Please try again.'
    const e = new Error(message)
    e.code = /unconfigured/.test(code) ? 'unconfigured'
        : code === 'already_subscribed' || code === 'subscription_processing' ? 'already'
        : 'network'
    return e
}

/** Error after paying, when the server could not confirm it. */
export function verifyError(err) {
    const e = new Error(err?.body?.error === 'signature_mismatch'
        ? 'We could not verify that payment. If you were charged, contact support.'
        : err?.body?.message
        || (err?.body?.retryable
            ? 'We could not confirm the payment yet. Do not pay again: if you were charged, your plan turns on in a few minutes.'
            : 'Payment verification failed. If you were charged, contact support.'))
    e.code = 'verify'
    return e
}
