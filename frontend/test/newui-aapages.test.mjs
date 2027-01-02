// The smaller Auto Apply pages of the new UI: money amounts, old addresses, answer checks, texts, routes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { amounts, typed } from "../src/newui/pages/autoapply/amounts.js";
import { fieldError, savedError, usedError } from "../src/newui/pages/autoapply/check.js";
import { companyOf, every, pct, statsText } from "../src/newui/pages/autoapply/results.js";
import { fixFor, missingText, NEXT, setupTarget } from "../src/newui/pages/autoapply/setupLinks.js";

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const wallet = { min_topup_paise: 50000, max_topup_paise: 1000000, presets_paise: [50000, 100000, 300000] };

test("the first amount offered is enough for what is missing, and inside the limits", () => {
  assert.deepEqual(amounts(wallet, 75000).presets, [75000, 100000, 300000]);
  assert.deepEqual(amounts(wallet, 75001).presets[0], 75100); // whole rupees, never less than missing
  assert.equal(amounts(wallet, 2000).presets[0], 50000);
  assert.deepEqual(amounts(wallet, 99999999).presets, [1000000]);
  assert.deepEqual(amounts(wallet, 0).presets, wallet.presets_paise);
  assert.ok(amounts(undefined, 0).min > 0);
});
test("a typed amount can be paid only when it is whole rupees inside the limits", () => {
  const lim = { min: 50000, max: 1000000 };
  assert.deepEqual(typed("", lim), { paise: null, error: "" });
  assert.deepEqual(typed("600", lim), { paise: 60000, error: "" });
  for (const bad of ["0", "-5", "499", "10001", "600.5", "abc"]) { const r = typed(bad, lim); assert.equal(r.paise, null, bad); assert.ok(r.error, bad); }
});

test("old set-up addresses open the same thing on Profile; logins and replies stay", () => {
  assert.deepEqual(setupTarget("", "#sites"), { show: "sites" });
  assert.deepEqual(setupTarget("?section=sites"), { show: "sites" });
  assert.deepEqual(setupTarget("", "#stats"), { show: "stats" });
  assert.equal(setupTarget("?step=resume").to, "/profile?open=resume&next=auto");
  assert.equal(setupTarget("?step=about&field=fields.phone").to, "/profile?field=fields.phone&next=auto");
  assert.equal(setupTarget("").to, "/profile?next=auto");
  assert.equal(NEXT.buy, "/autoapply/buy");
});
test("a waiting batch leads to the first thing it needs", () => {
  assert.equal(fixFor(["resume"]), "/profile?open=resume");
  assert.equal(fixFor([{ key: "location", label: "City" }]), "/profile?field=fields.city");
  assert.equal(fixFor(["facts.notice_days"]), "/profile?field=facts.notice_days");
  assert.equal(fixFor(null), "/profile?open=finish");
  assert.deepEqual(missingText(["resume", { key: "x", label: "City" }, { key: "y" }]), ["resume", "City", "y"]);
});

const opts = ["Yes", "No"].map((v) => ({ value: v, label: v }));
test("answers are checked before they are sent", () => {
  assert.equal(fieldError({ key: "q.1", type: "yesno", options: opts }, ""), null); // blank is skipped, not wrong
  assert.equal(fieldError({ key: "q.1", type: "yesno", options: opts }, "yes"), null);
  assert.ok(fieldError({ key: "q.1", type: "yesno", options: opts }, "Maybe"));
  assert.equal(fieldError({ key: "q.1", type: "select", options: opts, allow_other: true }, "Maybe"), null);
  assert.ok(fieldError({ key: "q.1", type: "number", options: [], max: 10 }, "11"));
  assert.ok(savedError({ kind: "number", max: 200 }, "999")); assert.equal(savedError({ kind: "number", max: 200 }, "7"), null);
  assert.ok(savedError({ kind: "textarea" }, " "));
  assert.ok(usedError({ control: "select", options: ["A"] }, "B")); assert.equal(usedError({ control: "select", options: ["A"] }, "A"), null);
  assert.ok(usedError({ control: "number" }, "-1")); assert.ok(usedError({ control: "text" }, "x".repeat(501)));
});

test("site names, shares and numbers read well", () => {
  assert.equal(companyOf("boards.greenhouse.io/acme"), "acme");
  assert.equal(companyOf("acme.wd3.myworkdayjobs.com"), "acme");
  assert.equal(companyOf("career5.successfactors.eu/quill-stone"), "quill stone");
  assert.equal(companyOf("jobs.lever.co"), "jobs.lever.co");
  assert.equal(pct(13.333), "13.3%"); assert.equal(every(60), "60 s"); assert.equal(every(300), "5 min"); assert.equal(every(14400), "4 h");
  assert.equal(statsText({ interval_s: 60, queue: 2, x: { a: 1 } }), 'queue: 2, x: {"a":1}');
});

test("every Auto Apply address has a new page", () => {
  const routes = src("newui/routes.jsx");
  for (const p of ["autoapply/account", "autoapply/buy", "autoapply/batches/:id", "autoapply/batches/:id/answers", "autoapply/needs-you", "autoapply/answers", "autoapply/inbox", "autoapply/admin/health", "subscription/success"]) assert.match(routes, new RegExp(`['"]/?${p.replace(/[/:]/g, "\\$&")}['"]`), p);
});
test("no page asks for an emailed code, and no link leads to a page that is gone", () => {
  for (const f of ["BuyBatch", "Batch", "BatchAnswers", "NeedsYou", "SavedAnswers", "Inbox", "Results", "Health", "Subscribed"]) {
    const s = src(`newui/pages/${f}.jsx`);
    assert.doesNotMatch(s, /one-time-code|inputMode="numeric"|useNeedsYouReply|enter the code|type the code/i, f);
    assert.doesNotMatch(s, /saved-answers/, f);
  }
});
test("money: a batch starts only after the payment was checked", () => {
  const top = src("newui/pages/autoapply/TopUp.jsx");
  assert.ok(top.indexOf("await verify.mutateAsync") < top.indexOf("onPaid?.()"));
  assert.match(src("newui/pages/BuyBatch.jsx"), /onPaid=\{\(\) => \{ void run\(topup\.body\) \}\}/);
});
