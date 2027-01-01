// Cart and saved jobs for the Jobs page. Both show at once and are put right by the server's answer.
// A visitor who is not signed in goes to sign in; the job they pressed is added or saved when they are back.
import { useCallback, useEffect, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../../contexts/AuthContext'
import { authPathFor } from '../../../lib/returnTo'
import { useAddToCart, useCart, useRemoveFromCart } from '../../../lib/useCart'
import { useSaveJob, useSavedJobs } from '../../../lib/useJobs'
import { openCart } from '../../cart'
import { toast } from '../../kit'

const LATER = 'vbn.jobs.later'
const session = { get: () => { try { return JSON.parse(window.sessionStorage.getItem(LATER)) } catch { return null } }, set: (v) => { try { v ? window.sessionStorage.setItem(LATER, JSON.stringify(v)) : window.sessionStorage.removeItem(LATER) } catch { /* blocked */ } } }
const item = ({ key, title, company, location, country, source }) => ({ key, title, company, location, country, source, ready: true, reason: null, message: null })

export function useCartActions() {
    const { user } = useAuth()
    const client = useQueryClient()
    const navigate = useNavigate()
    const here = useLocation()
    const cart = useCart(!!user)
    const savedList = useSavedJobs(!!user)
    const { mutate: add } = useAddToCart()
    const { mutate: remove } = useRemoveFromCart()
    const { mutate: save } = useSaveJob()
    const inCart = useMemo(() => new Set(cart.data?.items.map((i) => i.key)), [cart.data])
    const saved = useMemo(() => new Set(savedList.data?.jobs.map((j) => j.key)), [savedList.data])

    const edit = useCallback((queryKey, change) => { client.cancelQueries({ queryKey }); client.setQueryData(queryKey, (d) => d && change(d)) }, [client])
    const addJob = useCallback((job) => {
        edit(['cart', 'items'], (d) => (d.items.some((i) => i.key === job.key) ? d : { ...d, items: [...d.items, item(job)], count: d.count + 1 }))
        add(job.key)
    }, [edit, add])
    const saveJob = useCallback((job, on) => {
        edit(['jobs', 'saved'], (d) => ({ ...d, jobs: on ? [{ ...item(job), saved_at: new Date().toISOString(), closed_at: null }, ...d.jobs] : d.jobs.filter((j) => j.key !== job.key) }))
        save({ key: job.key, save: on })
    }, [edit, save])
    const signIn = useCallback((what, job) => { session.set({ what, job: item(job) }); navigate(authPathFor(here)) }, [navigate, here])

    const toggleCart = useCallback((job) => {
        if (!user) return signIn('cart', job)
        if (inCart.has(job.key)) {
            edit(['cart', 'items'], (d) => ({ ...d, items: d.items.filter((i) => i.key !== job.key), count: d.count - 1 }))
            remove(job.key)
            return toast('Taken out of the cart', { action: { label: 'Undo', onClick: () => addJob(job) } })
        }
        if (cart.data && cart.data.count >= cart.data.max) return toast(`The cart is full at ${cart.data.max} jobs`, { action: { label: 'Open cart', onClick: openCart } })
        addJob(job)
    }, [user, signIn, inCart, edit, remove, addJob, cart.data])
    const toggleSave = useCallback((job) => (user ? saveJob(job, !saved.has(job.key)) : signIn('save', job)), [user, saveJob, saved, signIn])

    const cartReady = !!cart.data
    useEffect(() => {
        const later = user && session.get()
        if (!later?.job || (later.what === 'cart' && !cartReady)) return
        session.set(null)
        later.what === 'cart' ? addJob(later.job) : saveJob(later.job, true)
    }, [user, cartReady, addJob, saveJob])

    // 404 = switched off on the server
    return { user, cart: cart.data, cartOn: cart.error?.status !== 404, inCart, toggleCart, savedList, saved, toggleSave }
}
