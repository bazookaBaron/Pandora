import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { useTheme } from '../../contexts/ThemeContext'
import { errorText } from '../../lib/errorText'
import { useFieldQuestions, useRoleCatalog, useSetExperience } from '../../lib/allRoles'
import { rememberExperience } from '../../lib/homeRoute'
import { Btn, Chevron, Err } from './kit'
import { COUNTRY, useReady } from './data'
import { useResumeFile } from './useResumeFile'
import { Page } from './Shell'

const Row = ({ to, title, sub }) => <li><Link className="vr-row" to={to}><span className="vr-row-t"><strong>{title}</strong>{sub && <small>{sub}</small>}</span><Chevron /></Link></li>

export default function MePage({ state }) {
    const { user, signOut } = useAuth()
    const { theme, toggleTheme } = useTheme()
    const navigate = useNavigate()
    const file = useResumeFile()
    const swap = useSetExperience()
    const extra = useFieldQuestions()
    const cat = useRoleCatalog()
    const { ready } = useReady()
    const [err, setErr] = useState(null)
    const row = state.row
    const field = cat.data?.fields.find((f) => f.id === row.field_id)
    const years = row.years ? (row.years === '0' ? 'Entry level' : `${row.years.replace('-', '–')} years`) : null
    async function toTech() {
        setErr(null)
        try { await swap.mutateAsync('tech'); rememberExperience(user?.id, 'tech'); navigate('/') } catch (e) { setErr(errorText(e)) }
    }
    return (
        <Page title="Me" right={<span />}>
            <h1 className="vr-only-web">Me</h1>
            <div className="vr-head"><h2 style={{ fontSize: 20 }}>{user?.user_metadata?.full_name || 'Your account'}</h2><p className="vr-sub" style={{ overflowWrap: 'anywhere' }}>{user?.email}</p></div>
            <section className="vr-sec"><h2>What we search for</h2>
                <ul className="vr-list has-top">
                    <Row to="/welcome/3?edit=1" title="Roles" sub={row.roles.join(', ')} />
                    <Row to="/welcome/2?edit=1" title="Field" sub={field?.label} />
                    <Row to="/welcome/4?edit=1" title="Experience and location" sub={[years, row.cities?.length ? row.cities.join(', ') : COUNTRY[row.country], row.remote && 'Remote'].filter(Boolean).join(', ')} />
                </ul>
            </section>
            <section className="vr-sec" id="resume"><h2>What we apply with</h2>
                <ul className="vr-list has-top">
                    <li><label className="vr-row" htmlFor="me-cv"><span className="vr-row-t"><strong>Resume</strong><small>{file.busy ? 'Uploading and reading…' : file.onFile ? 'Added. Choose a file to replace it' : 'Not added yet. PDF or DOCX, up to 5 MB'}</small></span><span className="vr-row-e" style={{ color: 'var(--vr-link)' }}>{file.onFile ? 'Replace' : 'Add'}</span></label>
                        <input id="me-cv" className="sys-sr" type="file" accept=".pdf,.docx" disabled={file.busy} onChange={(e) => { file.pick(e.target.files?.[0]); e.target.value = '' }} /><Err>{file.error}</Err></li>
                    <Row to="/apply/setup" title="Common answers" sub={ready ? 'Answered. Notice period, salary, work permit' : 'Some answers are missing'} />
                    {(extra.data?.questions || []).length > 0 && <Row to="/apply/questions" title="Answers for your field" sub="Licences, tools, shifts. All optional" />}
                    <Row to="/autoapply/answers" title="Saved answers" sub="Answers you gave to job forms" />
                    <Row to="/autoapply/inbox" title="Emails from companies" />
                </ul>
            </section>
            <section className="vr-sec"><h2>Account</h2>
                <ul className="vr-list has-top">
                    <li><button type="button" className="vr-row" onClick={toggleTheme}><span className="vr-row-t"><strong>Theme</strong></span><span className="vr-row-e">{theme === 'light' ? 'Light' : 'Dark'}</span></button></li>
                    <li><button type="button" className="vr-row" onClick={toTech} disabled={swap.isPending}><span className="vr-row-t"><strong>Switch to interview prep</strong><small>DSA, system design and job listings. Auto Apply stays available</small></span><Chevron /></button></li>
                    <Row to="/profile" title="Account settings" />
                    <Row to="/contact" title="Help" />
                </ul>
                <Err>{err}</Err>
            </section>
            <div className="vr-one"><Btn line onClick={async () => { await signOut(); navigate('/') }}>Sign out</Btn></div>
        </Page>
    )
}
