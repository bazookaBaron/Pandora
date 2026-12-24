import test from "node:test";
import assert from "node:assert/strict";
import { createPushSwitch } from "../src/lib/pushSwitch.js";

function rig(o = {}) {
  const r = { perm: "default", answer: "granted", mem: null, sub: null, saved: [], removed: [], gate: null, fail: null, ...o };
  const sw = createPushSwitch({
    permission: () => r.perm,
    askPermission: async () => (r.perm = r.answer),
    fetchKey: async () => ({ enabled: true, key: "k" }),
    getSub: async () => r.sub,
    subscribe: async () => (r.sub = { endpoint: "e", unsubscribe: async () => { r.sub = null; } }),
    save: async (s) => { if (r.gate) await r.gate; if (r.fail) throw r.fail; r.saved.push(s.endpoint); },
    remove: async (e) => { r.removed.push(e); },
    memory: { get: () => r.mem, set: (v) => { r.mem = v; } },
    timeoutMs: r.timeoutMs,
  });
  return { r, sw };
}

test("the switch is on before anything is saved, and stays on", async () => {
  let open; const { r, sw } = rig({ perm: "granted", gate: new Promise((f) => { open = f; }) });
  const p = sw.toggle();
  assert.equal(sw.get().status, "on");
  assert.deepEqual([r.saved.length, r.mem], [0, "pending"]);
  open(); await p;
  assert.deepEqual([sw.get().status, r.saved.length, r.mem], ["on", 1, "on"]);
});

test("page closed half way: the next visit shows it on and finishes the job", async () => {
  const { r, sw } = rig({ perm: "granted", mem: "pending" });
  assert.equal(sw.get().status, "on");
  await sw.start();
  assert.deepEqual([r.saved, r.mem, sw.get().status], [["e"], "on", "on"]);
});

test("closed before answering the permission question: off again", async () => {
  const { r, sw } = rig({ perm: "default", mem: "pending" });
  await sw.start();
  assert.deepEqual([sw.get().status, r.mem, r.saved.length], ["off", null, 0]);
});

test("permission refused", async () => {
  const { r, sw } = rig({ answer: "denied" });
  await sw.toggle();
  assert.deepEqual([sw.get().status, r.mem], ["denied", null]);
});

test("quick on-off-on ends as the last tap", async () => {
  const { r, sw } = rig({ perm: "granted" });
  await Promise.all([sw.toggle(), sw.toggle()]);
  assert.deepEqual([sw.get().status, r.sub, r.mem], ["off", null, "off"]);
  await Promise.all([sw.toggle(), sw.toggle(), sw.toggle()]);
  assert.equal(sw.get().status, "on");
  assert.ok(r.sub && r.mem === "on");
});

test("a failed save puts the switch back and says why; a slow one gives up", async () => {
  const { r, sw } = rig({ perm: "granted", fail: Object.assign(new Error("x"), { code: "endpoint_owned" }) });
  await sw.toggle();
  assert.deepEqual([sw.get().status, sw.get().error.code, r.mem], ["off", "endpoint_owned", null]);
  const slow = rig({ perm: "granted", gate: new Promise(() => {}), timeoutMs: 20 });
  await slow.sw.toggle();
  assert.equal(slow.sw.get().status, "off");
});

test("on page open: offline keeps it on, another account's device shows off", async () => {
  const a = rig({ perm: "granted", mem: "on", sub: { endpoint: "e" }, fail: new Error("offline") });
  await a.sw.start();
  assert.deepEqual([a.sw.get().status, a.r.mem], ["on", "on"]);
  const b = rig({ perm: "granted", sub: { endpoint: "e" }, fail: Object.assign(new Error("x"), { code: "endpoint_owned" }) });
  await b.sw.start();
  assert.equal(b.sw.get().status, "off");
});
