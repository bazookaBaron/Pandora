// Terms, privacy and refunds, each with its contents beside it. The wording is legal text: change it only on purpose, and change BIZ.effective with it.
import { Children, isValidElement, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BIZ } from '../../lib/brand'
import { Page } from '../kit'
import './Legal.css'

const plain = (node) => Children.toArray(node).map((n) => (typeof n === 'string' || typeof n === 'number' ? n : isValidElement(n) ? plain(n.props.children) : '')).join('')
const idOf = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

const H = ({ children }) => <h2 id={idOf(plain(children))}>{children}</h2>
const P = ({ children }) => <p>{children}</p>
const UL = ({ children }) => <ul>{children}</ul>

const OTHER = [['/terms', 'Terms & Conditions'], ['/privacy', 'Privacy Policy'], ['/refunds', 'Refund & Cancellation Policy']]

function Doc({ title, subtitle, updated = false, children }) {
    const parts = Children.toArray(children).filter((c) => isValidElement(c) && c.type === H).map((c) => plain(c.props.children))
    const [at, setAt] = useState('')
    useEffect(() => {
        // the part being read: the last heading above a third of the window
        const mark = () => {
            const above = [...document.querySelectorAll('.p-legal article h2')].filter((h) => h.getBoundingClientRect().top < window.innerHeight / 3)
            setAt(above.at(-1)?.id || '')
        }
        mark()
        window.addEventListener('scroll', mark, { passive: true })
        return () => window.removeEventListener('scroll', mark)
    }, [title])
    const list = <ol>{parts.map((t) => <li key={t}><a href={`#${idOf(t)}`} aria-current={at === idOf(t) ? 'true' : undefined}>{t}</a></li>)}</ol>
    return (
        <Page name="legal" title={title}>
            <div className="lw">
                <header><h1>{title}</h1><p>{subtitle || (updated ? `Last updated: ${BIZ.effective}` : null)}</p></header>
                <nav aria-label="On this page" className="lw-side">{list}</nav>
                <details className="lw-toc"><summary>On this page</summary>{list}</details>
                <article>{children}</article>
                <nav aria-label="Other policies" className="lw-other">{OTHER.filter(([, t]) => t !== title || subtitle).map(([to, t]) => <Link key={to} to={to}>{t}</Link>)}</nav>
            </div>
        </Page>
    )
}

// ── Terms & Conditions ─────────────────────────────────────────────
export function TermsPage() {
    return (
        <Doc title="Terms & Conditions" updated>
            <P>These Terms govern your use of {BIZ.name} ({BIZ.site}), a web application for finding and applying to jobs and for AI-assisted résumé optimisation, operated by {BIZ.legalName} (&ldquo;we&rdquo;, &ldquo;us&rdquo;). By creating an account or making a payment you agree to these Terms.</P>

            <H>1. The service</H>
            <P>{BIZ.name} provides job listings and job market numbers, a résumé optimiser and Auto Apply, which finds matching jobs and submits applications for you. Features available on each plan are described on the <Link to="/pricing">Pricing</Link> page. We may add, change or remove features over time.</P>

            <H>2. Accounts</H>
            <P>You must provide accurate information, keep your credentials secure, and are responsible for activity under your account. You must be at least 16 years old (or the age of digital consent in your country) to use {BIZ.name}. One account per person.</P>

            <H>3. Plans, payments and term</H>
            <UL>
                <li>Paid plans (Pro, Max) are <strong>recurring subscriptions</strong>, billed monthly or yearly. Your plan renews automatically at the end of each billing period and your payment method is charged until you cancel. If a renewal payment fails, you keep access for a 3-day grace period and then return to Free. Accounts that bought a fixed term before subscriptions began keep that term, which then ends without renewing.</li>
                <li>Prices are shown in Indian Rupees (INR) or US dollars (USD) depending on your region and are processed by our payment partner, Razorpay. Applicable taxes, if any, are included or added at checkout.</li>
                <li>If we change the price of a plan, existing subscribers keep the price of their current subscription until it is cancelled or changed to another plan.</li>
                <li><strong>Auto Apply</strong> is paid from a prepaid wallet, not by subscription. The price is ₹30 per application, GST included, for applications from now on. The amount is held when we start an application and charged only when it is submitted. Applications you already started keep the price they started with.</li>
                <li>Access to a paid plan begins immediately after a successful payment is verified.</li>
                <li>Refunds and cancellations are covered by our <Link to="/refunds">Refund & Cancellation Policy</Link>.</li>
            </UL>

            <H>4. Acceptable use</H>
            <P>You agree not to: resell or share paid access; scrape, bulk-download or redistribute our content; attempt to bypass usage limits, authentication or payment; probe or disrupt our infrastructure; upload unlawful, infringing or malicious content; or use the service to harass others. We may suspend or terminate accounts that violate these Terms.</P>

            <H>5. User content</H>
            <P>You retain ownership of files you upload (e.g. résumés) and text you submit. You grant us a limited licence to process that content solely to provide the service (for example, sending résumé text to an AI model to generate a tailored version). See our <Link to="/privacy">Privacy Policy</Link> for details.</P>

            <H>6. AI-generated output</H>
            <P>Résumé suggestions, scores and explanations are generated by automated models and may contain errors or omissions. They are provided for your review and editing — you are responsible for the final content you submit to employers. We do not guarantee interviews, offers or any specific outcome.</P>

            <H>7. Third-party content</H>
            <P>Job listings and company information are aggregated from public sources and may be out of date or inaccurate. Always confirm details on the employer&rsquo;s official page before applying.</P>

            <H>8. Availability and changes</H>
            <P>We aim for high availability but do not guarantee uninterrupted service. We may modify or discontinue features, and we may update these Terms; material changes will be posted on this page with a new &ldquo;last updated&rdquo; date.</P>

            <H>9. Disclaimers and liability</H>
            <P>The service is provided &ldquo;as is&rdquo; without warranties of any kind. To the maximum extent permitted by law, our total liability for any claim relating to the service is limited to the amount you paid us in the 3 months before the claim.</P>

            <H>10. Governing law</H>
            <P>These Terms are governed by the laws of {BIZ.jurisdiction}, and any disputes are subject to the exclusive jurisdiction of the courts located there.</P>

            <H>11. Contact</H>
            <P>Questions about these Terms: <a href={`mailto:${BIZ.email}`}>{BIZ.email}</a>. See also our <Link to="/contact">Contact / About</Link> page.</P>
        </Doc>
    )
}

// ── Privacy Policy ─────────────────────────────────────────────────
export function PrivacyPage() {
    return (
        <Doc title="Privacy Policy" updated>
            <P>This policy explains what personal data {BIZ.name} collects, why, and your choices. It applies to {BIZ.site} and is operated by {BIZ.legalName}.</P>

            <H>1. Data we collect</H>
            <UL>
                <li><strong>Account data:</strong> email address, name (if provided), and — for Google sign-in — your Google profile name and picture.</li>
                <li><strong>Profile data you add:</strong> current company, position, years of experience, profile photo.</li>
                <li><strong>Content you submit:</strong> résumé PDFs, résumé text, job descriptions, answers for job applications, and feedback messages.</li>
                <li><strong>Payment data:</strong> processed entirely by Razorpay. We receive a payment/order identifier and status; we do <strong>not</strong> receive or store your card, UPI or bank details.</li>
                <li><strong>Usage & device data:</strong> pages visited, feature usage and basic device/browser info, via product analytics (PostHog).</li>
            </UL>

            <H>2. How we use it</H>
            <UL>
                <li>To provide and operate the service and your account.</li>
                <li>To process payments and grant plan access (via Razorpay).</li>
                <li>To generate résumé suggestions and scores — your résumé text and the job description are sent to a third-party AI provider (Google Gemini) for this purpose only.</li>
                <li>To send transactional email (e.g. account emails, application updates, feedback replies) via Resend.</li>
                <li>To understand usage and improve the product.</li>
                <li>To prevent abuse and enforce our Terms.</li>
            </UL>

            <H>3. Sub-processors</H>
            <P>We rely on: Supabase (database, authentication, file storage), Razorpay (payments), Google Gemini (AI résumé processing), Resend (transactional email), PostHog (analytics), and our hosting provider. Each processes data only to perform its function.</P>

            <H>4. Retention</H>
            <P>Account and profile data are kept while your account is active. Uploaded résumé files are stored to provide the feature and can be deleted on request. Aggregated, non-identifying analytics may be retained longer. We delete or anonymise personal data within a reasonable period after you delete your account.</P>

            <H>5. Your rights</H>
            <P>You can access, correct or delete your personal data, and request a copy or export, by emailing <a href={`mailto:${BIZ.email}`}>{BIZ.email}</a>. You can edit most profile fields in-app.</P>

            <H>6. Cookies & local storage</H>
            <P>We use strictly-necessary storage for authentication and preferences (e.g. your light/dark theme), and analytics cookies from PostHog. We do not run third-party advertising trackers.</P>

            <H>7. Security</H>
            <P>Data is transmitted over HTTPS. Access to production data is restricted. The résumé storage bucket is private and served only through short-lived signed links. No method of transmission or storage is 100% secure.</P>

            <H>8. Children</H>
            <P>{BIZ.name} is not directed to children under 16 and we do not knowingly collect their data.</P>

            <H>9. Changes</H>
            <P>We will post any changes on this page and update the date above.</P>

            <H>10. Contact</H>
            <P>Privacy questions or requests: <a href={`mailto:${BIZ.email}`}>{BIZ.email}</a>.</P>
        </Doc>
    )
}

// ── Refund & Cancellation Policy ──────────────────────────────────
export function RefundsPage() {
    return (
        <Doc title="Refund & Cancellation Policy" updated>
            <P>This policy applies to paid {BIZ.name} plans (Pro and Max) purchased through Razorpay.</P>

            <H>1. How billing works</H>
            <P>Paid plans are <strong>recurring subscriptions</strong> billed monthly or yearly through Razorpay. They renew automatically at the end of each period until you cancel. Accounts that bought a fixed term before subscriptions began keep that term, which ends without renewing.</P>

            <H>2. Cancellation</H>
            <P>You can cancel anytime from the Plans page. Cancelling stops future renewals; you keep access to your paid features until the end of the period you already paid for, then the account returns to the Free plan. Cancel before the renewal date to avoid being charged for the next period.</P>

            <H>3. Refunds</H>
            <P>Plan access is a digital service delivered immediately on payment, so <strong>all sales are final and fees are non-refundable</strong>, except where required by law or in the following cases:</P>
            <UL>
                <li><strong>Duplicate or incorrect charge</strong> — you were billed more than once for the same plan and term, or charged an amount other than the price shown at checkout.</li>
                <li><strong>Payment taken but plan not activated</strong> — the payment succeeded but your plan was not granted due to a fault on our side that we are unable to fix.</li>
            </UL>
            <P><strong>Auto Apply wallet:</strong> you pay ₹30 per application, only when we submit it. If an application is not submitted, the held amount goes back to your wallet.</P>
            <P>In those cases we correct the charge. We do not otherwise refund for change of mind, non-use of the service, or dissatisfaction with AI-generated output, which is variable by nature and provided for your review.</P>

            <H>4. Reporting a billing problem</H>
            <P>Email <a href={`mailto:${BIZ.email}`}>{BIZ.email}</a> from your account email with your registered email and the Razorpay payment ID. We aim to respond within 3 business days. Approved corrections are issued to the original payment method via Razorpay and typically settle within 5–7 business days, depending on your bank or card issuer.</P>

            <H>5. Contact</H>
            <P>{BIZ.legalName} · <a href={`mailto:${BIZ.email}`}>{BIZ.email}</a></P>
        </Doc>
    )
}

// ── /legal/privacy — short summary; full policy lives at /privacy ─
export function PrivacyShortPage() {
    return (
        <Doc title="Privacy Policy" subtitle="The short version">
            <H>What we collect</H>
            <p>
                Your email and name; any profile details you add (current company, role, years of
                experience, photo); the content you submit (résumés and résumé
                text, job descriptions, answers for job applications, feedback); a payment
                reference and status from Razorpay — never your card, UPI or bank details; and basic
                usage analytics.
            </p>

            <H>How we use it</H>
            <p>
                To run your account and the service, process payments, and generate résumé suggestions —
                your résumé text and the job description are sent to Google Gemini for that purpose only.
                We also send transactional email (Resend), understand usage to improve the product
                (PostHog), and prevent abuse. We don&rsquo;t sell your data or run advertising trackers.
            </p>

            <H>Résumé & PII handling</H>
            <p>
                Résumé files are stored in a private bucket and served only through short-lived signed
                links. The résumé you save for Auto Apply is sent to the employers we apply to for you.
            </p>

            <H>Sub-processors</H>
            <p>
                Supabase (database, auth, file storage), Razorpay (payments), Google Gemini (AI résumé
                processing), Resend (email), PostHog (analytics), and our hosting provider. Each
                processes data only to perform its function.
            </p>

            <H>Your rights</H>
            <p>
                Access, correct, export or delete your data by emailing{' '}
                <a href={`mailto:${BIZ.email}`}>{BIZ.email}</a>. Most
                profile fields are editable in-app.
            </p>

            <p>
                <Link to="/privacy">Read the full Privacy Policy</Link>
            </p>
        </Doc>
    )
}

// ── /legal/terms — short summary; full terms live at /terms ──────
export function TermsShortPage() {
    return (
        <Doc title="Terms of Service" subtitle="The short version">
            <H>Acceptable use</H>
            <p>
                One account per person. Don&rsquo;t resell or share paid access, scrape or bulk-download
                content, or try to bypass usage limits, authentication or payment. Don&rsquo;t upload
                unlawful, infringing or malicious content, and don&rsquo;t probe or disrupt our
                infrastructure.
            </p>

            <H>Plans</H>
            <p>
                Pro and Max are subscriptions, billed monthly or yearly and renewed automatically
                until you cancel. Cancel anytime from the Plans page and you keep access until the end
                of the period you paid for, then the account returns to Free. Prices are in INR or USD
                depending on your region and are processed by Razorpay.
            </p>

            <H>Jobs disclaimer</H>
            <p>
                Vloombox does not guarantee that an application leads to an interview or offer. Job listings are aggregated from public
                sources and may be outdated; always confirm details on the employer&rsquo;s official page.
            </p>

            <H>AI output</H>
            <p>
                Résumé suggestions, scores and explanations are generated by automated models and may
                contain errors. They are for your review — you are responsible for the final content you
                send to employers.
            </p>

            <H>Termination & liability</H>
            <p>
                We may suspend or terminate accounts that break these terms. The service is provided
                &ldquo;as is&rdquo; without warranties, and our liability is limited to the amount you
                paid us in the 3 months before a claim.
            </p>

            <p>
                <Link to="/terms">Read the full Terms & Conditions</Link>
            </p>
        </Doc>
    )
}
