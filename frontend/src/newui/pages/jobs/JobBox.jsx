// The small box from below with one job. Modal on phones; on a computer the list stays usable behind it.
import { useEffect, useRef } from 'react'
import { useJob } from '../../../lib/useJobs'
import { CoLogo, errorText, Icon, Layer, Sk } from '../../kit'
import { ageLong, board, experience, fromSlug, MODE, payText, TYPE, webUrl } from './format'

export function JobBox({ jobKey, card, wide, onClose, onStep, hasPrev, hasNext, inCart, saved, cartOn, onCart, onSave, tray }) {
    const { data, error, isPending } = useJob(jobKey)
    const full = data?.job?.key === jobKey ? data.job : null
    const job = full || card
    const inner = useRef(null)
    const touch = useRef(null)
    const before = useRef(jobKey)
    useEffect(() => { inner.current?.parentElement?.scrollTo(0, 0); before.current = jobKey }, [jobKey])

    // sideways = next or previous job, down = close
    const start = (e) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, dy: 0, way: 0, top: e.currentTarget.parentElement.scrollTop } }
    const move = (e) => {
        const t = touch.current
        if (!t) return
        t.dx = e.touches[0].clientX - t.x; t.dy = e.touches[0].clientY - t.y
        if (!t.way && Math.hypot(t.dx, t.dy) > 8) t.way = Math.abs(t.dx) > Math.abs(t.dy) ? 1 : 2
        if (t.way === 1) inner.current.style.transform = `translateX(${t.dx * 0.6}px)`
        if (t.way === 2 && t.dy > 0 && t.top <= 0) inner.current.parentElement.style.transform = `translateY(${t.dy}px)`
    }
    const end = () => {
        const t = touch.current
        touch.current = null
        if (!t || !inner.current) return
        inner.current.style.transform = ''; inner.current.parentElement.style.transform = ''
        if (t.way === 1 && Math.abs(t.dx) > 50) onStep(t.dx < 0 ? 1 : -1)
        if (t.way === 2 && t.dy > 70 && t.top <= 0) onClose()
    }

    const url = webUrl(full?.url)
    const site = (cls) => (url
        ? <a className={cls} href={url} target="_blank" rel="noopener noreferrer">Go to site<Icon name="out" /></a>
        : <button type="button" className={cls} disabled>{isPending ? 'Go to site' : 'No link'}<Icon name="out" /></button>)
    const facts = job && [
        ['Pay a year', payText(job.pay, true) || 'Not shown', 'pay'],
        ['Place', full?.locations?.length > 1 ? `${job.city?.label || full.locations[0]} and ${full.locations.length - 1} more` : job.location || 'Not stated'],
        ['Work mode', MODE[job.mode]], ['Experience', experience(job)], ['Job type', job.type && (TYPE[job.type] || fromSlug(job.type))],
        [job.date_is_exact ? 'Posted' : 'First seen', ageLong(job.posted_at)], ['Listed on', board(job.source)],
    ].filter(([, v]) => v).slice(0, 6)
    const skills = (full || card)?.skills || []
    const closed = error && (!job || error.code === 'closed')

    return (
        <Layer label={job ? `${job.title}, ${job.company}` : 'Job'} className={`jb-box ${tray ? 'jb-over' : ''}`} scrim={!wide} onClose={onClose}>
            <div ref={inner} className="jb-in" onTouchStart={start} onTouchMove={move} onTouchEnd={end} onTouchCancel={end}>
                <div className="jb-h">{job && <CoLogo company={job.company} slug={job.company_slug} size={32} />}<div><h2>{job?.title || (error ? 'This job did not open' : <Sk w={180} />)}</h2><p>{job?.company}</p></div></div>
                <div className="jb-nav">
                    <button type="button" aria-label="Previous job" disabled={!hasPrev} onClick={() => onStep(-1)}><Icon name="left" /></button>
                    <button type="button" aria-label="Next job" disabled={!hasNext} onClick={() => onStep(1)}><Icon name="right" /></button>
                    <button type="button" data-close="" aria-label="Close"><Icon name="x" /></button>
                </div>
                {job && <dl className="jb-facts">{facts.map(([k, v, cls]) => <div key={k} className={cls}><dt>{k}</dt><dd className="num">{v}</dd></div>)}</dl>}
                <div className="jb-need">
                    {error ? <p role="alert">{errorText(error)}</p>
                        : skills.length ? <><h3>Skills in the advert</h3><p>{skills.slice(0, 14).join(', ')}</p></>
                            : isPending ? <><h3>Skills in the advert</h3><p><Sk w="70%" style={{ marginTop: 5 }} /></p></> : <p className="dim">The advert lists no skills. Read it on the site.</p>}
                </div>
                {job && !closed && (
                    <div className={`jb-acts ${job.auto_apply && cartOn ? '' : 'solo'}`}>
                        <button type="button" className="jb-save" aria-pressed={saved} aria-label={saved ? 'Saved, remove' : 'Save job'} onClick={() => onSave(job)}><Icon name="save" /></button>
                        {job.auto_apply && cartOn
                            ? <>{site('jb-line-btn')}{inCart
                                ? <span className="jb-inc"><span><Icon name="check" />In cart</span><button type="button" onClick={() => onCart(job)}>Remove</button></span>
                                : <button type="button" className="jb-main" onClick={() => onCart(job)}><Icon name="cart" />Add to cart</button>}</>
                            : <><p>{job.auto_apply ? '' : "Auto Apply doesn't work on this site yet"}</p>{site('jb-main')}</>}
                    </div>
                )}
            </div>
        </Layer>
    )
}
