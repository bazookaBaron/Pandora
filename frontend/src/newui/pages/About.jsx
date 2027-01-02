// /about: what it is, what you can do here (each line opens that page), who runs it.
import { Link } from 'react-router-dom'
import { applicationPricePaise } from '../../../config/tiers.js'
import { BIZ, VLOOMBOX_ABOUT, VLOOMBOX_BLURB } from '../../lib/brand'
import { AUTOAPPLY_ENABLED, MARKET_ENABLED } from '../../lib/sections'
import { Icon, Page } from '../kit'
import { rupees } from './jobs/format'
import './About.css'

const PARTS = [
    ['jobs', 'Job search', '/jobs', 'Open jobs from company career sites in India, the US and Europe, in every profession.'],
    MARKET_ENABLED && ['market', 'Job market', '/market', 'Open jobs, pay, skills and cities by job title.'],
    ['contacts', 'Hiring contacts', '/contacts', 'Recruiters and HR teams by company.'],
    AUTOAPPLY_ENABLED && ['auto', 'Auto Apply', '/autoapply', `We fill in the forms and submit them. ${rupees(applicationPricePaise())} per submitted application.`],
    ['file', 'Resume check', '/optimizer', 'Your resume against one job ad: a score, what is missing, and a version written for that job.'],
].filter(Boolean)

export default function About() {
    return (
        <Page name="about" title="About Us">
            <div className="ab">
                <h1>About Vloombox</h1>
                <div className="ab-text">
                    <p className="ab-lead">{VLOOMBOX_BLURB}</p>
                    {VLOOMBOX_ABOUT.map((t) => <p key={t}>{t}</p>)}
                    <h2>Who runs it</h2>
                    <p>Vloombox is a small, independent project, built and actively maintained. Bugs, questions and feature requests are welcome at <a href={`mailto:${BIZ.email}`}>{BIZ.email}</a>, or from the Feedback section of your profile once you’re signed in.</p>
                </div>
                <nav aria-labelledby="ab-in">
                    <h2 id="ab-in">What is inside</h2>
                    <ul>{PARTS.map(([icon, name, to, text]) => <li key={to}><Link to={to}><Icon name={icon} /><span><b>{name}</b>{text}</span></Link></li>)}</ul>
                </nav>
            </div>
        </Page>
    )
}
