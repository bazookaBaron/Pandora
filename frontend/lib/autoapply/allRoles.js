/**
 * Switch for everything in the all-roles work (onboarding, /apply app, AI job titles, landing preview).
 *
 *   ALL_ROLES_ENABLED=1   master switch. Anything else = off for everybody, and the site behaves as before.
 *   ALL_ROLES_EMAILS      optional comma separated test list. When it names anyone, only those signed-in accounts
 *                         get the new experience; empty = everybody.
 *
 * Checked on the server only. The browser learns the result from GET /api/onboarding and never decides by itself.
 */
export const emailList = (env = process.env) => String(env.ALL_ROLES_EMAILS || "")
  .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

export function allRolesOn(user, env = process.env) {
  if (env.ALL_ROLES_ENABLED !== "1") return false;
  const list = emailList(env);
  if (!list.length) return true;
  const mail = String((user && user.email) || "").trim().toLowerCase();
  return !!mail && list.includes(mail);
}

/** Express gate for signed-in routes: 404 when the switch is off for this user, like a route that does not exist. */
export const requireAllRoles = (env = process.env) => (req, res, next) =>
  allRolesOn(req.user, env) ? next() : res.status(404).json({ error: { code: "not_enabled", message: "This is not available yet." } });

/** PostgREST / Postgres "this table or column does not exist": the SQL file has not been applied yet. */
export function missingTable(err) {
  const code = String((err && err.code) || "");
  if (["42P01", "42703", "PGRST205", "PGRST204"].includes(code)) return true;
  return /does not exist|could not find the (table|'.*' column)/i.test(String((err && err.message) || ""));
}

/** An error with an HTTP status and a code; same body shape as the AutoApply API: { error: { code, message } }. */
export class RouteError extends Error {
  constructor(status, code, message, extra = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** Wrap an async handler: RouteError / AAError -> its own status, a table that is not there yet -> 503, the rest -> 500. */
export const wrapRoute = (tag, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (res.headersSent) return;
    if (e && e.status && e.code) {
      res.status(e.status).json({ error: { code: e.code, message: e.message, ...(e.fields ? { fields: e.fields } : {}), ...(e.extra || {}) } });
      return;
    }
    if (missingTable(e)) {
      console.warn(`[${tag}] table or column missing (apply sql/71 and sql/72):`, String(e.message || e).slice(0, 160));
      res.status(503).json({ error: { code: "not_ready", message: "This is not ready yet. Try again later." } });
      return;
    }
    console.error(`[${tag}]`, String((e && e.message) || e).slice(0, 300));
    res.status(500).json({ error: { code: "server_error", message: "Something went wrong. Try again." } });
  }
};
