import { useEffect, useId, useRef, useState } from 'react'
import { useCompanyOptions, useReferralCompanies } from '../../lib/useReferrals'

/**
 * Company name input with server suggestions (free text allowed). Shared by Profile and Referrals
 * (was copied in both). AuthPage keeps its own copy on purpose.
 *
 *   <CompanyAutocomplete value={company} onChange={setCompany} />
 *   <CompanyAutocomplete id="ref-company" value={c} onChange={setC} placeholder="e.g. Google" required />
 *   <CompanyAutocomplete id="ref-company" value={c} onChange={setC} referrals />
 *
 * Props: value, onChange(string), placeholder, id (for an external <label htmlFor>), required,
 *        'aria-label' (when there is no visible label), maxHeight (list height, default 220), disabled,
 *        referrals (search the full company list and show logo + "N can refer" / "No one here yet").
 * a11y: role=combobox + listbox; ArrowDown/ArrowUp move, Enter picks, Escape closes.
 * Suggestions are debounced 200ms and come from useCompanyOptions / useReferralCompanies (lib/useReferrals).
 */
export default function CompanyAutocomplete({
    value, onChange, placeholder = 'Start typing a company…', id, required = false, maxHeight = 220, disabled = false,
    referrals = false,
    'aria-label': ariaLabel,
}) {
    const [open, setOpen] = useState(false)
    const [active, setActive] = useState(-1)
    const [debounced, setDebounced] = useState(value || '')
    const boxRef = useRef(null)
    const autoId = useId()
    const listId = `${id || autoId}-list`

    useEffect(() => {
        const t = setTimeout(() => setDebounced(value || ''), 200)
        return () => clearTimeout(t)
    }, [value])

    useEffect(() => {
        const onDoc = (e) => {
            if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false)
        }
        document.addEventListener('mousedown', onDoc)
        return () => document.removeEventListener('mousedown', onDoc)
    }, [])

    const profileOpts = useCompanyOptions(debounced, { enabled: !referrals })
    const referralOpts = useReferralCompanies(debounced, { enabled: referrals })
    const typed = (value || '').trim().toLowerCase()
    const all = referrals
        ? (referralOpts.data?.companies || [])
        : (profileOpts.data?.companies || []).map((name) => ({ name }))
    const options = all.filter((c) => c.name.toLowerCase() !== typed)
    const showList = open && options.length > 0

    function pick(c) {
        onChange(c.name)
        setOpen(false)
        setActive(-1)
    }

    function onKeyDown(e) {
        if (e.key === 'ArrowDown') {
            e.preventDefault()
            setOpen(true)
            setActive((i) => Math.min(options.length - 1, i + 1))
        } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((i) => Math.max(-1, i - 1))
        } else if (e.key === 'Enter' && showList && active >= 0 && options[active]) {
            e.preventDefault()
            pick(options[active])
        } else if (e.key === 'Escape' && open) {
            e.preventDefault()
            setOpen(false)
            setActive(-1)
        }
    }

    return (
        <div ref={boxRef} className="sys-ac">
            <input
                id={id}
                type="text"
                className="input-field"
                autoComplete="off"
                placeholder={placeholder}
                value={value}
                required={required}
                disabled={disabled}
                aria-label={ariaLabel}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={showList}
                aria-controls={listId}
                aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
                onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(-1) }}
                onFocus={() => setOpen(true)}
                onKeyDown={onKeyDown}
            />
            {showList && (
                <ul id={listId} role="listbox" className="sys-ac-list" style={{ maxHeight }}>
                    {options.map((c, i) => (
                        <li
                            key={c.key || c.name}
                            id={`${listId}-${i}`}
                            role="option"
                            aria-selected={i === active}
                            className={referrals ? 'sys-ac-opt ac-ref-opt' : 'sys-ac-opt'}
                            onMouseDown={(e) => { e.preventDefault(); pick(c) }}
                            onMouseEnter={() => setActive(i)}
                        >
                            {referrals ? (
                                <>
                                    <CompanyMark name={c.name} logo={c.logo_url} />
                                    <span className="ac-ref-name">{c.name}</span>
                                    <span className={c.referrers > 0 ? 'ac-ref-count is-yes' : 'ac-ref-count'}>
                                        {c.referrers > 0 ? `${c.referrers} can refer` : 'No one here yet'}
                                    </span>
                                </>
                            ) : c.name}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}

function CompanyMark({ name, logo }) {
    const [broken, setBroken] = useState(false)
    if (logo && !broken) {
        return (
            <img className="ac-ref-logo" src={logo} alt="" width={20} height={20} loading="lazy"
                referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        )
    }
    return <span className="ac-ref-logo is-letter" aria-hidden="true">{(name || '?').trim().charAt(0).toUpperCase()}</span>
}
