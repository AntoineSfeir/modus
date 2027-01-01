/** Tests for looking up missing facts, against a pretend Wikidata. */

import assert from "node:assert/strict";
import { Store } from "./db.js";
import { parseGoal } from "./goal.js";
import { learnConcept } from "./evolve/concept.js";
import { Chainer } from "./reason/chainer.js";
import { learn } from "./learn/learn.js";
import { needs } from "./learn/needs.js";
import { excerpt, pageText, Web, type Reading } from "./learn/web.js";
import { Wikidata } from "./learn/wikidata.js";
import { parseRules } from "./reason/rulefile.js";

const item = (id: string) => ({ snaktype: "value", datavalue: { type: "wikibase-entityid", value: { id } } });
const time = (t: string, precision: number) => ({ snaktype: "value", datavalue: { type: "time", value: { time: t, precision } } });
const entry = (label: string, claims: Record<string, unknown[]> = {}, description = "") => ({
  labels: { en: { value: label } }, descriptions: { en: { value: description } },
  claims: Object.fromEntries(Object.entries(claims).map(([p, list]) => [p, list.map((s) => ({ id: "s", rank: "normal", ...(s as object) }))])),
});
const entries: Record<string, ReturnType<typeof entry>> = {
  Q1: entry("Swans", { P740: [{ mainsnak: item("Q10") }] }, "a band"),
  Q2: entry("Swans", { P740: [{ mainsnak: item("Q11") }] }, "a football club"),
  Q3: entry("Swans", {}, "a genus of birds"),
  Q4: entry("Wire", { P740: [{ mainsnak: item("Q10") }, { mainsnak: item("Q11"), rank: "deprecated" }] }, "a band"),
  Q10: entry("Oldtown", { P17: [{ mainsnak: item("Q20"), qualifiers: { P582: [time("+1990-00-00T00:00:00Z", 9)] } }, { mainsnak: item("Q21"), qualifiers: { P580: [time("+1991-02-00T00:00:00Z", 10)] } }] }),
  Q11: entry("Elsewhere"), Q20: entry("Oldland"), Q21: entry("Newland"),
};
const calls: URL[] = [];
const fake = async (raw: string) => {
  const url = new URL(raw);
  calls.push(url);
  const q = url.searchParams;
  if (q.get("action") === "wbsearchentities") {
    const text = q.get("search")!.toLowerCase();
    return { search: Object.entries(entries).filter(([, e]) => e.labels.en.value.toLowerCase().startsWith(text)).map(([id, e]) => ({ id, match: { text: e.labels.en.value } })) };
  }
  return { entities: Object.fromEntries(q.get("ids")!.split("|").map((id) => [id, entries[id]])) };
};
const properties = new Map([["formed_in", "P740"], ["country", "P17"]]);
const has = (r: string) => properties.has(r);
const fresh = () => {
  const s = new Store(":memory:");
  for (const r of parseRules("from: ?b from_country ?c :- ?b formed_in ?t, ?t country ?c").rules) s.insertRule({ ...r, origin: "hand", status: "active" });
  return s;
};

{
  const s = fresh();
  const goal = parseGoal("wire from_country ?c");
  assert.deepEqual(needs(s, goal, has).map((n) => `${n.subject} ${n.relation}`), ["wire formed_in"]);
  const w = new Wikidata(fake, new Map(), 0);
  const r = await learn(s, goal, has, (n, r) => w.lookUp(n, properties.get(r)!));
  assert.deepEqual(r.steps.map((x) => `${x.need.subject} ${x.need.relation}`), ["wire formed_in", "oldtown country"], "one fact leads to the next");
  assert.deepEqual(r.answers.map((a) => a.bindings["?c"]).sort(), ["newland", "oldland"]);
  const dates = Object.fromEntries(r.answers.map((a) => [a.bindings["?c"], a.interval]));
  assert.deepEqual(dates, { oldland: { from: null, to: "1990-12-31" }, newland: { from: "1991-02-01", to: null } });
  assert.deepEqual(w.asked, ["wire"], "places a statement points at needn't be searched for by name");
  const before = calls.length;
  await learn(s, goal, has, (n, r) => w.lookUp(n, properties.get(r)!));
  assert.equal(calls.length, before, "what has been learned isn't looked up again");
}
{
  const s = fresh();
  const w = new Wikidata(fake, new Map(), 0);
  const r = await learn(s, parseGoal("swans from_country ?c"), has, (n, r) => w.lookUp(n, properties.get(r)!));
  assert.equal(r.answers.length, 0);
  assert.equal(s.factCount(), 0, "an ambiguous name stores nothing");
  const result = r.steps[0]!.result;
  assert.deepEqual(result.kind === "ambiguous" && result.choices.map((c) => c.id), ["Q1", "Q2"], "birds aren't formed anywhere");
  const pinned = new Wikidata(fake, new Map([["swans", "Q1"]]), 0);
  assert.equal((await learn(s, parseGoal("swans from_country ?c"), has, (n, r) => pinned.lookUp(n, properties.get(r)!))).answers.length, 2);
}
{
  const s = fresh();
  const w = new Wikidata(fake, new Map(), 0);
  const r = await learn(s, parseGoal("wir from_country ?c"), has, (n, r) => w.lookUp(n, properties.get(r)!));
  assert.equal(r.steps[0]!.result.kind, "nothing", "a name that only starts the same is not a match");
  assert.deepEqual(r.answers, []);
}

// ── Web pages ────────────────────────────────────────────────────────────────
assert.equal(
  pageText('<nav>Menu</nav><script>x<y</script><p>Made&nbsp;by <b>Smith &amp; Co</b><sup class="reference">[1]</sup>.</p><p>Since&#32;1970</p>'),
  "Made by Smith & Co.\nSince 1970",
);
assert.equal(pageText(`<b data-x='{"a":"<i>"}'>Zed</b> isn't < 5`), "Zed isn't < 5", "markup hidden in attributes isn't text");
{
  const answer = (object: string, quote: string) => ({ object, quote, valid_from: null, valid_to: "sometime" });
  const read = async (answers: Reading["answers"]) => {
    const web = new Web({
      reader: "test",
      pageOf: async () => null,
      find: async () => ({ pages: ["https://a.test/1"], others: [] }),
      fetch: async (url) => ({ url, text: "The Zed is a synth. It was built by Zed Works, Ltd. in Leeds." }),
      read: async () => ({ page_subject: "a synth", answers }),
    });
    const r = await web.lookUp("zed", "made_by");
    return { got: r.kind === "found" ? r.facts.map((f) => f.object) : r.kind, rejected: web.rejected.length, facts: r.kind === "found" ? r.facts : [] };
  };
  const good = await read([answer("Zed Works", "It was built by Zed Works, Ltd.")]);
  assert.deepEqual(good.got, ["Zed Works"]);
  assert.deepEqual(good.facts[0]!.interval, { from: null, to: null }, "a date that isn't one is dropped");
  assert.deepEqual(await read([answer("Zed Works", "Zed Works built the Zed.")]), { got: "nothing", rejected: 1, facts: [] }, "a made-up quote");
  assert.deepEqual(await read([answer("Yamaha", "It was built by Zed Works")]), { got: "nothing", rejected: 1, facts: [] }, "a real quote that doesn't say so");
  assert.equal((await read([answer("Zed Work", "built by Zed Works")])).got, "nothing", "half a word isn't a match");
  assert.equal((await read([])).got, "nothing");
}

{
  // A name shared by several things.
  const seen: string[] = [];
  const others = [{ id: "https://a.test/band", description: "a band" }, { id: "https://a.test/book", description: "a book" }];
  const world = (main: string[]) => ({
    reader: "test",
    find: async () => ({ pages: main, others }),
    pageOf: async (q: string) => `https://a.test/${q}`,
    fetch: async (url: string) => (seen.push(url), { url, text: url.endsWith("main") ? "A metal." : "Formed in 1967." }),
    read: async (p: { text: string }) => ({ page_subject: "", answers: p.text.includes("1967") ? [{ object: "1967", quote: "Formed in 1967", valid_from: null, valid_to: null }] : [] }),
  });
  assert.equal((await new Web(world([])).lookUp("zed", "formed_in")).kind, "ambiguous");
  assert.deepEqual(seen, [], "nothing is read, or paid for, until it's clear which is meant");
  assert.equal((await new Web(world(["https://a.test/main"])).lookUp("zed", "formed_in")).kind, "ambiguous", "the usual meaning doesn't say, so perhaps another was meant");
  assert.equal((await new Web(world([]), [], new Map([["zed", "https://a.test/band"]])).lookUp("Zed", "formed_in")).kind, "found");
  assert.equal((await new Web(world([]), [], new Map([["zed", "Q5"]])).lookUp("zed", "formed_in")).kind, "found");
  assert.deepEqual(seen.slice(-2), ["https://a.test/band", "https://a.test/Q5"]);
}
{
  const filler = Array.from({ length: 400 }, (_, i) => `Paragraph ${i} talks about the weather and other matters at some length.`);
  filler[300] = "The sleeve was photographed by Ann Lee.";
  const page = ["Zed is an album.", ...filler].join("\n");
  const part = excerpt(page, "zed", "photographed_by", 5000);
  assert.ok(part.length < 5300 && part.startsWith("Zed is an album.") && part.includes("Ann Lee"));
  assert.ok(part.includes("[…]"), "gaps are marked");
  assert.equal(excerpt("short", "a", "b"), "short");
}

// ── Concepts from examples ───────────────────────────────────────────────────
{
  const s = new Store(":memory:");
  const say = (text: string) => s.insertFact({ ...parseGoal(text), sourceDoc: null, evidenceQuote: null, spanStart: null, spanEnd: null, confidence: 1, extractor: "test", validFrom: null, validTo: null });
  s.setComplete("window");
  // Dark = no window and bigger than 10. Even rooms have windows; size is the number.
  const rooms = Array.from({ length: 40 }, (_, i) => ({ name: `r${i}`, size: (i * 7) % 20, window: i % 2 === 0 }));
  for (const r of rooms) {
    say(`${r.name} type room`);
    say(`${r.name} size ${r.size}`);
    if (r.window) say(`${r.name} window w${r.name}`);
  }
  const isDark = (r: (typeof rooms)[number]) => !r.window && r.size > 10;
  const examples = rooms.slice(0, 24).map((r) => ({ name: r.name, positive: isDark(r) }));
  const learned = learnConcept(s, { relation: "dark", object: "yes" }, examples);
  assert.equal(learned.length, 1);
  assert.ok(learned[0]!.confidence < 1, "a few examples never make it certain");
  for (const r of learned) s.insertRule({ name: r.name, head: r.head, body: r.body, confidence: r.confidence, origin: "mined", status: "active" });
  const c = new Chainer(s);
  for (const r of rooms.slice(24)) {
    assert.equal(c.query(parseGoal(`${r.name} dark yes`)).length > 0, isDark(r), `unseen ${r.name}`);
  }
  s.setComplete("window", false);
  const without = learnConcept(s, { relation: "dark2", object: "yes" }, examples, ["dark"]);
  assert.ok(without.every((r) => r.body.every((l) => !l.not)), "absence isn't evidence unless the records are complete");
  const noise = examples.map((e, i) => ({ ...e, positive: i % 12 === 0 }));
  assert.deepEqual(learnConcept(s, { relation: "x", object: "yes" }, noise, ["dark"]), [], "two examples are not a pattern");
}

console.log("All learning tests passed.");
