import { createClient } from '@supabase/supabase-js'
import { recovery } from './recovery'

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim()
const supabaseKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim()

// before the client starts: it removes the reset link's hash from the address
if (typeof window !== 'undefined') recovery.noteUrl(window.location)

export const supabase = createClient(supabaseUrl, supabaseKey)
