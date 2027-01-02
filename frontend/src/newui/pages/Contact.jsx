// /contact: the address first, with a copy button, then what to write for which question.
import { Link } from 'react-router-dom'
import { BIZ, VLOOMBOX_BLURB } from '../../lib/brand'
import { Page, toast } from '../kit'
import './Contact.css'

const mail = (subject) => `mailto:${BIZ.email}?subject=${encodeURIComponent(subject)}`

export default function Contact() {
    const copy = async () => {
        try { await navigator.clipboard.writeText(BIZ.email); toast('Address copied') } catch { toast(`Copying is blocked here. The address is ${BIZ.email}`) }
    }
    return (
        <Page name="contact" title="Contact & About">
            <div className="cn">
                <h1>Contact</h1>
                <div className="cn-mail">
                    <a href={`mailto:${BIZ.email}`}>{BIZ.email}</a>
                    <button type="button" className="nui-btn is-line" onClick={copy}>Copy</button>
                </div>
                <p>The fastest way to reach us is email. We usually reply within 2 business days.</p>
                <dl>
                    <div><dt>Support and general enquiries</dt><dd><a href={mail('Support')}>Write to support</a>. You can also send a feature request or bug report from the Feedback section of your profile once signed in.</dd></div>
                    <div><dt>Billing questions</dt><dd><a href={mail('Billing')}>Write about billing</a>. Include your registered email and the Razorpay payment ID.</dd></div>
                    <div><dt>Privacy and data requests</dt><dd><a href={mail('Privacy request')}>Write about your data</a>.</dd></div>
                    <div><dt>Registered address</dt><dd>{BIZ.legalName}, {BIZ.address}</dd></div>
                    <div><dt>Website</dt><dd><a href={BIZ.site}>{BIZ.site}</a></dd></div>
                    <div><dt>Policies</dt><dd className="cn-links"><Link to="/terms">Terms & Conditions</Link><Link to="/privacy">Privacy Policy</Link><Link to="/refunds">Refund & Cancellation Policy</Link><Link to="/pricing">Pricing</Link></dd></div>
                    <div><dt>About Vloombox</dt><dd>{VLOOMBOX_BLURB} {BIZ.name} is an independent project. Learn more on the <Link to="/about">About</Link> page.</dd></div>
                </dl>
            </div>
        </Page>
    )
}
