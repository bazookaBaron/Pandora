// Years of work as one scale: everything up to the choice is filled.
import { useRef } from 'react'
import { levelWords, YEARS, yearsText } from './answers'

export default function Experience({ a, set, read, wrong }) {
    const at = YEARS.findIndex(([v]) => v === a.years)
    const box = useRef(null)
    const move = (e) => {
        const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
        if (!d) return
        e.preventDefault()
        const i = Math.max(0, Math.min(YEARS.length - 1, at + d))
        set({ ...a, years: YEARS[i][0] })
        box.current.children[i].focus()
    }
    return (
        <>
            <div ref={box} className={`ob-scale ${wrong ? 'is-wrong' : ''}`} role="radiogroup" aria-label="Years of experience" onKeyDown={move}>
                {YEARS.map(([v, short, long], i) => (
                    <button key={v} type="button" role="radio" aria-checked={i === at} aria-label={long} data-first={i === Math.max(0, at) ? '' : undefined} tabIndex={i === Math.max(0, at) ? 0 : -1} className={i <= at ? 'is-on' : undefined} onClick={() => set({ ...a, years: v })}>
                        <i aria-hidden="true" /><b>{short}</b><span>{i ? 'years' : 'yet'}</span>
                    </button>
                ))}
            </div>
            {a.years && <p className="ob-note">Shows {levelWords(a.years)} jobs, and jobs that do not state a level.</p>}
            {read?.years && <p className="ob-note">Your resume says {yearsText(read.years).toLowerCase()}.{read.years !== a.years && <> <button type="button" onClick={() => set({ ...a, years: read.years })}>Use that</button></>}</p>}
        </>
    )
}
