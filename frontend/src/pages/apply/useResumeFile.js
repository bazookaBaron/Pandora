import { useState } from 'react'
import { PROFILE_KEYS } from '../../../lib/autoapply/setupOptions.js'
import { errorText } from '../../lib/errorText'
import { useAutoApplyMe, useSaveAnswers, useSaveProfile, useUploadResume } from '../../lib/useAutoApply'
import { completedDegree, HIGHEST_BY_LEVEL, LEVEL } from './resumeFacts'

const INLINE = { meta: { inlineError: true, success: null } }
const MAX = 5 * 1024 * 1024

/** Upload a resume and save what was read from it to the Auto Apply profile. */
export function useResumeFile() {
    const me = useAutoApplyMe()
    const upload = useUploadResume(INLINE)
    const saveProfile = useSaveProfile(INLINE)
    const saveAnswers = useSaveAnswers(INLINE)
    const [error, setError] = useState(null)
    async function pick(file) {
        setError(null)
        if (!file) return
        if (!/\.(pdf|docx)$/i.test(file.name)) { setError('Upload a PDF or DOCX file.'); return }
        if (file.size > MAX) { setError('That file is over 5 MB.'); return }
        if (!file.size) { setError('That file is empty.'); return }
        try {
            const d = await upload.mutateAsync(file)
            const parsed = d?.parsed || {}
            const known = Object.fromEntries(Object.entries(parsed).filter(([k]) => PROFILE_KEYS.has(k)))
            const ed = completedDegree(parsed.education)
            // what was read is a convenience: when some of it is not accepted the file is still saved and setup asks
            if (Object.keys(known).length) await saveProfile.mutateAsync({ profile: known }).catch(() => null)
            if (ed && ed.degree && ed.school && ed.end_year) {
                await saveAnswers.mutateAsync({
                    'facts.highest_degree': HIGHEST_BY_LEVEL[LEVEL(ed.degree)], 'fields.degree': ed.degree, 'fields.school': ed.school,
                    'facts.graduation_year': String(ed.end_year), ...(ed.field ? { 'facts.education_branch': ed.field } : {}),
                }).catch(() => null)
            }
        } catch (e) { setError(errorText(e)) }
    }
    return { pick, error, busy: upload.isPending || saveProfile.isPending, onFile: !!me.data?.resume_path }
}
