import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const quoted = (s) => [...s.matchAll(/["']([a-z_]+)["']/g)].map((m) => m[1]);

test("every section the site sends is accepted by the server and by the ui_events check", () => {
  const server = quoted(read("../server.js").match(/const UI_SECTIONS = new Set\(\[([^\]]*)\]/)[1]);
  const db = quoted(read("../../sql/83_ui_events_sections.sql").match(/section IN \(([^)]*)\)/)[1]);
  const site = [...read("../src/lib/sections.js").matchAll(/\bid: '([a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(site.includes("home") && site.includes("market"));
  for (const s of site) assert.ok(server.includes(s), `server.js drops ${s}`);
  for (const s of server) assert.ok(db.includes(s), `the database rejects ${s}`);
});
