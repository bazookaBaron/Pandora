import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { useFieldQuestions, useOnboarding, useSetExperience } from '../../lib/allRoles'
import { rememberExperience } from '../../lib/homeRoute'

/** Profile: go to the Auto Apply app for every kind of job. Renders nothing while the switch is off. */
export default function ExperienceSwitch() {
    const { user } = useAuth()
    const q = useOnboarding()
    const set = useSetExperience()
    const extra = useFieldQuestions({ enabled: !!q.data?.enabled && !!q.data.finished })
    const navigate = useNavigate()
    if (!q.data?.enabled) return null
    async function go() {
        if (!q.data.finished) { navigate('/welcome'); return }
        try { await set.mutateAsync('all'); rememberExperience(user?.id, 'all'); navigate('/apply') } catch { /* the button stays; error below */ }
    }
    return (
        <section className="card" style={{ padding: 16, marginTop: 16, display: 'grid', gap: 8, justifyItems: 'start' }}>
            <h2 style={{ fontSize: 16, margin: 0 }}>Jobs in every field</h2>
            <p style={{ margin: 0, color: 'var(--muted)', fontSize: 14 }}>A simpler app only for Auto Apply. Interview prep stays available, and you can switch back from Me.</p>
            <button type="button" className="btn-secondary" style={{ minHeight: 44 }} onClick={go} disabled={set.isPending}>{q.data.finished ? 'Switch to the Auto Apply app' : 'Choose your roles'}</button>
            {extra.data?.questions?.length > 0 && <Link to="/apply/questions" style={{ minHeight: 44, display: 'inline-flex', alignItems: 'center' }}>Answer extra questions for your field</Link>}
            {set.isError && <p role="alert" style={{ margin: 0, color: 'var(--red)', fontSize: 13 }}>That did not work. Try again.</p>}
        </section>
    )
}
