/** Is the proof checker right? Wrong proofs must fail, and what it concludes must be true of real figures. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { healthy } from "./proof/practise.js";
import { drawSteps, isTrue, type P, random, sketch } from "./proof/figure.js";
import { angle, difference, type Fact, Kernel, length, type Theorem } from "./proof/kernel.js";
import { readFact, readProofs, sayFact } from "./proof/language.js";
import { discoverAll, Discoverer } from "./proof/discover.js";
import { check, checkAll, consider } from "./proof/prove.js";

const text = readFileSync("corpus/euclid/book-1.proofs", "utf8");
const entries = readProofs(text);
const started = performance.now();
const results = checkAll(entries);
for (const r of results) assert.ok(r.ok, `${r.name}: ${r.problem}`);
console.log(`ok  ${results.filter((r) => r.kind === "theorem").length} theorems check out (${Math.round(performance.now() - started)} ms)`);

// What each rests on, where the answer is known.
const uses = (name: string) => results.find((r) => r.name === name)!.uses;
assert.deepEqual(uses("I.5"), ["I.4"]);
assert.deepEqual(new Set(uses("I.6")), new Set(["I.3", "I.4"]));
console.log("ok  I.6, which cites nothing, needs I.3 and I.4");

// ── Wrong proofs ────────────────────────────────────────────────────────────

const library = (upTo?: string): Map<string, Theorem> => {
  const end = upTo ? entries.findIndex((e) => e.name === upTo) : entries.length;
  return new Map(entries.slice(0, end).map((e) => [e.name, e]));
};
const attempt = (source: string, before?: string) => check(readProofs(source).at(-1)!, library(before));

const wrong: [what: string, source: string, before?: string][] = [
  ["every triangle has two equal sides", "theorem X: -\nfor A B C\ngiven triangle ABC\nshow AB = AC\nproof"],
  ["every triangle has two equal sides, the famous false proof", `theorem X: -
for A B C
given triangle ABC
show AB = AC
proof
M = I.10 (B C)
F = I.9 (A B C)
split AB vs AC`],
  ["two sides and the wrong angle are enough", "theorem X: -\nfor A B C D E F\ngiven triangle ABC, triangle DEF, AB = DE, AC = DF, angle ABC = angle DEF\nshow BC = EF\nproof\nsplit BC vs EF"],
  ["three equal angles make triangles equal", "theorem X: -\nfor A B C D E F\ngiven triangle ABC, triangle DEF, angle BAC = angle EDF, angle ABC = angle DEF, angle ACB = angle DFE\nshow AB = DE\nproof\nsplit AB vs DE"],
  ["equal areas make triangles equal", "theorem X: -\nfor A B C D E F\ngiven triangle ABC, triangle DEF, AB = DE, area ABC = area DEF\nshow AC = DF\nproof\nsplit AC vs DF"],
  ["every angle is right", "theorem X: -\nfor A M B P\ngiven A-M-B, triangle ABP\nshow angle AMP = right\nproof\nsplit angle AMP vs right"],
  ["a side is longer than the other two", "theorem X: -\nfor A B C\ngiven triangle ABC\nshow BC > AB + AC\nproof\nsplit BC vs AB + AC"],
  ["I.18 backwards", "theorem X: -\nfor A B C\ngiven triangle ABC, AC > AB\nshow angle ACB > angle ABC\nproof\nsplit angle ACB vs angle ABC"],
  ["an outside angle is less than double the inside one", "theorem X: -\nfor A B C D\ngiven triangle ABC, B-C-D\nshow angle ACD < angle BAC + angle BAC\nproof\nuse I.16 (A B C D)"],
  ["the angles of a triangle make two right angles, which needs the fifth postulate", "theorem X: -\nfor A B C\ngiven triangle ABC\nshow angle ABC + angle ACB + angle BAC = 2 right\nproof\nD = Post. 2 (B C)\nuse I.16 (A B C D)\nsplit angle ABC + angle ACB + angle BAC vs 2 right"],
  ["a contradiction from nothing", "theorem X: -\nfor A B C\ngiven triangle ABC\nshow absurd\nproof\nD = Post. 2 (B C)\nE = Post. 2 (C A)\nF = I.10 (A B)"],
  ["a contradiction from two places that may be one", "theorem X: -\nfor A B\nshow A is not B\nproof\nsplit A vs B"],
  ["using what is being proved", "theorem X: -\nfor A B C\ngiven triangle ABC, AC > AB\nshow angle ABC > angle ACB\nproof\nuse X (A B C)"],
  ["using something from later", "theorem X: -\nfor A B C\ngiven triangle ABC\nshow AB + AC > BC\nproof\nuse I.20 (A B C)", "I.20"],
  ["using a theorem where it doesn't apply", "theorem X: -\nfor A B C\ngiven triangle ABC\nshow AC > AB\nproof\nuse I.19 (A B C)"],
  ["a new point with an old name", "theorem X: -\nfor A B C\ngiven triangle ABC, AB = AC\nshow AB = BC\nproof\nC = I.1 (A B)"],
  ["a case that isn't one", "theorem X: -\nfor A B C\ngiven triangle ABC\nshow AB = AC\nproof\nsplit AB vs AC\nif AB = BC\nD = Post. 2 (A B)"],
  ["two lines never meet", "theorem X: -\nfor A B C D\ngiven triangle ABC, C is not D\nshow AB is parallel to CD\nproof\nsplit whether AB meets CD at P"],
  ["parallel lines are as long as each other", "theorem X: -\nfor A B C D\ngiven AB is parallel to CD\nshow AB = CD\nproof\nsplit AB vs CD"],
  ["showing that one pair of lines can't meet by looking at another", "theorem X: -\nfor A B C D E\ngiven AB is parallel to CD, A is not E\nshow AE is parallel to CD\nproof\nsplit whether AB meets CD at P"],
  ["a line meets a parallel one where it was drawn", "theorem X: -\nfor A B C D\ngiven AB is parallel to CD\nshow absurd\nproof\nE = Post. 2 (A B)\nF = Post. 2 (C D)"],
  ["any three points are in a line", "theorem X: -\nfor A B C\ngiven A is not B\nshow line ABC\nproof\nsplit whether ABC is a line"],
  ["something made in only one of two cases", "theorem X: -\nfor A B C\ngiven B is not C\nmake L\nshow AL = BC\nproof\nsplit A vs B\n  if A is B\n    L = line meets circle (B C C)"],
  ["something made wrongly in one case", "theorem X: -\nfor A B C\ngiven B is not C\nmake L\nshow AL = BC\nproof\nsplit A vs B\n  if A is B\n    L = line meets circle (B C C)\n  if A is not B\n    L = line meets circle (A B B)"],
  ["an order for points that may not be in a line", "theorem X: -\nfor A B C\ngiven A is not B, B is not C, A is not C\nshow A-B-C\nproof\nsplit order of ABC"],
];
for (const [what, source, before] of wrong) {
  const r = attempt(source, before);
  assert.equal(r.ok, false, `accepted: ${what}`);
  console.log(`ok  refuses: ${what} (${r.problem})`);
}

// Take away any one thing a theorem is given, and it's no longer true. (I.8 and
// the like are given "triangle" twice, where one follows from the other.)
let weakened = 0;
for (const e of entries.filter((x) => ["I.3", "I.5", "I.6", "I.18", "I.19"].includes(x.name))) {
  for (const g of e.given.filter((f) => f.kind === "equal" || f.kind === "more")) {
    const r = check({ ...e, given: e.given.filter((x) => x !== g) }, library(e.name));
    assert.equal(r.ok, false, `${e.name} still passes without ${sayFact(g)}`);
    weakened++;
  }
}
console.log(`ok  ${weakened} theorems fail without something they're given`);

// The kernel won't take a case as settled when one is missing, or belongs elsewhere.
{
  const k = Kernel.start(["A", "B", "C"], [readFact("triangle ABC")]);
  const goal = readFact("AB = AC");
  assert.ok("sum" in goal);
  const split = { by: "size" as const, sum: goal.sum };
  const [same, ...rest] = k.options(split)!.facts;
  assert.equal(k.cases(split, [k.suppose(same!)], [goal]), false);
  assert.equal(k.cases(split, [same!, ...rest].map((f) => k.suppose(f)), [goal]), false);
  const other = Kernel.start(["A", "B", "C"], [goal]);
  assert.equal(k.cases(split, [same!, ...rest].map((f) => other.suppose(f)), [goal]), false);
  assert.equal(k.holds(goal), null);
  console.log("ok  every case has to be settled");
}

// ── Real figures ────────────────────────────────────────────────────────────
// Draw each figure with coordinates, and measure everything that was concluded.

const chance = random(7);
const all = new Map(entries.map((e) => [e.name, e]));

let [figures, measured] = [0, 0];
for (const e of entries.filter((x) => x.kind === "theorem")) {
  const known = results.find((r) => r.name === e.name)!.known;
  for (let n = 0; n < 40; n++) {
    const pos = sketch(e.points, e.given, chance, 5000);
    assert.ok(pos, `couldn't draw ${e.name}`);
    drawSteps(e.steps, pos, all);
    for (const f of known) {
      assert.ok(isTrue(f, pos), `${e.name}: "${sayFact(f)}" is false of ${JSON.stringify([...pos])}`);
      measured++;
    }
    figures++;
  }
}
console.log(`ok  ${measured} conclusions measured on ${figures} random figures, all true`);
// Points on a small grid, where lines, equal lengths and right angles turn up
// by accident. Tell it some of what's true, and everything it adds must be too.
let [grids, added] = [0, 0];
for (; grids < 500; grids++) {
  const names = ["A", "B", "C", "D", "E"];
  const pos = new Map(names.map((n) => [n, [Math.floor(chance() * 4), Math.floor(chance() * 3)] as P] as const));
  const given: Fact[] = [];
  const maybe = (f: Fact) => { if (chance() < 0.5 && isTrue(f, pos)) given.push(f); };
  const pairs = names.flatMap((a, i) => names.slice(i + 1).map((b) => [a, b] as const));
  for (const [a, b] of pairs) { maybe({ kind: "apart", at: [a, b] }); maybe({ kind: "same", at: [a, b] }); }
  const sizes = pairs.map(([a, b]) => length(a, b));
  for (const a of names) for (const b of names) for (const c of names) {
    if (new Set([a, b, c]).size < 3) continue;
    for (const kind of ["between", "ray", "line", "triangle"] as const) maybe({ kind, at: [a, b, c] });
    if (a < c && isTrue({ kind: "triangle", at: [a, b, c] }, pos)) sizes.push(angle(a, b, c));
  }
  for (const [a, b] of pairs) for (const [c, d] of pairs) if (a < c && new Set([a, b, c, d]).size === 4) maybe({ kind: "parallel", at: [a, b, c, d] });
  for (const x of sizes) for (const y of sizes) {
    if (x[0] !== y[0] || x === y) continue;
    maybe({ kind: "equal", sum: difference([x], [y]) });
    if (chance() < 0.1) maybe({ kind: "more", sum: difference([x], [y]) });
  }
  for (const f of consider(names, given, library())) {
    assert.ok(isTrue(f, pos), `"${sayFact(f)}" is false of ${JSON.stringify([...pos])}, given ${given.map(sayFact).join(", ")}`);
    added++;
  }
}
console.log(`ok  ${added} conclusions about ${grids} accidental figures, all true`);

assert.equal(isTrue(readFact("AB = AC"), new Map([["A", [0, 0]], ["B", [1, 0]], ["C", [0, 2]]])), false);

// Parallel lines, by showing they can't meet.
{
  const k = Kernel.start(["A", "B", "C", "D"], [readFact("triangle ABC"), readFact("C is not D")]);
  const here = k.supposeMeeting(["A", "B", "C", "D"], "P");
  assert.equal(k.never(["A", "B", "C", "D"], here), false);
  assert.equal(k.never(["A", "C", "B", "D"], here), false);
  // Parallel stays parallel, whichever points on the lines it's named by, and the lines share nothing.
  const e = (show: string) => attempt(`theorem X: -\nfor A B C D E\ngiven AB is parallel to CD, A-B-E\nshow ${show}\nproof`);
  for (const show of ["DC is parallel to BE", "triangle CDE", "E is not C"]) assert.ok(e(show).ok, show);
  console.log("ok  parallel means never meeting");
}

// ── Coming up with what to draw ─────────────────────────────────────────────

const saved = readProofs(readFileSync("corpus/euclid/found.proofs", "utf8"));
// The saved proofs are about the same theorems, and hold up too.
assert.deepEqual(saved.map((e) => [e.name, e.given.map(sayFact), e.show.map(sayFact)]), entries.map((e) => [e.name, e.given.map(sayFact), e.show.map(sayFact)]));
for (const r of checkAll(saved)) assert.ok(r.ok, `found.proofs, ${r.name}: ${r.problem}`);
const byModus = saved.filter((e) => e.by === "modus").map((e) => e.name);
console.log(`ok  ${byModus.length} proofs it came up with check out`);
{
  const more = readProofs(readFileSync("corpus/euclid/more.proofs", "utf8"));
  for (const r of checkAll([...saved, ...more])) assert.ok(r.ok, `more.proofs, ${r.name}: ${r.problem}`);
  const own = readProofs(readFileSync("corpus/euclid/practice.proofs", "utf8"));
  for (const r of checkAll([...saved, ...more, ...own])) assert.ok(r.ok, `practice.proofs, ${r.name}: ${r.problem}`);
  // They're about figures that can be drawn, and true of them.
  const r = random(5);
  for (const e of own) {
    const good = Array.from({ length: 30 }, () => sketch(e.points, e.given, r)).filter((s) => s !== null).filter(healthy);
    assert.ok(good.length >= 10, `${e.name}: it can hardly be drawn`);
    for (const s of good) assert.ok(e.show.every((f) => isTrue(f, s)), e.name);
  }
  console.log(`ok  ${own.length} theorems it made up itself check out`);
  // What was put down before the first try is what was proved.
  const asked = new Map([...readProofs(readFileSync("corpus/euclid/next.proofs", "utf8")), ...readProofs(readFileSync("corpus/euclid/parallels.proofs", "utf8"))].map((e) => [e.name, e]));
  const what = (e: (typeof more)[number]) => [e.given.map(sayFact), e.makes, e.show.map(sayFact)];
  const same = more.filter((e) => asked.has(e.name));
  for (const e of same) assert.deepEqual(what(e), what(asked.get(e.name)!), e.name);
  assert.equal(same.length, 14);
  console.log(`ok  ${more.filter((e) => e.by === "modus").length} more about later propositions, and ${more.filter((e) => e.kind === "theorem" && e.by !== "modus").length} written by hand`);
}

// It can find these again, here and now. Proposition 2 is left out for being slow.
const again = ["I.1", "I.3", "I.5", "I.6", "I.8", "I.9", "I.11", "I.16", "I.17", "I.18", "I.19", "I.20"];
const d = new Discoverer();
for (const e of saved) {
  if (again.includes(e.name)) {
    const found = d.find({ ...e, steps: [] }, 30000);
    assert.ok(found, `no proof of ${e.name}`);
    assert.ok(check({ ...e, steps: found.steps }, new Map(saved.slice(0, saved.indexOf(e)).map((x) => [x.name, x]))).ok);
  }
  d.learn(e, e.by === "modus");
}
console.log(`ok  finds ${again.length} of them from nothing but the theorem`);

// Given something false, it finds nothing.
const falsehoods = ["AB = AC", "angle BAC = right", "AB > AC", "angle ABC + angle ACB = angle BAC"];
for (const f of falsehoods) {
  const e = readProofs(`theorem X: -\nfor A B C\ngiven triangle ABC\nshow ${f}\nproof`)[0]!;
  assert.equal(d.find(e, 1500), null, f);
}
const [none] = [...discoverAll(readProofs("theorem X: -\nfor A B\ngiven A is not B\nmake C\nshow A-C-B, AC = AB\nproof"), 500)];
assert.equal(none!.found, null);
console.log(`ok  finds no proof of ${falsehoods.length + 1} false statements`);

console.log("\nAll proof tests passed.");
