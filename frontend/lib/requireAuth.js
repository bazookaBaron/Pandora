/**
 * Express auth middleware backed by Supabase (service-role verification).
 *
 *   requireAuth   — 401 unless a valid `Authorization: Bearer <jwt>` is present;
 *                   503 when Supabase could not be asked (the token may be fine,
 *                   so the client must not sign the user out).
 *   optionalAuth  — same verification, but never blocks: sets req.user = null
 *                   when the token is missing or invalid.
 *
 * A short-lived in-process cache (token -> { user, exp }) avoids a Supabase
 * round-trip on every request. TTL ~60s, size-capped to bound memory.
 */
import { supabaseAdmin } from "./supabaseAdmin.js";

const TTL_MS = 60 * 1000;
const MAX_ENTRIES = 500;

/** @type {Map<string, { user: { id: string, email: string|null }, exp: number }>} */
const cache = new Map();

function cacheGet(token) {
  const hit = cache.get(token);
  if (!hit) return null;
  if (Date.now() > hit.exp) {
    cache.delete(token);
    return null;
  }
  return hit.user;
}

function cacheSet(token, user) {
  if (cache.size >= MAX_ENTRIES) {
    // drop oldest inserted entry
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(token, { user, exp: Date.now() + TTL_MS });
}

function readBearer(req) {
  const h = req.headers.authorization || req.headers.Authorization || "";
  const m = /^Bearer\s+(.+)$/i.exec(String(h).trim());
  return m ? m[1].trim() : null;
}

/** True when an auth error says nothing about the token: network, timeout, 5xx or rate limit. */
export function isTransientAuthError(error) {
  const status = Number(error && error.status) || 0;
  return status === 0 || status >= 500 || status === 429;
}

/**
 * Check a bearer token. `unavailable` = it could not be checked (outage), as opposed to rejected.
 * @returns {Promise<{ user: { id: string, email: string|null } | null, unavailable: boolean }>}
 */
export async function verifyToken(token, client = supabaseAdmin) {
  if (!token) return { user: null, unavailable: false };

  const cached = cacheGet(token);
  if (cached) return { user: cached, unavailable: false };

  try {
    const { data, error } = await client.auth.getUser(token);
    if (error) {
      const unavailable = isTransientAuthError(error);
      if (unavailable) console.error("[auth] token check unavailable:", error.status || error.name);
      return { user: null, unavailable };
    }
    if (!data?.user) return { user: null, unavailable: false };
    const user = {
      id: data.user.id,
      email: data.user.email ?? null,
      email_confirmed: !!(data.user.email_confirmed_at || data.user.confirmed_at),
    };
    cacheSet(token, user);
    return { user, unavailable: false };
  } catch (e) {
    // Network failure, or the supabaseAdmin proxy throwing because the
    // service-role key is absent: "cannot verify", never "invalid".
    console.error("[auth] token check failed:", (e && e.message) || e);
    return { user: null, unavailable: true };
  }
}

/** The user for a token, or null when it is invalid OR could not be checked. */
export async function resolveUser(token) {
  return (await verifyToken(token)).user;
}

export async function requireAuth(req, res, next) {
  const token = readBearer(req);
  if (!token) return res.status(401).json({ error: "auth required" });

  const { user, unavailable } = await verifyToken(token);
  if (unavailable) {
    return res.status(503).json({ error: "auth_unavailable", message: "We could not check your sign-in. Please try again in a moment." });
  }
  if (!user) return res.status(401).json({ error: "auth required" });

  req.user = user;
  req.authToken = token;
  next();
}

export async function optionalAuth(req, _res, next) {
  const token = readBearer(req);
  req.user = token ? await resolveUser(token) : null;
  req.authToken = req.user ? token : null;
  next();
}

export const _authCache = cache; // exported for tests / introspection
