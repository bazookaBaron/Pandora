import { ChevronDown } from 'lucide-react'

/** One expander with any content. */
export default function Expander({ title, meta, children, defaultOpen = false, className = '' }) {
    return (
        <details className={`pr-x ${className}`.trim()} open={defaultOpen || undefined}>
            <summary className="pr-x-sum">
                <span className="pr-x-title">{title}</span>
                {meta && <span className="pr-x-meta">{meta}</span>}
                <ChevronDown size={18} className="pr-x-chev" aria-hidden="true" />
            </summary>
            <div className="pr-x-body">{children}</div>
        </details>
    )
}
