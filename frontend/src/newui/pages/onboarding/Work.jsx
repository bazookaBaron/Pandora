// Job titles: search all of them, or open a profession and tick. At most five.
import { useMemo, useRef, useState } from 'react'
import catalog from '../../../../config/roleCatalog.json'
import { canAdd, searchRoles } from '../../../lib/roleSearch'
import { Icon } from '../../kit'
import { Sign } from '../jobs/Sign'
import { FIELD_GROUPS, has, MAX_ROLES, toggleRole } from './answers'
import { useFieldCounts } from './data'
import { Pick, ResumeLine, Search, Tags } from './parts'

export default function Work({ a, set, resume, read, onResume, canUpload, wrong, calm }) {
    const [q, setQ] = useState('')
    const [open, setOpen] = useState(a.field)
    const counts = useFieldCounts(a.country)
    const input = useRef(null)
    const found = useMemo(() => searchRoles(catalog.fields, q, { fieldId: a.field, limit: 24 }), [q, a.field])
    const own = canAdd(catalog.fields, q, a.roles)
    const full = a.roles.length >= MAX_ROLES
    const pick = (role, field) => set(toggleRole(a, role, field))
    const pickFound = (role, field) => { pick(role, field); if (field) setOpen(field); setQ(''); input.current?.focus() }
    const enter = () => { const r = found[0]?.role || own; if (r && !full && !has(a.roles, r)) pickFound(r, found[0]?.field) }
    return (
        <>
            <Search inputRef={input} data-first={a.roles.length ? undefined : ''} value={q} onChange={(v) => { setQ(v); calm() }} onEnter={enter} onEmptyBackspace={() => a.roles.length && pick(a.roles.at(-1))}
                placeholder="Accountant, data analyst" aria-label="Find a job title" aria-invalid={(wrong && !a.roles.length) || undefined} />
            <Tags list={a.roles} label="Chosen job titles" onRemove={pick} note={full ? `${MAX_ROLES} of ${MAX_ROLES}. Remove one to add another.` : ''} />
            {a.roles.length > 0 && !a.field && (
                <label className="ob-ask">Profession of {a.roles[0]}
                    <select data-first="" value="" aria-invalid={wrong || undefined} onChange={(e) => set({ ...a, field: e.target.value })}>
                        <option value="" disabled>Choose the closest</option>
                        {FIELD_GROUPS.map(([name, list]) => <optgroup key={name} label={name}>{list.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</optgroup>)}
                    </select>
                </label>
            )}
            {!q && canUpload && <ResumeLine resume={resume} read={read} onResume={onResume} />}
            {q.trim() ? (
                <ul className="ob-found" aria-label="Job titles found">
                    {found.map((r) => <li key={r.role}><Pick on={has(a.roles, r.role)} off={full} onClick={() => pickFound(r.role, r.field)}><span>{r.role}</span><em>{r.label}</em></Pick></li>)}
                    {own && <li><Pick off={full} icon="plus" onClick={() => pickFound(own)}><span>Add “{own}”</span></Pick></li>}
                    {!found.length && !own && <li className="ob-note">No job title found.</li>}
                </ul>
            ) : FIELD_GROUPS.map(([name, list]) => (
                <section key={name} className="ob-fields">
                    <h2>{name}</h2>
                    {list.map((f) => {
                        const mine = f.id === open ? 0 : a.roles.filter((r) => f.roles.includes(r)).length
                        return (
                            <div key={f.id} className={open === f.id ? 'is-open' : undefined}>
                                <button type="button" className="ob-field" aria-expanded={open === f.id} onClick={() => setOpen(open === f.id ? null : f.id)}>
                                    <Sign field={f.id} /><span>{f.label}</span>
                                    {mine > 0 && <b>{mine} chosen</b>}
                                    {counts.data && <em className="num">{(counts.data[f.id] || 0).toLocaleString('en-IN')}<span className="vh"> jobs</span></em>}
                                    <Icon name="down" />
                                </button>
                                {open === f.id && <ul className="ob-roles">{f.roles.map((r) => <li key={r}><Pick on={has(a.roles, r)} off={full} onClick={() => pick(r, f.id)}><span>{r}</span></Pick></li>)}</ul>}
                            </div>
                        )
                    })}
                </section>
            ))}
        </>
    )
}
