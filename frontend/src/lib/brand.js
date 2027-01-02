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
