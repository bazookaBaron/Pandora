// The degree a resume shows as finished. Same rules as the Auto Apply setup page (SetupPage.jsx imports these).
export const LEVEL = (d) => {
    const t = String(d || '')
    if (/ph\.?\s?d|doctor/i.test(t)) return 6
    if (/^(m|integrated m|dual)|master|pg|mba|mca|llm/i.test(t)) return 5
    if (/^(b|bachelor)|mbbs|llb|^ba\b/i.test(t)) return 4
    if (/diploma|iti/i.test(t)) return 3
    if (/12/.test(t)) return 2
    return 1
}
export const HIGHEST_BY_LEVEL = { 6: 'phd', 5: 'master', 4: 'bachelor', 3: 'diploma', 2: 'high_school', 1: 'high_school' }
export function completedDegree(eds) {
    const list = (Array.isArray(eds) ? eds : []).filter((e) => e && typeof e === 'object' && e.degree)
    const done = list.filter((e) => !e.pursuing).sort((a, b) => LEVEL(b.degree) - LEVEL(a.degree))
    return done[0] || list[0] || null
}
