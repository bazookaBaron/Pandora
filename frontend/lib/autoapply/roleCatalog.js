/** Server-side access to config/roleCatalog.json (29 fields, 561 roles). The browser loads the same file lazily. */
import fs from "node:fs";

export const CATALOG = JSON.parse(fs.readFileSync(new URL("../../config/roleCatalog.json", import.meta.url), "utf8"));
export const FIELDS = CATALOG.fields;
export const FIELD_BY_ID = new Map(FIELDS.map((f) => [f.id, f]));
export const MAX_ROLES = CATALOG.max_picks || 5;

const ROLE_BY_KEY = new Map();                         // lower-case role -> { role, fields: [id] }
for (const f of FIELDS) {
  for (const role of f.roles) {
    const k = role.toLowerCase();
    if (!ROLE_BY_KEY.has(k)) ROLE_BY_KEY.set(k, { role, fields: [] });
    ROLE_BY_KEY.get(k).fields.push(f.id);
  }
}
export const catalogRole = (name) => ROLE_BY_KEY.get(String(name || "").trim().toLowerCase()) || null;
/** Fields a role belongs to ([] for a role the user typed). */
export const fieldsOfRole = (name) => (catalogRole(name) || { fields: [] }).fields;

const ROLE_CHARS = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} .,&+#/()'’-]*$/u;
/** One role typed or picked by the user -> { ok, value } with catalogue casing when it is a catalogue role. */
export function cleanRole(raw) {
  if (typeof raw !== "string") return { ok: false, message: "A role must be text." };
  const t = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  const hit = catalogRole(t);
  if (hit) return { ok: true, value: hit.role };
  if (t.length < 2 || t.length > 60) return { ok: false, message: "Use 2 to 60 characters for a role." };
  if (!ROLE_CHARS.test(t) || !/\p{L}\p{M}*\p{L}/u.test(t) || /\d{5,}/.test(t)) return { ok: false, message: "Use letters, numbers and simple punctuation for a role." };
  return { ok: true, value: t };
}

/** A list of roles -> { ok, value } | { ok: false, message }. Duplicates are dropped, order is kept. */
export function cleanRoles(list, max = MAX_ROLES) {
  if (!Array.isArray(list)) return { ok: false, message: "Roles must be a list." };
  const out = [];
  for (const r of list.slice(0, 50)) {
    const c = cleanRole(r);
    if (!c.ok) return c;
    if (!out.some((x) => x.toLowerCase() === c.value.toLowerCase())) out.push(c.value);
  }
  if (!out.length) return { ok: false, message: "Pick at least one role." };
  if (out.length > max) return { ok: false, message: `Pick at most ${max} roles.` };
  return { ok: true, value: out };
}
