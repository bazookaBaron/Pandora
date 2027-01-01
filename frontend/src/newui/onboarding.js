// What the first questions (/welcome) need around their own screens.
import { useCallback, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useOnboarding, useSkipOnboarding } from '../lib/allRoles'
import { forgetReturnTo, peekReturnTo } from '../lib/returnTo'
import { markShown } from './welcome'

/**
 * const { state, leave, skip, skipping } = useWelcome()
 * state: GET /api/onboarding (row = the answers so far; undefined while loading). leave(): to the page wanted before signing in, else /jobs.
 * skip(): remembers it in the account, then leaves. Save a step with useSaveStep(), finish with useCompleteOnboarding() (lib/allRoles.js), then leave().
 */
export function useWelcome() {
    const { user } = useAuth()
    const navigate = useNavigate()
    const q = useOnboarding()
    const { mutate, isPending } = useSkipOnboarding()
    const uid = user?.id
    useEffect(() => { if (uid) markShown(uid) }, [uid])
    const leave = useCallback(() => {
        const to = peekReturnTo()
        forgetReturnTo()
        navigate(to && !to.startsWith('/welcome') ? to : '/jobs', { replace: true })
    }, [navigate])
    // not saved (offline)? They still go on: it was shown once, which is enough in this browser
    const skip = useCallback(() => (q.data?.enabled ? mutate(undefined, { onSettled: leave }) : leave()), [q.data, mutate, leave])
    return { state: q.data, error: q.error, retry: q.refetch, leave, skip, skipping: isPending }
}
