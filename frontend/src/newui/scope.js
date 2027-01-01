import { useCallback } from 'react'
import { useOnboarding, useSetExperience } from '../lib/allRoles'
import { useStored } from './kit'

/** The All jobs / Tech switch: const [scope, setScope] = useScope(), 'all' | 'tech'. Kept in this browser, and in the account once the onboarding switch is on. */
export function useScope() {
    const [mine, setMine] = useStored('scope', null)
    const account = useOnboarding().data
    const save = useSetExperience()
    const { mutate } = save
    const synced = !!(account?.enabled && account.row)
    const scope = mine || (synced && account.experience) || 'all'
    const setScope = useCallback((v) => { setMine(v); if (synced) mutate(v) }, [setMine, synced, mutate])
    return [scope, setScope]
}
