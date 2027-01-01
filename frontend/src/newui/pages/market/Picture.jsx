// Every profession, sized by its open jobs. A tile is a link to the page of that profession.
import { Link } from 'react-router-dom'
import { GROUP, hue, many, nf, short } from './model.js'
import { cut, fit, plan, tw, useBox } from './draw.jsx'

function Head({ g }) {
    const full = GROUP[g.g]
    const first = full.split(' ')[0]
    const n = nf(g.v)
    const wide = (s) => tw(`${s}  ${n}`, 13, 600) < g.w
    const name = wide(full) ? full : tw(first, 13, 600) < g.w ? first : ''
    return <span className="nm-gh" style={{ left: g.x, top: g.y, width: g.w }}><b>{name}</b>{name && wide(name) && <i>{n}</i>}</span>
}

function Rest({ t, fold, on, pos, onClick }) {
    const inside = fold.find((i) => on.includes(i.k))
    const rows = t.w > 90 ? [...fold].sort((a, b) => on.includes(b.k) - on.includes(a.k) || b.v - a.v).slice(0, Math.max(0, Math.floor((t.h - 48) / 16))) : []
    const alone = inside && !rows.length
    return (
        <button type="button" className={`nm-t nm-rest${inside ? ' on' : ''}`} style={pos} onClick={onClick}
            aria-label={`${inside ? `${inside.f.l} is one of ` : ''}${fold.length} smaller professions, ${nf(t.v)} jobs together. Show the list`}>
            <span>
                <b>{alone ? cut(short(inside.k), t.w - 14) : `${fold.length} more`}</b>{nf(alone ? inside.v : t.v)}
                {rows.map((i) => <em key={i.k} className={on.includes(i.k) ? 'on' : undefined}>{cut(short(i.k), t.w - 48)}<u>{nf(i.v)}</u></em>)}
            </span>
        </button>
    )
}

/** on: the chosen professions. onPick(field, event), onRest(): the small ones, shown as a list. */
export default function Picture({ fields, on, cur, when, href, onPick, onRest }) {
    const [ref, w, h] = useBox()
    const p = w > 40 && h > 40 && fields.length ? plan(fields, w, h) : { heads: [], tiles: [], fold: [] }
    return (
        <div className="nm-pic" ref={ref} role="group" aria-label="Professions sized by open jobs">
            {p.heads.filter((g) => g.g !== 'rest').map((g) => <Head key={g.g} g={g} />)}
            {p.tiles.map((t) => {
                const pos = { left: t.x, top: t.y, width: Math.max(2, t.w - 2), height: Math.max(2, t.h - 2) }
                if (t.k === 'rest') return <Rest key="rest" t={t} fold={p.fold} on={on} pos={pos} onClick={() => onRest(p.fold.map((i) => i.k))} />
                const f = fit(short(t.k), t.w - 2, t.h - 2)
                const fresh = t.f.n === null ? 0 : t.f.n / t.v
                const room = (1 - fresh) * (t.h - 2) > f.lines.length * f.a * 1.12 + f.b * 1.15 + 12 && fresh * (t.h - 2) > 19 && t.w > 74
                const mine = on.includes(t.k)
                const key = `field:${t.k}`
                return (
                    <Link key={t.k} to={href(key)} data-k={key} className={`nm-t${on.length ? (mine ? ' on' : ' off') : ''}${cur === key ? ' cur' : ''}`} style={{ ...pos, '--g': hue(t.k) }} aria-current={mine || undefined}
                        aria-label={`${t.f.l}, ${many(t.v, 'open job')}${t.f.n === null ? '' : `, ${nf(t.f.n)} new ${when}`}`}
                        onClick={(e) => { if (!(e.metaKey || e.ctrlKey || e.shiftKey)) { e.preventDefault(); onPick(t.k) } }}>
                        {fresh > 0 && <i style={{ height: `${(fresh * 100).toFixed(1)}%` }}>{room && `${nf(t.f.n)} new`}</i>}
                        <span style={{ fontSize: f.b }}><b style={{ fontSize: f.a }}>{f.lines.map((l) => <s key={l}>{l}</s>)}</b>{nf(t.v)}</span>
                    </Link>
                )
            })}
        </div>
    )
}
