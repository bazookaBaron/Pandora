// Website bug fixes: the small pure helpers behind them.
import test from 'node:test'
import assert from 'node:assert/strict'
import { authPathFor, forgetReturnTo, peekReturnTo, rememberReturnTo, safeReturnTo, setLeaving } from '../src/lib/returnTo.js'
import { createRecovery, isRecoveryUrl } from '../src/lib/recovery.js'
import { releasePushDevice } from '../src/lib/pushDevice.js'
import { isChunkLoadError, mayReload, noteReload } from '../src/lib/chunkReload.js'
import { checkoutResult } from '../src/lib/checkoutResult.js'
import { nextNodeId, restoreNodes } from '../src/lib/hldNodes.js'
import { mergeAnswers, stepAfterChange } from '../src/lib/needsYouForm.js'
import { isStopped, subscribeError, verifyError } from '../src/lib/billing.js'

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) } }
const blocked = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') }, removeItem() { throw new Error('blocked') } }

test('returnTo: only pages of this site', () => {
    for (const ok of ['/autoapply/inbox', '/dsa?search=a%20b&page=2', '/autoapply/account#stats']) assert.equal(safeReturnTo(ok), ok)
    for (const bad of ['//evil.com', '/\\evil.com', '\\\\evil.com', 'https://evil.com', 'javascript:alert(1)', 'evil', '', null, undefined, '/', '/auth', '/auth?next=/x',
        '/\t/evil.com', '/%5c\n', '/..//evil.com', '/.//evil.com', '/x/..//evil.com', ' /x', '/' + 'a'.repeat(2000)]) assert.equal(safeReturnTo(bad), null, String(bad))
})

test('returnTo: link, store, expiry, sign out', () => {
    assert.equal(authPathFor({ pathname: '/autoapply/inbox', search: '?f=interview', hash: '' }), '/auth?next=%2Fautoapply%2Finbox%3Ff%3Dinterview')
    assert.equal(authPathFor({ pathname: '/auth' }), '/auth')
    setLeaving(true); assert.equal(authPathFor({ pathname: '/profile' }), '/auth'); setLeaving(false)
    const store = mem()
    rememberReturnTo('/profile', { store, now: 1000 })
    assert.equal(peekReturnTo({ store, now: 2000 }), '/profile')
    assert.equal(peekReturnTo({ store, now: 1000 + 61 * 60_000 }), null)
    rememberReturnTo('//evil.com', { store, now: 1000 })
    assert.equal(peekReturnTo({ store, now: 2000 }), null)
    rememberReturnTo('/profile', { store, now: 1000 }); forgetReturnTo({ store })
    assert.equal(peekReturnTo({ store, now: 2000 }), null)
    assert.equal(rememberReturnTo('/profile', { store: blocked }), '/profile')
    assert.equal(peekReturnTo({ store: blocked }), null)
})

test('recovery: link in hash or query, survives a reload, cleared once', () => {
    assert.ok(isRecoveryUrl({ hash: '#access_token=a&type=recovery' }))
    assert.ok(isRecoveryUrl({ search: '?code=1&type=recovery' }))
    assert.ok(!isRecoveryUrl({ hash: '#access_token=a&type=signup' }))
    assert.ok(!isRecoveryUrl({ hash: '#error=access_denied&error_code=otp_expired&type=recovery' }))
    const store = mem()
    const a = createRecovery({ store })
    let calls = 0
    a.subscribe(() => calls++)
    a.noteUrl({ hash: '#type=recovery' }); a.start()
    assert.equal(calls, 1)
    assert.ok(createRecovery({ store }).pending(), 'after a reload')
    a.clear()
    assert.equal(a.pending(), false)
    assert.equal(createRecovery({ store }).pending(), false)
    const b = createRecovery({ store: blocked }); b.start(); assert.ok(b.pending(), 'storage blocked')
})

test('push: sign out frees the device, and never waits or throws', async () => {
    const log = []
    const sub = { endpoint: 'e1', unsubscribe: async () => { log.push('browser') } }
    const getReg = async () => ({ pushManager: { getSubscription: async () => sub } })
    await releasePushDevice({ getReg, remove: async (e) => { log.push(e) } })
    assert.deepEqual(log.sort(), ['browser', 'e1'])
    log.length = 0
    await releasePushDevice({ getReg, remove: async () => { throw new Error('offline') } })
    assert.deepEqual(log, ['browser'])
    await releasePushDevice({ getReg: async () => { throw new Error('no') }, remove: async () => {} })
    const t = Date.now()
    await releasePushDevice({ getReg, remove: () => new Promise(() => {}), timeoutMs: 30 })
    assert.ok(Date.now() - t < 1000)
})

test('chunk reload: once, then the error card', () => {
    assert.ok(isChunkLoadError(new Error('Failed to fetch dynamically imported module: x')))
    assert.ok(!isChunkLoadError(new Error('x is not defined')))
    const store = mem()
    assert.ok(mayReload({ store, now: 1e12 }))
    noteReload({ store, now: 1e12 })
    assert.equal(mayReload({ store, now: 1e12 + 1000 }), false)
    assert.ok(mayReload({ store, now: 1e12 + 6 * 60_000 }))
    assert.equal(mayReload({ store: blocked }), false)
})

test('checkout: a failure inside the open window is not the end', () => {
    const run = (...steps) => {
        const out = []
        const r = checkoutResult({ onPaid: (x) => out.push(['paid', x]), onError: (e) => out.push([e.code, e.message]), closedMessage: 'Closed.' })
        for (const [k, a] of steps) r[k](a)
        return out
    }
    const fail = ['failed', { error: { description: 'Bank said no.' } }]
    assert.deepEqual(run(fail), [])
    assert.deepEqual(run(fail, ['closed']), [['failed', 'Bank said no.']])
    assert.deepEqual(run(fail, ['paid', 1], ['closed']), [['paid', 1]])
    assert.deepEqual(run(['closed']), [['dismissed', 'Closed.']])
    assert.deepEqual(run(['closed'], ['closed'], ['paid', 1]), [['dismissed', 'Closed.']])
})

test('design canvas: ids never repeat and saved nodes work again', () => {
    assert.equal(nextNodeId([]), 'n101')
    assert.equal(nextNodeId([{ id: 'n140' }, { id: 'n102' }, { id: 'other' }]), 'n141')
    const cb = { onRename: () => {}, onDelete: () => {} }
    const out = restoreNodes(JSON.parse(JSON.stringify([{ id: 'n101', data: { label: 'A', ...cb } }, { id: 'n102', data: { label: 'B' } }, { id: 'n101', data: { label: 'C' } }, { id: 'n101' }, null])), cb)
    assert.deepEqual(out.map((n) => n.id), ['n101', 'n102', 'n103', 'n104'])
    assert.equal(out[2].data.label, 'C')
    assert.ok(out.every((n) => n.data.onDelete === cb.onDelete && n.data.onRename === cb.onRename))
    assert.deepEqual(restoreNodes('junk', cb), [])
})

test('answers needed: new questions keep what is typed and the current screen', () => {
    const f = (id, value) => ({ id, value })
    assert.deepEqual(mergeAnswers({ a: 'typed', gone: 'x', b: '' }, [f('n', 'new'), f('a', 'server'), f('b', 's'), { id: 'c', suggestion: 5 }]), { n: 'new', a: 'typed', b: '', c: '5' })
    assert.equal(stepAfterChange([], ['a'], 1, 3), 1)
    assert.equal(stepAfterChange(['a', 'b', 'c', 'd'], ['n', 'a', 'b', 'c', 'd', 'e'], 2, 3), 2)
    assert.equal(stepAfterChange(['a', 'b', 'c', 'd'], ['n', 'm', 'a', 'b', 'c', 'x', 'd'], 2, 3), 3)
    assert.equal(stepAfterChange(['a', 'b', 'c', 'd'], ['a', 'b'], 2, 3), 1)
})

test('billing: the server message is shown, never a raw code', () => {
    const api = (status, body, code = body?.error) => Object.assign(new Error(code), { status, code, body })
    const say = (...a) => { const e = subscribeError(api(...a)); return [e.code, e.message] }
    assert.deepEqual(say(503, { error: 'subscription_lookup_failed', message: 'Try again in a minute.', retryable: true }), ['network', 'Try again in a minute.'])
    assert.deepEqual(say(409, { error: 'subscription_processing', message: 'Still being processed.' }), ['already', 'Still being processed.'])
    assert.deepEqual(say(409, { error: 'price_changed', message: 'The price changed.' }), ['network', 'The price changed.'])
    assert.equal(say(503, { error: 'subscriptions_unconfigured' })[0], 'unconfigured')
    for (const args of [[502, { error: 'create_failed' }], [503, { error: 'x_y', retryable: true }], [500, null, undefined], [0, null, 'network']]) assert.doesNotMatch(say(...args)[1], /_|\d{3}|undefined|API/)
    assert.match(verifyError(api(503, { error: 'subscription_lookup_failed', retryable: true })).message, /Do not pay again/)
    assert.match(verifyError(api(400, { error: 'signature_mismatch' })).message, /contact support/)
})

test('billing: a halted subscription can be cancelled', () => {
    assert.equal(isStopped({ plan: 'free', paid_plan: 'pro', status: 'halted', can_cancel: true }), true)
    assert.equal(isStopped({ plan: 'pro', status: 'active', can_cancel: true }), false)
    assert.equal(isStopped({ plan: 'free', can_cancel: false }), false)
    assert.equal(isStopped(null), false)
})
