// Which entries the bars show and which one is active. Pure; tested in test/newui.test.mjs.
export const NAV = [
    { id: 'jobs', label: 'Jobs', to: '/jobs' },
    { id: 'market', label: 'Market', to: '/market' },
    { id: 'contacts', label: 'Contacts', to: '/contacts' },
    { id: 'auto', label: 'Auto Apply', to: '/autoapply' },
    { id: 'profile', label: 'Profile', to: '/profile' },
]
const SECTIONS = [
    ['jobs', /^\/jobs(\/|$)/],
    ['market', /^\/market(\/|$)/],
    ['contacts', /^\/contacts(\/|$)/],
    ['auto', /^\/autoapply(\/|$)/],
    ['profile', /^\/(profile|optimizer|pricing|subscription|dashboard)(\/|$)/],
]
export const sectionOf = (pathname) => SECTIONS.find(([, re]) => re.test(pathname || ''))?.[0] || null

/** No bars at all: signing in, the first questions, and the older previews that draw their own. */
export const isBare = (pathname) => /^\/(auth|welcome|preview)(\/|$)/.test(pathname || '')

/** The separate app at /apply is gone: every old address has a page here. */
const MOVED = [[/^\/apply\/batch\/([^/]+)/, '/autoapply/batches/$1'], [/^\/apply\/needs/, '/autoapply/needs-you'], [/^\/apply\/wallet/, '/autoapply/buy'], [/^\/apply\/(setup|questions)/, '/autoapply/account'],
    [/^\/apply\/market(\/[^/]+)?/, '/market$1'], [/^\/apply\/leads/, '/contacts'], [/^\/apply\/resume/, '/optimizer'], [/^\/apply\/me/, '/profile'], [/^\/apply\/new/, '/jobs']]
export function movedTo(pathname) {
    for (const [re, to] of MOVED) { const m = re.exec(pathname); if (m) return to.replace('$1', m[1] || '') }
    return '/autoapply'
}

/** Field of config/roleCatalog.json -> one of seven colour groups (--g-<group>), the same colour on every page. */
const GROUPS = {
    tech: ['software', 'data_ai', 'devops_it', 'qa', 'security', 'erp_crm'],
    care: ['healthcare', 'pharma'],
    sale: ['sales', 'marketing', 'retail', 'design', 'content'],
    biz: ['product_project', 'finance', 'banking', 'hr', 'consulting', 'legal'],
    ops: ['operations', 'supply_chain', 'trades'],
    eng: ['mechanical', 'construction', 'energy'],
    serv: ['support', 'education', 'hospitality', 'public'],
}
const GROUP_OF = Object.fromEntries(Object.entries(GROUPS).flatMap(([g, ids]) => ids.map((id) => [id, g])))
export const groupOf = (fieldId) => GROUP_OF[fieldId] || 'biz'
/** The fields most users look for: tech, product and office jobs. Used to order lists of fields. */
export const OFFICE_FIELDS = [...GROUPS.tech, ...GROUPS.biz, 'design', 'marketing', 'sales', 'operations', 'content', 'support']
