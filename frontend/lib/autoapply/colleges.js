/**
 * India colleges search for the setup page. The full list (data/colleges.json, tens of thousands of names) stays on
 * the server; the page asks GET /api/autoapply/colleges?q=. Falls back to the short SCHOOLS list if the file is missing.
 */
import { readFile } from "node:fs/promises";
import { SCHOOLS_ALL } from "./setupData.js";

let cache = null;
async function load() {
  if (cache) return cache;
  let list = [];
  try {
    const raw = await readFile(new URL("./data/colleges.json", import.meta.url), "utf8");
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) list = arr.filter((x) => typeof x === "string" && x.trim());
  } catch { /* no data file: short list only */ }
  const seen = new Set();
  cache = [...SCHOOLS_ALL, ...list].filter((x) => { const k = x.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .map((name) => ({ name, low: name.toLowerCase(), squash: squash(name) }));
  return cache;
}
const squash = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
// common short forms typed by users
const ABBR = { iit: "indian institute of technology", nit: "national institute of technology", iiit: "indian institute of information technology",
  iim: "indian institute of management", iisc: "indian institute of science", iiser: "indian institute of science education and research",
  bits: "birla institute of technology and science", dtu: "delhi technological university", nsut: "netaji subhas university of technology" };

// plus the acronym map shipped with the dataset (data/colleges.meta.json search_aliases)
let aliasesLoaded = false;
async function loadAliases() {
  if (aliasesLoaded) return;
  aliasesLoaded = true;
  try {
    const meta = JSON.parse(await readFile(new URL("./data/colleges.meta.json", import.meta.url), "utf8"));
    for (const [k, v] of Object.entries((meta && meta.search_aliases) || {})) {
      const key = squash(k);
      if (key && !key.includes(" ") && typeof v === "string" && !ABBR[key]) ABBR[key] = squash(v);
    }
  } catch { /* built-in short forms only */ }
}

/** Ranked matches for q: prefix > word start > contains > all words (abbreviations expanded). */
export async function searchColleges(q, limit = 60) {
  const list = await load();
  await loadAliases();
  const t = squash(q);
  if (!t) return list.slice(0, limit).map((x) => x.name);
  const words = t.split(" ").flatMap((w) => (ABBR[w] ? [w, ...ABBR[w].split(" ")] : [w]));
  const expanded = t.split(" ").map((w) => ABBR[w] || w).join(" ");
  const scored = [];
  for (const c of list) {
    let s = -1;
    if (c.squash.startsWith(t) || c.squash.startsWith(expanded)) s = 0;
    else if (c.squash.includes(` ${t}`) || c.squash.includes(expanded)) s = 1;
    else if (c.squash.includes(t)) s = 2;
    else {
      const ws = t.split(" ").map((w) => ABBR[w] || w);
      if (ws.every((w) => c.squash.includes(w))) s = 3;
      else if (words.length > 1 && words.filter((w) => w.length > 2).every((w) => c.squash.includes(w))) s = 4;
    }
    if (s >= 0) scored.push([s, c.name.length, c.name]);
    if (scored.length > 5000) break;
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, limit).map((x) => x[2]);
}
