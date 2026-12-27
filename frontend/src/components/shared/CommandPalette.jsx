import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiFetch } from '../../lib/apiClient'

export default function CommandPalette() {
    const [open, setOpen] = useState(false)
    const [query, setQuery] = useState('')
    const [results, setResults] = useState([])
    const [loading, setLoading] = useState(false)
    const [failed, setFailed] = useState(false)
    const [selected, setSelected] = useState(0)
    const inputRef = useRef(null)
    const navigate = useNavigate()

    // Cmd+K / Ctrl+K to open
    useEffect(() => {
        const handler = (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
                e.preventDefault()
                setOpen(v => !v)
                setQuery('')
                setResults([])
                setSelected(0)
            }
            if (e.key === 'Escape') setOpen(false)
        }
        window.addEventListener('keydown', handler)
        return () => window.removeEventListener('keydown', handler)
    }, [])

    // Focus input when opened
    useEffect(() => {
        if (open) setTimeout(() => inputRef.current?.focus(), 50)
    }, [open])

    // Search via the authenticated catalog endpoint — tier caps are enforced
    // server-side, so a free user's search never surfaces a capped-out problem.
    useEffect(() => {
        setFailed(false)
        if (!query.trim()) { setResults([]); setLoading(false); return }
        // AbortController + `cancelled` flag: a slow response for an older query
        // must never overwrite results for the current one.
        const ctrl = new AbortController()
        let cancelled = false
        const t = setTimeout(async () => {
            setLoading(true)
            try {
                const data = await apiFetch(
                    '/api/catalog/search?limit=6&q=' + encodeURIComponent(query),
                    { signal: ctrl.signal },
                )
                if (cancelled) return
                const dsaItems = (data?.dsa || []).map(r => ({ ...r, type: 'dsa' }))
                const lldItems = (data?.lld || []).map(r => ({ ...r, type: 'lld' }))
                setResults([...dsaItems, ...lldItems])
            } catch {
                if (cancelled) return
                setResults([])
                setFailed(true)
            } finally {
                if (!cancelled) {
                    setSelected(0)
                    setLoading(false)
                }
            }
        }, 200)
        return () => { cancelled = true; clearTimeout(t); ctrl.abort() }
    }, [query])

    const go = useCallback((item) => {
        if (item.type === 'dsa') {
            window.open(item.link, '_blank', 'noopener')
        } else {
            navigate(`/lld/${item.slug}`)
        }
        setOpen(false)
        setQuery('')
    }, [navigate])

    // Keyboard navigation in results
    const handleKeyDown = (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setSelected(s => Math.min(s + 1, results.length - 1)) }
        if (e.key === 'ArrowUp') { e.preventDefault(); setSelected(s => Math.max(s - 1, 0)) }
        if (e.key === 'Enter' && results[selected]) go(results[selected])
    }

    if (!open) return null

    return (
        <div
            style={{
                position: 'fixed', inset: 0, background: 'var(--overlay)', backdropFilter: 'blur(6px)',
                zIndex: 500, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 120,
            }}
            onClick={e => { if (e.target === e.currentTarget) setOpen(false) }}
        >
            <div role="dialog" aria-modal="true" aria-label="Search problems" style={{
                width: '100%', maxWidth: 540, background: 'var(--panel)', border: '1px solid var(--subtle)',
                borderRadius: 10, overflow: 'hidden', boxShadow: '0 24px 60px rgba(0,0,0,0.7)',
            }}>
                {/* Search input */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', borderBottom: '1px solid var(--subtle)' }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ color: 'var(--muted)', flexShrink: 0 }} aria-hidden="true" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" />
                    </svg>
                    <input
                        ref={inputRef}
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        onKeyDown={handleKeyDown}
                        placeholder="Search DSA and design problems…"
                        aria-label="Search DSA and design problems"
                        style={{
                            flex: 1, background: 'none', border: 'none', outline: 'none', color: 'var(--bright)',
                            font: 'inherit', fontSize: 'var(--text-sm)',
                        }}
                    />
                    <kbd style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)', border: '1px solid var(--subtle-strong)', borderRadius: 4, padding: '2px 6px' }}>ESC</kbd>
                </div>

                {/* Results */}
                <div style={{ maxHeight: 340, overflowY: 'auto' }}>
                    {loading && (
                        <div style={{ padding: 16, color: 'var(--muted)', fontSize: 'var(--text-sm)', textAlign: 'center' }}>Searching…</div>
                    )}
                    {!loading && failed && (
                        <div role="alert" style={{ padding: 16, color: 'var(--sys-danger)', fontSize: 'var(--text-sm)', textAlign: 'center' }}>Search is not working right now. Try again in a moment.</div>
                    )}
                    {!loading && !failed && query && results.length === 0 && (
                        <div style={{ padding: 16, color: 'var(--muted)', fontSize: 'var(--text-sm)', textAlign: 'center' }}>No results for "{query}"</div>
                    )}
                    {!query && (
                        <div style={{ padding: 16, color: 'var(--faint)', fontSize: 'var(--text-xs)', textAlign: 'center' }}>
                            Type to search DSA and low-level design problems
                        </div>
                    )}
                    {results.map((item, i) => (
                        <div
                            key={`${item.type}-${item.id}`}
                            onMouseEnter={() => setSelected(i)}
                            onClick={() => go(item)}
                            style={{
                                display: 'flex', alignItems: 'center', gap: 12,
                                padding: '10px 16px', cursor: 'pointer',
                                background: i === selected ? 'var(--subtle)' : 'transparent',
                                borderBottom: '1px solid var(--subtle)',
                                transition: 'background 0.1s',
                            }}
                        >
                            <span style={{
                                fontSize: 'var(--text-xs)', fontWeight: 'var(--fw-semibold)',
                                padding: '2px 6px', borderRadius: 4,
                                background: item.type === 'dsa' ? 'var(--pop-dim)' : 'var(--warm-dim)',
                                color: item.type === 'dsa' ? 'var(--pop)' : 'var(--warm)',
                                border: `1px solid color-mix(in srgb, ${item.type === 'dsa' ? 'var(--pop)' : 'var(--warm)'} 20%, transparent)`,
                                flexShrink: 0,
                            }}>
                                {item.type === 'dsa' ? 'DSA' : 'Design'}
                            </span>
                            <span style={{ color: 'var(--bright)', fontSize: 'var(--text-sm)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title}</span>
                            {item.difficulty && (
                                <span style={{
                                    fontSize: 'var(--text-xs)', fontWeight: 'var(--fw-bold)', color: item.difficulty === 'Easy' ? 'var(--sys-success)' : item.difficulty === 'Medium' ? 'var(--sys-waiting)' : 'var(--sys-danger)',
                                    flexShrink: 0,
                                }}>{item.difficulty}</span>
                            )}
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, color: 'var(--faint)' }} aria-hidden="true">
                                <path d="M5 12h14M12 5l7 7-7 7" />
                            </svg>
                        </div>
                    ))}
                </div>

                {/* Footer */}
                <div style={{ padding: '8px 16px', borderTop: '1px solid var(--subtle)', display: 'flex', gap: 16, color: 'var(--faint)', fontSize: 'var(--text-xs)' }}>
                    <span><kbd style={{ fontSize: 'var(--text-xs)', border: '1px solid var(--subtle-strong)', borderRadius: 3, padding: '1px 5px', color: 'var(--muted)' }}>↑↓</kbd> navigate</span>
                    <span><kbd style={{ fontSize: 'var(--text-xs)', border: '1px solid var(--subtle-strong)', borderRadius: 3, padding: '1px 5px', color: 'var(--muted)' }}>↵</kbd> open</span>
                    <span><kbd style={{ fontSize: 'var(--text-xs)', border: '1px solid var(--subtle-strong)', borderRadius: 3, padding: '1px 5px', color: 'var(--muted)' }}>ESC</kbd> close</span>
                </div>
            </div>
        </div>
    )
}
