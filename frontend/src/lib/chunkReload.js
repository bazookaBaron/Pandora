// A page file that will not load right after a deploy is fixed by one reload. If it still fails, show the error card:
// one automatic reload per five minutes, never a loop.
const KEY = 'eb:chunk-reload-attempted'
const QUIET_MS = 5 * 60 * 1000
const CHUNK_ERROR_RE = /Failed to fetch dynamically imported module|error loading dynamically imported module|Loading chunk .* failed|Importing a module script failed|Unable to preload CSS/i

export const isChunkLoadError = (error) => !!error && CHUNK_ERROR_RE.test(String(error?.message || error))

const tab = () => { try { return window.sessionStorage } catch { return null } }
export function mayReload({ store = tab(), now = Date.now() } = {}) {
    // storage blocked: a reload could not be remembered, so it could loop
    try { return !(now - Number(store.getItem(KEY) || 0) < QUIET_MS) } catch { return false }
}
export function noteReload({ store = tab(), now = Date.now() } = {}) {
    try { store.setItem(KEY, String(now)); return true } catch { return false }
}
