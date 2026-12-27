/**
 * Email sign-up through our own mail sender (Resend) instead of Supabase's built-in mailer, which allows only a
 * couple of emails an hour and often lands in spam.
 *
 *   POST /api/auth/signup               { email, password, full_name, company, position, years_of_experience, redirectTo }
 *   POST /api/auth/resend-confirmation  { email, redirectTo }
 *
 * The service-role client creates the (unconfirmed) user with auth.admin.generateLink, which sends nothing; we mail
 * the returned confirmation link ourselves. When Resend or the service role is not configured the endpoints answer
 * 503 { fallback: true } and the page falls back to supabase.auth.signUp / resend (Supabase's mailer).
 */
import express from "express";
import { rateLimit } from "express-rate-limit";
import { supabaseAdmin as realAdmin, hasServiceRole } from "../lib/supabaseAdmin.js";
import * as realResend from "../services/resend.js";

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const DEFAULT_ORIGIN = "https://www.vloombox.in";
const ALLOWED_ORIGINS = new Set([
  "https://www.vloombox.in", "https://vloombox.in",
  "http://localhost:5173", "http://localhost:5179", "http://localhost:3000",
]);

/** Only our own /auth page may be the redirect target (open-redirect guard). */
export function safeRedirect(raw, extraOrigins = []) {
  try {
    const u = new URL(String(raw || ""));
    if ((ALLOWED_ORIGINS.has(u.origin) || extraOrigins.includes(u.origin)) && u.pathname === "/auth") return `${u.origin}/auth`;
  } catch { /* fall through */ }
  return `${DEFAULT_ORIGIN}/auth`;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function confirmEmail({ link, name, signIn = false }) {
  const hi = name ? `Hi ${esc(String(name).slice(0, 60))},` : "Hi,";
  const what = signIn ? "Use the button below to confirm your email and sign in to Vloombox." : "Thanks for signing up for Vloombox. Confirm your email to finish creating your account.";
  const cta = signIn ? "Confirm and sign in" : "Confirm email";
  return {
    subject: signIn ? "Your Vloombox sign-in link" : "Confirm your Vloombox account",
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">
<p>${hi}</p><p>${what}</p>
<p><a href="${esc(link)}" style="display:inline-block;background:#22d3ee;color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold">${cta}</a></p>
<p style="color:#555;font-size:13px">Or paste this link into your browser:<br>${esc(link)}</p>
<p style="color:#555;font-size:13px">The link works once and expires in 24 hours. If you didn't sign up, ignore this email.</p></div>`,
    text: `${hi}\n\n${what}\n\n${link}\n\nThe link works once and expires in 24 hours. If you didn't sign up, ignore this email.`,
  };
}

export function createAuthEmailRouter(deps = {}) {
  const admin = deps.admin || realAdmin;
  const mail = deps.mail || realResend;
  const enabled = deps.enabled || (() => hasServiceRole && mail.isEnabled());
  const extraOrigins = deps.extraOrigins || String(process.env.AUTH_REDIRECT_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const limiter = deps.limiter || rateLimit({
    windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false, validate: false,
    handler: (_req, res) => res.status(429).json({ error: "rate_limited", message: "Too many attempts. Wait a few minutes and try again." }),
  });
  const router = express.Router();
  router.use(express.json({ limit: "16kb" }));

  router.post("/signup", limiter, async (req, res) => {
    if (!enabled()) return res.status(503).json({ fallback: true });
    const b = req.body || {};
    const email = String(b.email || "").trim().toLowerCase();
    const password = String(b.password || "");
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "bad_email", message: "Enter a valid email address." });
    if (password.length < 8 || password.length > 72) return res.status(400).json({ error: "weak_password", message: "Password must be 8 to 72 characters." });
    const yoe = Number(b.years_of_experience);
    const data = {
      full_name: String(b.full_name || "").trim().slice(0, 100),
      company: String(b.company || "").trim().slice(0, 100),
      position: String(b.position || "").trim().slice(0, 100),
      years_of_experience: Number.isFinite(yoe) && yoe >= 0 && yoe <= 60 ? yoe : 0,
    };
    try {
      const { data: out, error } = await admin.auth.admin.generateLink({
        type: "signup", email, password, options: { data, redirectTo: safeRedirect(b.redirectTo, extraOrigins) },
      });
      if (error) {
        const msg = String(error.message || "");
        if (error.code === "email_exists" || /already (been )?registered|already exists/i.test(msg)) {
          return res.status(409).json({ error: "email_exists", message: 'An account with this email already exists. Sign in instead — use "Continue with Google" if you signed up with Google, or "Forgot password?" to set a password.' });
        }
        if (error.code === "weak_password" || /password/i.test(msg)) return res.status(400).json({ error: "weak_password", message: msg || "Choose a stronger password." });
        console.error("[auth/signup] generateLink failed:", error.status, error.code, msg);
        return res.status(502).json({ fallback: true });
      }
      const link = out && out.properties && out.properties.action_link;
      if (!link) return res.status(502).json({ fallback: true });
      const sent = await mail.sendEmail({ to: email, tag: "auth-signup", ...confirmEmail({ link, name: data.full_name }) });
      if (!sent || sent.error || sent.skipped) {
        console.error("[auth/signup] confirmation email not sent:", sent && sent.status);
        return res.status(502).json({ error: "send_failed", message: "Your account was created but the confirmation email could not be sent. Use “Resend email” in a minute." });
      }
      return res.json({ ok: true });
    } catch (e) {
      console.error("[auth/signup] failed:", e && e.message);
      return res.status(502).json({ fallback: true });
    }
  });

  // Always answers ok, before any lookup, so neither the answer nor its timing tells whether the account exists.
  // A magic link both confirms an unconfirmed address and signs in. Asked for an unknown address, generateLink
  // "magiclink" CREATES that user, so a "recovery" link (user_not_found for unknown addresses, sends nothing) is
  // asked for first; the magic link replaces it.
  router.post("/resend-confirmation", limiter, async (req, res) => {
    if (!enabled()) return res.status(503).json({ fallback: true });
    const email = String((req.body && req.body.email) || "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "bad_email", message: "Enter a valid email address." });
    res.json({ ok: true });
    try {
      const options = { redirectTo: safeRedirect(req.body && req.body.redirectTo, extraOrigins) };
      const known = await admin.auth.admin.generateLink({ type: "recovery", email, options });
      if (known.error) {
        if (known.error.status !== 404 && known.error.code !== "user_not_found") console.error("[auth/resend] lookup failed:", known.error.status, known.error.code);
        return;
      }
      const { data: out, error } = await admin.auth.admin.generateLink({ type: "magiclink", email, options });
      const link = !error && out && out.properties && out.properties.action_link;
      if (link) await mail.sendEmail({ to: email, tag: "auth-resend", ...confirmEmail({ link, signIn: true }) });
    } catch (e) {
      console.error("[auth/resend] failed:", e && e.message);
    }
  });

  return router;
}
