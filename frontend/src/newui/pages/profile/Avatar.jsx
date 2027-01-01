import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { errorText, toast } from '../../kit'
import { getInitials } from '../../../lib/avatar'
import { supabase } from '../../../lib/supabase'

/** The photo; a click picks a new one. */
export default function Avatar({ user, name }) {
    const qc = useQueryClient()
    const uid = user.id
    const [busy, setBusy] = useState(false)
    const [broken, setBroken] = useState('')
    const { data } = useQuery({
        queryKey: ['profile-avatar', uid],
        queryFn: async () => {
            const { data: row, error } = await supabase.from('profiles').select('avatar_url').eq('id', uid).maybeSingle()
            if (error) throw error
            return row || {}
        },
        meta: { silent: true },
    })
    const src = data?.avatar_url || user.user_metadata?.avatar_url || user.user_metadata?.picture
    const pick = async (e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (!file || busy) return
        if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) return toast.error('Use a JPG, PNG, WEBP or GIF.')
        if (file.size > 2 * 1024 * 1024) return toast.error('The photo must be under 2 MB.')
        setBusy(true)
        try {
            const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png'
            const name = `avatar_${Date.now()}.${ext}`, box = supabase.storage.from('avatars')
            const up = await box.upload(`${uid}/${name}`, file, { cacheControl: '3600', contentType: file.type })
            if (up.error) throw up.error
            const avatar_url = box.getPublicUrl(`${uid}/${name}`).data.publicUrl
            const { error } = await supabase.from('profiles').update({ avatar_url }).eq('id', uid)
            if (error) throw error
            // old photos are only leftovers: failing to remove them does not matter
            void box.list(uid).then(({ data: list }) => { const old = (list || []).filter((x) => x.name !== name).map((x) => `${uid}/${x.name}`); return old.length ? box.remove(old) : null }).catch(() => {})
            qc.setQueryData(['profile-avatar', uid], (o) => ({ ...(o || {}), avatar_url }))
            void qc.invalidateQueries({ queryKey: ['profile-avatar', uid] })
            toast.success('Photo changed')
        } catch (x) { toast.error(errorText(x)) } finally { setBusy(false) }
    }
    return (
        <label className={`pf-av${busy ? ' is-busy' : ''}`} title="Change photo">
            {src && broken !== src ? <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setBroken(src)} /> : <span aria-hidden="true">{getInitials(name || user)}</span>}
            <input className="vh" type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="Change your photo" disabled={busy} onChange={pick} />
        </label>
    )
}
