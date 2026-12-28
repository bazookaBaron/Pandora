/** Names of the crawler's role keys, from the shared catalogue: the crawler stores slugs, the older count has no labels. */
import { CATALOG } from './autoapply/roleCatalog.js'

/** The crawler's slug rule. */
export const slug = (s) => s.toLowerCase().replace('c++', 'cpp').replace('.net', 'dotnet').replace('node.js', 'nodejs').replaceAll('&', '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

const ROLE = new Map()
for (const f of CATALOG.fields) for (const r of f.roles) if (!ROLE.has(slug(r))) ROLE.set(slug(r), { role: slug(r), label: r, field: f.id })
const FIELD = new Map(CATALOG.fields.map((f) => [f.id, { role: `field:${f.id}`, label: f.label, field: f.id }]))

/** { role, label, field } of a role in the catalogue, or null. */
export const roleInfo = (key) => ROLE.get(key) || null
/** The same for a field id. */
export const fieldInfo = (id) => FIELD.get(id) || null
