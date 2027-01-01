import { useSaveProfile, useSaveAnswers } from '../../../lib/useAutoApply'
import { fieldErrors, useSaveFieldQuestions, useSaveStep } from '../../../lib/allRoles'

const QUIET = { meta: { inlineError: true } }

/** Sends what buildSave() made. Roles and places go to the first questions before the preferences, so the last write is exactly what was picked. */
export function useSaver() {
    const profile = useSaveProfile(QUIET), answers = useSaveAnswers({ ...QUIET, part: true }), step = useSaveStep(), field = useSaveFieldQuestions()
    return async (s) => {
        for (const body of s.onboarding || []) await step.mutateAsync(body)
        const body = { ...(s.profile ? { profile: s.profile } : {}), ...(s.prefs ? { prefs: s.prefs } : {}), ...(s.email !== undefined ? { contact_email: s.email } : {}) }
        if (Object.keys(body).length) await profile.mutateAsync(body)
        if (s.answers) await answers.mutateAsync(s.answers)
        if (s.field) await field.mutateAsync(s.field)
    }
}

/** The server's field errors under the keys the forms use. */
export function serverErrors(err) {
    const out = {}
    for (const [k, v] of Object.entries(fieldErrors(err))) out[k.replace(/^(profile|prefs)\./, '').replace(/^(roles)$/, 'titles').replace(/^(cities)$/, 'locations')] = v
    return out
}
