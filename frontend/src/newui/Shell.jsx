// The two bars, the small settings menu and the cart. Mounted once in App.jsx when VITE_NEW_UI=1, above every route.
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useTheme } from '../contexts/ThemeContext'
import { authPathFor } from '../lib/returnTo'
import { AUTOAPPLY_ENABLED } from '../lib/sections'
import { useAnswersNeededCount } from '../lib/useAutoApply'
import { useCart } from '../lib/useCart'
import { closeCart, openCart, useCartOpen } from './cart'
import { Icon, Mark, Popover, Seg } from './kit'
import { isBare, isEditor, navFor, sectionOf } from './nav'
import { useScope } from './scope'
import './fonts.css'
import './shell.css'

const CartSheet = lazy(() => import('./pages/jobs/CartSheet'))

export function ThemeSwitch() {
    const { theme, toggleTheme } = useTheme()
    return <Seg label="Theme" value={theme} onChange={toggleTheme} options={[['light', 'Light'], ['dark', 'Dark']]} />
}
export function ScopeSwitch() {
    const [scope, setScope] = useScope()
    return <Seg label="Show" value={scope} onChange={setScope} options={[['all', 'All jobs'], ['tech', 'Tech']]} />
}

function Menu({ anchor, onClose, user, logout, here }) {
    return (
        <Popover anchor={anchor} align="right" label="Settings" onClose={onClose}>
            <div className="nui-menu">
                <div>Theme <ThemeSwitch /></div>
                <div>Show <ScopeSwitch /></div>
                {user ? <button type="button" onClick={() => { onClose(); logout() }}>Sign out</button> : <Link to={authPathFor(here)} onClick={onClose}>Sign in</Link>}
            </div>
        </Popover>
    )
}

export default function Shell() {
    const here = useLocation()
    const { user, logout } = useAuth()
    const [scope] = useScope()
    const [menu, setMenu] = useState(false)
    const gear = useRef(null)
    const cart = useCart(!!user)
    const answers = useAnswersNeededCount({ enabled: AUTOAPPLY_ENABLED && !!user })
    const cartOpen = useCartOpen()
    const bare = isBare(here.pathname)
    const editor = isEditor(here.pathname)

    useLayoutEffect(() => {
        const c = document.documentElement.classList
        // the older pages with their own bars keep their own sizes
        c.toggle('nui-on', !bare)
        c.toggle('nui-bare', /^\/auth(\/|$)/.test(here.pathname))
        c.toggle('nui-editor', editor)
    }, [bare, editor, here.pathname])
    useEffect(() => { closeCart(); setMenu(false) }, [here.pathname])

    if (bare) return null
    const items = navFor(scope, here.pathname)
    const active = sectionOf(here.pathname)
    const count = cart.data?.count || 0
    const links = (icons) => items.map((n) => {
        const guest = n.id === 'profile' && !user
        return (
            <Link key={n.id} to={guest ? authPathFor(here) : n.to} aria-current={n.id === active ? 'page' : undefined}>
                {icons && <Icon name={n.id} />}{guest ? 'Sign in' : n.label}
                {n.id === 'auto' && answers > 0 && <b><span className="vh">Answers needed: </span>{answers > 99 ? '99+' : answers}</b>}
            </Link>
        )
    })
    return (
        <>
            <header className="nui nui-top">
                <Link className="nui-logo" to={user ? '/jobs' : '/'}><Mark />Vloombox</Link>
                <nav className="nui-nav" aria-label="Main">{links(false)}</nav>
                {items.every((n) => n.id !== 'profile') && <Link className="nui-ic" to={user ? '/profile' : authPathFor(here)} aria-label={user ? 'Profile' : 'Sign in'} aria-current={active === 'profile' ? 'page' : undefined}><Icon name="profile" /></Link>}
                <button ref={gear} type="button" className="nui-ic" aria-label="Settings" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="settings" /></button>
                {/* 404 = the cart is switched off on the server */}
                {cart.error?.status !== 404 && <button type="button" className="nui-ic" aria-label={`Cart, ${count} ${count === 1 ? 'job' : 'jobs'}`} onClick={openCart}><Icon name="cart" />{count > 0 && <b>{count}</b>}</button>}
            </header>
            <nav className="nui nui-tabs" aria-label="Main">{links(true)}</nav>
            {menu && <Menu anchor={gear} onClose={() => setMenu(false)} user={user} logout={logout} here={here} />}
            {cartOpen && <Suspense fallback={null}><CartSheet onClose={closeCart} /></Suspense>}
        </>
    )
}
