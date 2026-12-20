import { useEffect, useRef, useState } from 'react'
import { FileText, Save, Send, Upload, UserX, X } from 'lucide-react'
import { ApiError, isUsageLimit } from '../../lib/apiClient'
import { LockedPanel } from '../../components/shared/PaywallGate'
import { ErrorState, LimitReached } from '../../components/shared/states'
import CompanyAutocomplete from '../../components/shared/CompanyAutocomplete'
import { Button } from '../../components/ui'
import { EVENTS, track } from '../../lib/analytics'
import { track as trackUi, TRACK } from '../../lib/track'
import { useMyReferrals, usePostReferral, useReferralCompanies } from '../../lib/useReferrals'
import { QuotaPill } from './Chips'
import { getSection } from '../../lib/sections'

const TONE = getSection('referrals').tone

// ── Tab: Ask for a referral ───────────────────────────────────────
// One short form. The Send button sits in a sticky bar above the bottom nav.
export default function PostTab({ limits, onPosted }) {
    const monthlyLimit = limits?.referral_requests_per_month
    const mine = useMyReferrals()
    const post = usePostReferral()
    const fileRef = useRef(null)

    const [company, setCompany] = useState('')
    const [jobId, setJobId] = useState('')
    const [jobTitle, setJobTitle] = useState('')
    const [resumeFile, setResumeFile] = useState(null)
    const [formErr, setFormErr] = useState(null)
    const [limitErr, setLimitErr] = useState(null)
    const [openExists, setOpenExists] = useState(false)
    const [savedNoRef, setSavedNoRef] = useState(null)
    // 409 no_referrers from the server (covers a stale client-side count)
    const [serverNoRef, setServerNoRef] = useState(null)

    // Referrer count for exactly what is typed / picked (free text included).
    const [debouncedCompany, setDebouncedCompany] = useState('')
    useEffect(() => {
        const t = setTimeout(() => setDebouncedCompany(company.trim()), 250)
        return () => clearTimeout(t)
    }, [company])
    const refQ = useReferralCompanies(debouncedCompany, { enabled: debouncedCompany.length > 0 })
    const settled = debouncedCompany === company.trim() && refQ.data && !refQ.isPlaceholderData
        && (refQ.data.query || '').toLowerCase() === debouncedCompany.toLowerCase()
    const exactReferrers = settled && refQ.data.exact ? refQ.data.exact.referrers : null
    const noReferrers = !!company.trim() && (exactReferrers === 0
        || (serverNoRef && serverNoRef.toLowerCase() === company.trim().toLowerCase()))

    if (monthlyLimit === 0) {
        return (
            <LockedPanel
                feature="referral_request"
                title="Referral requests need Pro"
                subtitle="Upgrade to ask employees to refer you."
            />
        )
    }

    const clearFile = () => {
        setResumeFile(null)
        if (fileRef.current) fileRef.current.value = ''
    }

    const submit = async (e, { saveAnyway = false } = {}) => {
        e?.preventDefault?.()
        trackUi(TRACK.CTA_CLICK, { id: saveAnyway ? 'referral_save_anyway' : 'referral_send', section: 'referrals' })
        setFormErr(null)
        setLimitErr(null)
        setOpenExists(false)
        setSavedNoRef(null)

        if (!company.trim()) { setFormErr({ message: 'Enter the company.' }); return }
        if (noReferrers && !saveAnyway) return // Send is disabled; the notice offers "Save request anyway"
        if (!resumeFile) { setFormErr({ message: 'Attach your resume PDF.' }); return }

        const fd = new FormData()
        fd.append('target_company', company.trim())
        if (saveAnyway) fd.append('save_anyway', '1')
        if (jobId.trim()) fd.append('job_id', jobId.trim())
        if (jobTitle.trim()) fd.append('job_title', jobTitle.trim())
        fd.append('resume', resumeFile)

        try {
            const res = await post.mutateAsync(fd)
            if (res?.no_referrers) setSavedNoRef(company.trim())
            // No PII — only the company string and whether a job id was attached.
            track(EVENTS.REFERRAL_REQUEST_POSTED, {
                target_company: company.trim(),
                has_job_id: !!jobId.trim(),
            })
            setCompany('')
            setJobId('')
            setJobTitle('')
            clearFile()
            onPosted()
        } catch (err) {
            if (isUsageLimit(err)) {
                setLimitErr({ used: err.used, limit: err.limit, resetsAt: err.resetsAt })
            } else if (err instanceof ApiError && err.code === 'open_request_exists') {
                setOpenExists(true)
            } else if (err instanceof ApiError && err.code === 'no_referrers') {
                setServerNoRef(company.trim())
            } else {
                setFormErr(err)
            }
        }
    }

    const usage = mine.data?.usage

    return (
        <form onSubmit={submit} className="rf-form" noValidate>
            {usage && (
                <div className="rf-quota">
                    <span>This month</span>
                    <QuotaPill usage={usage} />
                </div>
            )}

            <div className="sys-field">
                <label className="sys-field-label" htmlFor="ref-company">Company</label>
                <CompanyAutocomplete id="ref-company" value={company} onChange={setCompany} referrals
                    placeholder="Search any company, e.g. Google" />
                {company.trim() && exactReferrers > 0 && (
                    <p className="rf-refcount">{exactReferrers === 1 ? '1 person' : `${exactReferrers} people`} on Vloombox can refer you here.</p>
                )}
            </div>

            {noReferrers && (
                <div className="sys-note is-warn has-icon rf-noref" role="status">
                    <UserX size={16} aria-hidden="true" />
                    <div>
                        <p><strong>No one from {company.trim()} on Vloombox can refer yet.</strong></p>
                        <p>You can save the request: it stays open for people from {company.trim()} who join later, and it does not use your monthly quota.</p>
                        <Button icon={Save} onClick={(e) => submit(e, { saveAnyway: true })} busy={post.isPending} busyLabel="Saving…">
                            Save request anyway
                        </Button>
                    </div>
                </div>
            )}

            <div className="sys-field">
                <label className="sys-field-label" htmlFor="ref-job-title">Role <span className="rf-optional">(optional)</span></label>
                <input
                    id="ref-job-title"
                    className="input-field"
                    placeholder="e.g. Backend Engineer"
                    autoComplete="off"
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                />
            </div>

            <div className="sys-field">
                <label className="sys-field-label" htmlFor="ref-job-id">Job ID <span className="rf-optional">(optional)</span></label>
                <input
                    id="ref-job-id"
                    className="input-field"
                    placeholder="e.g. R-123456"
                    autoComplete="off"
                    value={jobId}
                    onChange={(e) => setJobId(e.target.value)}
                />
            </div>

            <div className="sys-field">
                <span className="sys-field-label" id="ref-resume-label">Resume PDF</span>
                {resumeFile ? (
                    <div className="ref-file">
                        <FileText size={16} aria-hidden="true" />
                        <span title={resumeFile.name}>{resumeFile.name}</span>
                        <Button variant="ghost" iconOnly icon={X} aria-label="Remove resume" onClick={clearFile} />
                    </div>
                ) : (
                    <button type="button" className="ref-drop" aria-labelledby="ref-resume-label ref-resume-hint"
                        onClick={() => fileRef.current?.click()}>
                        <Upload size={20} aria-hidden="true" />
                        <span>Upload your resume</span>
                        <span className="ref-drop-hint" id="ref-resume-hint">PDF only · max 10MB</span>
                    </button>
                )}
                <input
                    ref={fileRef}
                    type="file"
                    accept=".pdf"
                    hidden
                    onChange={(e) => setResumeFile(e.target.files[0] || null)}
                />
            </div>

            {savedNoRef && (
                <p className="sys-note is-ok" role="status">
                    Saved. We will show your request to people from {savedNoRef} when they join. No quota used.
                </p>
            )}

            {openExists && (
                <p className="sys-note is-warn" role="alert">
                    You already have an open request. Cancel it in Mine first.
                </p>
            )}

            {limitErr && (
                <LimitReached
                    feature="referral_request"
                    used={limitErr.used}
                    limit={limitErr.limit}
                    resetsAt={limitErr.resetsAt}
                />
            )}

            {formErr && <ErrorState compact err={formErr} />}

            <div className="rf-sendbar" style={{ '--tone': TONE }}>
                <button type="submit" className="sys-tone-btn is-block" disabled={post.isPending || noReferrers} aria-busy={post.isPending || undefined}>
                    {post.isPending ? <span className="sys-spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
                    <span>{post.isPending ? 'Sending…' : 'Send request'}</span>
                </button>
            </div>
        </form>
    )
}
