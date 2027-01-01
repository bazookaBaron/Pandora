// The redesign's navigation, its flag, and that its CSS cannot reach old pages. Run: node --test test/newui.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { NEW_UI } from '../src/lib/newUiFlag.js'
import { groupOf, isBare, movedTo, NAV, OFFICE_FIELDS, sectionOf } from '../src/newui/nav.js'
import { firstPage, needsOnboarding } from '../src/newui/welcome.js'
import { buildHeadTags, classifyRoute } from '../lib/seoHead.js'

const dir = new URL('../src/newui/', import.meta.url)
const text = (f) => readFileSync(new URL(f, dir), 'utf8')

test('off unless the build says VITE_NEW_UI=1', () => assert.equal(NEW_UI, false))

test('bars: the same five entries for everyone, no practice pages', () => {
    assert.deepEqual(NAV.map((n) => n.label), ['Jobs', 'Market', 'Contacts', 'Auto Apply', 'Profile'])
    for (const n of NAV) assert.equal(sectionOf(n.to), n.id)
    assert.equal(sectionOf('/optimizer'), 'profile')
    assert.equal(sectionOf('/dsa'), null)
})

test('pages without bars', () => {
    for (const p of ['/auth', '/welcome', '/welcome/2']) assert.ok(isBare(p), p)
    for (const p of ['/', '/jobs', '/autoapply', '/authors', '/apply']) assert.ok(!isBare(p), p)
})

test('old /apply addresses go to the page that has the same thing now', () => {
    for (const [from, to] of [['/apply', '/autoapply'], ['/apply/applications', '/autoapply'], ['/apply/batch/12', '/autoapply/batches/12'], ['/apply/wallet', '/autoapply/buy'], ['/apply/market', '/market'], ['/apply/market/nurse', '/market/nurse'], ['/apply/me', '/profile'], ['/apply/leads', '/contacts']]) assert.equal(movedTo(from), to)
})

test('the first questions are shown once, until they are finished or skipped', () => {
    const no = () => false
    assert.ok(needsOnboarding('u', { enabled: true }, no))
    for (const s of [undefined, { enabled: false }, { enabled: true, finished: true }, { enabled: true, skipped: true }]) assert.ok(!needsOnboarding('u', s, no))
    assert.ok(!needsOnboarding(undefined, { enabled: true }, no) && !needsOnboarding('u', { enabled: true }, () => true))
})

test('every field of the catalogue has a colour group', () => {
    const { fields } = JSON.parse(readFileSync(new URL('../config/roleCatalog.json', import.meta.url), 'utf8'))
    const css = text('shell.css')
    for (const f of fields) assert.ok(css.includes(`--g-${groupOf(f.id)}:`), f.id)
    for (const f of fields.filter((x) => x.tech)) assert.equal(groupOf(f.id), 'tech')
    for (const id of OFFICE_FIELDS) assert.ok(fields.some((f) => f.id === id), id)
})

test('every CSS rule is under the new root, so old pages keep their look', () => {
    const files = ['shell.css', ...readdirSync(new URL('pages/', dir), { recursive: true }).filter((f) => f.endsWith('.css')).map((f) => `pages/${f.replaceAll('\\', '/')}`)]
    for (const f of files) {
        const css = text(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
        for (const [, sel] of css.matchAll(/([^{};]+)\{/g)) {
            const s = sel.trim()
            if (!s || s.startsWith('@')) continue
            for (const one of s.split(/,(?![^(]*\))/).map((x) => x.trim())) {
                // nested rules start with & or come inside one of ours
                assert.match(one, /^(&|\.nui|html\.nui-|:root\[data-theme="\w+"\] \.nui|:where\(\.nui\)|\.p-|\.(jb|nm|ct|au|pf|lg|ob|rs)-)/, `${f}: ${one}`)
            }
        }
    }
})

test('/jobs is a public page with its own title, /contacts is not indexed, old company pages keep going to 410', () => {
    assert.deepEqual(classifyRoute('/jobs'), { kind: 'public', key: 'jobs' })
    const head = buildHeadTags({ key: 'jobs', base: 'https://www.vloombox.in', path: '/jobs' })
    assert.match(head, /og:title" content="Job Search/)
    assert.match(head, /canonical" href="https:\/\/www\.vloombox\.in\/jobs"/)
    assert.equal(classifyRoute('/contacts').kind, 'noindex')
    assert.equal(classifyRoute('/jobs/company/google').kind, 'passthrough')
})

test('after signing in, the page asked for comes first, for a new account too', () => {
    assert.equal(firstPage(true, '/contacts'), '/contacts')
    assert.equal(firstPage(false, '/contacts'), '/contacts')
    assert.equal(firstPage(true, null), '/welcome')
    assert.equal(firstPage(false, null), '/jobs')
})

test('a pop-up is never hidden when it opens: something hidden cannot take the keyboard focus', () => {
    const kit = readFileSync(new URL('../src/newui/kit.jsx', import.meta.url), 'utf8')
    const pop = kit.slice(kit.indexOf('export function Popover'), kit.indexOf('// ── small controls'))
    assert.ok(pop.includes('<Layer') && !/visibility|display:\s*'none'|hidden/.test(pop.replace(/\/\/.*$/gm, '')))
})
