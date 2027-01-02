// /blog: a reading list, newest first, under the year it was written. /blog/:slug: one post.
import { lazy, Suspense, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import ReactMarkdown from 'react-markdown'
import { Link, useParams } from 'react-router-dom'
import remarkGfm from 'remark-gfm'
import { apiFetch } from '../../lib/apiClient'
import { Page, Sk, State } from '../kit'
import './Blog.css'

const Diagram = lazy(() => import('../../components/shared/MermaidBlock'))

const dateOf = (iso) => { const d = new Date(iso || NaN); return Number.isNaN(d.getTime()) ? null : d }
const say = (iso, more) => dateOf(iso)?.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...more }) || ''
const yearOf = (p) => dateOf(p.published_at)?.getFullYear() || 'Undated'

export function BlogList() {
    const { data, error, refetch } = useQuery({ queryKey: ['blog-list'], queryFn: () => apiFetch('/api/blog'), staleTime: 5 * 60_000 })
    const [topic, setTopic] = useState('')
    const posts = data?.posts || []
    const topics = [...new Set(posts.map((p) => p.category).filter(Boolean))]
    const shown = posts.filter((p) => !topic || p.category === topic)
    const years = [...new Set(shown.map(yearOf))]
    return (
        <Page name="blog" title="Blog">
            <div className="bl">
                <h1>Blog</h1>
                {topics.length > 1 && (
                    <div className="bl-topics" role="group" aria-label="Topic">{['', ...topics].map((t) => <button key={t} type="button" aria-pressed={topic === t} onClick={() => setTopic(t)}>{t || 'All'}</button>)}</div>
                )}
                {error && !data ? <State error={error} onRetry={refetch} />
                    : !data ? <ul aria-busy="true" aria-label="Loading posts">{Array.from({ length: 5 }, (_, i) => <li key={i} className="bl-sk"><Sk w={`${50 + (i * 13) % 35}%`} h={14} /><Sk w={`${70 + (i * 11) % 25}%`} /></li>)}</ul>
                        : !posts.length ? <State title="No posts yet">The <Link to="/faq">questions page</Link> covers how Vloombox works.</State>
                            : years.map((y) => (
                                <section key={y} aria-label={String(y)}>
                                    <h2 className="num">{y}</h2>
                                    <ul>{shown.filter((p) => yearOf(p) === y).map((p) => (
                                        <li key={p.slug}>
                                            <h3><Link to={`/blog/${encodeURIComponent(p.slug)}`}>{p.title}</Link></h3>
                                            {p.excerpt && <p>{p.excerpt}</p>}
                                            <small className="num"><time dateTime={p.published_at}>{say(p.published_at)}</time>{p.reading_time_minutes ? <span>{p.reading_time_minutes} min</span> : null}</small>
                                        </li>
                                    ))}</ul>
                                </section>
                            ))}
            </div>
        </Page>
    )
}

// links to our own pages stay in this tab, tables scroll by themselves
const PARTS = {
    a: ({ href = '', children }) => (/^\/(?!\/)/.test(href) ? <Link to={href}>{children}</Link> : <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>),
    h1: ({ children }) => <h2>{children}</h2>,
    // ```mermaid blocks are drawn
    pre: ({ node, children }) => {
        const code = node?.children?.[0]
        return code?.properties?.className?.includes('language-mermaid') ? <Suspense fallback={<Sk h={120} />}><Diagram code={(code.children?.[0]?.value || '').trim()} /></Suspense> : <pre>{children}</pre>
    },
    table: ({ children }) => <div className="bp-table" tabIndex={0} role="region" aria-label="Table"><table>{children}</table></div>,
}

export function BlogPost() {
    const { slug } = useParams()
    const { data, error, refetch } = useQuery({
        queryKey: ['blog-post', slug], staleTime: 5 * 60_000,
        queryFn: () => apiFetch('/api/blog/' + encodeURIComponent(slug)),
        retry: (n, e) => (e && e.status === 404 ? false : n < 1),
    })
    const post = data?.post
    const gone = error?.status === 404
    return (
        <Page name="post" title={post?.title || (gone ? 'Post not found' : 'Blog')}>
            <article className="bp">
                <Link className="bp-back" to="/blog">All posts</Link>
                {post ? (
                    <>
                        <h1>{post.title}</h1>
                        <p className="bp-meta num"><time dateTime={post.published_at}>{say(post.published_at, { month: 'long', year: 'numeric' })}</time>{post.reading_time_minutes ? <span>{post.reading_time_minutes} min read</span> : null}</p>
                        <div className="bp-text"><ReactMarkdown remarkPlugins={[remarkGfm]} components={PARTS}>{post.content || ''}</ReactMarkdown></div>
                    </>
                ) : gone ? <State title="Post not found">This article does not exist or is not published.</State>
                    : error ? <State error={error} onRetry={refetch} />
                        : <div role="status" aria-label="Loading"><Sk w="80%" h={22} />{[96, 88, 93, 60, 90, 84, 40].map((w, i) => <Sk key={i} w={`${w}%`} style={{ marginTop: 16 }} />)}</div>}
            </article>
        </Page>
    )
}
