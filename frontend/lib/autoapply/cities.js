/**
 * India city search for the setup page (fields.city). data/india_cities.json ({city, state}, ~5k places) stays on the
 * server; the page asks GET /api/autoapply/cities?q=&state= so the list follows the chosen state.
 */
import { readFile } from "node:fs/promises";
import { INDIAN_CITIES_ALL } from "./setupData.js";

// old / common names people still type -> current name in the data
const ALIASES = { bangalore: "Bengaluru", bombay: "Mumbai", calcutta: "Kolkata", madras: "Chennai", gurgaon: "Gurugram",
  allahabad: "Prayagraj", mysore: "Mysuru", aurangabad: "Chhatrapati Sambhajinagar", "port blair": "Sri Vijaya Puram",
  baroda: "Vadodara", poona: "Pune", trivandrum: "Thiruvananthapuram", cochin: "Kochi", calicut: "Kozhikode",
  mangalore: "Mangaluru", belgaum: "Belagavi", hubli: "Hubballi", panjim: "Panaji", pondicherry: "Puducherry",
  simla: "Shimla", benares: "Varanasi", banaras: "Varanasi", vizag: "Visakhapatnam", gauhati: "Guwahati" };

const low = (t) => String(t || "").toLowerCase().replace(/\s+/g, " ").trim();
let cache = null;
async function load() {
  if (cache) return cache;
  let rows = [];
  try {
    const arr = JSON.parse(await readFile(new URL("./data/india_cities.json", import.meta.url), "utf8"));
    if (Array.isArray(arr)) rows = arr.filter((r) => r && typeof r.city === "string" && r.city.trim());
  } catch { /* no data file: short list only */ }
  const known = new Set(rows.map((r) => low(r.city)));
  for (const c of INDIAN_CITIES_ALL) if (!known.has(low(c))) rows.push({ city: c, state: null });
  cache = rows.map((r) => ({ city: r.city, state: r.state || null, low: low(r.city), st: low(r.state) }));
  return cache;
}

/** Ranked city names for q, limited to `state` when it is an Indian state (prefix > word start > contains). */
export async function searchCities(q, state, limit = 60) {
  const list = await load();
  const st = low(state);
  const inState = st && st !== "outside india" ? list.filter((c) => c.st === st) : list;
  const pool = inState.length ? inState : list;
  const t = low(q);
  const alias = ALIASES[t] ? low(ALIASES[t]) : null;
  if (!t) return [...new Set(pool.map((c) => c.city))].sort((a, b) => a.localeCompare(b)).slice(0, limit);
  const scored = [];
  for (const c of pool) {
    let s = -1;
    if (alias && c.low === alias) s = 0;
    else if (c.low.startsWith(t)) s = 1;
    else if (c.low.includes(` ${t}`)) s = 2;
    else if (c.low.includes(t)) s = 3;
    if (s >= 0) scored.push([s, c.city.length, c.city]);
  }
  const out = [...new Set(scored.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2])).map((x) => x[2]))];
  return out.slice(0, limit);
}
