// The end of every page: what there is, who runs it, the rules. Also under the older /autoapply pages (App.jsx).
import { Link } from 'react-router-dom'
import { BIZ, SOCIAL } from '../lib/brand'
import { MARKET_ENABLED } from '../lib/marketFlag'

const LINKS = [
    ['Product', [['Jobs', '/jobs'], ...(MARKET_ENABLED ? [['Market', '/market']] : []), ['Contacts', '/contacts'], ['Auto Apply', '/autoapply'], ['Resume check', '/optimizer'], ['Pricing', '/pricing']]],
    ['Vloombox', [['About', '/about'], ['Blog', '/blog'], ['Questions', '/faq'], ['Contact', '/contact']]],
    ['Policies', [['Privacy', '/legal/privacy'], ['Terms', '/legal/terms'], ['Refunds', '/refunds']]],
]

export default function Foot() {
    return (
        <footer className="nui-foot">
            {LINKS.map(([name, links]) => (
                <nav key={name} aria-label={name}>{links.map(([t, to]) => <Link key={to} to={to}>{t}</Link>)}</nav>
            ))}
            <p>
                <span>© {new Date().getFullYear()} Vloombox. All rights reserved.</span>
                <a href={`mailto:${BIZ.email}`}>{BIZ.email}</a>
                <a href={SOCIAL.youtube} target="_blank" rel="noopener noreferrer">YouTube</a>
                <a href={SOCIAL.instagram} target="_blank" rel="noopener noreferrer">Instagram</a>
            </p>
        </footer>
    )
}
