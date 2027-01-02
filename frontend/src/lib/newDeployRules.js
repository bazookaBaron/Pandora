// When an open tab may load the new version of the site. Pure, no imports: server.js reads entryOf too. Tested in test/new-deploy.test.mjs.

/** "index-BzX1.js" out of the built index.html, or null (development, no build). */
export const entryOf = (html) => /<script[^>]*\ssrc="[^"]*\/assets\/([\w.-]+\.js)"/.exec(html || '')?.[1] || null

// pages where people fill in a form or pay: no reload on the way in or out
const FORMS = /^\/(auth|welcome|optimizer|pricing|subscription|contact)(\/|$)|^\/autoapply(\/|$)/

/** mine/latest: build names. tried: the build we already reloaded for. busy: something is open, typed or being saved. */
export function mayUpdate({ mine, latest, tried, from, to, busy }) {
    if (!mine || !latest || mine === latest || tried === latest || busy) return false
    return from !== to && !FORMS.test(from) && !FORMS.test(to)
}
