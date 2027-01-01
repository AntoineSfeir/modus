/**
 * Regression tests: each block pins a bug that once made modus lose facts,
 * overstate its confidence, or misreport its own history. Offline, in-memory.
 */

import assert from "node:assert/strict";
import { Store } from "./db.js";
import { evolve } from "./evolve/evolve.js";
import { benchmark } from "./evolve/benchmark.js";
import { grade } from "./evolve/grade.js";
import type { CandidateRule } from "./evolve/mine.js";
import { Chainer } from "./reason/chainer.js";
import { sweep } from "./reason/consistency.js";
import { retractionImpact } from "./reason/impact.js";
import { TypeSystem } from "./reason/types.js";
import type { Atom } from "./types.js";

const atom = (s: string): Atom => {
  const [subject, relation, object] = s.split(" ") as [string, string, string];
  return { subject, relation, object };
};

function addFact(
  store: Store,
  triple: string,
  opts: { doc?: string; confidence?: number; from?: string; to?: string } = {},
): number {
  return store.insertFact({
    ...atom(triple),
    sourceDoc: opts.doc ?? "doc",
    evidenceQuote: null,
    spanStart: null,
    spanEnd: null,
    confidence: opts.confidence ?? 1,
    extractor: "seed",
    validFrom: opts.from ?? null,
    validTo: opts.to ?? null,
  });
}

function addRule(store: Store, name: string, head: string, body: string[], confidence = 1): number {
  return store.insertRule({
    name,
    head: atom(head),
    body: body.map(atom),
    confidence,
    origin: "hand",
    status: "active",
  });
}

const near = (actual: number, expected: number, msg: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${msg}: expected ${expected}, got ${actual}`);

function withStore(fn: (store: Store) => void): void {
  const store = new Store(":memory:");
  try {
    fn(store);
  } finally {
    store.close();
  }
}

// ── Aliases ──────────────────────────────────────────────────────────────────

// Facts stored before and after the alias are both found, under either name.
withStore((s) => {
  addFact(s, "va signed_to copper");
  s.addAlias("va", "velvet");
  addFact(s, "va performs_at saturn");
  for (const name of ["va", "velvet"]) {
    for (const [rel, obj] of [["signed_to", "copper"], ["performs_at", "saturn"]] as const) {
      const [answer] = new Chainer(s).query(atom(`${name} ${rel} ?o`));
      assert.equal(answer?.bindings["?o"], obj, `${name} ${rel} survives aliasing`);
    }
  }
  assert.ok(s.allFacts().every((f) => f.subject === "velvet"), "listings use the canonical name");
});

// Facts under different names join, in object position and in rule constants.
withStore((s) => {
  addFact(s, "band signed_to cw");
  addFact(s, "meridian acquired copper");
  addRule(s, "roster", "?a signed_to ?b", ["?a signed_to ?l", "?b acquired ?l"]);
  addRule(s, "special", "cw is_label yes", ["?b acquired cw"]);
  s.addAlias("cw", "copper");
  assert.equal(new Chainer(s).query(atom("band signed_to meridian")).length, 1, "join across alias");
  assert.equal(new Chainer(s).query(atom("copper is_label yes")).length, 1, "alias in a rule");
});

// Re-pointing a canonical name carries its existing aliases along.
withStore((s) => {
  addFact(s, "a likes x");
  s.addAlias("a", "b");
  s.addAlias("b", "c");
  for (const name of ["a", "b", "c"]) {
    assert.equal(new Chainer(s).query(atom(`${name} likes ?o`)).length, 1, `chained alias ${name}`);
  }
});

// One document stating a claim under two names is one piece of evidence.
withStore((s) => {
  addFact(s, "a likes x", { confidence: 0.5 });
  addFact(s, "b likes x", { confidence: 0.5 });
  s.addAlias("a", "b");
  near(new Chainer(s).query(atom("b likes x"))[0]!.confidence, 0.5, "same claim, same document");
});

// ── Search limits ────────────────────────────────────────────────────────────

// A contradiction past the 50th fact is still found, and all answers returned.
withStore((s) => {
  s.addConstraint("located_in");
  for (let i = 0; i < 300; i++) addFact(s, `venue${i} located_in city`);
  addFact(s, "zz located_in a");
  addFact(s, "zz located_in b");
  const { contradictions, incomplete } = sweep(s);
  assert.deepEqual(contradictions.map((c) => c.subject), ["zz"], "late contradiction found");
  assert.equal(incomplete.length, 0, "sweep was complete");
  const chainer = new Chainer(s);
  assert.equal(chainer.query(atom("?s located_in ?o")).length, 302, "no silent answer cap");
  assert.equal(chainer.truncated, false);
});

// Hitting a limit is reported, not passed off as a full result.
withStore((s) => {
  s.addConstraint("likes");
  for (let i = 0; i < 2100; i++) addFact(s, `hub likes x${i}`);
  const chainer = new Chainer(s);
  chainer.query(atom("hub likes ?o"));
  assert.equal(chainer.truncated, true, "truncation is visible");
  chainer.query(atom("hub likes x1"));
  assert.equal(chainer.truncated, false, "and resets between queries");
});
withStore((s) => {
  s.addConstraint("likes");
  // 50 × 50 routes to a single conclusion: over the limit, nothing contradictory.
  for (let i = 0; i < 50; i++) {
    addFact(s, `hub a m${i}`);
    addFact(s, `hub b n${i}`);
  }
  addRule(s, "wide", "?x likes thing", ["?x a ?y", "?x b ?z"]);
  const { contradictions, incomplete } = sweep(s);
  assert.equal(contradictions.length, 0);
  assert.deepEqual(incomplete, [{ relation: "likes", subject: "hub" }], "incomplete sweep says so");
});

// A conflict that only a weaker proof overlaps with is still a conflict.
withStore((s) => {
  s.addConstraint("in");
  addFact(s, "v in a", { doc: "d1", confidence: 0.9, to: "2020-01-01" });
  addFact(s, "v in a", { doc: "d2", confidence: 0.5, from: "2024-01-01" });
  addFact(s, "v in b", { from: "2023-01-01" });
  assert.equal(sweep(s).contradictions.length, 1, "every proof's interval is considered");
});

// ── Confidence ───────────────────────────────────────────────────────────────

// One fact reached through two rules is still one fact.
withStore((s) => {
  addFact(s, "a p b", { confidence: 0.5 });
  addRule(s, "r1", "?x q ?y", ["?x p ?y"]);
  addRule(s, "r2", "?x q ?y", ["?x p ?y"]);
  const [answer] = new Chainer(s).query(atom("a q ?y"));
  near(answer!.confidence, 0.5, "shared evidence counted once");
  assert.equal(answer!.proofCount, 2);
});

// Partly shared evidence: 0.5 × (1 − (1 − 0.8)(1 − 0.6)) = 0.46.
withStore((s) => {
  addFact(s, "x shared y", { confidence: 0.5 });
  addFact(s, "x left y", { confidence: 0.8 });
  addFact(s, "x right y", { confidence: 0.6 });
  addRule(s, "l", "?x q ?y", ["?x left ?y", "?x shared ?y"]);
  addRule(s, "r", "?x q ?y", ["?x right ?y", "?x shared ?y"]);
  near(new Chainer(s).query(atom("x q y"))[0]!.confidence, 0.46, "partial overlap");
});

// Separate documents still corroborate: 1 − (1 − 0.8)² = 0.96.
withStore((s) => {
  addFact(s, "x q y", { doc: "d1", confidence: 0.8 });
  addFact(s, "x q y", { doc: "d2", confidence: 0.8 });
  near(new Chainer(s).query(atom("x q y"))[0]!.confidence, 0.96, "independent sources");
});

// Going round in circles is not corroboration.
withStore((s) => {
  addFact(s, "a knows b", { confidence: 0.5 });
  addRule(s, "sym", "?x knows ?y", ["?y knows ?x"]);
  const [answer] = new Chainer(s).query(atom("a knows ?y"));
  near(answer!.confidence, 0.5, "circular proof");
  assert.equal(answer!.proofCount, 1);
});

// ── Rule identity and lineage ────────────────────────────────────────────────

// Upserts return the row they touched, not the last row inserted.
withStore((s) => {
  const one = addRule(s, "one", "?x q ?y", ["?x p ?y"]);
  addRule(s, "two", "?x r ?y", ["?x p ?y"]);
  assert.equal(addRule(s, "one", "?x q ?y", ["?x p ?y"]), one, "rule id is stable");
  const first = addFact(s, "a p b");
  addFact(s, "c p d");
  assert.equal(addFact(s, "a p b"), first, "fact id is stable");
});

// An LLM proposal is recorded as such, and can't overwrite a rule by name.
withStore((s) => {
  addFact(s, "a p b");
  const hand = addRule(s, "infer", "?x unrelated ?y", ["?x p ?y"]);
  s.insertEvalQuestion(atom("a q ?y"), [{ "?y": "b" }]);
  const proposal: CandidateRule = {
    name: "infer",
    head: atom("?x q ?y"),
    body: [atom("?x p ?y")],
    confidence: 0.8,
    shape: "custom",
    origin: "llm",
  };
  const report = evolve(s, { proposer: () => [proposal] });
  assert.equal(report.after.correct, 1);
  const rules = s.allRules();
  assert.equal(rules.find((r) => r.id === hand)?.head.relation, "unrelated", "hand rule untouched");
  const added = rules.find((r) => r.id !== hand);
  assert.equal(added?.origin, "llm", "origin recorded");
  assert.deepEqual(
    s.lineage().map((e) => [e.ruleId, e.event]),
    ["proposed", "validated", "activated"].map((e) => [added?.id, e]),
    "lineage belongs to the new rule",
  );
});

// ── Held-out questions ───────────────────────────────────────────────────────

// Evolution never learns from a test question, even one it could answer.
withStore((s) => {
  addFact(s, "a p b");
  addFact(s, "a r c");
  s.insertEvalQuestion(atom("a q ?y"), [{ "?y": "b" }], { split: "train" });
  s.insertEvalQuestion(atom("a hidden ?y"), [{ "?y": "c" }], { split: "test" });
  const report = evolve(s);
  assert.equal(report.after.expectedTotal, 1, "only training questions are scored");
  assert.ok(
    s.allRules().every((r) => r.head.relation !== "hidden"),
    "no rule targets a test question",
  );
});
withStore((s) => {
  addFact(s, "a p b");
  s.insertEvalQuestion(atom("a q ?y"), [{ "?y": "b" }], { split: "test" });
  assert.throws(() => evolve(s), /training questions/, "test questions alone aren't enough");
});

// A true answer missing from the key sinks a good rule under the strict gate,
// but not the balanced one, which still refuses rules that are mostly wrong.
for (const gate of ["strict", "balanced"] as const) {
  withStore((s) => {
    for (const o of ["b", "c", "d", "unlisted"]) addFact(s, `a good ${o}`);
    for (const o of ["b", ...Array.from({ length: 30 }, (_, i) => `junk${i}`)]) addFact(s, `a bad ${o}`);
    s.insertEvalQuestion(atom("a q ?y"), ["b", "c", "d"].map((y) => ({ "?y": y })));
    evolve(s, { gate });
    const kept = s.activeRules().map((r) => r.name);
    assert.deepEqual(kept, gate === "strict" ? [] : ["q<-good"], `${gate} gate`);
  });
}

// ── Grading ──────────────────────────────────────────────────────────────────

withStore((s) => {
  s.insertEvalQuestion(atom("x in ?a"), [{ "?a": "Omaha" }, { "?a": "The Faint" }], {
    aliases: { "Faint, the band": "The Faint" },
    acceptable: ["Lincoln"],
  });
  const [q] = s.evalQuestions();
  const score = (...names: string[]) => grade(q!, names.map((n) => ({ "?a": n })));
  assert.deepEqual(score("omaha, Nebraska", "faint"), { found: 2, expected: 2, spurious: 0 });
  assert.deepEqual(score("Omaha", "omaha"), { found: 1, expected: 2, spurious: 0 }, "no double credit");
  assert.deepEqual(score("Lincoln"), { found: 0, expected: 2, spurious: 0 }, "acceptable is neutral");
  assert.deepEqual(score("Boston"), { found: 0, expected: 2, spurious: 1 });
});

// A dated question is scored as of its date, and may have no right answer.
withStore((s) => {
  addFact(s, "ann works_for acme", { to: "2015-12-31" });
  addFact(s, "ann works_for bolt", { from: "2016-01-01" });
  const ask = (at: string, expected: string[]) =>
    s.insertEvalQuestion(atom("ann works_for ?a"), expected.map((a) => ({ "?a": a })), { at });
  ask("2014-06-01", ["acme"]);
  ask("2018-06-01", ["bolt"]);
  const r = benchmark(s, s.evalQuestions(), []);
  assert.deepEqual([r.correct, r.expectedTotal, r.spurious], [2, 2, 0], "as-of questions");
});

// ── Entity types ─────────────────────────────────────────────────────────────

withStore((s) => {
  s.setRelationTypes({ name: "signed_to", subject: ["artist", "person"], object: ["label"] });
  s.setRelationTypes({ name: "member_of", subject: ["person"], object: ["artist"] });
  s.setRelationTypes({ name: "based_in", subject: ["label", "person"], object: ["city"] });
  addFact(s, "ramona member_of velvet");
  addFact(s, "velvet signed_to copper");
  addFact(s, "copper based_in lafayette");
  addRule(s, "scene", "?a based_in ?c", ["?a signed_to ?l", "?l based_in ?c"]);
  addRule(s, "band", "?p based_in ?c", ["?p member_of ?b", "?b based_in ?c"]);
  const types = TypeSystem.of(s);
  assert.ok(types.atomFits(atom("ramona signed_to copper")));
  assert.ok(!types.atomFits(atom("ramona signed_to velvet")), "a band is not a label");
  assert.ok(types.atomFits(atom("stranger signed_to somewhere")), "unknown entities fit anywhere");
  assert.ok(!types.ruleFits({ head: atom("?x based_in ?z"), body: [atom("?x signed_to ?z")] }));
  const hints = new Chainer(s).abduce(atom("ramona based_in nowhere")).flatMap((m) => m.assume);
  assert.ok(hints.every((a) => types.atomFits(a)), "abduction only suggests sensible premises");
  addFact(s, "copper member_of velvet");
  assert.deepEqual(TypeSystem.of(s).clashes.map((c) => c.entity), ["copper"], "clash is reported");
});

// ── Retraction ───────────────────────────────────────────────────────────────

// Conclusions fall with their only source, survive on a second one, and return.
withStore((s) => {
  addFact(s, "ann works_for acme", { doc: "d1", confidence: 0.8 });
  addFact(s, "ann works_for acme", { doc: "d2", confidence: 0.8 });
  addFact(s, "acme based_in wick", { doc: "d3" });
  addRule(s, "where", "?p works_in ?t", ["?p works_for ?c", "?c based_in ?t"]);
  const provable = () => new Chainer(s).query(atom("ann works_in ?t")).length;

  const first = retractionImpact(s, () => s.retractSource("d1"));
  assert.equal(provable(), 1, "a second source keeps the conclusion");
  assert.deepEqual(first.lost, []);
  assert.ok(first.weakened.some((c) => c.relation === "works_in"), "but it is less certain");

  const second = retractionImpact(s, () => s.retractSource("d2"));
  assert.equal(provable(), 0, "nothing supports it now");
  assert.deepEqual(second.lost.map((c) => c.relation).sort(), ["works_for", "works_in"]);

  addFact(s, "ann works_for acme", { doc: "d2" });
  assert.equal(provable(), 0, "re-importing a retracted source doesn't revive it");
  assert.equal(s.restoreSource("d2"), true);
  assert.equal(provable(), 1, "restoring does");
});

// A contradiction names every pair of documents that disagree.
withStore((s) => {
  s.addConstraint("in");
  addFact(s, "v in a", { doc: "d1" });
  addFact(s, "v in a", { doc: "d2" });
  addFact(s, "v in b", { doc: "d3" });
  const [c] = sweep(s).contradictions;
  const pairs = c!.sources.map(([a, b]) => [...a, ...b].sort().join("+")).sort();
  assert.deepEqual(pairs, ["d1+d3", "d2+d3"]);
  s.retractSource("d3");
  assert.equal(sweep(s).contradictions.length, 0, "retracting the odd one out settles it");
});

console.log("All regression tests passed.");
