// The cart button and sheet belong to the frame, so the cart opens from every page: openCart().
import { useSyncExternalStore } from 'react'

let open = false
const subs = new Set()
const set = (v) => { if (open !== v) { open = v; subs.forEach((f) => f()) } }
export const openCart = () => set(true)
export const closeCart = () => set(false)
export const useCartOpen = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => open)
