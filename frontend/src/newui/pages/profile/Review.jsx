import { useMemo, useState } from 'react'
import { Icon, Sheet } from '../../kit'
import { resumeDiff } from './model'

const Pick = ({ item, on, set, yes, no }) => (
    <div className="pf-ch" role="radiogroup" aria-label={item.label}>
        {[[true, yes], [false, no]].map(([v, t]) => <label key={t}><input type="radio" name={`pf-r-${item.id}`} checked={on === v} onChange={() => set(v)} />{t}</label>)}
    </div>
)

/** What a new resume file says, next to the profile. The file itself is already stored. onAdd(chosen items) saves. */
export default function Review({ all, saved, me, parsed, onAdd, onClose, busy, error }) {
    const diff = useMemo(() => resumeDiff(all, saved, me, parsed), [all, saved, me, parsed])
    const [on, setOn] = useState({})
    const yes = (i, fresh) => on[i.id] ?? fresh
    const chosen = [...diff.differs.filter((i) => yes(i, false)), ...diff.fresh.filter((i) => yes(i, true))]
    const empty = !diff.differs.length && !diff.fresh.length
    const row = (i, fresh) => (
        <li key={i.id}>
            <div><span className="l">{i.label}</span><span className="v">{i.found}</span>{i.now && <span className="w">Yours: {i.now}</span>}</div>
            <Pick item={i} on={yes(i, fresh)} set={(v) => setOn({ ...on, [i.id]: v })} yes={fresh ? 'Add' : 'Use this'} no={fresh ? 'Skip' : 'Keep mine'} />
        </li>
    )
    return (
        <Sheet title="Found in your resume" className="pf-review" onClose={busy ? () => {} : onClose} footer={<>
            <p role="status">{error || 'The new file is saved.'}</p>
            {chosen.length > 0 && <button type="button" className="nui-btn is-text" disabled={busy} onClick={onClose}>Only the file</button>}
            <button type="button" className="nui-btn" disabled={busy} onClick={() => (chosen.length ? onAdd(chosen) : onClose())}>{busy ? 'Adding' : chosen.length ? `Add ${chosen.length} ${chosen.length === 1 ? 'fact' : 'facts'}` : 'Done'}</button>
        </>}>
            {empty && <p>{diff.same.length ? 'Everything in this file is in your profile already.' : 'We could not read details from this file. Auto Apply still sends it with every application.'}</p>}
            {diff.differs.length > 0 && <><h3>Differs from your profile</h3><ul>{diff.differs.map((i) => row(i, false))}</ul></>}
            {diff.fresh.length > 0 && <><h3>New</h3><ul>{diff.fresh.map((i) => row(i, true))}</ul></>}
            {!empty && diff.same.length > 0 && <p className="pf-same"><Icon name="check" /><span>Already the same: {diff.same.join(', ')}</span></p>}
        </Sheet>
    )
}
