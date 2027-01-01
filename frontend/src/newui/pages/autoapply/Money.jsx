// The wallet: what is in it, what is set aside, and the last changes.
import { useRef } from 'react'
import { Icon, Popover, Sheet } from '../../kit'
import { count, rupees } from '../jobs/format'
import { Purse, useMedia } from './bits'
import { signed, statement } from './data'

function Body({ wallet, names, onAdd }) {
    const price = wallet.min_start_paise || 3000
    const list = statement(wallet.recent, names)
    return (
        <>
            <p className="au-sub">{wallet.balance_paise >= price ? `Enough for ${count(Math.floor(wallet.balance_paise / price), 'application')}` : 'Not enough for an application'}</p>
            <table>
                <thead><tr><th>Date</th><th>Latest changes</th><th>Amount</th></tr></thead>
                <tbody>
                    {list.map((l) => <tr key={l.id}><td>{l.day}</td><td>{l.what}{l.back > 0 && l.back !== l.delta && <small>{rupees(l.back)} came back</small>}</td><td className="num">{signed(l.delta)}</td></tr>)}
                    {!list.length && <tr><td colSpan={3}>No money added yet</td></tr>}
                </tbody>
                <tfoot>
                    {wallet.held_paise > 0 && <tr><td colSpan={2}>Set aside for applications being filled</td><td className="num">{rupees(wallet.held_paise)}</td></tr>}
                    <tr><td colSpan={2}>In your wallet now</td><td className="num">{rupees(wallet.balance_paise)}</td></tr>
                </tfoot>
            </table>
            <button type="button" className="au-btn au-pri au-wide" onClick={onAdd}><Icon name="plus" />Add money</button>
        </>
    )
}

export default function Money({ wallet, names, open, setOpen, onAdd }) {
    const ref = useRef(null)
    const wide = useMedia('(min-width: 700px)')
    const close = useRef(() => setOpen(false)).current
    const d = wallet.data
    const body = open && d && <Body wallet={d} names={names} onAdd={onAdd} />
    return (
        <>
            <button ref={ref} type="button" className="au-btn au-wal" aria-haspopup="dialog" aria-expanded={open} aria-label={d ? `Wallet, ${rupees(d.balance_paise)}` : 'Wallet'} disabled={!d} onClick={() => setOpen(!open)}><Purse /><span className="num">{d ? rupees(d.balance_paise) : wallet.isError ? 'Wallet' : '₹'}</span></button>
            {body && (wide ? <Popover anchor={ref} align="right" label="Wallet" className="au-wallet" onClose={close}><h2>Wallet</h2>{body}</Popover> : <Sheet title="Wallet" className="au-wallet" onClose={close}>{body}</Sheet>)}
        </>
    )
}
