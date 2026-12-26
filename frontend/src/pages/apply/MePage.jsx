import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Briefcase, Building2, CircleHelp, Code, FileText, LifeBuoy, ListChecks, LogOut, Mail, MapPin, MessageSquareText, Settings, SunMoon } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { useTheme } from '../../contexts/ThemeContext'
import { errorText } from '../../lib/errorText'
import { useFieldQuestions, useRoleCatalog, useSetExperience } from '../../lib/allRoles'
import { rememberExperience } from '../../lib/homeRoute'
import { Card, Chevron, Err, Tile } from './kit'
import { COUNTRY, useReady } from './data'
import { useResumeFile } from './useResumeFile'
import { Page } from './Shell'

const Text = ({ title, sub }) => <span className="vr-row-t"><strong>{title}</strong>{sub && <small>{sub}</small>}</span>
const Row = ({ to, icon, title, sub }) => <li><Link className="vr-row" to={to}><Tile icon={icon} tone="quiet" /><Text title={title} sub={sub} /><Chevron /></Link></li>

export default function MePage({ state }) {
    const { user, logout } = useAuth()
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
            <div className="vr-cols is-even">
                <div>
                    <Card>
                        <div className="vr-who"><Tile name={user?.user_metadata?.full_name || user?.email} /><span><h2>{user?.user_metadata?.full_name || 'Your account'}</h2><p className="vr-sub">{user?.email}</p></span></div>
                    </Card>
                    <Card flush title="What we search for">
                        <ul className="vr-list">
                            <Row to="/welcome/3?edit=1" icon={Briefcase} title="Roles you want" sub={row.roles.join(', ')} />
                            <Row to="/welcome/4?edit=1" icon={MapPin} title="Experience and location" sub={[years, row.cities?.length ? row.cities.join(', ') : COUNTRY[row.country], row.remote && 'Remote'].filter(Boolean).join(', ')} />
                            <Row to="/welcome/2?edit=1" icon={Building2} title="Field you work in now" sub={field?.label} />
                        </ul>
                    </Card>
                </div>
                <div>
                    <Card flush id="resume" title="What we apply with">
                        <ul className="vr-list">
                            <li><label className="vr-row" htmlFor="me-cv"><Tile icon={FileText} tone={file.onFile ? 'green' : undefined} /><Text title="Resume" sub={file.busy ? 'Uploading and reading…' : file.onFile ? 'Added. Choose a file to replace it' : 'Not added yet. PDF or DOCX, up to 5 MB'} /><span className="vr-row-e" style={{ color: 'var(--vr-link)' }}>{file.onFile ? 'Replace' : 'Add'}</span></label>
                                <input id="me-cv" className="sys-sr" type="file" accept=".pdf,.docx" disabled={file.busy} onChange={(e) => { file.pick(e.target.files?.[0]); e.target.value = '' }} />{file.error && <div className="vr-more"><Err>{file.error}</Err></div>}</li>
                            <Row to="/apply/setup" icon={ListChecks} title="Common answers" sub={ready ? 'Notice period, salary, work permit' : 'Some answers are missing'} />
                            {(extra.data?.questions || []).length > 0 && <Row to="/apply/questions" icon={CircleHelp} title="Answers for your roles" sub="Licences, tools, shifts. All optional" />}
                            <Row to="/autoapply/answers" icon={MessageSquareText} title="Saved answers" sub="Answers given to job forms" />
                            <Row to="/autoapply/inbox" icon={Mail} title="Emails from companies" />
                        </ul>
                    </Card>
                    <Card flush title="Account">
                        <ul className="vr-list">
                            <li><button type="button" className="vr-row" onClick={toggleTheme}><Tile icon={SunMoon} tone="quiet" /><Text title="Theme" /><span className="vr-row-e">{theme === 'light' ? 'Light' : 'Dark'}</span></button></li>
                            <li><button type="button" className="vr-row" onClick={toTech} disabled={swap.isPending}><Tile icon={Code} tone="quiet" /><Text title="Switch to interview prep" sub="DSA, system design and referrals. Auto Apply stays available" /><Chevron /></button>{err && <div className="vr-more"><Err>{err}</Err></div>}</li>
                            <Row to="/profile" icon={Settings} title="Account settings" />
                            <Row to="/contact" icon={LifeBuoy} title="Help" />
                            <li><button type="button" className="vr-row" onClick={logout}><Tile icon={LogOut} tone="quiet" /><Text title="Sign out" /></button></li>
                        </ul>
                    </Card>
                </div>
            </div>
        </Page>
    )
}
