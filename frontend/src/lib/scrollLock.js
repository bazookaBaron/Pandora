// One ref-counted body scroll lock for every modal, sheet and overlay.
// Separate locks that each saved/restored body.style.overflow could close out of
// order and restore 'hidden', leaving the page (and its lists) unable to scroll.
let locks = 0
let saved = ''

export function lockScroll() {
    if (typeof document === 'undefined') return
    if (locks++ === 0) {
        saved = document.body.style.overflow === 'hidden' ? '' : document.body.style.overflow
        document.body.style.overflow = 'hidden'
    }
}

export function unlockScroll() {
    if (typeof document === 'undefined' || locks === 0) return
    if (--locks === 0) document.body.style.overflow = saved
}

/** Safety net (route changes): clears a lock left behind when nothing is open. */
export function resetScrollLockIfIdle() {
    if (typeof document === 'undefined') return
    if (locks === 0 && document.body.style.overflow === 'hidden') document.body.style.overflow = ''
}
