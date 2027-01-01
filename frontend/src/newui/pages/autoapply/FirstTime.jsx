// Before the first batch: four things to get ready, and what the page will show.
import { Link } from 'react-router-dom'
import { applicationPricePaise } from '../../../../config/tiers.js'
import { useSupply } from '../../../lib/useAutoApply'
import { openCart } from '../../cart'
import { count, rupees } from '../jobs/format'
import { LanesPreview } from './Board'
import { Sign } from './bits'
import { setup } from './data'

const ORDER = ['role', 'resume', 'about', 'work', 'finish']
/** Where the set-up was left on this device (written by the set-up pages). */
function savedStep() {
    try { const v = window.localStorage.getItem('aa_setup_step_v1'); return ORDER.includes(v) ? v : null } catch { return null }
}

/** How many open jobs match what the person chose. Same numbers as the start page. */
function Matches({ days }) {
    const a = useSupply('service', days, 50)
    const b = useSupply('product', days, 50)
    const n = (a.data?.count || 0) + (b.data?.count || 0)
    if (a.isLoading || b.isLoading || !n) return null
    return <> <span className="num">{n >= 50 ? '50 or more' : n}</span> open jobs match you today.</>
}

export default function FirstTime({ me, wallet, cart, onAdd }) {
    const price = rupees(applicationPricePaise())
    const s = setup(me, wallet, cart)
    const saved = savedStep()
    const setupTo = `/autoapply/account${saved ? `?step=${saved}` : ''}`
    const setupLabel = saved && saved !== 'role' ? 'Continue set-up' : 'Start set-up'
    const btn = (i) => `au-btn${s.now === i ? ' au-pri' : ''}`
    const min = rupees(wallet?.min_topup_paise || 50000)
    const items = [
        ['Add your resume', s.steps[0] ? 'Saved. We fill in the forms from it.' : 'We fill in the forms from it. PDF or DOCX, up to 5 MB.', <Link key="a" className={btn(0)} to={setupTo}>{setupLabel}</Link>],
        ['Answer the common questions', s.steps[1] ? 'Done. Used for every form.' : me.onboarding_done && s.missing.length ? `Still open: ${s.missing.slice(0, 3).map((m) => m.label).join(', ')}${s.missing.length > 3 ? ` and ${s.missing.length - 3} more` : ''}.` : 'Asked once, then used for every form.', s.steps[0] && <Link key="b" className={btn(1)} to={(saved ? null : s.missing[0]?.fix) || setupTo}>{setupLabel}</Link>],
        ['Put money in your wallet', s.steps[2] ? `${rupees(wallet.balance_paise)}, enough for ${count(s.money, 'application')}.` : `${price} for each application, used only when it is sent. The smallest amount is ${min}.`, <button key="c" type="button" className={btn(2)} disabled={!wallet} onClick={onAdd}>Add money</button>],
        ['Choose jobs', cart ? `${count(cart)} in your cart.` : <>Put jobs in your cart, or let Vloombox pick them.{me.onboarding_done && <Matches days={me.config?.window_days_default ?? 30} />}</>, null],
    ]
    const ready = s.steps[0] && s.steps[1] && s.steps[2]
    return (
        <div className="au-two">
            <div>
                <ol className="au-steps">{items.map(([title, text, action], i) => (
                    <li key={title}>
                        <span className="au-tick"><Sign s={s.steps[i] ? 'sent' : 'wait'} /></span>
                        <div><b>{title}</b><span className="vh">{s.steps[i] ? ', done' : ''}</span><p className="au-sub">{text}</p>
                            {!s.steps[i] && action && <div className="au-opts">{action}</div>}
                            {i === 1 && !s.steps[1] && me.readiness?.pct > 0 && s.steps[0] && <progress max="100" value={me.readiness.pct} aria-label="Set-up done" />}
                            {i === 3 && <div className="au-opts">{cart ? <button type="button" className={ready ? 'au-btn au-pri' : 'au-btn'} onClick={openCart}>Check and start</button> : <Link className={ready ? 'au-btn au-pri' : 'au-btn'} to="/jobs">Open jobs</Link>}{s.steps[1] && <Link className="au-btn" to="/autoapply/buy">Let Vloombox pick</Link>}</div>}
                        </div>
                    </li>
                ))}</ol>
            </div>
            <aside className="au-prev" aria-label="What you will see here">
                <h2>What you will see here</h2><LanesPreview price={price} />
                <h2>Questions</h2>
                <div className="au-faq">{[
                    ['Do you apply with my resume?', 'Yes. We fill in each form with your resume and your saved answers.'],
                    ['What if a form asks something new?', 'We answer from your profile, or with our best guess. Every answer is under Your answers, and you can change it.'],
                    ['What does it cost?', `${price} for each application, taken only when we send it. Nothing is taken for jobs we skip.`],
                    ['Can I stop it?', 'Yes, pause or stop it at any time. Money for applications we did not send stays in your wallet.'],
                ].map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
            </aside>
        </div>
    )
}
