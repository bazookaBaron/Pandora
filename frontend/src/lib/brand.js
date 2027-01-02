// Single source of truth for "what Vloombox is" copy. Imported by the About,
// Contact, FAQ, legal and footer pages so the description stays consistent.

import { VLOOMBOX_BLURB } from '../../lib/faq.js'

// One or two sentences: About, Contact, FAQ and its structured data.
export { VLOOMBOX_BLURB }

// Longer form for the About page: an array of paragraphs.
export const VLOOMBOX_ABOUT = [
    'Vloombox started from a simple frustration: applying to jobs is slow. Every company has its own career ' +
    'site, its own form and its own account, and most of the answers are the same each time.',

    'Auto Apply finds matching jobs on company career sites, fills in the forms and submits them for you. You ' +
    'see every job, the time and the answers we used.',
]

// Business / contact constants: one place.
export const BIZ = {
    name: 'Vloombox',
    // Razorpay activation needs the registered legal name + address ON the contact page.
    legalName: 'Vloombox',
    founder: 'Vloombox',
    address: 'India',            // replace with the full registered business address before Razorpay submission
    email: 'support.vloombox@gmail.com',
    site: 'https://www.vloombox.in',
    jurisdiction: 'India',       // replace with your city, e.g. "Bengaluru, Karnataka, India"
    effective: 'January 2027',
}
export const SOCIAL = {
    youtube: 'https://www.youtube.com/@Vloomboxin',
    instagram: 'https://www.instagram.com/vloombox/',
}

// ── Plan colours ────────────────────────────────────────────────────
// ONE plan colour map for Pricing, Profile and PaywallGate. Values are CSS
// variables from styles/system.css, so they re-theme in light mode.
//   tone  -> a .tone-* class name suffix (className={`tone-${PLAN_TONE.pro.tone}`})
//   color / dim -> for inline styles (style={{ color: PLAN_TONE.pro.color }})
export const PLAN_TONE = {
    free: { tone: 'history', color: 'var(--sys-history)', dim: 'var(--sys-history-dim)' },
    pro: { tone: 'plan', color: 'var(--sys-plan)', dim: 'var(--sys-plan-dim)' },
    max: { tone: 'active', color: 'var(--sys-active)', dim: 'var(--sys-active-dim)' },
}
/** PLAN_TONE entry for a plan id; unknown ids get the free (muted) tone. */
export const planTone = (id) => PLAN_TONE[String(id || '').toLowerCase()] || PLAN_TONE.free

// The brand gradient (pop -> plan violet) used by upgrade CTAs and lock badges.
export const BRAND_GRADIENT = 'var(--sys-gradient)'
