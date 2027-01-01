// Rules of the jobs search: typed text, filters, cursors, spelling. No server; the text queries run on a real FTS5 table.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { correct, decodeCursor, distance, encodeCursor, matchQuery, parseFilters, parseSort, wordsOf } from '../lib/jobsQuery.js'

const refused = (fn) => assert.throws(fn, (e) => e.status === 400 && e.code === 'invalid_input')

test('every word is needed, the last one may be unfinished, same meanings are one word', () => {
    assert.equal(matchQuery('Java Dev'), '"java" AND "dev"*')
    assert.equal(matchQuery('nurse jobs in Dallas'), '"nurse" AND "dallas"*')
    assert.equal(matchQuery('rn'), '("registered nurse" OR "rn"*)')
    assert.equal(matchQuery('sr registered nurse'), '("senior" OR "sr") AND ("registered nurse"* OR "rn")')
    assert.equal(matchQuery('chef cook', { any: true, typing: false }), '"chef" OR "cook"')
    assert.equal(matchQuery('c++'), '"c++"')
    assert.equal(wordsOf('jobs').length, 1) // only filler: keep it
})

test('quotes, signs and search commands typed by a visitor are plain text and never break the query', () => {
    const db = new Database(':memory:')
    db.exec("CREATE VIRTUAL TABLE fts USING fts5(title, tokenize='unicode61 remove_diacritics 2', prefix='2 3')")
    db.prepare('INSERT INTO fts VALUES (?)').run('C++ developer or nurse')
    const find = db.prepare('SELECT count(*) FROM fts WHERE fts MATCH ?').pluck()
    const nasty = ['"', '""', '"nurse', 'nurse"', "o'brien", 'a"b"c', 'nurse OR', 'AND', 'NOT nurse', 'NEAR(a b)', 'NEAR/2', '*', 'nurse*', '^nurse', 'title:nurse', 'title : x', '(nurse', 'nurse))', '{title}: nurse', '-nurse', '+nurse', 'a + b',
        'C++', 'c#', '.net', 'node.js', 'R&D', '\\', '%_', ';--', "'; DROP TABLE jobs", '\u0000nurse', '\u202enurse', '看護師', 'infirmière', 'инженер', '😀', '😀 nurse', 'ﬁre', 'x'.repeat(500), '" '.repeat(50), 'a '.repeat(90), '--', '…', '¼', '①', '\u0301', 'ー']
    for (const t of nasty) for (const any of [false, true]) {
        const q = matchQuery(t, { any })
        if (q !== null) assert.doesNotThrow(() => find.get(q), `${JSON.stringify(t)} -> ${q}`)
    }
    for (const none of ['"', '*', '--', '', null, undefined, {}, ['a']]) assert.equal(matchQuery(none), null)
    assert.equal(find.get(matchQuery('nurse OR nothing')), 0) // OR is a word, not a command
    assert.equal(find.get(matchQuery('"developer" nurse')), 1)
    db.close()
})

test('filters: several values by comma or by repeating, one order, strange values refused', () => {
    const a = parseFilters({ mode: 'remote,hybrid', country: ['US', 'DE'], posted: '3d', pay: '1', q: '  Nurse  ' })
    const b = parseFilters({ q: 'nurse', posted: '3d', country: 'DE,US', mode: ['hybrid', 'remote', 'remote'], pay: '1' })
    assert.deepEqual(a, { q: 'nurse', country: ['DE', 'US'], mode: ['hybrid', 'remote'], posted: '3d', pay: true })
    assert.equal(JSON.stringify(a), JSON.stringify(b))
    assert.deepEqual(parseFilters({ q: '""', mode: '', posted: 'any', pay: '0', unknown: 'x' }), {})
    refused(() => parseFilters({ q: 'x'.repeat(101) }))
    refused(() => parseFilters({ q: ['a', 'b'] }))
    refused(() => parseFilters({ q: { a: 1 } }))
    refused(() => parseFilters({ posted: '30d' }))
    refused(() => parseFilters({ posted: 'constructor' }))
    refused(() => parseFilters({ pay: 'yes' }))
    refused(() => parseFilters({ company: { $ne: 1 } }))
    refused(() => parseFilters({ company: "a';--" }))
    refused(() => parseFilters({ role: Array.from({ length: 21 }, (_, i) => `r${i}`) }))
    assert.equal(parseSort({}, { q: 'x' }), 'best')
    assert.equal(parseSort({}, {}), 'newest')
    assert.equal(parseSort({ sort: 'best' }, {}), 'newest')
    refused(() => parseSort({ sort: 'pay' }, {}))
})

test('cursor: version and page, anything else is refused', () => {
    assert.deepEqual(decodeCursor(encodeCursor('20261230T1709Z', 3)), { version: '20261230T1709Z', page: 3 })
    assert.equal(decodeCursor(undefined), null)
    for (const v of ['x', '!!', encodeCursor('v', 0), encodeCursor('v', -1), encodeCursor('a b', 1), 'a'.repeat(100), ['a']]) refused(() => decodeCursor(v))
})

test('spelling: close words only, known words and short words stay', () => {
    const known = new Map([['nurse', 50], ['registered', 20], ['nursing', 9], ['accountant', 30]])
    assert.equal(correct('regstered nurse', known), 'registered nurse')
    assert.equal(correct('acocuntant', known), 'accountant')
    assert.equal(correct('nurse', known), null)
    assert.equal(correct('sql', known), null)
    assert.equal(correct('zebra', known), null)
    assert.equal(distance('ab', 'ba'), 1)
    assert.equal(distance('abcdef', 'x'), 3)
})
