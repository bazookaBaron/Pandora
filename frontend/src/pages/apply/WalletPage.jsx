import { useState } from 'react'
import { rupees } from '../autoapply/ui'
import WalletTopUp from '../autoapply/WalletTopUp'
import { Btn, Empty, Failed, Skeleton, plural } from './kit'
import { dayLabel, ratePaise, sameRate, useWallet } from './data'
import { Page } from './Shell'

const LABEL = { topup: 'Money added', capture: 'Application submitted', release: 'Money returned', adjust: 'Correction', migration: 'Moved from an old pack' }

export default function WalletPage() {
    const q = useWallet()
    const [open, setOpen] = useState(false)
    const w = q.data
    if (!w) return <Page title="Wallet" right={<span />}>{q.isError ? <Failed err={q.error} onRetry={q.refetch} /> : <Skeleton rows={6} />}</Page>
    const rate = ratePaise({ wallet: w })
    const n = rate ? Math.floor(w.balance_paise / rate) : 0
    // money set aside for a running application is not a payment, so it is not listed
    const rows = (w.recent || []).filter((r) => r.kind !== 'hold' && Number(r.delta_paise) !== 0)
    return (
        <Page title="Wallet" right={<span />}>
            <h1 className="vr-only-web">Wallet</h1>
            <section className="vr-sec" style={{ gap: 14 }}>
                <p className="vr-big">{rupees(w.balance_paise)}</p>
                <p className="vr-sub">{n > 0 ? `Enough for ${sameRate({ wallet: w }) ? '' : 'at least '}${plural(n, 'application')}.` : 'Not enough for an application. Add money to start or continue.'}{w.held_paise > 0 && ` Another ${rupees(w.held_paise)} is set aside for applications running now.`}</p>
                <div className="vr-one"><Btn onClick={() => setOpen(true)}>Add money</Btn></div>
            </section>
            <section className="vr-sec"><h2>History</h2>
                {rows.length ? (
                    <ul className="vr-list has-top">{rows.map((r) => { const d = Number(r.delta_paise); return <li key={r.id} className="vr-row"><span className="vr-row-t"><strong>{LABEL[r.kind] || 'Change'}</strong><small>{dayLabel(r.created_at)}</small></span><span className="vr-row-e"><b className={d > 0 ? 'is-green' : undefined}>{d > 0 ? '+' : '−'}{rupees(Math.abs(d))}</b></span></li> })}</ul>
                ) : <Empty title="No payments yet">Money you add and applications we submit are listed here.</Empty>}
            </section>
            <WalletTopUp open={open} wallet={w} onClose={() => setOpen(false)} />
        </Page>
    )
}
