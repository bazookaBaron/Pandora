// Load check of the jobs search on 165,000 made-up jobs, with a file switch in the middle:  node scripts/jobs-load.mjs [searches per second] [seconds]
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { monitorEventLoopDelay } from 'node:perf_hooks'

const rate = Number(process.argv[2]) || 20
const seconds = Number(process.argv[3]) || 30
if (process.argv[2] === 'build') { // in its own process, so the memory numbers are those of the server
    const { manyJobs, writeJobsFile } = await import('../test/fixtures/jobsFile.mjs')
    writeJobsFile(process.argv[3], manyJobs(165_000, { seed: Number(process.argv[4]) }), { version: process.argv[5] })
    process.exit(0)
}
const { default: express } = await import('express')
const { MANIFEST, createJobsIndex } = await import('../lib/jobsIndex.js')
const { createJobsRouter } = await import('../routes/jobs.js')
const dir = mkdtempSync(path.join(tmpdir(), 'jobs-load-'))
const mb = () => Math.round(process.memoryUsage().rss / 1e6)
const files = []
for (const [seed, version] of [[7, '20261230T1709Z'], [8, '20261231T1709Z']]) {
    const f = path.join(dir, `made-${seed}.sqlite`)
    await new Promise((ok, no) => spawn(process.execPath, [import.meta.filename, 'build', f, String(seed), version], { stdio: 'inherit' }).on('exit', (c) => (c ? no(new Error('build failed')) : ok())))
    const gz = path.join(dir, `made-${seed}.gz`)
    await new Promise((ok, no) => spawn(process.execPath, ['-e', 'const fs=require("fs");fs.writeFileSync(process.argv[2],require("zlib").gzipSync(fs.readFileSync(process.argv[1])))', f, gz]).on('exit', (c) => (c ? no(new Error('gzip failed')) : ok())))
    files.push({ file: `search-${version}.sqlite.gz`, gz, sha256: createHash('sha256').update(readFileSync(gz)).digest('hex') })
}
let now = files[0]
const { createReadStream } = await import('node:fs')
const source = {
    assets: async () => new Map([[MANIFEST, { id: 1 }], [now.file, { id: 2 }]]),
    open: async (a) => (a.id === 1 ? Readable.from([JSON.stringify({ schema: 1, file: now.file, sha256: now.sha256 })]) : createReadStream(now.gz)),
}
const index = createJobsIndex({ source, dir: path.join(dir, 'live'), autoApply: ['greenhouse', 'workday'] })
const max = 1e9
const app = express()
app.use('/api/jobs', createJobsRouter({ index, enabled: () => true, optionalAuth: (_q, _s, next) => next(), limits: { all: max, search: max, facets: max, suggest: max, job: max, write: max } }).router)
const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)) })
const memory = { before: mb() }
let t0 = performance.now()
await index.refresh()
console.log(`first file ready in ${Math.round(performance.now() - t0)} ms`)
memory.loaded = mb()

const pick = (a) => a[Math.floor(Math.random() * a.length)]
const words = 'nurse|registered nurse|software engineer|manager|sales manager|accountant|driver|teacher|java developer|electrician|marketing|data analyst|chef|warehouse|hr|engineer|project manager|customer support|regstered nurse|ma|c++'.split('|')
const places = ['', '&country=US', '&country=IN', '&country=EU', '&country=DE,GB', '&city=dallas-us', '&city=pune-in,mumbai-in']
const extra = ['', '', '&mode=remote', '&mode=remote,none&level=senior', '&type=full_time', '&posted=3d', '&posted=24h&pay=1', '&field=healthcare,sales', '&auto_apply=1', '&company=apex-bank']
const times = { search: [], facets: [], suggest: [] }
const bad = []
const base = `http://127.0.0.1:${server.address().port}/api/jobs`
async function ask(kind, url) {
    const t = performance.now()
    try { const r = await fetch(base + url); await r.arrayBuffer(); if (r.status !== 200) bad.push(r.status) } catch (e) { bad.push(e.message) }
    times[kind].push(performance.now() - t)
}
const lag = monitorEventLoopDelay({ resolution: 10 })
lag.enable()
let peak = 0
const watch = setInterval(() => { peak = Math.max(peak, mb()) }, 100)
const jobs = []
let switched = null
const steps = rate * seconds
for (let i = 0; i < steps; i++) {
    const f = `?q=${encodeURIComponent(Math.random() < 0.8 ? pick(words) : '')}${pick(places)}${pick(extra)}`
    jobs.push(ask('search', `/search${f}&sort=${pick(['best', 'newest'])}`), ask('facets', `/facets${f}`))
    if (i % 2) jobs.push(ask('suggest', `/suggest?q=${pick(words).slice(0, 2 + Math.floor(Math.random() * 4))}`))
    if (i === Math.floor(steps / 2)) { now = files[1]; t0 = performance.now(); switched = index.refresh().then((ok) => console.log(`switch ${ok ? 'done' : 'FAILED'} in ${Math.round(performance.now() - t0)} ms, now ${index.current().version}`)) }
    await new Promise((r) => setTimeout(r, 1000 / rate))
}
await Promise.all(jobs)
await switched
clearInterval(watch)
await new Promise((r) => setTimeout(r, 3000))
memory.peak = peak
memory.after = mb()
for (const [k, list] of Object.entries(times)) {
    list.sort((a, b) => a - b)
    const at = (p) => list[Math.min(list.length - 1, Math.floor(list.length * p))].toFixed(1)
    console.log(`${k.padEnd(8)} n=${list.length} p50 ${at(0.5)} ms  p95 ${at(0.95)} ms  p99 ${at(0.99)} ms  max ${at(1)} ms`)
}
console.log(`errors: ${bad.length} ${[...new Set(bad)].join(', ')}`)
console.log(`main thread delay p99 ${(lag.percentile(99) / 1e6).toFixed(1)} ms`)
console.log('memory MB', JSON.stringify(memory))
server.closeAllConnections()
server.close()
await index.stop()
rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
process.exit(bad.length ? 1 : 0)
