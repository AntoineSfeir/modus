/**
 * Practice. modus makes up figures, looks for things that are always true of
 * them, and tries to prove what it can't already see. What it proves becomes
 * something it can use, if it turns out to help. What it can't prove but never
 * sees fail is worth knowing about too: it may be missing a reason.
 *
 * Nobody chooses the figures or says what to look for. A figure is a triangle
 * with a few random things added, out of the kinds of thing a figure can have.
 */

import { Discoverer } from "./discover.js";
import { distance, isTrue, measure, random, type Random, type Sketch, sketch } from "./figure.js";
import { angle, area, difference, type Fact, Kernel, keyOf, length, opposite, pointsOf, rename } from "./kernel.js";
import { type Entry, sayFact, type Step } from "./language.js";
import { check } from "./prove.js";

const NAMES = ["A", "B", "C", "D", "E", "F"];
const SKETCHES = 5;

export interface Figure { points: string[]; given: Fact[] }

const pick = <T>(r: Random, from: T[]): T => from[Math.floor(r() * from.length)]!;
const pairs = (points: string[]) => points.flatMap((a, i) => points.slice(i + 1).map((b) => [a, b] as [string, string]));
const equal = (a: string, b: string): Fact => ({ kind: "equal", sum: difference([a], [b]) });

/** One more thing about a figure, at random: a new point somewhere, or something that has to match. */
function add(f: Figure, r: Random): Figure {
  const free = NAMES.find((n) => !f.points.includes(n));
  const some = (n: number) => {
    const from = [...f.points];
    return Array.from({ length: n }, () => from.splice(Math.floor(r() * from.length), 1)[0]!);
  };
  const placed = (given: Fact[]): Figure => ({ points: [...f.points, free!], given: [...f.given, ...given] });
  const kinds: (() => Figure | null)[] = [
    () => { const [a, b] = some(2); return free ? placed([{ kind: "between", at: [a!, free, b!] }]) : null; },
    () => { const [a, b] = some(2); return free ? placed([{ kind: "between", at: [a!, b!, free] }]) : null; },
    () => { const [a, b, c] = some(3); return free ? placed([{ kind: "parallel", at: [a!, free, b!, c!] }]) : null; },
    () => { const [a, b, c, d] = some(4); return free && d ? placed([{ kind: "between", at: [a!, free, b!] }, { kind: "between", at: [c!, free, d] }]) : null; },
    () => { const [x, y] = [pick(r, pairs(f.points)), pick(r, pairs(f.points))]; return length(...x) === length(...y) ? null : { ...f, given: [...f.given, equal(length(...x), length(...y))] }; },
    () => { const [v, a, b] = some(3); return { ...f, given: [...f.given, equal(angle(a!, v!, b!), "right")] }; },
    () => { const [v, a, b] = some(3); const [w, c, d] = some(3); const [x, y] = [angle(a!, v!, b!), angle(c!, w!, d!)]; return x === y ? null : { ...f, given: [...f.given, equal(x, y)] }; },
    () => { const [a, b, c, d] = some(4); return d ? { ...f, given: [...f.given, { kind: "parallel", at: [a!, b!, c!, d] }] } : null; },
  ];
  for (;;) {
    const next = pick(r, kinds)();
    if (next) return next;
  }
}

/**
 * A figure worth looking at: nothing almost in the same place, or almost in a
 * line. What can't really be drawn gets squashed like that, and anything at all
 * can be proved of a figure that can't be.
 */
export function healthy(s: Sketch): boolean {
  const points = [...s.keys()];
  const at = (p: string) => s.get(p)!;
  if (pairs(points).some(([a, b]) => distance(at(a), at(b)) < 0.1 || distance(at(a), at(b)) > 100)) return false;
  return pairs(points).every(([a, b]) => points.every((c) => {
    if (c <= b) return true;
    const long = Math.max(distance(at(a), at(b)), distance(at(b), at(c)), distance(at(a), at(c)));
    const height = (2 * measure(area(a, b, c), s)) / long;
    return height < 1e-5 || height > 0.05;
  }));
}

/** What's taken for granted about a figure by talking of its angles and areas: that they have corners. */
function corners(facts: Fact[]): Fact[] {
  const all = facts.flatMap((f) => ("sum" in f ? [...f.sum.keys()] : [])).map((q) => q.split(" ").slice(1)).filter((p) => p.length === 3);
  return [...new Map(all.map((at) => { const f: Fact = { kind: "triangle", at }; return [keyOf(f), f]; })).values()];
}

export function makeUp(r: Random): { figure: Figure; sketches: Sketch[] } | null {
  let figure: Figure = { points: ["A", "B", "C"], given: [{ kind: "triangle", at: ["A", "B", "C"] }] };
  for (let n = 1 + Math.floor(r() * 4); n > 0; n--) figure = add(figure, r);
  const sketches: Sketch[] = [];
  for (let i = 0; i < SKETCHES; i++) {
    const s = sketch(figure.points, figure.given, r, 20);
    if (!s || !healthy(s)) return null;
    sketches.push(s);
  }
  return { figure, sketches };
}

/** Things that are true in every sketch, simplest first. */
export function notice({ points }: Figure, sketches: Sketch[]): Fact[] {
  const out: Fact[] = [];
  const always = (f: Fact) => sketches.every((s) => isTrue(f, s));
  const three = pairs(points).flatMap(([a, b]) => points.filter((c) => c > b).map((c) => [a, b, c] as [string, string, string]));
  const bent = three.filter((at) => always({ kind: "triangle", at }));
  for (const at of three) if (always({ kind: "line", at })) out.push({ kind: "line", at });
  const lines = pairs(points);
  lines.forEach(([a, b], i) => lines.slice(i + 1).forEach(([c, d]) => {
    if (new Set([a, b, c, d]).size === 4 && always({ kind: "parallel", at: [a, b, c, d] })) out.push({ kind: "parallel", at: [a, b, c, d] });
  }));
  /** Quantities that always come out the same, in groups. One of each is enough. */
  const groups = (all: string[]) => {
    const by = new Map<string, string[]>();
    for (const q of new Set(all)) {
      const key = sketches.map((s) => measure(q, s).toFixed(5)).join();
      by.set(key, [...(by.get(key) ?? []), q]);
    }
    return [...by.values()];
  };
  const lengths = groups(lines.map(([a, b]) => length(a, b)));
  const angles = groups(["right", ...bent.flatMap(([a, b, c]) => [angle(a, b, c), angle(b, a, c), angle(a, c, b)])]);
  const areas = groups(bent.map(([a, b, c]) => area(a, b, c)));
  for (const g of [...lengths, ...angles, ...areas]) for (const q of g.slice(1)) out.push(g[0] === "right" ? equal(q, "right") : equal(g[0]!, q));
  // One is always two others together.
  for (const kind of [lengths, angles, areas]) {
    for (const [x] of kind) for (const [i, [y]] of kind.entries()) for (const [z] of kind.slice(i)) {
      const f: Fact = { kind: "equal", sum: difference([x!], [y!, z!]) };
      if (x !== y && x !== z && always(f)) out.push(f);
    }
  }
  return out;
}

/** The same theorem with its points renamed comes out the same. */
export function shape(e: Pick<Entry, "points" | "given" | "show">): string {
  let best = "";
  const go = (left: string[], to: Map<string, string>) => {
    if (left.length === 0) {
      const say = (fs: Fact[]) => fs.map((f) => {
        const g = rename(f, (p) => to.get(p)!);
        // x = y and y = x are the same.
        return g.kind === "equal" ? [keyOf(g), keyOf({ ...g, sum: opposite(g.sum) })].sort()[0]! : keyOf(g);
      }).sort().join(", ");
      const text = `${say(e.given)} => ${say(e.show)}`;
      if (!best || text < best) best = text;
      return;
    }
    for (const p of left) go(left.filter((q) => q !== p), new Map([...to, [p, NAMES[to.size] ?? `Z${to.size}`]]));
  };
  go(e.points, new Map());
  return best;
}
const stepPoints = (steps: Step[]): string[] => steps.flatMap((s) => (s.do === "use" ? s.with : [...("at" in s.split ? s.split.at : []), ...s.cases.flatMap((c) => stepPoints(c.steps))]));

/** Leave out whatever the proof doesn't need, so that it's about as much as it can be. */
export function trim(e: Entry, library: Map<string, Entry>): Entry {
  const works = (x: Entry) => check(x, library).ok;
  let now = e;
  for (const g of [...e.given].reverse()) {
    const less = { ...now, given: now.given.filter((x) => x !== g) };
    if (works(less)) now = less;
  }
  const needed = new Set([...now.given.flatMap(pointsOf), ...now.show.flatMap(pointsOf), ...stepPoints(now.steps)]);
  const fewer = { ...now, points: now.points.filter((p) => needed.has(p)) };
  return fewer.points.length < now.points.length && works(fewer) ? fewer : now;
}

/** Leave out whatever makes no difference to whether it's true, going by sketches. */
function simplify(f: Figure, show: Fact, r: Random): { figure: Figure; sketches: Sketch[] } | null {
  const sketched = (x: Figure): Sketch[] | null => {
    const out: Sketch[] = [];
    while (out.length < SKETCHES) {
      const s = sketch(x.points, x.given, r, 20);
      if (!s || !healthy(s) || !isTrue(show, s)) return null;
      out.push(s);
    }
    return out;
  };
  /** Random points are never in a line, so sketches can't say whether that matters. */
  const loose = (x: Fact) => x.kind === "triangle" || x.kind === "apart";
  let now: Figure = { points: f.points, given: f.given.filter((x) => !loose(x)) };
  let sketches = sketched(now);
  if (!sketches) return null;
  for (const g of [...now.given].reverse()) {
    const given = now.given.filter((x) => x !== g);
    const needed = new Set([...given, show].flatMap(pointsOf));
    const less = { points: now.points.filter((p) => needed.has(p)), given };
    const drawn = sketched(less);
    if (drawn) [now, sketches] = [less, drawn];
  }
  return { figure: { points: now.points, given: [...corners([...now.given, show]), ...now.given] }, sketches };
}

/** Something it noticed, and how often. */
export interface Idea { entry: Entry; seen: number }
export interface Session {
  figures: number;
  proved: Idea[];
  /** Always true in its sketches, but not proved. */
  hunches: Idea[];
}

const uses = (steps: Step[]): string[] => steps.flatMap((s) => (s.do === "use" ? [s.theorem] : s.cases.flatMap((c) => uses(c.steps))));

/** Practise for a while, on the hunches it's given and then on figures it makes up. `library` isn't changed. */
export function practise(library: Entry[], seed: number, ms: number, hunches: Entry[] = [], tried: Iterable<string> = [], each = 2000): Session {
  const r = random(seed);
  const end = performance.now() + ms;
  const d = new Discoverer();
  for (const e of library) d.learn(e, e.by === "modus");
  const known = new Map(library.map((e) => [e.name, e]));
  const proved = new Map<string, Idea>();
  const open = new Map<string, Idea>();
  const old = new Map<string, number>([...tried].map((k) => [k, 0]));
  const attempt = (entry: Entry, budget: number) => {
    const key = shape(entry);
    const before = proved.get(key) ?? open.get(key);
    if (before) { before.seen++; return; }
    if (budget <= each && old.has(key)) return;
    const found = d.find(entry, Math.min(budget, end - performance.now()));
    if (!found) { open.set(key, { entry, seen: 1 }); return; }
    proved.set(key, { entry: trim({ ...entry, steps: found.steps }, known), seen: 1 });
  };
  for (const h of hunches) if (performance.now() < end) attempt(h, each * 6);
  let figures = 0;
  while (performance.now() < end) {
    const made = makeUp(r);
    if (!made) continue;
    figures++;
    const obvious = (f: Figure, sketches: Sketch[]) => {
      const k = Kernel.start(f.points, f.given);
      d.consider(k, sketches);
      return (x: Fact) => k.holds({ kind: "absurd" }) !== null || k.holds(x) !== null;
    };
    const plain = obvious(made.figure, made.sketches);
    const wondered = notice(made.figure, made.sketches).filter((f) => !plain(f));
    for (const show of wondered.slice(0, 5)) {
      if (performance.now() > end) break;
      const less = simplify(made.figure, show, r);
      if (!less || obvious(less.figure, less.sketches)(show)) continue;
      attempt({ kind: "theorem", name: "?", says: "", ...less.figure, makes: [], show: [show], steps: [], by: "modus", line: 0 }, each);
    }
  }
  return { figures, proved: [...proved.values()], hunches: [...open.values()] };
}

/** How much has to be so for it to be true. Having corners is the least of it. */
const size = (e: Entry) => e.points.length + e.given.reduce((t, g) => t + (g.kind === "triangle" ? 0.5 : 3), 0) + e.steps.length / 10;

/**
 * What several sessions are worth keeping for. Something is kept only if it isn't
 * obvious from what's kept already, so the simplest and most often seen go first.
 */
export function gather(library: Entry[], sessions: Session[], most: number): { kept: Entry[]; hunches: Idea[] } {
  const all = new Map<string, Idea>();
  const open = new Map<string, Idea>();
  const put = (to: Map<string, Idea>, ideas: Idea[]) => {
    for (const i of ideas) {
      const key = shape(i.entry);
      const old = to.get(key);
      if (old) old.seen += i.seen;
      else to.set(key, { ...i });
    }
  };
  for (const s of sessions) { put(all, s.proved); put(open, s.hunches); }
  const d = new Discoverer();
  for (const e of library) d.learn(e, e.by === "modus");
  const known = new Map(library.map((e) => [e.name, e]));
  const r = random(7);
  let n = library.filter((e) => e.name.startsWith("found ")).length;
  const kept: Entry[] = [];
  const sees = (e: Entry) => {
    const k = Kernel.start(e.points, e.given);
    const sketches = [1, 2, 3].map(() => sketch(e.points, e.given, r)).filter((s) => s !== null);
    d.consider(k, sketches);
    return e.show.every((f) => k.holds(f) !== null);
  };
  const worth = (i: Idea) => size(i.entry) - Math.min(i.seen, 10) / 10;
  for (const { entry } of [...all.values()].sort((a, b) => worth(a) - worth(b))) {
    if (kept.length >= most) break;
    if (sees(entry)) continue;
    const named: Entry = { ...entry, name: `found ${++n}`, says: `${entry.show.map(sayFact).join(", ")}.` };
    if (!check(named, known).ok) { n--; continue; }
    kept.push(named);
    known.set(named.name, named);
    d.learn(named, true);
  }
  const hunches = [...open.values()].filter((h) => !all.has(shape(h.entry)) && !sees(h.entry)).sort((a, b) => b.seen - a.seen || size(a.entry) - size(b.entry));
  return { kept, hunches };
}

/** How often each thing it found has been used in what it found later. */
export function useful(entries: Entry[]): Map<string, number> {
  const count = new Map<string, number>();
  for (const e of entries) for (const name of new Set(uses(e.steps))) if (name.startsWith("found ")) count.set(name, (count.get(name) ?? 0) + 1);
  return count;
}
