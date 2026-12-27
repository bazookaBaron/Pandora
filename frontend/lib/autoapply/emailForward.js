/**
 * Company mail forwarded to the user's own email.
 *
 * Mail to the apply alias reaches our Cloudflare Email Worker, which posts it to /api/inbound/email. The answer names
 * the address to forward it to and the worker calls message.forward(). Cloudflare only forwards to a "destination
 * address" whose owner tapped the link in Cloudflare's verification mail, so each user does that once:
 *   requestForward()  registers the address (Cloudflare mails the link); again = a new link
 *   refreshForward()  asks Cloudflare whether the link was tapped
 *   forwardTarget()   the address for one stored mail, or null
 * Columns: sql/77_email_forward.sql. Env: CF_ACCOUNT_ID and CF_EMAIL_ROUTING_TOKEN (an API token with only
 * "Email Routing Addresses: Edit"). Without the env or the columns forwarding is off and nothing else changes.
 */
const API = "https://api.cloudflare.com/client/v4";
const TIMEOUT_MS = 10_000;
const MAX_EMAIL = 90;                            // Cloudflare's limit for a destination address
export const RESEND_MS = 2 * 60 * 1000;
const COLS = "user_id, contact_email, forward_email, forward_cf_id, forward_requested_at, forward_verified_at";

const norm = (e) => String(e || "").trim().toLowerCase();
const fail = (status, code, message) => Object.assign(new Error(message), { status, code, forward: true });

/** The Cloudflare destination address calls, or null when the env is not set. */
export function cloudflareAddresses(env = process.env, fetchImpl = fetch) {
  const account = String(env.CF_ACCOUNT_ID || "").trim();
  const token = String(env.CF_EMAIL_ROUTING_TOKEN || "").trim();
  if (!account || !token) return null;
  const url = `${API}/accounts/${encodeURIComponent(account)}/email/routing/addresses`;
  const call = async (method, path = "", body) => {
    const res = await fetchImpl(url + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = await res.json().catch(() => null);
    if (res.ok && json && json.success !== false) return json.result;
    const why = ((json && json.errors) || []).map((e) => `${e.code} ${e.message}`).join("; ");
    throw Object.assign(new Error(`cloudflare ${method} addresses: HTTP ${res.status} ${why}`.slice(0, 300)), { cfStatus: res.status });
  };
  return {
    create: (email) => call("POST", "", { email }),
    get: async (id) => {
      try { return await call("GET", `/${encodeURIComponent(id)}`); } catch (e) { if (e.cfStatus === 404) return null; throw e; }
    },
    remove: async (id) => {
      try { await call("DELETE", `/${encodeURIComponent(id)}`); } catch (e) { if (e.cfStatus !== 404) throw e; }
    },
    find: async (email) => {
      for (const verified of ["true", "false"]) {             // the list shows only verified ones unless asked
        for (let page = 1; page <= 20; page++) {
          const rows = (await call("GET", `?per_page=50&page=${page}&verified=${verified}`)) || [];
          const hit = rows.find((r) => norm(r.email) === email);
          if (hit) return hit;
          if (rows.length < 50) break;
        }
      }
      return null;
    },
  };
}

/** The address the user's mail goes to: the one on their applications, else the one they sign in with. */
const wanted = (prof, loginEmail) => norm((prof && prof.contact_email) || loginEmail);

/** What the site shows. off = not set up on our side; none = not asked yet, or the address changed. */
export function forwardState(prof, { enabled, loginEmail = null } = {}) {
  const address = wanted(prof, loginEmail) || null;
  if (!enabled || (prof && prof.forward_email === undefined)) return { status: "off", address };
  if (!prof || !address || norm(prof.forward_email) !== address) return { status: "none", address };
  if (prof.forward_verified_at) return { status: "verified", address };
  const asked = Date.parse(prof.forward_requested_at || "");
  return { status: "pending", address, resend_at: Number.isNaN(asked) ? null : new Date(asked + RESEND_MS).toISOString() };
}

async function save(db, prof, patch) {
  const { error } = await db.from("aa_profiles").update(patch).eq("user_id", prof.user_id);
  if (error) throw error;
  return { ...prof, ...patch };
}

/** A pending address: has the link been tapped? Returns the (updated) profile row. */
export async function refreshForward({ db, cf, prof, loginEmail, now = () => new Date() }) {
  if (forwardState(prof, { enabled: !!cf, loginEmail }).status !== "pending") return prof;
  const email = norm(prof.forward_email);
  let hit = prof.forward_cf_id ? await cf.get(prof.forward_cf_id) : null;
  if (!hit || norm(hit.email) !== email) hit = await cf.find(email);
  if (!hit || !hit.verified) return prof;
  return save(db, prof, { forward_cf_id: hit.id, forward_verified_at: now().toISOString() });
}

/** Delete an address nobody verified (Cloudflare has no "send the link again"). A verified one is never touched. */
async function dropUnverified(cf, id) {
  const hit = id ? await cf.get(id) : null;
  if (hit && !hit.verified) await cf.remove(id);
}

/** Register the user's address so Cloudflare mails them its link; again = a new link. Returns the profile row. */
export async function requestForward({ db, cf, prof, loginEmail, mailDomain, now = () => new Date() }) {
  if (!cf || (prof && prof.forward_email === undefined)) throw fail(503, "forward_off", "Forwarding is not available yet.");
  if (!prof) throw fail(409, "profile_missing", "Finish your setup first.");
  const email = wanted(prof, loginEmail);
  if (!email) throw fail(400, "invalid_input", "Add your email address first.");
  if (email.length > MAX_EMAIL) throw fail(400, "invalid_input", `Use an email address of at most ${MAX_EMAIL} characters.`);
  if (email.endsWith(`@${norm(mailDomain)}`)) throw fail(400, "invalid_input", "Use your own email address.");

  let row = await refreshForward({ db, cf, prof, loginEmail, now });
  const state = forwardState(row, { enabled: true, loginEmail });
  if (state.status === "verified") return row;
  if (state.status === "pending" && state.resend_at && Date.parse(state.resend_at) > now().getTime()) {
    throw fail(429, "rate_limited", "We just sent it. Check your inbox and spam, or try again in two minutes.");
  }
  if (!row.forward_verified_at) await dropUnverified(cf, row.forward_cf_id);   // the old link, or the old address

  let hit;
  try {
    hit = await cf.create(email);
  } catch (e) {
    hit = await cf.find(email);
    if (!hit) {
      console.error("[autoapply/forward] cloudflare refused an address (200 per account is the limit):", e.message);
      throw fail(502, "forward_failed", "We could not send the link just now. Please try again later.");
    }
    if (!hit.verified) {
      await cf.remove(hit.id);
      hit = await cf.create(email);
    }
  }
  const at = now().toISOString();
  // Verified before this user asked: only their sign-in email proves it is theirs.
  if (hit.verified && email !== norm(loginEmail)) {
    throw fail(409, "address_in_use", "This address is already registered. Use the email you sign in with, or contact support.");
  }
  row = await save(db, row, { forward_email: email, forward_cf_id: hit.id, forward_requested_at: at, forward_verified_at: hit.verified ? at : null });
  return row;
}

/**
 * Where to forward one stored mail, or null. Not forwarded: codes and "verify your email" mail (the bot uses them to
 * sign in), and mail that failed authentication (forwarding spoofed mail would ruin the domain's reputation). Those
 * stay in the Vloombox inbox. Never throws: the mail is already stored.
 */
export async function forwardTarget({ db, userId, category, authOk, mailDomain, enabled }) {
  if (!enabled || !userId || category === "code" || !authOk) return null;
  try {
    const { data, error } = await db.from("aa_profiles").select(COLS).eq("user_id", userId).maybeSingle();
    if (error) throw error;
    const s = forwardState(data, { enabled });
    return s.status === "verified" && !s.address.endsWith(`@${norm(mailDomain)}`) ? s.address : null;
  } catch (e) {
    console.warn("[autoapply/forward] no forward address:", (e && e.message) || String(e));
    return null;
  }
}
