// /faq: every answer open, the question beside it. The words are in lib/faq.js, shared with the structured data.
import { Link } from 'react-router-dom'
import { FAQ_GROUPS } from '../../../lib/faq.js'
import { BIZ } from '../../lib/brand'
import { Page } from '../kit'
import './Faq.css'

/** An email address in an answer can be clicked. */
const withMail = (text) => { const [a, ...rest] = text.split(BIZ.email); return rest.length ? <>{a}<a href={`mailto:${BIZ.email}`}>{BIZ.email}</a>{rest.join(BIZ.email)}</> : text }

export default function Faq() {
    return (
        <Page name="faq" title="FAQ">
            <div className="fq">
                <h1>Questions</h1>
                {FAQ_GROUPS.map((g) => (
                    <section key={g.title} aria-label={g.title}>
                        <h2>{g.title}</h2>
                        <dl>{g.items.map(({ q, a }) => <div key={q}><dt>{q}</dt><dd>{withMail(a)}</dd></div>)}</dl>
                    </section>
                ))}
                <p>More about what a plan contains is on <Link to="/pricing">Pricing</Link>. Something else? <Link to="/contact">Write to us</Link>.</p>
            </div>
        </Page>
    )
}
