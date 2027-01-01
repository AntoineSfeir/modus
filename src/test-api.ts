/** Tests for the web app's API, with a pretend outside world. */

import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { createApi } from "./api.js";
import { Store } from "./db.js";
import { parseGoal } from "./goal.js";
import { lookupSources } from "./learn/lookup.js";
import { parseRules } from "./reason/rulefile.js";

const store = new Store(":memory:");
for (const r of parseRules("home: ?x made_in ?t :- ?x made_by ?c, ?c based_in ?t").rules) store.insertRule({ ...r, origin: "hand", status: "active" });
const say = (goal: string, source: string) =>
  store.insertFact({ ...parseGoal(goal), sourceDoc: source, evidenceQuote: "q", spanStart: 0, spanEnd: 1, confidence: 1, extractor: "test", validFrom: null, validTo: null });
say("zed made_by zedco", "a.txt");
say("zedco based_in leeds", "b.txt");

let reads = 0;
let release: () => void = () => {};
let slow = false;
const world = {
  reader: "test",
  find: async (name: string) => (name === "two" ? { pages: [], others: [{ id: "https://w.test/two_(band)", description: "a band" }, { id: "https://w.test/two_(film)", description: "a film" }] } : { pages: [`https://w.test/${name}`], others: [] }),
  pageOf: async () => null,
  fetch: async (url: string) => ({ url, text: url.includes("zedco") || url.includes("band") ? "Based in York." : "Made by Newco." }),
  read: async (p: { text: string }, _: string, relation: string) => {
    reads++;
    if (slow) await new Promise<void>((done) => (release = done));
    const object = relation === "based_in" ? "York" : "Newco";
    return { page_subject: "a thing", answers: p.text.includes(object) ? [{ object, quote: p.text, valid_from: null, valid_to: null }] : [] };
  },
};
const start = async (canRead: boolean) => {
  const server = createServer(createApi(store, { canRead, outside: { world, fetchJson: async () => ({ search: [] }) } }));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { server, port: (server.address() as AddressInfo).port };
};
const { server, port } = await start(true);
const base = `http://127.0.0.1:${port}`;
const post = (path: string, data: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(data) });
const get = async (path: string) => (await fetch(base + path)).json() as Promise<any>;
const lines = async (res: Response) => (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as any);

// ── Only this app may call it ────────────────────────────────────────────────
assert.equal((await post("/api/retract", { source: "a.txt" }, { origin: "https://evil.test" })).status, 403);
assert.equal((await post("/api/retract", { source: "a.txt" }, { origin: "http://localhost.evil.test" })).status, 403);
assert.equal((await post("/api/retract", { source: "a.txt" }, { "content-type": "text/plain" })).status, 415);
const asHost = (host: string) =>
  new Promise<number>((done) => request({ port, host: "127.0.0.1", path: "/api/graph", headers: { host } }, (r) => (r.resume(), done(r.statusCode!))).end());
assert.equal(await asHost("evil.test"), 403, "another name pointed at this computer");
assert.equal(await asHost("localhost:5173"), 200);
assert.equal((await get("/api/sources")).sources.length, 2);
assert.equal(store.retractions().length, 0);
assert.equal((await fetch(`${base}/api/doc?path=../.env`)).status, 403);
assert.equal((await fetch(`${base}/api/doc?path=.env`)).status, 403);
assert.equal((await post("/api/ask", { goal: "two words" })).status, 400);

// ── What if, and undo ────────────────────────────────────────────────────────
{
  const facts = store.factCount();
  const imagined = (await (await post("/api/what-if", { remove: parseGoal("zed made_by zedco") })).json()) as any;
  assert.deepEqual(imagined.lost.map((c: any) => c.relation).sort(), ["made_by", "made_in"]);
  const without = (await (await post("/api/what-if", { source: "b.txt" })).json()) as any;
  assert.deepEqual(without.lost.map((c: any) => c.relation).sort(), ["based_in", "made_in"]);
  assert.equal(store.factCount(), facts);
  assert.equal(store.retractions().length, 0, "imagining changes nothing");
  assert.equal((await post("/api/what-if", { source: "nowhere" })).status, 404);

  const ask = async () => ((await (await post("/api/ask", { goal: "zed made_in ?t" })).json()) as any).answers.length;
  assert.equal(await ask(), 1);
  assert.equal((await post("/api/retract", { source: "b.txt" })).status, 200);
  assert.equal(await ask(), 0);
  assert.equal((await get("/api/sources")).sources.find((s: any) => s.source === "b.txt").retracted, true);
  assert.equal((await post("/api/restore", { source: "b.txt" })).status, 200);
  assert.equal(await ask(), 1);
}

// ── Looking things up ────────────────────────────────────────────────────────
{
  const plan = (await (await post("/api/needs", { goal: "new made_in ?t" })).json()) as any;
  assert.deepEqual(plan, { wikidata: [], web: [{ subject: "new", relation: "made_by" }], canRead: true });
  assert.equal(reads, 0, "planning sends nothing");

  const free = await lines(await post("/api/learn", { goal: "new made_in ?t" }));
  assert.deepEqual(free.map((l) => l.type), ["done"]);
  assert.equal(reads, 0, "pages aren't read unless allowed");

  const two = await lines(await post("/api/learn", { goal: "two based_in ?t", web: true }));
  assert.equal(two[1].result.kind, "ambiguous");
  assert.equal(two.at(-1).proved, false);
  assert.equal(reads, 0);
  const picked = await lines(await post("/api/learn", { goal: "two based_in ?t", web: true, pins: { two: "https://w.test/two_(band)" } }));
  assert.deepEqual(picked.map((l) => l.type), ["looking", "step", "done"]);
  assert.equal(picked.at(-1).proved, true);
  assert.equal((await post("/api/learn", { goal: "two based_in ?t", web: true, pins: { two: "file:///etc/passwd" } })).status, 400);
}
{
  await post("/api/retract", { source: "https://w.test/two_(band)" });
  const again = await lines(await post("/api/learn", { goal: "two based_in ?t", web: true, pins: { two: "https://w.test/two_(band)" } }));
  assert.match(again[1].result.why, /stopped using/, "an undone source stays undone");
}
{
  // Leaving stops it: the next fact is never looked up. Only one runs at a time.
  slow = true;
  const before = reads;
  const leave = new AbortController();
  const going = fetch(`${base}/api/learn`, { method: "POST", signal: leave.signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ goal: "new made_in ?t", web: true }) });
  const res = await going;
  while (reads === before) await new Promise((d) => setTimeout(d, 5));
  assert.equal((await post("/api/learn", { goal: "zed made_in ?t", web: true })).status, 409);
  leave.abort();
  await res.text().catch(() => {});
  await new Promise((d) => setTimeout(d, 50));
  slow = false;
  release();
  await new Promise((d) => setTimeout(d, 50));
  assert.equal(reads, before + 1);
  assert.equal((await post("/api/learn", { goal: "zed made_in ?t", web: true })).status, 200, "and another can start");
}
{
  const other = await start(false);
  const res = await fetch(`http://127.0.0.1:${other.port}/api/learn`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ goal: "q made_in ?t", web: true }) });
  assert.equal(res.status, 400, "no key, no reading");
  other.server.close();
}
{
  const s = new Store(":memory:");
  s.insertRule({ ...parseRules("based: ?x based_in ?t :- ?x owned_by ?o, ?o based_in ?t").rules[0]!, origin: "hand", status: "active" });
  const can = () => lookupSources(s, { web: true, world }).canLookUp("based_in");
  assert.equal(can(), false, "only a rule ever says so");
  s.insertFact({ ...parseGoal("a based_in b"), sourceDoc: null, evidenceQuote: null, spanStart: null, spanEnd: null, confidence: 1, extractor: "test", validFrom: null, validTo: null });
  assert.equal(can(), true, "sources say so too");
}
server.close();
server.closeAllConnections();
console.log("All API tests passed.");
