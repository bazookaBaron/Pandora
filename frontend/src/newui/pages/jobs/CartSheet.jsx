// The cart: a packing list. Opened from the top bar on every page and from the tray on Jobs (openCart()).
// Price, wallet and what is missing come from the quote; the same quote is sent to start, so nothing else than what is shown can start.
import { useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../../contexts/AuthContext'
import { authPathFor } from '../../../lib/returnTo'
import { useAddManyToCart, useCart, useCartQuote, useClearCart, useRemoveFromCart, useStartCart } from '../../../lib/useCart'
import { CoLogo, errorText, Icon, Layer, Sk, State, toast } from '../../kit'
import { count, rupees } from './format'
import TopUp from '../autoapply/TopUp'
import './Cart.css'

/** What stops a start, as lines to read. */
function Needs({ quote, onAdd }) {
    const { blockers, missing, wallet, limits } = quote
    const must = missing.filter((m) => m.required)
    if (!quote.jobs.ready) return null
    const lines = []
    if (blockers.includes('applier_not_ready')) lines.push(<li key="a">Auto Apply can't start from the cart right now. Your jobs stay here.</li>)
    for (const m of must) lines.push(<li key={m.key}><span>{m.label}</span><Link to={m.fix || '/autoapply/account'}>Fix</Link></li>)
    if (blockers.includes('monthly_cap')) lines.push(<li key="m">You can start {count(limits.month_left, 'more job')} this month. Remove some to go on.</li>)
    if (blockers.includes('insufficient_balance')) lines.push(<li key="w"><span>Your wallet is short by {rupees(wallet.shortfall_paise)}</span><button type="button" onClick={onAdd}>Add money</button></li>)
    return lines.length ? <ul className="jb-needs">{lines}</ul> : null
}

export default function CartSheet({ onClose }) {
    const { user } = useAuth()
    const here = useLocation()
    const navigate = useNavigate()
    const { data, error, refetch } = useCart(!!user)
    const items = data?.items || []
    const q = useCartQuote(!!user && items.length > 0)
    const remove = useRemoveFromCart()
    const addMany = useAddManyToCart()
    const clear = useClearCart()
    const start = useStartCart()
    const [undo, setUndo] = useState(null)
    const undoRef = useRef(null)
    const [adding, setAdding] = useState(false)
    const quote = items.length ? q.data : null
    const busy = remove.isPending || addMany.isPending || clear.isPending || start.isPending
    const fresh = quote && !q.isFetching && !busy && quote.jobs.in_cart === items.length

    const taken = (keys, msg) => { setUndo({ keys, msg }); requestAnimationFrame(() => undoRef.current?.focus()) }
    const go = () => start.mutate(quote, {
        onSuccess: (r) => {
            onClose()
            navigate(`/autoapply/batches/${r.batch.id}`)
            toast(r.already ? 'This run had already started' : `${count(r.started)} sent to Auto Apply`)
        },
        onError: () => q.refetch(),
    })

    return (
        <>
        <Layer label="Cart" className="jb-cart" onClose={onClose}>
            <header><h2>Cart</h2><p className="num">{items.length > 0 && `${items.length} of ${data.max} jobs`}</p><button type="button" className="jb-x" data-close="" aria-label="Close cart"><Icon name="x" /></button></header>
            {!user ? <State title="Sign in to use the cart"><Link className="nui-btn" to={authPathFor(here)} onClick={onClose}>Sign in</Link></State>
                : error && !data ? <State title={error.status === 404 || error.code === 'not_ready' ? 'The cart is not open yet' : 'The cart did not load'} error={error} onRetry={error.status === 404 ? null : refetch} />
                    : !data ? <div className="jb-wait">{[0, 1, 2].map((i) => <Sk key={i} w={`${80 - i * 15}%`} />)}</div>
                        : items.length ? (
                            <ul className="jb-items">
                                {items.map((j) => (
                                    <li key={j.key} className={j.ready ? '' : 'off'}>
                                        <CoLogo company={j.company} slug={j.company_slug} logo={j.companyLogo} domain={j.companyDomain} size={24} />
                                        <div><b>{j.title}</b><span>{j.ready ? [j.company, j.location].filter(Boolean).join(', ') : j.message}</span></div>
                                        <span className="num">{j.ready && quote ? rupees(quote.price.each_paise) : ''}</span>
                                        <button type="button" disabled={busy} aria-label={`Remove ${j.title}`} onClick={() => remove.mutate(j.key, { onSuccess: () => taken([j.key], `${j.title} removed`) })}><Icon name="x" /></button>
                                    </li>
                                ))}
                            </ul>
                        ) : <p className="jb-empty">Your cart is empty. Open a job marked <Icon name="auto" /> and press Add to cart.</p>}
            {undo && <p className="jb-undo" role="status"><span>{undo.msg}</span><button ref={undoRef} type="button" disabled={busy} onClick={() => addMany.mutate(undo.keys, { onSuccess: () => setUndo(null) })}>Undo</button></p>}
            {items.length > 0 && (
                <>
                    {q.error ? <p className="jb-bad" role="alert">{errorText(q.error)} <button type="button" onClick={() => q.refetch()}>Try again</button></p> : quote ? <Needs quote={quote} onAdd={() => setAdding(true)} /> : null}
                    {start.error && <p className="jb-bad" role="alert">{errorText(start.error)}</p>}
                    <div className="jb-sum num">{quote ? <><span>{count(quote.jobs.ready)} at {rupees(quote.price.each_paise)} each<small>Charged only when we submit it</small></span><b>{rupees(quote.price.total_paise)}</b></> : <Sk w="60%" />}</div>
                    <footer>
                        <button type="button" disabled={busy} onClick={() => { const keys = items.map((i) => i.key); clear.mutate(undefined, { onSuccess: () => taken(keys, 'Cart cleared') }) }}>Clear</button>
                        <button type="button" className="jb-main" disabled={!fresh || !quote.can_start} onClick={go}>{start.isPending ? 'Starting' : 'Start Auto Apply'}</button>
                    </footer>
                </>
            )}
        </Layer>
        {/* beside the cart, not in it: a click that closes this sheet must not close the cart. The quote is read again even when a payment could not be confirmed */}
        {adding && <TopUp shortfallPaise={quote?.wallet.shortfall_paise || 0} onClose={() => { setAdding(false); q.refetch() }} />}
        </>
    )
}
