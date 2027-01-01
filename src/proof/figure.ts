/**
 * Rough sketches: figures with real coordinates. They show what looks true,
 * which is good for ideas and for catching mistakes, and never proves anything.
 */

import { type Fact, pointsOf } from "./kernel.js";
import type { Entry, Step } from "./language.js";

export type P = [number, number];
export type Sketch = Map<string, P>;
export type Random = () => number;

const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
const at = (a: P, d: P, t: number): P => [a[0] + d[0] * t, a[1] + d[1] * t];
const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0];
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1];
export const distance = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const near = (x: number) => Math.abs(x) < 1e-6;

export function random(seed: number): Random {
  let s = seed;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}

const meet = (a: P, b: P, c: P, d: P): P => at(a, sub(b, a), cross(sub(c, a), sub(d, c)) / cross(sub(b, a), sub(d, c)));
const apex = (a: P, b: P, side: number): P => at(at(a, sub(b, a), 0.5), [-(b[1] - a[1]), b[0] - a[0]], (side * Math.sqrt(3)) / 2);

/** A choice nothing decides, but made the same way each time for the same points, in either order. */
function whim(a: P, b: P): number {
  const x = Math.sin((a[0] + b[0]) * 12.9898 + (a[1] + b[1]) * 78.233 + a[0] * b[0] + a[1] * b[1]) * 43758.5453;
  return x - Math.floor(x);
}

/** How to draw the points each axiom makes. */
const DRAW: Record<string, (p: P[]) => P[]> = {
  "Post. 2": ([a, b]) => [at(b!, sub(b!, a!), 0.2 + whim(a!, b!))],
  "circles meet": ([a, b]) => {
    const [first, second] = a![0] < b![0] ? [a!, b!] : [b!, a!];
    return [apex(first, second, whim(a!, b!) < 0.5 ? 1 : -1)];
  },
  "line meets circle": ([o, a, p]) => [at(o!, sub(a!, o!), distance(o!, p!) / distance(o!, a!))],
  "circles meet twice": ([a, b, p]) => {
    const c = apex(a!, b!, cross(sub(b!, a!), sub(p!, a!)) > 0 ? -1 : 1);
    return [c, meet(a!, b!, p!, c)];
  },
  "moving a triangle": ([a, b, c, d, e, f]) => {
    const [u, v, w] = [sub(b!, a!), sub(e!, d!), sub(c!, a!)];
    const [along, up] = [dot(w, u) / dot(u, u), Math.abs(cross(u, w)) / dot(u, u)];
    const g = at(at(d!, v, along), [-v[1], v[0]], (cross(v, sub(f!, d!)) > 0 ? -1 : 1) * up);
    return [g, meet(d!, e!, f!, g)];
  },
  "Post. 5": ([a, b, c, e]) => [meet(b!, a!, c!, e!)],
  Pasch: ([a, b, p, e, m]) => {
    const x = meet(m!, e!, a!, p!);
    const t = dot(sub(x, a!), sub(p!, a!)) / dot(sub(p!, a!), sub(p!, a!));
    return [t > 0 && t < 1 ? x : meet(m!, e!, b!, p!)];
  },
};

/** The points a theorem makes: drawn directly for an axiom, by following its steps for anything else. */
export function drawMade(t: Entry, args: P[], library: Map<string, Entry>): P[] {
  const direct = DRAW[t.name];
  if (direct) return direct(args);
  const inner: Sketch = new Map(t.points.map((p, i) => [p, args[i]!] as const));
  drawSteps(t.steps, inner, library);
  return t.makes.map((p) => inner.get(p)!);
}

/** Draws whatever the steps draw, going only into cases that are true of this sketch. */
export function drawSteps(steps: Step[], sketch: Sketch, library: Map<string, Entry>): void {
  for (const s of steps) {
    if (s.do === "split") {
      const mine = s.cases.find((c) => pointsOf(c.when).every((p) => sketch.has(p)) && isTrue(c.when, sketch));
      if (mine) drawSteps(mine.steps, sketch, library);
      continue;
    }
    if (s.makes.length === 0) continue;
    const made = drawMade(library.get(s.theorem)!, s.with.map((p) => sketch.get(p)!), library);
    s.makes.forEach((p, i) => sketch.set(p, made[i]!));
  }
}

export function measure(k: string, s: Sketch): number {
  const [kind, ...n] = k.split(" ");
  const [a, b, c] = n.map((x) => s.get(x)!) as [P, P, P];
  if (kind === "s") return distance(a, b);
  if (kind === "a") return Math.atan2(Math.abs(cross(sub(b, a), sub(c, a))), dot(sub(b, a), sub(c, a)));
  if (kind === "t") return Math.abs(cross(sub(b, a), sub(c, a))) / 2;
  return Math.PI / 2;
}

const total = (f: Extract<Fact, { sum: unknown }>, s: Sketch) => [...f.sum].reduce((t, [k, v]) => t + (Number(v.n) / Number(v.d)) * measure(k, s), 0);

export function isTrue(f: Fact, s: Sketch): boolean {
  if (f.kind === "absurd") return false;
  if (f.kind === "either") return f.of.some((x) => isTrue(x, s));
  if (!("at" in f)) return f.kind === "equal" ? near(total(f, s)) : total(f, s) > 1e-9;
  const [a, b, c] = f.at.map((x) => s.get(x)!) as [P, P, P];
  if (f.kind === "apart") return !near(distance(a, b));
  if (f.kind === "same") return near(distance(a, b));
  if (f.kind === "parallel") {
    const d = s.get(f.at[3]!)!;
    // A line needs two different points.
    if (near(distance(a, b)) || near(distance(c, d))) return false;
    return near(cross(sub(b, a), sub(d, c)) / (distance(a, b) * distance(c, d))) && !near(cross(sub(b, a), sub(c, a)));
  }
  const flat = near(cross(sub(b, a), sub(c, a)));
  if (f.kind === "triangle") return !flat;
  if (f.kind === "line") return flat;
  // Points in the same place aren't between anything, or in any direction.
  if (f.kind === "ray") return flat && !near(distance(a, b)) && !near(distance(a, c)) && dot(sub(b, a), sub(c, a)) > 0;
  return flat && !near(distance(a, b)) && !near(distance(b, c)) && dot(sub(a, b), sub(c, b)) < 0;
}

/** How far off each thing that has to be exact is. */
function errors(given: Fact[], s: Sketch): number[] {
  return given.flatMap((f) => {
    if (f.kind === "equal") return [total(f, s)];
    if (f.kind === "parallel") {
      const [a, b, c, d] = f.at.map((x) => s.get(x)!) as [P, P, P, P];
      return [cross(sub(b, a), sub(d, c)) / 10];
    }
    if (f.kind !== "between" && f.kind !== "ray" && f.kind !== "line") return [];
    const [a, b, c] = f.at.map((x) => s.get(x)!) as [P, P, P];
    return [cross(sub(b, a), sub(c, a)) / 10];
  });
}

/** A sketch of what's given: random points, pulled into place. Null if none turns up, as when it's impossible. */
export function sketch(points: string[], given: Fact[], r: Random, tries = 300): Sketch | null {
  for (let n = 0; n < tries; n++) {
    const s: Sketch = new Map(points.map((p) => [p, [r() * 10, r() * 10] as P]));
    for (const f of given) {
      if (f.kind !== "between") continue;
      const [a, , c] = f.at.map((x) => s.get(x)!) as [P, P, P];
      s.set(f.at[1]!, at(a, sub(c, a), 0.25 + 0.5 * r()));
    }
    for (let round = 0; round < 25; round++) {
      const e = errors(given, s);
      if (e.every((x) => Math.abs(x) < 1e-10)) break;
      // Newton's method, moving as little as possible: J Jᵀ y = e, then step by Jᵀ y.
      const h = 1e-6;
      const columns = points.flatMap((p) => [0, 1].map((axis) => {
        const old = s.get(p)!;
        s.set(p, axis === 0 ? [old[0] + h, old[1]] : [old[0], old[1] + h]);
        const moved = errors(given, s);
        s.set(p, old);
        return moved.map((x, i) => (x - e[i]!) / h);
      }));
      const m = e.map((x, i) => [...e.map((_, j) => columns.reduce((t, c) => t + c[i]! * c[j]!, i === j ? 1e-9 : 0)), x]);
      for (let i = 0; i < m.length; i++) {
        const best = m.reduce((b, row, j) => (j >= i && Math.abs(row[i]!) > Math.abs(m[b]![i]!) ? j : b), i);
        [m[i], m[best]] = [m[best]!, m[i]!];
        for (let j = 0; j < m.length; j++) {
          if (j === i) continue;
          const by = m[j]![i]! / m[i]![i]!;
          for (let c = i; c <= m.length; c++) m[j]![c]! -= by * m[i]![c]!;
        }
      }
      const y = m.map((row, i) => row[m.length]! / row[i]!);
      points.forEach((p, i) => {
        const move = (axis: number) => columns[2 * i + axis]!.reduce((t, c, j) => t + c * y[j]!, 0);
        const old = s.get(p)!;
        s.set(p, [old[0] - move(0), old[1] - move(1)]);
      });
    }
    if (given.every((f) => isTrue(f, s))) return s;
  }
  return null;
}
