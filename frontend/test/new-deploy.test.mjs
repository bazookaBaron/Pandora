// A tab left open picks up a new deploy on a page change. Run: npm test
import test from 'node:test'
import assert from 'node:assert/strict'
import { entryOf, mayUpdate } from '../src/lib/newDeployRules.js'

const base = { mine: 'index-a.js', latest: 'index-b.js', tried: null, from: '/jobs', to: '/market', busy: false }

test('the build name comes from the main script', () => {
    assert.equal(entryOf('<script>x</script><script type="module" crossorigin src="/assets/index-BzX_1-a.js"></script>'), 'index-BzX_1-a.js')
    assert.equal(entryOf('<script type="module" src="/src/main.jsx"></script>'), null, 'development')
    assert.equal(entryOf(null), null)
})

test('a new build is loaded once, on a page change', () => {
    assert.equal(mayUpdate(base), true)
    assert.equal(mayUpdate({ ...base, latest: 'index-a.js' }), false)
    assert.equal(mayUpdate({ ...base, latest: null }), false, 'not known')
    assert.equal(mayUpdate({ ...base, mine: null }), false, 'development')
    assert.equal(mayUpdate({ ...base, tried: 'index-b.js' }), false, 'never a loop')
    assert.equal(mayUpdate({ ...base, to: '/jobs' }), false)
})

test('never in a form or a payment', () => {
    assert.equal(mayUpdate({ ...base, busy: true }), false)
    for (const p of ['/auth', '/welcome/2', '/optimizer', '/pricing', '/subscription/success', '/contact', '/autoapply', '/autoapply/buy', '/autoapply/account']) {
        assert.equal(mayUpdate({ ...base, from: p }), false, `from ${p}`)
        assert.equal(mayUpdate({ ...base, to: p }), false, `to ${p}`)
    }
    for (const p of ['/contacts', '/', '/profile', '/blog/a']) assert.equal(mayUpdate({ ...base, to: p }), true, p)
})
