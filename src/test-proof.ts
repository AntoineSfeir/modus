/** Is the proof checker right? Wrong proofs must fail, and what it concludes must be true of real figures. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { angle, difference, type Fact, Kernel, length, type Theorem } from "./proof/kernel.js";
import { type Entry, readFact, readProofs, sayFact } from "./proof/language.js";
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

type P = [number, number];
const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
const at = (a: P, d: P, t: number): P => [a[0] + d[0] * t, a[1] + d[1] * t];
const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0];
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1];
const dist = (a: P, b: P) => Math.hypot(...sub(a, b));
const near = (x: number) => Math.abs(x) < 1e-6;

let seed = 7;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const anywhere = (): P => [random() * 10, random() * 10];
const meet = (a: P, b: P, c: P, d: P): P => at(a, sub(b, a), cross(sub(c, a), sub(d, c)) / cross(sub(b, a), sub(d, c)));
const apex = (a: P, b: P, side: number): P => at(at(a, sub(b, a), 0.5), [-(b[1] - a[1]), b[0] - a[0]], (side * Math.sqrt(3)) / 2);

/** How to draw the points each axiom makes. Later theorems' points are drawn by following their proofs. */
const draw: Record<string, (p: P[]) => P[]> = {
  "Post. 2": ([a, b]) => [at(b!, sub(b!, a!), 0.2 + random())],
  "circles meet": ([a, b]) => [apex(a!, b!, random() < 0.5 ? 1 : -1)],
  "line meets circle": ([o, a, p]) => [at(o!, sub(a!, o!), dist(o!, p!) / dist(o!, a!))],
  "circles meet twice": ([a, b, p]) => {
    const c = apex(a!, b!, cross(sub(b!, a!), sub(p!, a!)) > 0 ? -1 : 1);
    return [c, meet(a!, b!, p!, c)];
  },
  "moving a triangle": ([a, b, c, d, e, f]) => {
    const [u, v] = [sub(b!, a!), sub(e!, d!)];
    const w = sub(c!, a!);
    const [along, up] = [dot(w, u) / dot(u, u), Math.abs(cross(u, w)) / dot(u, u)];
    const s = cross(v, sub(f!, d!)) > 0 ? -1 : 1;
    const g = at(at(d!, v, along), [-v[1], v[0]], s * up);
    return [g, meet(d!, e!, f!, g)];
  },
  Pasch: ([a, b, p, e, m]) => {
    const within = (x: P, c: P, d: P) => { const t = dot(sub(x, c), sub(d, c)) / dot(sub(d, c), sub(d, c)); return t > 0 && t < 1; };
    const x = meet(m!, e!, a!, p!);
    return [within(x, a!, p!) ? x : meet(m!, e!, b!, p!)];
  },
};

const quantity = (k: string, pos: Map<string, P>): number => {
  const [kind, ...n] = k.split(" ");
  const [a, b, c] = n.map((x) => pos.get(x)!) as [P, P, P];
  if (kind === "s") return dist(a, b);
  if (kind === "a") return Math.atan2(Math.abs(cross(sub(b, a), sub(c, a))), dot(sub(b, a), sub(c, a)));
  if (kind === "t") return Math.abs(cross(sub(b, a), sub(c, a))) / 2;
  return Math.PI / 2;
};
function isTrue(f: Fact, pos: Map<string, P>): boolean {
  if (f.kind === "absurd") return false;
  if (f.kind === "either") return f.of.some((x) => isTrue(x, pos));
  if ("at" in f) {
    const [a, b, c] = f.at.map((x) => pos.get(x)!) as [P, P, P];
    if (f.kind === "apart") return !near(dist(a, b));
    if (f.kind === "same") return near(dist(a, b));
    const flat = near(cross(sub(b, a), sub(c, a)));
    if (f.kind === "triangle") return !flat;
    if (f.kind === "line") return flat;
    return flat && (f.kind === "ray" ? dot(sub(b, a), sub(c, a)) > 0 : dot(sub(a, b), sub(c, b)) < 0);
  }
  const total = [...f.sum].reduce((t, [k, v]) => t + (Number(v.n) / Number(v.d)) * quantity(k, pos), 0);
  return f.kind === "equal" ? near(total) : total > 1e-9;
}

/** Points that fit what a theorem is given: placed at random, then nudged into place. */
function figure(e: Entry): Map<string, P> {
  for (let tries = 0; tries < 5000; tries++) {
    const pos = new Map(e.points.map((p) => [p, anywhere()] as const));
    const g = (p: string) => pos.get(p)!;
    for (const f of e.given) if (f.kind === "between") pos.set(f.at[1]!, at(g(f.at[0]!), sub(g(f.at[2]!), g(f.at[0]!)), 0.2 + 0.6 * random()));
    if (e.name === "I.15") pos.set("E", at(g("A"), sub(g("B"), g("A")), 0.3 + 0.4 * random()));
    if (e.name === "I.15") pos.set("D", at(g("C"), sub(g("E"), g("C")), 1.2 + random()));
    if (e.name.startsWith("I.5") || e.name === "I.6") {
      const [b, c] = [g("B"), g("C")];
      pos.set("A", at(at(b, sub(c, b), 0.5), [-(c[1] - b[1]), c[0] - b[0]], 0.3 + random()));
    }
    if (e.name === "I.5 under the base") {
      for (const [from, to] of [["B", "F"], ["C", "G"]] as const) pos.set(to, at(g("A"), sub(g(from), g("A")), 1.2 + random()));
    }
    if (e.name === "I.8") {
      const [t, s, flip] = [random() * 6, anywhere(), random() < 0.5 ? 1 : -1];
      for (const [from, to] of [["A", "D"], ["B", "E"], ["C", "F"]] as const) {
        const [x, y] = g(from);
        pos.set(to, [s[0] + x * Math.cos(t) - flip * y * Math.sin(t), s[1] + x * Math.sin(t) + flip * y * Math.cos(t)]);
      }
    }
    if (e.given.every((f) => isTrue(f, pos))) return pos;
  }
  throw new Error(`couldn't draw ${e.name}`);
}

/** Draws whatever the steps outside of any case draw. */
function construct(e: Entry, pos: Map<string, P>): void {
  for (const s of e.steps) {
    if (s.do !== "use" || s.makes.length === 0) continue;
    const args = s.with.map((p) => pos.get(p)!);
    let made = draw[s.theorem]?.(args);
    if (!made) {
      const t = entries.find((x) => x.name === s.theorem)!;
      const inner = new Map(t.points.map((p, i) => [p, args[i]!] as const));
      construct(t, inner);
      made = t.makes.map((p) => inner.get(p)!);
    }
    s.makes.forEach((p, i) => pos.set(p, made![i]!));
  }
}

let [figures, measured] = [0, 0];
for (const e of entries.filter((x) => x.kind === "theorem")) {
  const known = results.find((r) => r.name === e.name)!.known;
  for (let n = 0; n < 40; n++) {
    const pos = figure(e);
    construct(e, pos);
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
for (; grids < 150; grids++) {
  const names = ["A", "B", "C", "D", "E"];
  const pos = new Map(names.map((n) => [n, [Math.floor(random() * 4), Math.floor(random() * 3)] as P] as const));
  const given: Fact[] = [];
  const maybe = (f: Fact) => { if (random() < 0.5 && isTrue(f, pos)) given.push(f); };
  const pairs = names.flatMap((a, i) => names.slice(i + 1).map((b) => [a, b] as const));
  for (const [a, b] of pairs) { maybe({ kind: "apart", at: [a, b] }); maybe({ kind: "same", at: [a, b] }); }
  const sizes = pairs.map(([a, b]) => length(a, b));
  for (const a of names) for (const b of names) for (const c of names) {
    if (new Set([a, b, c]).size < 3) continue;
    for (const kind of ["between", "ray", "line", "triangle"] as const) maybe({ kind, at: [a, b, c] });
    if (a < c && isTrue({ kind: "triangle", at: [a, b, c] }, pos)) sizes.push(angle(a, b, c));
  }
  for (const x of sizes) for (const y of sizes) {
    if (x[0] !== y[0] || x === y) continue;
    maybe({ kind: "equal", sum: difference([x], [y]) });
    if (random() < 0.1) maybe({ kind: "more", sum: difference([x], [y]) });
  }
  for (const f of consider(names, given, library())) {
    assert.ok(isTrue(f, pos), `"${sayFact(f)}" is false of ${JSON.stringify([...pos])}, given ${given.map(sayFact).join(", ")}`);
    added++;
  }
}
console.log(`ok  ${added} conclusions about ${grids} accidental figures, all true`);

assert.equal(isTrue(readFact("AB = AC"), new Map([["A", [0, 0]], ["B", [1, 0]], ["C", [0, 2]]])), false);

console.log("\nAll proof tests passed.");
