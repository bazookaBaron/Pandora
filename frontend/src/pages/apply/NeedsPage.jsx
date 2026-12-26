import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useNeedsYouForm } from '../../lib/useAutoApply'
import { Btn, Chevron, Empty, Failed, Skeleton, plural } from './kit'
import { FlowPage } from './Shell'
import NeedsCard from './NeedsCard'

/** Site steps, "did it go through?" checks and profile gaps have their own screens in the Auto Apply pages. */
export function OtherSteps({ data }) {
    const n = (data?.sites?.length || 0) + (data?.unconfirmed?.length || 0) + (data?.profile ? 1 : 0)
    if (!n) return null
    return (
        <ul className="vr-list has-top"><li>
            <Link className="vr-row" to="/autoapply/needs-you"><span className="vr-row-t"><strong>{plural(n, 'more step')}</strong><small>A site account, a confirmation or your profile</small></span><Chevron /></Link>
        </li></ul>
    )
}

export default function NeedsPage() {
    const q = useNeedsYouForm()
    const [done, setDone] = useState(0)
    const fields = q.data?.fields || []
    const f = fields[0]
    const other = q.data && <OtherSteps data={q.data} />
    return (
        <FlowPage back="/apply/applications" mid={f ? `${done + 1} of ${done + fields.length}` : null}>
            {q.isError && !q.data ? <Failed err={q.error} onRetry={q.refetch} />
                : !q.data ? <Skeleton rows={5} />
                    : f ? <><NeedsCard key={f.id} field={f} onDone={() => { setDone((n) => n + 1); void q.refetch() }} />{fields.length === 1 && other}</>
                        : <Empty title={done ? 'All answered' : 'Nothing needs you'} action={<Btn to="/apply/applications" line>See applications</Btn>}>
                            {done ? 'We carry on with those applications now.' : 'When a job form asks something we do not know, the question appears here.'}
                        </Empty>}
            {q.data && !f && other}
        </FlowPage>
    )
}
