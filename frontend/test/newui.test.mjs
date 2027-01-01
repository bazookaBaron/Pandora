// The redesign's navigation, its flag, and that its CSS cannot reach old pages. Run: node --test test/newui.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { NEW_UI } from '../src/lib/newUiFlag.js'
import { groupOf, isBare, isEditor, navFor, NAV_ALL, NAV_TECH, OFFICE_FIELDS, sectionOf } from '../src/newui/nav.js'
import { buildHeadTags, classifyRoute } from '../lib/seoHead.js'

const dir = new URL('../src/newui/', import.meta.url)
const text = (f) => readFileSync(new URL(f, dir), 'utf8')

test('off unless the build says VITE_NEW_UI=1', () => assert.equal(NEW_UI, false))

test('bars: entries follow the switch, practice pages always show Practice', () => {
    assert.equal(navFor('all', '/jobs'), NAV_ALL)
    assert.equal(navFor('tech', '/jobs'), NAV_TECH)
    assert.equal(navFor('all', '/lld/parking-lot'), NAV_TECH)
    for (const n of [...NAV_ALL, ...NAV_TECH]) assert.equal(sectionOf(n.to), n.id)
    assert.ok(NAV_ALL.length <= 5 && NAV_TECH.length <= 5)
})

test('pages without bars, and editors', () => {
    for (const p of ['/auth', '/welcome/2', '/apply']) assert.ok(isBare(p), p)
    for (const p of ['/', '/jobs', '/autoapply', '/authors']) assert.ok(!isBare(p), p)
    assert.ok(isEditor('/hld/3') && !isEditor('/hld') && !isEditor('/hld/'))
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
                assert.match(one, /^(&|\.nui|html\.nui-|:root\[data-theme="\w+"\] \.nui|:where\(\.nui\)|\.p-|\.(jb|nm|ct|au|pf|lg|np|nd|ni|nr|rs|ds)-)/, `${f}: ${one}`)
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
