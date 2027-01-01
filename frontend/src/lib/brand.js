// Single source of truth for "what Vloombox is" copy. Imported by the About,
// Contact, FAQ, legal and footer pages so the description stays consistent.

export const VLOOMBOX_TAGLINE =
    'We apply to jobs for you, and help you tailor your résumé.'

// One or two sentences. Footer, page intros, meta descriptions.
export const VLOOMBOX_BLURB =
    'Vloombox helps you find and apply to jobs: search open jobs from company career sites, see job market ' +
    'numbers by role, tailor your résumé to a specific job with AI, and let Auto Apply fill in and submit ' +
    'applications for you.'

// Longer form for the About page — an array of paragraphs.
export const VLOOMBOX_ABOUT = [
    'Vloombox started from a simple frustration: applying to jobs is slow. Every company has its own career ' +
    'site, its own form and its own account, and most of the answers are the same each time.',

    'Auto Apply finds matching jobs on company career sites, fills in the forms and submits them for you. You ' +
    'see every job, the time and the answers we used. Next to it you get job market numbers by role, and an AI ' +
    'résumé optimiser that rewrites and scores your résumé against a specific job description.',
]

// What each area of the product does — used on the About page.
export const VLOOMBOX_FEATURES = [
    ['Résumé optimiser', 'AI tailoring and scoring of your résumé against a job description.'],
    ['Auto Apply', 'We find matching jobs, fill in the forms and submit them. ₹30 per submitted application.'],
    ['Job market', 'Open jobs and demand by role, from company career sites.'],
]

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
