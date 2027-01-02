// For admins: the last sign of life of every part of Auto Apply. Trouble first.
import { useAdminHealth, useAutoApplyMe } from '../../lib/useAutoApply'
import { fmtRelative } from '../../pages/autoapply/inboxItems'
import { Page, State } from '../kit'
import { Sign } from './autoapply/bits'
import { Failed, Head, Rows } from './autoapply/parts'
import { every, statsText } from './autoapply/results'
import './AutoApply.css'

const LEVEL = { error: ['Error', 'not'], stale: ['Stale', 'todo'], warn: ['Warning', 'todo'], ok: ['OK', 'sent'] }
const ORDER = Object.keys(LEVEL)
const at = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

export default function Health() {
    const me = useAutoApplyMe()
    const admin = !!me.data?.is_admin
    const q = useAdminHealth({ enabled: admin })
    const d = q.data
    const rows = [...(d?.components || [])].sort((a, b) => ORDER.indexOf(a.level) - ORDER.indexOf(b.level))
    return (
        <Page name="auto" title="Auto Apply health">
            <div className="au-w">
                <Head title="Auto Apply health" />
                {!me.data ? me.error ? <Failed title="Your account did not load" error={me.error} onRetry={me.refetch} /> : <Rows n={6} />
                    : !admin ? <State title="Admins only">This page shows administrators how Auto Apply is running.</State>
                        : !d ? q.error ? <Failed title="Health did not load" error={q.error} onRetry={q.refetch} /> : <Rows n={6} />
                            : !rows.length ? <State title="No heartbeats yet">Discovery, the scheduler and the workers write a row here when they run.</State> : (
                                <>
                                    <p className="au-now" role="status"><b>{d.ok ? 'All parts are reporting' : `${d.counts.error} in error, ${d.counts.stale} stale, ${d.counts.warn} with a warning`}</b><span>Checked {at(d.now)}, again every 30 s. Stale means no heartbeat for twice its interval.</span></p>
                                    <table className="au-beat">
                                        <thead><tr><th scope="col">Part</th><th scope="col">Status</th><th scope="col">Last seen</th><th scope="col">Every</th><th scope="col">Numbers</th></tr></thead>
                                        <tbody>{rows.map((c) => {
                                            const [t, s] = LEVEL[c.level] || [c.level, 'wait']
                                            return (
                                                <tr key={c.component}>
                                                    <th scope="row">{c.component}</th>
                                                    <td><span className="au-st"><Sign s={s} />{t}</span>{c.level === 'stale' && c.status !== 'ok' && <small>last status: {c.status}</small>}</td>
                                                    <td>{c.last_seen ? <>{fmtRelative(c.last_seen)}<small>{at(c.last_seen)}</small></> : 'Never'}</td>
                                                    <td data-t="Every">{every(c.interval_s) || 'Not set'}</td>
                                                    <td>{statsText(c.stats)}</td>
                                                </tr>
                                            )
                                        })}</tbody>
                                    </table>
                                </>
                            )}
            </div>
        </Page>
    )
}
