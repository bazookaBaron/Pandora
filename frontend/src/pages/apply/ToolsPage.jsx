// The Tools tab of the all-roles app: one page with its own tabs. Each tab is an address, so links and Back work.
import { Suspense } from 'react'
import { Link } from 'react-router-dom'
import { Page } from './Shell'
import { Skeleton } from './kit'
import { TOOL_TABS } from './paths'

function ToolTabs({ active }) {
    return (
        <nav className="sys-stabs vr-tools" aria-label="Tools">
            {TOOL_TABS.map((t) => <Link key={t.id} to={t.to} className="sys-stab" aria-current={t.id === active ? 'page' : undefined}><span className="sys-stab-label">{t.label}</span></Link>)}
        </nav>
    )
}

export function ToolsPage({ tab, children }) {
    return <Page><ToolTabs active={tab} /><Suspense fallback={<Skeleton rows={6} />}>{children}</Suspense></Page>
}

function Soon({ title, children, action }) {
    return <div className="vr-state"><h1>{title}</h1><p className="vr-small">{children}</p>{action}</div>
}

/** Put the Leads page here when it is ready. */
export const LeadsTab = () => <Soon title="Leads">This page is being built. It will show people who hire for your roles.</Soon>

/** Put the new Resume Optimizer here when it is ready; until then the resume check does the job. */
export const ResumeTab = () => (
    <Soon title="Resume Optimizer" action={<Link className="vr-link" to="/optimizer">Open the resume check</Link>}>
        The new optimizer is being built. Until then you can match your resume to a job with the resume check.
    </Soon>
)
