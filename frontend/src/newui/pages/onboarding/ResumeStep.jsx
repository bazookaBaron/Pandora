// Optional: one file. What it says is set beside what was answered; an answer changes only with a click.
import { useState } from 'react'
import { Icon } from '../../kit'
import { has, MAX_CITIES, MAX_ROLES, toggleRole, yearsText } from './answers'
import { FileButton } from './parts'

export default function ResumeStep({ a, set, resume, read, onResume }) {
    const [over, setOver] = useState(false)
    const drop = {
        onDragOver: (e) => { e.preventDefault(); setOver(true) }, onDragLeave: () => setOver(false),
        onDrop: (e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f && !resume.busy) onResume(f) },
    }
    const facts = read ? [
        read.role && ['Job title', read.role, has(a.roles, read.role), a.roles.length < MAX_ROLES && ['Add', () => set(toggleRole(a, read.role))]],
        read.years && ['Experience', yearsText(read.years), read.years === a.years, ['Use this', () => set({ ...a, years: read.years })]],
        read.city && ['City', read.city, has(a.cities, read.city), read.country === a.country && a.cities.length < MAX_CITIES && ['Add', () => set({ ...a, cities: [...a.cities, read.city] })]],
    ].filter(Boolean) : []
    return (
        <>
            <p className="ob-note">Optional. Auto Apply sends it with the applications you start.</p>
            <div className={`ob-drop ${over ? 'is-over' : ''}`} {...drop}>
                <Icon name={read ? 'check' : 'file'} />
                <p aria-live="polite"><b>{resume.busy ? 'Reading your resume' : read ? read.file : 'PDF or DOCX, up to 5 MB'}</b>{resume.error && <span className="is-bad">{resume.error}</span>}</p>
                <FileButton className="nui-btn is-line" busy={resume.busy} onFile={onResume}>{read ? 'Replace' : 'Choose file'}</FileButton>
            </div>
            {read && (facts.length ? (
                <dl className="ob-facts">{facts.map(([name, value, same, act]) => <div key={name}><dt>{name}</dt><dd>{value}</dd>{same ? <dd className="is-in"><Icon name="check" />In your answers</dd> : act && <dd><button type="button" aria-label={`${act[0]}: ${value}`} onClick={act[1]}>{act[0]}</button></dd>}</div>)}</dl>
            ) : <p className="ob-note">The file is saved. No job title or years could be read from it.</p>)}
        </>
    )
}
