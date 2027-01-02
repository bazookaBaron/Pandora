import test from 'node:test'
import assert from 'node:assert/strict'
import { isRetiredApi, retiredTo } from '../src/lib/retired.js'

test('old prep and referral pages go to /jobs', () => {
    for (const p of ['/prepare', '/dsa', '/dsa/two-sum', '/lld', '/lld/rate-limiter', '/hld', '/hld/42', '/interview', '/interview/x', '/referrals', '/DSA/', '/dsa/company/']) {
        assert.equal(retiredTo(p), '/jobs', p)
    }
})

test('a company page keeps its company, unsafe values are dropped', () => {
    assert.equal(retiredTo('/dsa/company/goldman-sachs'), '/jobs?company=goldman-sachs')
    assert.equal(retiredTo('/interview', '?company=Goldman%20Sachs&x=1'), '/jobs?company=goldman-sachs')
    for (const bad of ['%3Cscript%3E', '%E0%A4%A', 'a'.repeat(200), '%0d%0aSet-Cookie', '%2F%2Fevil.test']) assert.equal(retiredTo(`/dsa/company/${bad}`), '/jobs', bad)
    assert.equal(retiredTo('/dsa', '?next=//evil.test&utm_source=reddit&utm_medium=%3Cb%3E'), '/jobs?utm_source=reddit')
})

test('old profile tabs and the referral rules', () => {
    for (const p of ['/profile/progress', '/profile/referrals', '/profile/company']) assert.equal(retiredTo(p), '/profile')
    assert.equal(retiredTo('/profile', '?tab=progress'), '/profile')
    assert.equal(retiredTo('/legal/guidelines'), '/legal/terms')
})

test('one hop only, and living pages stay', () => {
    for (const p of ['/', '/jobs', '/profile', '/market', '/optimizer', '/blog/dsa-tips', '/legal/terms', '/interviewing', '/autoapply']) assert.equal(retiredTo(p), null, p)
    for (const p of ['/dsa/company/google', '/prepare', '/profile/progress', '/legal/guidelines']) assert.equal(retiredTo(retiredTo(p).split('?')[0]), null, p)
})

test('removed APIs', () => {
    for (const p of ['/api/catalog/dsa', '/api/run', '/api/referrals/1/accept', '/api/profile/company/verify', '/api/ai/explain']) assert.ok(isRetiredApi(p), p)
    for (const p of ['/api/jobs', '/api/profile', '/api/market', '/api/entitlements/me', '/api/runner']) assert.ok(!isRetiredApi(p), p)
})
