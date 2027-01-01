// Not rebuilt yet: the old lists, under the new bars. Replace this file (demo: design/v3/pages/design.js, pages 'lld' and 'hld'). Rules go in Design.css.
// kind: 'lld' | 'hld'. /lld/:slug and /hld/:id still open the old workspaces; add lines in routes.jsx to take them over.
import { lazy } from 'react'

const Lld = lazy(() => import('../../pages/lld/LLDListPage'))
const Hld = lazy(() => import('../../pages/hld/HLDListPage'))
export default function Design({ kind }) { return kind === 'hld' ? <Hld /> : <Lld /> }
