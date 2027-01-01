/** Tests for the saturating engine: recursion, absence, counting, arithmetic, and time. */

import assert from "node:assert/strict";
import { Store } from "./db.js";
import { parseGoal } from "./goal.js";
import { Chainer, renderProof } from "./reason/chainer.js";
import { whatIf } from "./reason/impact.js";
import { subtract } from "./reason/interval.js";
import { parseRules } from "./reason/rulefile.js";

interface FactOptions { from?: string; to?: string; confidence?: number; doc?: string }

function world(rules: string, facts: (string | [string, FactOptions])[] = []): Store {
  const s = new Store(":memory:");
  const parsed = parseRules(rules);
  parsed.complete.forEach((r) => s.setComplete(r));
  for (const r of parsed.rules) s.insertRule({ ...r, origin: "hand", status: "active" });
  for (const f of facts) {
    const [text, o] = typeof f === "string" ? [f, {} as FactOptions] : f;
    s.insertFact({
      ...parseGoal(text), sourceDoc: o.doc ?? null, evidenceQuote: null, spanStart: null, spanEnd: null,
      confidence: o.confidence ?? 1, extractor: "test", validFrom: o.from ?? null, validTo: o.to ?? null,
    });
  }
  return s;
}
const ask = (s: Store, goal: string, at?: string) =>
  new Chainer(s).query(parseGoal(goal), { at: at ?? null }).map((a) => Object.values(a.bindings).join(",")).sort();

// ── Recursion goes as far as it needs to, and loops end ──────────────────────
{
  const s = world("reach1: ?a reaches ?b :- ?a next ?b\nreach2: ?a reaches ?c :- ?a next ?b, ?b reaches ?c",
    Array.from({ length: 60 }, (_, i) => `n${i} next n${(i + 1) % 60}`));
  assert.equal(ask(s, "n0 reaches ?x").length, 60, "a 60-step loop is followed all the way round");
}

// ── Absence ──────────────────────────────────────────────────────────────────
{
  const rules = "stuck: ?r stuck yes :- ?r type room, not ?r has_door ?any";
  const facts = ["kitchen type room", "cell type room", "kitchen has_door d1"];
  const open = world(rules, facts);
  const c = new Chainer(open);
  assert.deepEqual(c.query(parseGoal("?r stuck yes")), [], "unknown is not no");
  assert.deepEqual(c.unknown, ["has_door"], "and it says what it would need to know");
  const s = world(`complete: has_door\n${rules}`, facts);
  assert.deepEqual(ask(s, "?r stuck yes"), ["cell"]);
  assert.match(renderProof(new Chainer(s).query(parseGoal("cell stuck yes"))[0]!.proof), /no record that cell has_door anything/);
}
{
  // Retracting a source leaves a gap, so absence can no longer be concluded;
  // imagining the door gone does not.
  const s = world("complete: has_door\nstuck: ?r stuck yes :- ?r type room, not ?r has_door ?any",
    ["kitchen type room", ["kitchen has_door d1", { doc: "plan" }]]);
  const imagined = whatIf(s, { remove: [parseGoal("kitchen has_door ?d")] });
  assert.deepEqual(imagined.gained.map((g) => g.relation), ["stuck"]);
  assert.deepEqual(ask(s, "?r stuck yes"), [], "imagining changed nothing");
  assert.equal(ask(s, "kitchen has_door ?d").length, 1);
  s.retractSource("plan");
  assert.deepEqual(ask(s, "?r stuck yes"), [], "a withdrawn plan proves nothing about doors");
}
{
  // A derived relation is only as complete as what it's derived from.
  const rules = (c: string) => `complete: ${c}\nout: ?r has_exit ?d :- ?r has_door ?d, ?d leads outside\nstuck: ?r stuck yes :- ?r type room, not ?r has_exit ?any`;
  const facts = ["cell type room", "cell has_door d1"];
  assert.deepEqual(ask(world(rules("has_exit, has_door"), facts), "?r stuck yes"), []);
  assert.deepEqual(ask(world(rules("has_exit, has_door, leads"), facts), "?r stuck yes"), ["cell"]);
}
{
  const s = world("complete: p, q\na: ?x p yes :- ?x n yes, not ?x q yes\nb: ?x q yes :- ?x n yes, not ?x p yes", ["a n yes"]);
  const c = new Chainer(s);
  assert.deepEqual(c.query(parseGoal("a p ?y")), []);
  assert.equal(c.problems.length, 2, "circular denials are refused, not guessed at");
}

// ── Time ─────────────────────────────────────────────────────────────────────
assert.deepEqual(subtract({ from: null, to: null }, [{ from: "2020-03-01", to: "2020-12-31" }]), [
  { from: null, to: "2020-02-29" }, { from: "2021-01-01", to: null },
]);
{
  const s = world("complete: works_for\nfree: ?p free yes :- ?p type person, not ?p works_for ?any\nbusy: ?c staff ?n :- ?c type company, count(?c employs ?p) = ?n\ncomplete: employs\nemp: ?c employs ?p :- ?p works_for ?c",
    ["ann type person", "acme type company",
     ["ann works_for acme", { from: "2010-01-01", to: "2012-06-30" }], ["bob works_for acme", { from: "2012-01-01" }]]);
  assert.deepEqual(["2009-12-31", "2010-01-01", "2012-06-30", "2012-07-01"].map((d) => ask(s, "ann free yes", d).length), [1, 0, 0, 1]);
  assert.deepEqual(["2009-01-01", "2011-01-01", "2012-03-01", "2013-01-01"].map((d) => ask(s, "acme staff ?n", d)), [["0"], ["1"], ["2"], ["1"]]);
}

// ── Numbers ──────────────────────────────────────────────────────────────────
{
  const s = world(`
    complete: has_room, area, seats
    total: ?f total ?a :- ?f type floor, sum(?f has_room ?r, area) = ?a
    most:  ?f biggest ?a :- ?f type floor, max(?f has_room ?r, area) = ?a
    each:  ?f per_seat ?x :- ?f total ?a, ?f seats ?n, ?a / ?n = ?x
    small: ?r small yes :- ?a < 10, ?r area ?a
    pair:  ?a same_size ?b :- ?a area ?x, ?b area ?x, ?a != ?b`,
    ["g type floor", "g has_room a", "g has_room b", "g has_room c", "a area 9.5", "b area 9.5", "c area 20.1", "g seats 4",
     "h type floor", "h has_room d"]);
  assert.deepEqual(ask(s, "g total ?x"), ["39.1"], "equal areas are both counted");
  assert.deepEqual(ask(s, "g biggest ?x"), ["20.1"]);
  assert.deepEqual(ask(s, "g per_seat ?x"), ["9.775"]);
  assert.deepEqual(ask(s, "h total ?x"), [], "a room of unknown size makes the total unknown");
  assert.deepEqual(ask(s, "?r small yes"), ["a", "b"]);
  assert.deepEqual(ask(s, "?a same_size ?b"), ["a,b", "b,a"]);
}
{
  const s = world("grow: ?x n ?z :- ?x n ?y, ?y + 1 = ?z", ["a n 1"]);
  const c = new Chainer(s);
  c.query(parseGoal("a n ?v"));
  assert.ok(c.truncated, "counting forever stops, and says so");
}
{
  const s = world("complete: has\nboth: ?x sure ?n :- ?x type t, count(?x has ?y) = ?n",
    ["a type t", ["a has p", { confidence: 0.5 }], ["a has q", { confidence: 0.8 }]]);
  assert.ok(Math.abs(new Chainer(s).query(parseGoal("a sure 2"))[0]!.confidence - 0.4) < 1e-9, "a count is as sure as all it counted");
}
for (const bad of ["r: ?x p ?y :- ?x q yes", "r: ?x p yes :- ?x q yes, ?z < 3", "r: ?x p yes :- ?x q yes, not ?z r ?w, ?z != ?x", "nonsense"]) {
  assert.throws(() => parseRules(bad), Error, bad);
}

// ── Against brute force: random graphs, reachability, its absence, and counts ─
{
  let seed = 7;
  const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const days = ["2020-01-01", "2020-01-10", "2020-01-11", "2020-02-01", "2020-03-15"];
  for (let trial = 0; trial < 300; trial++) {
    const n = 3 + rand(5);
    const edges: { a: number; b: number; from?: string; to?: string }[] = [];
    for (let k = rand(2 * n); k >= 0; k--) {
      const [x, y] = [days[rand(5)]!, days[rand(5)]!].sort() as [string, string];
      edges.push({ a: rand(n), b: rand(n), ...(rand(3) ? { from: x } : {}), ...(rand(3) ? { to: y } : {}) });
    }
    const s = world(`
      complete: edge, reaches, node
      one:  ?a reaches ?b :- ?a edge ?b
      more: ?a reaches ?c :- ?a reaches ?b, ?b reaches ?c
      cut:  ?a cut_from ?b :- ?a node yes, ?b node yes, not ?a reaches ?b
      size: ?a count ?k :- ?a node yes, count(?a reaches ?b) = ?k`,
      [...Array.from({ length: n }, (_, i) => `n${i} node yes`),
       ...edges.map((e): [string, FactOptions] => [`n${e.a} edge n${e.b}`, { from: e.from, to: e.to }])]);
    const c = new Chainer(s);
    const at = ["2019-06-01", ...days, "2020-02-15", "2021-01-01"][rand(8)]!;
    const live = edges.filter((e) => (!e.from || e.from <= at) && (!e.to || at <= e.to));
    for (let i = 0; i < n; i++) {
      const seen = new Set<number>();
      const todo = [i];
      for (let x = todo.pop(); x !== undefined; x = todo.pop())
        for (const e of live) if (e.a === x && !seen.has(e.b)) { seen.add(e.b); todo.push(e.b); }
      const get = (rel: string) => c.query(parseGoal(`n${i} ${rel} ?x`), { at }).map((a) => a.bindings["?x"]!).sort();
      const names = (f: (j: number) => boolean) => Array.from({ length: n }, (_, j) => j).filter(f).map((j) => `n${j}`);
      assert.deepEqual(get("reaches"), names((j) => seen.has(j)), `trial ${trial}`);
      assert.deepEqual(get("cut_from"), names((j) => !seen.has(j)), `trial ${trial}`);
      assert.deepEqual(get("count"), [String(seen.size)], `trial ${trial}`);
    }
  }
}

console.log("All model tests passed.");
