// Line icons of the redesign, 24 x 24. Add one line to add an icon.
const I = {
    jobs: <><path d="M4 8h16v11H4zM9 8V5h6v3M4 13h16"/></>,
    market: <><path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/></>,
    contacts: <><circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-4 2.5-6 6-6s6 2 6 6M16 5a3.5 3.5 0 010 6.5M18 14.5c2 .8 3 2.7 3 5.5"/></>,
    auto: <><path d="M4 12l16-8-5 16-3.5-6.5z"/></>,
    practice: <><path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14"/></>,
    sun: <><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/></>,
    moon: <><path d="M20 14.5A8.5 8.5 0 019.5 4 8.5 8.5 0 1020 14.5z"/></>,
    profile: <><circle cx="12" cy="8" r="4"/><path d="M4 21c0-5 3-7 8-7s8 2 8 7"/></>,
    cart: <><path d="M3 4h2.5l2 11h10l2-8H6.5"/><circle cx="9" cy="19.5" r="1.3"/><circle cx="16.5" cy="19.5" r="1.3"/></>,
    up: <><path d="M6 15l6-6 6 6"/></>,
    down: <><path d="M6 9l6 6 6-6"/></>,
    right: <><path d="M9 6l6 6-6 6"/></>,
    x: <><path d="M6 6l12 12M18 6L6 18"/></>,
    search: <><circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/></>,
    plus: <><path d="M12 5v14M5 12h14"/></>,
    check: <><path d="M5 12.5l4.5 4.5L19 7"/></>,
    out: <><path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/></>,
    filter: <><path d="M4 6h16M7 12h10M10 18h4"/></>,
    save: <><path d="M6 4h12v16l-6-4-6 4z"/></>,
    pin: <><path d="M12 21s7-6.5 7-11.5a7 7 0 10-14 0C5 14.5 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></>,
    mail: <><path d="M3 6h18v13H3zM3 7l9 7 9-7"/></>,
    copy: <><path d="M8 8h12v12H8zM16 8V4H4v12h4"/></>,
    edit: <><path d="M4 20l1-5L16 4l4 4L9 19z"/></>,
    more: <><path d="M5 12h.01M12 12h.01M19 12h.01"/></>,
    clock: <><circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/></>,
    alert: <><path d="M12 4l9 16H3zM12 10v4M12 17h.01"/></>,
    file: <><path d="M6 3h8l4 4v14H6zM14 3v4h4"/></>,
    trash: <><path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13"/></>,
    settings: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
    left: <path d="M15 6l-6 6 6 6" />,
}

/** <Icon name="jobs" />; decoration only, so the button or link around it needs a label. */
export const Icon = ({ name, className = '' }) => <svg className={`i ${className}`} viewBox="0 0 24 24" aria-hidden="true">{I[name]}</svg>

export const Mark = ({ size = 24 }) => (
    <svg viewBox="0 0 736 736" width={size} height={size} aria-hidden="true" fill="#21bbd3">
        {[0, 180].map((r) => (
            <g key={r} transform={`rotate(${r} 368 368)`}>
                <rect x="338" y="178" width="60" height="162" rx="18" /><rect x="178" y="338" width="162" height="60" rx="18" />
                <rect x="338" y="200" width="60" height="126" rx="18" transform="rotate(-45 368 368)" />
            </g>
        ))}
    </svg>
)
