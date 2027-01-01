/**
 * The jobs search file: a SQLite file the crawler publishes every day in the private `job-index` GitHub release.
 *
 *   search-manifest.json names search-<time>.sqlite.gz -> download, sha256, unzip, test searches, switch, delete the old one.
 *
 * Every step runs beside the live file: whatever fails, the last good file stays in use. Reading happens in worker threads
 * (lib/jobsSearch.worker.js), one set per file, so a switch is a pointer change and running searches finish on the old file.
 * Nothing here runs unless JOBS_SEARCH_ENABLED=1. The token is only sent to api.github.com and never logged.
 *
 * Env: JOBS_SEARCH_ENABLED, JOB_INDEX_REPO, JOB_INDEX_TOKEN, optional JOBS_SEARCH_PIN (an older file name), JOBS_SEARCH_DIR,
 * JOBS_AUTO_APPLY_SOURCES (comma list), JOBS_SEARCH_FILE (a local .sqlite or .sqlite.gz instead of GitHub; ignored in production).
 */
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Worker } from 'node:worker_threads'
import { createGunzip } from 'node:zlib'

export const MANIFEST = 'search-manifest.json'
export const FORMAT = 1
/**
 * Boards the applier fills in by itself: applyable_ats (cloud_hunter/saas/config.json) without tcs, infosys and cognizant, which it only
 * hands back to the user. JOBS_AUTO_APPLY_SOURCES replaces it without a deploy.
 */
const AUTO_APPLY_SOURCES = 'greenhouse,lever,ashby,workday,successfactors,smartrecruiters,eightfold,atlassian,techmahindra,ibm'
const TAG = 'job-index'
const FILE_RE = /^search-(\d{8}T\d{4}Z)\.sqlite\.gz$/
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/
const SHA_RE = /^[0-9a-f]{64}$/i
const CHECK_MS = 30 * 60_000
const FIRST_RETRY_MS = 60_000
const STALE_MS = 36 * 3_600_000
const MIN_KEEP = 0.6
const MIN_COUNTRY_ROWS = 500 // smaller countries move too much from day to day to judge
const MAX_GZ = 400 * 1024 * 1024
const MAX_SQLITE = 1536 * 1024 * 1024
const CALL_MS = 5_000
const HANG_MS = 20_000
const MAX_WAITING = 200

export const jobsEnabled = (env = process.env) => env.JOBS_SEARCH_ENABLED === '1'
const inProduction = (env) => env.NODE_ENV === 'production' || Object.keys(env).some((k) => k.startsWith('RAILWAY_'))
const text = (e) => String((e && e.message) || e).slice(0, 200)
const fault = (code, message) => Object.assign(new Error(message || code), { code })

// ── GitHub ──────────────────────────────────────────────────────────
/** GitHub redirects a download to its storage host: the token must not go there. */
export function githubSource({ repo, token, fetch: get = fetch }) {
    if (!REPO_RE.test(repo || '')) throw new Error('JOB_INDEX_REPO must look like owner/name')
    const base = `https://api.github.com/repos/${repo}`
    const ask = async (url, accept, ms) => {
        const signal = AbortSignal.timeout(ms)
        const common = { 'User-Agent': 'jobs-search', 'X-GitHub-Api-Version': '2022-11-28', Accept: accept }
        let res = await get(url, { headers: { ...common, Authorization: `Bearer ${token}` }, redirect: 'manual', signal })
        for (let i = 0; i < 3 && res.status >= 300 && res.status < 400; i++) {
            const to = new URL(res.headers.get('location') || '', url)
            if (to.protocol !== 'https:') throw new Error('download redirected to a non-https address')
            const same = to.origin === 'https://api.github.com'
            res = await get(to, { headers: { ...common, ...(same ? { Authorization: `Bearer ${token}` } : {}) }, redirect: 'manual', signal })
        }
        if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}`)
        return res
    }
    return {
        async assets() {
            const release = await (await ask(`${base}/releases/tags/${TAG}`, 'application/vnd.github+json', 30_000)).json()
            const out = new Map()
            for (let page = 1; page <= 10; page++) {
                const rows = await (await ask(`${base}/releases/${Number(release.id)}/assets?per_page=100&page=${page}`, 'application/vnd.github+json', 30_000)).json()
                for (const a of rows) out.set(a.name, { id: Number(a.id), digest: a.digest || null })
                if (rows.length < 100) break
            }
            return out
        },
        async open(asset) {
            const res = await ask(`${base}/releases/assets/${asset.id}`, 'application/octet-stream', 10 * 60_000)
            return Readable.fromWeb(res.body)
        },
    }
}

// ── files ───────────────────────────────────────────────────────────
const capped = (max) => {
    let n = 0
    return new Transform({ transform(chunk, _e, cb) { n += chunk.length; cb(n > max ? new Error('the file is larger than allowed') : null, chunk) } })
}

async function readSmall(stream, max = 1024 * 1024) {
    const parts = []
    for await (const c of stream.pipe(capped(max))) parts.push(c)
    return Buffer.concat(parts).toString('utf8')
}

async function saveHashed(stream, file) {
    const hash = createHash('sha256')
    const tap = new Transform({ transform(chunk, _e, cb) { hash.update(chunk); cb(null, chunk) } })
    await pipeline(stream, capped(MAX_GZ), tap, createWriteStream(file))
    return hash.digest('hex')
}

export function checkManifest(m) {
    if (!m || typeof m !== 'object' || Number(m.schema) !== FORMAT || !FILE_RE.test(String(m.file || '')) || !SHA_RE.test(String(m.sha256 || ''))) {
        throw new Error('the search manifest is not valid')
    }
    return m
}

/** Why a new file is refused next to the one in use (null = fine). Counts come from the files, not from the manifest. */
export function shrunk(prev, next) {
    if (!prev || !prev.rows) return null
    if (next.rows < prev.rows * MIN_KEEP) return `${next.rows} jobs is under 60% of the last ${prev.rows}`
    for (const [country, n] of Object.entries(prev.byCountry || {})) {
        if (n >= MIN_COUNTRY_ROWS && (next.byCountry?.[country] || 0) < n * MIN_KEEP) return `${country} fell from ${n} to ${next.byCountry?.[country] || 0} jobs`
    }
    return null
}

const versionOf = (file) => (FILE_RE.exec(file) || [])[1] || 'local'
const builtOf = (version) => {
    const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)Z$/.exec(version)
    return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00Z` : null
}

// ── reading: worker threads over one file ───────────────────────────
const WORKER_URL = new URL('./jobsSearch.worker.js', import.meta.url)
const spawnWorker = (file, options) => new Worker(WORKER_URL, { workerData: { file, ...options }, resourceLimits: { maxOldGenerationSizeMb: 192 }, stdout: false })

/** Lane 0 answers lists and single jobs, lane 1 counts and suggestions, so a slow count never holds up a list. */
export async function openReader({ file, version, autoApply = [], lanes = 2, spawn = spawnWorker, log = console }) {
    let closing = false
    let seq = 0
    let info = null
    let drained = null
    const slots = []

    const settle = () => { if (closing && drained && slots.every((s) => !s.waiting.size)) drained() }

    function boot(slot) {
        const worker = spawn(file, { autoApply, check: !info && slot === slots[0] })
        slot.worker = worker
        slot.waiting = new Map()
        slot.bornAt = Date.now()
        const lost = (why) => {
            if (slot.worker !== worker) return
            slot.worker = null
            for (const w of slot.waiting.values()) { clearTimeout(w.timer); w.reject(fault('unavailable', why)) }
            slot.waiting.clear()
            slot.failed?.(new Error(why))
            settle()
            if (!closing && info) {
                log.error('[jobs] search thread stopped, starting it again:', why)
                const pause = Date.now() - slot.bornAt < 10_000 ? 5_000 : 100
                setTimeout(() => { if (!closing) boot(slot).catch((e) => log.error('[jobs] search thread did not start:', text(e))) }, pause).unref()
            }
        }
        worker.on('error', (e) => lost(text(e)))
        worker.on('exit', (code) => lost(`exit ${code}`))
        worker.unref()
        return new Promise((resolve, reject) => {
            slot.failed = (e) => { slot.failed = null; reject(e) }
            worker.on('message', (m) => {
                if (m.ready) { slot.failed = null; return resolve(m.ready) }
                if (m.failed) return slot.failed?.(new Error(m.failed))
                const w = slot.waiting.get(m.id)
                if (!w) return
                slot.waiting.delete(m.id)
                clearTimeout(w.timer)
                clearTimeout(w.hang)
                if (m.error) w.reject(fault('query_failed', m.error))
                else w.resolve(m.value)
                settle()
            })
        })
    }

    function call(op, args, lane = 0) {
        const slot = slots[Math.min(lane, slots.length - 1)]
        if (closing || !slot?.worker) return Promise.reject(fault('unavailable', 'search is restarting'))
        if (slot.waiting.size >= MAX_WAITING) return Promise.reject(fault('busy', 'too many searches at once'))
        const id = ++seq
        const { worker } = slot
        return new Promise((resolve, reject) => {
            const w = { resolve, reject }
            w.timer = setTimeout(() => {
                reject(fault('timeout', 'the search took too long'))
                w.hang = setTimeout(() => { if (slot.waiting.has(id) && slot.worker === worker) { log.error('[jobs] search thread is stuck, stopping it'); worker.terminate() } }, HANG_MS - CALL_MS)
                w.hang.unref()
            }, CALL_MS)
            slot.waiting.set(id, w)
            worker.postMessage({ id, op, args })
        })
    }

    async function close() {
        if (closing) return
        closing = true
        if (slots.some((s) => s.waiting?.size)) await Promise.race([new Promise((r) => { drained = r }), new Promise((r) => setTimeout(r, HANG_MS).unref())])
        await Promise.all(slots.map((s) => s.worker?.terminate()))
    }

    try {
        for (let i = 0; i < lanes; i++) {
            const slot = {}
            slots.push(slot)
            const ready = await boot(slot) // one after the other: the first already proves the file is good
            if (i === 0) {
                await Promise.all([call('search', { page: 1, sort: 'newest' }), call('search', { q: 'manager', page: 1, sort: 'best' }), call('facets', {})])
                    .then(([all, , counts]) => { if (!all.jobs.length || !counts.total) throw new Error('the test searches found nothing') })
            }
            if (i === lanes - 1) info = ready
        }
    } catch (e) {
        await close()
        throw e
    }
    return { version, file, info, call, close }
}

// ── the index: which file is live ───────────────────────────────────
export function createJobsIndex({ source, dir, pin = null, autoApply = [], lanes = 2, spawn, log = console, now = Date.now, open = openReader }) {
    let live = null
    let busy = null
    let timer = null
    let stopped = false
    let refused = null // a file that failed its tests is not downloaded again every 30 minutes
    let alertedAt = 0
    const listeners = []
    const sqliteOf = (name) => path.join(dir, name.replace(/\.gz$/, ''))

    async function removeOthers(keep) {
        for (const name of await readdir(dir).catch(() => [])) {
            if (/^search-.*\.sqlite(-journal|-wal|-shm)?$|^download\./.test(name) && !name.startsWith(path.basename(keep))) await rm(path.join(dir, name), { force: true }).catch(() => {})
        }
    }

    async function install(manifest, file) {
        const version = versionOf(manifest.file)
        const reader = await open({ file, version, autoApply, lanes, spawn, log })
        const why = pin ? null : shrunk(live?.reader.info, reader.info)
        if (why) { await reader.close(); throw new Error(`refused ${manifest.file}: ${why}`) }
        return { reader, sha: manifest.sha256, version, updatedAt: manifest.built_at || builtOf(version) }
    }

    function goLive(next) {
        const old = live
        live = next
        log.log(`[jobs] ${next.version} is live (${next.reader.info.rows} jobs)`)
        if (old) old.reader.close().then(() => removeOthers(next.reader.file)).catch((e) => log.warn('[jobs] old file not removed:', text(e)))
        for (const fn of listeners) Promise.resolve().then(() => fn(next)).catch((e) => log.warn('[jobs] after-switch step failed:', text(e)))
    }

    async function restore() {
        try {
            const m = checkManifest(JSON.parse(await readFile(path.join(dir, 'current.json'), 'utf8')))
            if (pin && m.file !== pin) return
            goLive(await install(m, sqliteOf(m.file)))
        } catch { /* no usable copy on this disk */ }
    }

    async function wanted(assets) {
        if (pin) {
            if (!FILE_RE.test(pin)) throw new Error('JOBS_SEARCH_PIN is not a search file name')
            const sha = /^sha256:([0-9a-f]{64})$/i.exec(assets.get(pin)?.digest || '')?.[1]
            if (!sha) throw new Error('the pinned file is missing or has no checksum')
            return { schema: FORMAT, file: pin, sha256: sha }
        }
        if (!assets.has(MANIFEST)) throw new Error('no search manifest is published')
        return checkManifest(JSON.parse(await readSmall(await source.open(assets.get(MANIFEST)))))
    }

    async function update() {
        const assets = await source.assets()
        const m = await wanted(assets)
        const sha = m.sha256.toLowerCase()
        if (live && live.sha.toLowerCase() === sha) return false
        if (refused === sha) return false
        if (!assets.has(m.file)) throw new Error('the file named by the manifest is missing')
        await mkdir(dir, { recursive: true })
        const gz = path.join(dir, 'download.gz')
        const tmp = path.join(dir, 'download.sqlite')
        const final = sqliteOf(m.file)
        try {
            if (await saveHashed(await source.open(assets.get(m.file)), gz) !== sha) throw new Error('the checksum does not match the manifest')
            await pipeline(createReadStream(gz), createGunzip(), capped(MAX_SQLITE), createWriteStream(tmp))
            await rm(gz, { force: true })
            await rename(tmp, final)
            let next
            try { next = await install(m, final) } catch (e) { refused = sha; if (live?.reader.file !== final) await rm(final, { force: true }).catch(() => {}); throw e }
            await writeFile(path.join(dir, 'current.json'), JSON.stringify(m))
            goLive(next)
            return true
        } finally {
            await rm(gz, { force: true }).catch(() => {})
            await rm(tmp, { force: true }).catch(() => {})
        }
    }

    function alertIfOld() {
        const at = Date.parse(live?.updatedAt || '')
        if (!at || pin || now() - at < STALE_MS || now() - alertedAt < 6 * 3_600_000) return
        alertedAt = now()
        log.error(`[jobs] ALERT: the search file is ${Math.floor((now() - at) / 3_600_000)} hours old; the crawler has not published a new one`)
    }

    /** true = a new file is live. Never throws: the last good file stays in use. */
    function refresh() {
        busy ||= update()
            .catch((e) => { log.error(`[jobs] search file not updated, using ${live?.version || 'none'}:`, text(e)); return false })
            .finally(() => { busy = null; alertIfOld() })
        return busy
    }

    return {
        refresh,
        onSwitch: (fn) => { listeners.push(fn) },
        current: () => live,
        async start() {
            await restore()
            let wait = FIRST_RETRY_MS
            const loop = async () => {
                await refresh()
                if (stopped) return
                timer = setTimeout(loop, live ? CHECK_MS : wait)
                timer.unref()
                wait = Math.min(CHECK_MS, wait * 2)
            }
            await loop()
        },
        async stop() { stopped = true; clearTimeout(timer); await live?.reader.close() },
    }
}

/** A file already on this computer, published as if it came from GitHub. For local work and tests. */
export function localSource(file) {
    const gz = file.endsWith('.gz')
    const name = FILE_RE.test(path.basename(file)) ? path.basename(file) : 'search-20000101T0000Z.sqlite.gz'
    let packed = null
    return {
        async assets() {
            if (!packed) {
                const { createGzip } = await import('node:zlib')
                packed = path.join(tmpdir(), `jobs-local-${process.pid}.gz`)
                if (gz) await copyFile(file, packed)
                else await pipeline(createReadStream(file), createGzip({ level: 1 }), createWriteStream(packed))
            }
            return new Map([[MANIFEST, { id: 1 }], [name, { id: 2 }]])
        },
        async open(asset) {
            if (asset.id === 2) return createReadStream(packed)
            const hash = createHash('sha256')
            for await (const c of createReadStream(packed)) hash.update(c)
            return Readable.from([JSON.stringify({ schema: FORMAT, file: name, sha256: hash.digest('hex') })])
        },
    }
}

/** null when the feature is off or not set up; the reason is logged once. */
export function jobsIndexFromEnv(env = process.env, log = console) {
    if (!jobsEnabled(env)) return null
    const autoApply = (env.JOBS_AUTO_APPLY_SOURCES ?? AUTO_APPLY_SOURCES).split(',').map((s) => s.trim()).filter(Boolean)
    const dir = env.JOBS_SEARCH_DIR || path.join(tmpdir(), 'vloombox-jobs')
    try {
        if (env.JOBS_SEARCH_FILE && !inProduction(env)) return createJobsIndex({ source: localSource(env.JOBS_SEARCH_FILE), dir, autoApply, log })
        const repo = (env.JOB_INDEX_REPO || '').trim()
        const token = (env.JOB_INDEX_TOKEN || '').trim()
        if (!repo || !token) { log.warn('[jobs] JOBS_SEARCH_ENABLED=1 but JOB_INDEX_REPO or JOB_INDEX_TOKEN is missing: jobs stay off'); return null }
        return createJobsIndex({ source: githubSource({ repo, token }), dir, pin: (env.JOBS_SEARCH_PIN || '').trim() || null, autoApply, log })
    } catch (e) {
        log.error('[jobs] jobs stay off:', text(e))
        return null
    }
}
