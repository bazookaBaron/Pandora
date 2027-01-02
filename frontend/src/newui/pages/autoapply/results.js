// Text for the results page and the health page. Pure; tested in test/newui-aapages.test.mjs.
export const pct = (n) => `${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`

// 'boards.greenhouse.io/acme' and 'acme.wd3.myworkdayjobs.com' -> 'acme'
const NOISE = new Set(['www', 'jobs', 'careers', 'career', 'apply', 'boards', 'job-boards', 'eu', 'us', 'com', 'co', 'in', 'io', 'net', 'org',
    'greenhouse', 'lever', 'myworkdayjobs', 'workday', 'smartrecruiters', 'ashbyhq', 'icims', 'taleo', 'successfactors', 'oraclecloud'])
export const companyOf = (host) => String(host || '').toLowerCase().split(/[./]/).filter((p) => p && !NOISE.has(p) && !/^(wd|career)\d+$/.test(p))[0]?.replace(/-+/g, ' ') || String(host || '')

export const every = (s) => (!s ? '' : s < 120 ? `${s} s` : s < 7200 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`)
export const statsText = (stats) => Object.entries(stats || {}).filter(([k]) => k !== 'interval_s').map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(', ')
