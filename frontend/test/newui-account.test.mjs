// Sign-in page and resume check of the redesign: the rules, and that the calls still are those of the old pages.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inboxOf, linkProblem, mailProblem, PROBLEM, signInProblem, typoFix } from '../src/newui/pages/login/rules.js'
import { adProblem, checksLeft, fileName, fileProblem, scores, words } from '../src/newui/pages/resume/rules.js'

const src = (p) => readFileSync(new URL(`../src/newui/pages/${p}`, import.meta.url), 'utf8')

test('sign in: fields, typos and inbox links', () => {
    assert.equal(PROBLEM.email('asha@example.com '), '')
    assert.match(PROBLEM.email('asha@'), /incomplete/)
    assert.match(PROBLEM.newPw('short'), /has 5/)
    assert.equal(PROBLEM.newPw('12345678'), '')
    assert.equal(PROBLEM.pw('x'), '', 'an old short password can still sign in')
    assert.equal(typoFix('asha@gmial.com'), 'asha@gmail.com')
    assert.equal(typoFix('asha@gmail.com'), null)
    assert.equal(typoFix('a@constructor'), null)
    assert.equal(inboxOf('asha@gmail.com')[0], 'Gmail')
    assert.equal(inboxOf('asha@example.com'), null)
})

test('sign in: errors', () => {
    assert.equal(signInProblem({ code: 'invalid_credentials', message: 'Invalid login credentials' }).kind, 'wrong')
    assert.equal(signInProblem({ message: 'Email not confirmed' }).kind, 'confirm')
    assert.match(signInProblem({ name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' }).text, /connection/)
    assert.match(mailProblem({ status: 429, message: 'email rate limit exceeded' }), /Too many/)
    assert.match(mailProblem({ message: 'Error sending confirmation email' }), /could not send/)
    assert.equal(mailProblem({ message: 'Signups not allowed' }), 'Signups not allowed')
    assert.equal(linkProblem('#error=access_denied&error_description=Email+link+is+invalid+or+has+expired'), 'Email link is invalid or has expired.')
    assert.equal(linkProblem('#access_token=x'), '')
})

test('sign in: the same calls as before', () => {
    const calls = src('login/actions.js'), page = src('Login.jsx')
    for (const c of ['signInWithPassword(', "signInWithOAuth({ provider: 'google'", 'resetPasswordForEmail(', 'updateUser({ password })', "resend({ type: 'signup'", "'signup'", "'resend-confirmation'"]) assert.ok(calls.includes(c), c)
    assert.ok(page.indexOf('rememberReturnTo(next)') < page.indexOf('if (!session) return'), 'the page to go back to is stored before leaving')
    assert.ok(page.includes('safeReturnTo(next)'), 'only an address of this site is opened')
    assert.ok(!/console\.|localStorage/.test(calls + page), 'nothing typed here is logged or stored')
    for (const l of ['to="/terms"', 'to="/privacy"']) assert.ok(src('login/parts.jsx').includes(l), l)
})

test('resume check: file, ad and file name', () => {
    assert.equal(fileProblem({ name: 'cv.PDF', size: 10 }), '')
    assert.match(fileProblem({ name: 'cv.docx', size: 10 }), /PDF/)
    assert.match(fileProblem({ name: 'cv.pdf', size: 11 * 1048576 }), /over 10 MB/)
    assert.match(fileProblem(null), /Add/)
    assert.match(adProblem('  '), /Paste/)
    assert.match(adProblem('x'.repeat(20001)), /too long/)
    assert.equal(fileName('Asha Q. Rao', 'Care & Co'), 'Asha_Q_Rao_Resume_Care_Co.pdf')
    assert.equal(fileName('', ''), 'Your_Name_Resume_Company.pdf')
})

test('resume check: result and monthly limit', () => {
    assert.deepEqual(scores({ keywordMatchPercent: 81.6, atsPassChancePercent: 140 }, { keywordMatchPercent: 40 }).map((r) => [r.now, r.was]), [[82, 40], [100, null], [0, null]])
    assert.equal(scores({}, null)[0].was, null)
    assert.deepEqual(words({ matchedKeywords: ['ICU', 'ICU', ''], missingRequiredKeywords: null }), { have: ['ICU'], miss: [], gaps: [], notes: '' })
    assert.deepEqual(checksLeft({ used: 7 }, 5), { left: 0, limit: 5 })
    assert.equal(checksLeft({ used: 2 }, Infinity), null)
    assert.equal(checksLeft(undefined, 5), null)
    for (const f of ["'resume'", "'jd'", "'provider'", "'name'", "'companyName'", "'/api/generate'"]) assert.ok(src('Resume.jsx').includes(f), f)
})
