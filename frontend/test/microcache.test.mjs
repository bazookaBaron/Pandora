import test from "node:test";
import assert from "node:assert/strict";
import { cached, invalidate, hasFresh } from "../lib/microCache.js";
import { makeSemaphore } from "../lib/semaphore.js";

test("invalidate during an in-flight build prevents storing stale data", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const p = cached("gen:k", 60000, async () => { await gate; return "stale"; });
  invalidate("gen:");
  release();
  assert.equal(await p, "stale"); // the caller still gets its answer...
  assert.equal(hasFresh("gen:k"), false); // ...but it was not cached
});

test("LRU: a touched entry survives namespace eviction", async () => {
  for (let i = 0; i < 150; i++) await cached(`lru:${i}`, 60000, () => i);
  await cached("lru:0", 60000, () => "x"); // touch oldest
  await cached("lru:new", 60000, () => "n"); // forces one eviction
  assert.equal(hasFresh("lru:0"), true);
  assert.equal(hasFresh("lru:1"), false);
});

test("one namespace cannot evict another", async () => {
  await cached("keep:a", 60000, () => 1);
  for (let i = 0; i < 400; i++) await cached(`flood:${i}`, 60000, () => i);
  assert.equal(hasFresh("keep:a"), true);
});

test("semaphore: aborted waiter leaves the queue", async () => {
  const s = makeSemaphore(1);
  await s.acquire();
  const ac = new AbortController();
  const w = s.acquire({ signal: ac.signal });
  assert.equal(s.pending, 1);
  ac.abort();
  await assert.rejects(w);
  assert.equal(s.pending, 0);
  s.release();
  assert.equal(s.available, 1);
});
