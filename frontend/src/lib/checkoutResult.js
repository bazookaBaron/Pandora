/**
 * One answer for one Razorpay window. A failed payment does not close the window: the user can try again inside it, so the
 * failure only counts once they close it. Exactly one of onPaid / onError runs, once.
 */
export function checkoutResult({ onPaid, onError, closedMessage }) {
    let done = false
    let failure = null
    return {
        paid: (resp) => { if (!done) { done = true; onPaid(resp) } },
        failed: (r) => {
            failure = new Error(r?.error?.description || 'The payment failed. Please try another method.')
            failure.code = 'failed'
        },
        closed: () => {
            if (done) return
            done = true
            if (!failure) { failure = new Error(closedMessage); failure.code = 'dismissed' }
            onError(failure)
        },
    }
}
