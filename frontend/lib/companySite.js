/**
 * A company's own domain from the address of one of its jobs: careers.ey.com -> ey.com, jobs.bt.com -> bt.com.
 * Only when the host is not a job board and carries the company's name; anything else is null, because a wrong icon is
 * worse than a letter. Pure, also used in the search threads.
 */

/** Hosts of job boards, hiring software, site builders and storage. Their subdomains count too. */
const NOT_EMPLOYERS = new Set(`greenhouse.io greenhouse.com lever.co ashbyhq.com workable.com smartrecruiters.com myworkdayjobs.com myworkdaysite.com myworkday.com workday.com workdayjobs.com icims.com
keka.com bamboohr.com recruitee.com teamtailor.com breezy.hr jobvite.com oraclecloud.com personio.de personio.com linkedin.com lnkd.in careers-page.com rippling.com rippling-ats.com gem.com zoho.com zoho.in zoho.eu
zohorecruit.com zohorecruit.in zohorecruit.eu freshteam.com darwinbox.in darwinbox.com turbohire.co turbohire.com manatal.com taleo.net successfactors.com successfactors.eu sapsf.com sapsf.eu jobs2web.com ultipro.com
ukg.com paylocity.com paycomonline.net applytojob.com jazzhr.com pinpointhq.com comeet.co comeet.com workatastartup.com ycombinator.com wellfound.com angel.co indeed.com naukri.com naukri.in glassdoor.com
monster.com ziprecruiter.com instahyre.com foundit.in shine.com timesjobs.com cutshort.io hirist.tech hirist.com internshala.com freshersworld.com apna.co dayforcehcm.com adp.com recruiterbox.com applicantpro.com
avature.net eightfold.ai phenompeople.com phenom.com phenompro.com brassring.com kenexa.com cornerstoneondemand.com csod.com talentlyft.com workstream.us pageuppeople.com careerbuilder.com dice.com simplyhired.com
jooble.org adzuna.com jobs.cz jobylon.com careerpuck.com tal.net ripplematch.com hackerearth.com recruitcrm.io trakstar.com gohire.io occupop.com hirebridge.com bullhornstaffing.com hrmdirect.com snagajob.com
softgarden.io join.com welcometothejungle.com homerun.co factorialhr.com hibob.com deel.com jobscore.com governmentjobs.com usajobs.gov arbeitnow.com remotive.com himalayas.app stepstone.de xing.com
amazonaws.com cloudfront.net azurewebsites.net blob.core.windows.net googleapis.com googleusercontent.com github.io gitlab.io netlify.app vercel.app herokuapp.com pages.dev web.app notion.site notion.so
wixsite.com squarespace.com webflow.io wordpress.com weebly.com facebook.com twitter.com x.com instagram.com youtube.com bit.ly forms.gle typeform.com airtable.com`.split(/\s+/))
// co.in, co.uk, com.au ...: the name is the label before these two
const SECOND = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'nic', 'res', 'ltd', 'plc', 'or', 'ne', 'firm', 'gen', 'ind'])
// left out when names are compared
const FORMS = /\b(incorporated|inc|llc|llp|ltd|limited|gmbh|corp|corporation|company|pvt|private|plc|ag|sa|bv|the)\b/g

const plain = (s) => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ')
const tight = (s) => s.replace(/[^a-z0-9]/g, '')

/** Host of an address or a bare domain, or ''. */
export function hostOf(v) {
    const s = String(v || '').trim()
    if (!s) return ''
    try {
        const h = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`)
        return /^https?:$/.test(h.protocol) && /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(h.hostname) ? h.hostname : ''
    } catch { return '' }
}

/** careers.example.co.in -> example.co.in */
export function mainDomain(host) {
    const l = String(host || '').split('.').filter(Boolean)
    if (l.length < 2) return ''
    const three = l.length > 2 && l.at(-1).length === 2 && SECOND.has(l.at(-2))
    const d = l.slice(three ? -3 : -2).join('.')
    return l.length === 2 && l[1].length === 2 && SECOND.has(l[0]) ? '' : d
}

export const isJobBoard = (host) => { const l = String(host || '').split('.'); return l.some((_, i) => NOT_EMPLOYERS.has(l.slice(i).join('.'))) }

/** A stored domain or website, cleaned. '' for a job board or anything that is not a domain. */
export function cleanDomain(v) {
    const h = hostOf(v).replace(/^www\./, '')
    return h && !isJobBoard(h) ? h : ''
}

/** Is this domain named like the company? tatamotors.com for "Tata Motors", ey.com for "Ernst & Young", kotak.com for "Kotak Mahindra Bank". */
export function namedLike(domain, { company, slug } = {}) {
    const label = tight(String(domain || '').split('.')[0])
    if (label.length < 2) return false
    return [plain(company), plain(slug).replace(/[-_]/g, ' ')].some((name) => {
        const words = name.replace(FORMS, ' ').split(/[^a-z0-9]+/).filter(Boolean)
        if (!words.length) return false
        const whole = words.join('')
        if (label === whole || label === tight(name)) return true
        const big = words.filter((w) => !['and', 'of', 'for'].includes(w))
        if (big.length > 1 && label === big.map((w) => w[0]).join('')) return true
        // the name starts with whole words that make the label, or the label is the whole name and a little more
        for (let i = 1, s = ''; i <= words.length; i++) { s += words[i - 1]; if (s === label && label.length >= 4) return true }
        return whole.length >= 4 && label.startsWith(whole) && ['hq', 'group', 'india', 'global', 'careers', 'jobs', 'inc', 'app', 'labs', 'tech'].includes(label.slice(whole.length))
    })
}

/** The employer's domain from a job's address, or null when it is a job board or not clearly the employer. */
export function ownSite(url, who) {
    const host = hostOf(url)
    if (!host || isJobBoard(host)) return null
    const d = mainDomain(host)
    return d && namedLike(d, who) ? d : null
}
