// Which entries the bars show and which one is active. Pure; tested in test/newui.test.mjs.
export const NAV_ALL = [
    { id: 'jobs', label: 'Jobs', to: '/jobs' },
    { id: 'market', label: 'Market', to: '/market' },
    { id: 'contacts', label: 'Contacts', to: '/contacts' },
    { id: 'auto', label: 'Auto Apply', to: '/autoapply' },
    { id: 'profile', label: 'Profile', to: '/profile' },
]
export const NAV_TECH = [
    { id: 'jobs', label: 'Jobs', to: '/jobs' },
    { id: 'practice', label: 'Practice', to: '/prepare' },
    { id: 'auto', label: 'Auto Apply', to: '/autoapply' },
    { id: 'contacts', label: 'Contacts', to: '/contacts' },
    { id: 'market', label: 'Market', to: '/market' },
]
const SECTIONS = [
    ['jobs', /^\/jobs(\/|$)/],
    ['market', /^\/market(\/|$)/],
    ['contacts', /^\/contacts(\/|$)/],
    ['auto', /^\/autoapply(\/|$)/],
    ['practice', /^\/(prepare|dsa|lld|hld|interview|questions|referrals|optimizer)(\/|$)/],
    ['profile', /^\/(profile|pricing|subscription|dashboard)(\/|$)/],
]
export const sectionOf = (pathname) => SECTIONS.find(([, re]) => re.test(pathname || ''))?.[0] || null

/** scope: 'all' | 'tech'. A practice page always shows the tech entries, without changing the person's choice. */
export const navFor = (scope, pathname) => (scope === 'tech' || sectionOf(pathname) === 'practice' ? NAV_TECH : NAV_ALL)

/** No bars at all: the sign-in page, and the older pages that draw their own. */
export const isBare = (pathname) => /^\/(auth|welcome|apply|preview)(\/|$)/.test(pathname || '')
/** Full-height editors: the top bar stays, the phone's bottom bar goes. */
export const isEditor = (pathname) => /^\/(lld|hld)\/[^/]+/.test(pathname || '')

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
