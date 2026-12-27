/**
 * "Your answers" API: every question the bot answered in a batch, once per question, with the answer it used and
 * the site's own options; a change is saved as the user's answer (aa_answers, source 'user'), which the worker
 * prefers on the next batch and maps onto the next site's wording.
 *
 *   GET /batches/:id/answers        -> { questions: [{ key, label, type, options, answer, saved, source, jobs }] }
 *   PUT /batches/:id/answers/:key   { answer } -> { ok, key, answer }
 *
 * A standard question (fields.* / facts.*) answered with a site's own option ("Man") is saved twice: the Setup value it
 * means ("male"), when there is one, and the site's wording as the answer to that label (a learned key), which the
 * worker prefers for the same question. An option with no Setup value is never refused.
 *
 * Rows come from aa_task_answers (sql/63, written by the worker). Mounted inside createAutoApplyRouter (after its
 * authenticate), so req.user is set; ownBatch / writeLimiter / db come from there.
 */
import express from "express";
import { AAError } from "../lib/autoapply/orders.js";
import { QUESTION_BY_KEY, LEARNED_KEY_RE, learnedKey, validateAnswer } from "../lib/autoapply/questions.js";
import { setupValueFor } from "../lib/autoapply/siteOption.js";
import { splitChoices } from "../lib/autoapply/answerTypes.js";
import { cleanText } from "../lib/autoapply/setupOptions.js";

const MAX_ROWS = 3000;
const MAX_TEXT = 500;
const KEY_RE = /^[a-z0-9_.]{1,200}$/i;

const bad = (message) => new AAError(400, "invalid_input", message);
const notFound = (what) => new AAError(404, "not_found", what);
const missingTable = (e) => !!e && (e.code === "42P01" || e.code === "PGRST205" || /aa_task_answers/.test(String(e.message || "")));

const wrap = (where, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (res.headersSent) return;
    if (err instanceof AAError) return res.status(err.status).json({ error: { code: err.code, message: err.message } });
    console.error(`[autoapply] ${where}:`, (err && (err.message || err.details)) || String(err));
    res.status(500).json({ error: { code: "internal", message: "Something went wrong." } });
  }
};

const optionList = (v) => {
  let a = v;
  if (typeof a === "string") {
    try { a = JSON.parse(a); } catch { a = []; }
  }
  return Array.isArray(a) ? a.map((o) => cleanText(o && typeof o === "object" ? o.label ?? o.value : o)).filter(Boolean) : [];
};

const CHOICE_TYPES = new Set(["select", "radio", "checkbox", "multiselect", "combobox"]);
const MAX_OPTIONS = 300;

/** The control the page shows: the site's options as a dropdown (tick boxes for a tick-box question); "locked" when
 *  the site asked for a pick but its list was not recorded (nothing may be typed there); else a number / text box. */
export const controlType = (type, options) => {
  if (options.length) return type === "checkbox" || type === "multiselect" ? "multiselect" : "select";
  return CHOICE_TYPES.has(type) ? "locked" : type === "number" ? "number" : "text";
};

/**
 * aa_task_answers rows (newest first) + the batch's tasks + the user's saved answers -> one entry per question_key:
 * the latest label / type / answer, the union of every site's options (first seen first), and the jobs it was
 * used on. `saved` is the user's own choice (aa_answers, source 'user') when they made one.
 */
export function mergeAnswers(rows, tasks = [], saved = {}) {
  const taskById = new Map(tasks.map((t) => [String(t.id), t]));
  const byKey = new Map();
  const sorted = [...(rows || [])].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  for (const r of sorted) {
    const key = String(r.question_key || "");
    if (!key) continue;
    let q = byKey.get(key);
    if (!q) {
      q = { key, label: cleanText(r.label) || key, type: r.type || "text", answer: String(r.answer ?? ""), source: r.source || null, options: [], jobs: [], _tasks: new Set() };
      byKey.set(key, q);
    }
    for (const o of optionList(r.options)) if (!q.options.includes(o)) q.options.push(o);
    const tid = String(r.task_id || "");
    if (tid && !q._tasks.has(tid)) {
      q._tasks.add(tid);
      const t = taskById.get(tid);
      q.jobs.push({ task_id: tid, company: t ? t.company : null, title: t ? t.title : null, answer: String(r.answer ?? "") });
    }
  }
  return [...byKey.values()]
    .map(({ _tasks, ...q }) => ({ ...q, control: controlType(q.type, q.options), saved: saved[q.key] ?? null }))
    .sort((a, b) => (b.source === "guess" && b.saved === null) - (a.source === "guess" && a.saved === null) || b.jobs.length - a.jobs.length || a.label.localeCompare(b.label));
}

/** Check a new answer against what the site accepts: one of its options when it had any (matched without case /
 *  extra spaces, returned in the site's own spelling); a finite number for a number field; else short text. */
export function checkChoice(q, value) {
  if (q.control === "locked") return { ok: false, message: "We don't have this site's options, so this answer can't be changed." };
  if (q.control === "multiselect" && (Array.isArray(value) || typeof value === "string")) {
    const picked = splitChoices(value, q.options);
    if (!picked) return { ok: false, message: "Pick from the options this site offers." };
    return picked.length ? { ok: true, value: picked.join(",") } : { ok: false, message: "Choose an answer." };
  }
  if (value === null || value === undefined || (typeof value !== "string" && typeof value !== "number")) return { ok: false, message: "Choose an answer." };
  const v = cleanText(String(value));
  if (!v) return { ok: false, message: "Choose an answer." };
  if (q.options.length) {
    const hit = q.options.find((o) => o === v) || q.options.find((o) => o.toLowerCase() === v.toLowerCase());
    return hit ? { ok: true, value: hit } : { ok: false, message: "Pick one of the options this site offers." };
  }
  if (q.control === "number") {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 1e9 ? { ok: true, value: String(n) } : { ok: false, message: "Enter a number." };
  }
  if (v.length > MAX_TEXT) return { ok: false, message: `At most ${MAX_TEXT} characters.` };
  if (/[<>]/.test(v)) return { ok: false, message: "Remove < and > characters." };
  return { ok: true, value: v };
}

export function createAutoApplyAnswersRouter({ db, ownBatch, writeLimiter, now = () => new Date() }) {
  const router = express.Router();

  async function loadRows(userId, batchId, key) {
    let q = db.from("aa_task_answers").select("task_id, question_key, label, type, options, answer, source, created_at")
      .eq("batch_id", batchId).eq("user_id", userId);
    if (key) q = q.eq("question_key", key);
    const { data, error } = await q.order("created_at", { ascending: false }).limit(MAX_ROWS);
    if (error) {
      if (missingTable(error)) return null;          // sql/63 not applied yet
      throw error;
    }
    return data || [];
  }

  async function savedAnswers(userId, keys) {
    if (!keys.length) return {};
    const { data, error } = await db.from("aa_answers").select("question_key, answer, source").eq("user_id", userId).in("question_key", keys.slice(0, 500));
    if (error) throw error;
    return Object.fromEntries((data || []).filter((r) => r.source === "user").map((r) => [r.question_key, r.answer]));
  }

  router.get(
    "/batches/:id/answers",
    wrap("batch/answers", async (req, res) => {
      const uid = req.user.id;
      const batch = await ownBatch(uid, req.params.id);
      const rows = await loadRows(uid, batch.id);
      res.set("Cache-Control", "no-store");
      if (rows === null || !rows.length) return res.json({ batch: { id: batch.id, status: batch.status }, questions: [] });
      const { data: tasks, error } = await db.from("aa_tasks").select("id, company, title").eq("batch_id", batch.id).eq("user_id", uid);
      if (error) throw error;
      const saved = await savedAnswers(uid, [...new Set(rows.flatMap((r) => (QUESTION_BY_KEY.has(r.question_key) ? [r.question_key, learnedKey(r.label)] : [r.question_key])))]);
      const questions = mergeAnswers(rows, tasks || [], saved)
        .map((q) => (QUESTION_BY_KEY.has(q.key) && q.options.length ? { ...q, saved: saved[learnedKey(q.label)] ?? q.saved } : q));
      res.json({ batch: { id: batch.id, status: batch.status }, questions });
    }),
  );

  router.put(
    "/batches/:id/answers/:key",
    writeLimiter,
    wrap("batch/answers/put", async (req, res) => {
      const uid = req.user.id;
      const key = String(req.params.key || "");
      if (!KEY_RE.test(key)) throw notFound("Question not found.");
      const batch = await ownBatch(uid, req.params.id);
      const rows = await loadRows(uid, batch.id, key);
      if (!rows || !rows.length) throw notFound("Question not found.");
      const [q] = mergeAnswers(rows);
      const c = checkChoice(q, req.body && req.body.answer);
      if (!c.ok) throw bad(c.message);
      const save = async (question_key, answer) => {
        const row = { user_id: uid, question_key, answer, source: "user", updated_at: now().toISOString() };
        // learned keys carry the label / kind / options they were asked with (aa_answers.meta, sql/59)
        const meta = LEARNED_KEY_RE.test(question_key) ? { label: q.label.slice(0, 300), kind: q.control, ...(q.options.length ? { options: q.options.slice(0, MAX_OPTIONS) } : {}) } : null;
        let { error } = await db.from("aa_answers").upsert(meta ? { ...row, meta } : row, { onConflict: "user_id,question_key" });
        if (error && meta && /meta/.test(String(error.message || ""))) ({ error } = await db.from("aa_answers").upsert(row, { onConflict: "user_id,question_key" }));
        if (error) throw error;
      };
      let value = c.value;
      if (QUESTION_BY_KEY.has(key)) {
        if (q.options.length) {
          const known = setupValueFor(key, value);          // never a value Setup cannot show
          if (known !== null) await save(key, known);
          await save(learnedKey(q.label), value);
        } else {
          const v = validateAnswer(key, value);             // typed: Setup's own rules
          if (!v.ok || v.value === null) throw bad(v.message || "Choose an answer.");
          value = v.value;
          await save(key, value);
        }
      } else if (LEARNED_KEY_RE.test(key)) await save(key, value);
      else throw bad("This answer cannot be changed here.");
      res.json({ ok: true, key, answer: value });
    }),
  );

  return router;
}
