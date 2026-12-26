import { useState } from 'react'
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { num, rupees } from '../autoapply/ui'
import WalletTopUp from '../autoapply/WalletTopUp'
import { Btn, Card, Empty, Failed, Skeleton, Stats, Tile } from './kit'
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
            <div className="vr-cols is-side">
                <div>
                    <Card tone="pop" label="Balance">
                        <div><p className="vr-small">Balance</p><p className="vr-big">{rupees(w.balance_paise)}</p></div>
                        <Stats items={[[sameRate({ wallet: w }) ? 'Applications left' : 'Applications, at least', num(n)], ['Set aside now', rupees(w.held_paise || 0)]]} />
                        <Btn onClick={() => setOpen(true)}>Add money</Btn>
                        <p className="vr-small">{n > 0 ? '' : 'Not enough for an application yet. '}{rate ? `We take ${sameRate({ wallet: w }) ? '' : 'up to '}${rupees(rate)} when an application is submitted. If it fails, the money comes back here.` : ''}</p>
                    </Card>
                </div>
                <div>
                    <Card flush title="History">
                        {rows.length ? (
                            <ul className="vr-list">{rows.map((r) => {
                                const d = Number(r.delta_paise)
                                return <li key={r.id} className="vr-row"><Tile icon={d > 0 ? ArrowDownLeft : ArrowUpRight} tone={d > 0 ? 'green' : 'quiet'} /><span className="vr-row-t"><strong>{LABEL[r.kind] || 'Change'}</strong><small>{dayLabel(r.created_at)}</small></span><span className="vr-row-e"><b className={d > 0 ? 'is-green' : undefined}>{d > 0 ? '+' : '−'}{rupees(Math.abs(d))}</b></span></li>
                            })}</ul>
                        ) : <Empty title="No payments yet">Money you add and applications we submit are listed here.</Empty>}
                    </Card>
                </div>
            </div>
            <WalletTopUp open={open} wallet={w} onClose={() => setOpen(false)} />
        </Page>
    )
}
