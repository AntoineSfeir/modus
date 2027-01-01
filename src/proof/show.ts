/** Turns a proof into something to look at: a figure, and its drawing steps in words. */

import { distance, drawSteps, type P, random, type Sketch, sketch } from "./figure.js";
import { type Fact, pointsOf, rename } from "./kernel.js";
import { type Entry, sayFact, type Step } from "./language.js";

export interface Figure {
  points: Record<string, P>;
  lines: { ends: [string, string]; added: boolean }[];
  added: string[];
  /** Drawn to show a case that turns out not to be possible, so not to scale. */
  impossible: boolean;
}
export interface DrawingStep { text: string; depth: number; kind: "draw" | "use" | "case" }

/** Lines worth drawing for a fact, as pairs of points. */
function linesOf(f: Fact, s: Sketch): [string, string][] {
  if (f.kind === "either" || f.kind === "absurd" || f.kind === "apart" || f.kind === "same") return [];
  const pairs = (p: string[]) => p.flatMap((a, i) => p.slice(i + 1).map((b) => [a, b] as [string, string]));
  if ("at" in f) {
    const all = pairs(f.at);
    if (f.kind === "triangle") return all;
    if (f.kind === "parallel") return [[f.at[0]!, f.at[1]!], [f.at[2]!, f.at[3]!]];
    return [all.reduce((m, x) => (distance(s.get(x[0])!, s.get(x[1])!) > distance(s.get(m[0])!, s.get(m[1])!) ? x : m))];
  }
  return [...f.sum.keys()].flatMap((k): [string, string][] => {
    const [kind, a, b, c] = k.split(" ") as [string, string, string, string];
    return kind === "s" ? [[a, b]] : kind === "a" ? [[a, b], [a, c]] : kind === "t" ? pairs([a, b, c]) : [];
  });
}

/** The steps to draw, going into the first case that draws something, and what that case supposes. */
function drawn(steps: Step[], points: string[]): { steps: Step[]; when: Fact[] } {
  const out: Step[] = [];
  for (const s of steps) {
    if (s.do === "use") { if (s.makes.length > 0) out.push(s); continue; }
    for (const c of s.cases) {
      // Two points being one is the case with the least to see.
      if (c.when.kind === "same") continue;
      const inner = drawn(c.steps, points);
      if (inner.steps.length > 0 && pointsOf(c.when).every((p) => points.includes(p))) return { steps: [...out, ...inner.steps], when: [c.when, ...inner.when] };
    }
  }
  return { steps: out, when: [] };
}

export function figureOf(e: Entry, library: Map<string, Entry>): Figure | null {
  const { steps, when } = drawn(e.steps, e.points);
  // A case that leads to a contradiction can't be drawn, so leave out something given, as Euclid's figures do.
  const ways = [[...e.given, ...when], ...(when.length > 0 ? e.given.filter((g) => g.kind === "equal" || g.kind === "more").map((g) => [...e.given.filter((x) => x !== g), ...when]) : []), e.given];
  const r = random(5);
  for (const [i, facts] of ways.entries()) {
    let best: { s: Sketch; room: number } | null = null;
    for (let n = 0; n < 60; n++) {
      const s = sketch(e.points, facts, r, n === 0 ? 60 : 3);
      if (!s) { if (n === 0) break; continue; }
      drawSteps(steps, s, library);
      const all = [...s.values()];
      if (!all.every((p) => p.every(Number.isFinite))) continue;
      const gaps = all.flatMap((a, j) => all.slice(j + 1).map((b) => distance(a, b)));
      const room = Math.min(...gaps) / Math.max(...gaps);
      if (!best || room > best.room) best = { s, room };
    }
    if (!best) continue;
    const s = best.s;
    const added = steps.flatMap((x) => (x.do === "use" ? x.makes : []));
    const lines = new Map<string, { ends: [string, string]; added: boolean }>();
    const put = (f: Fact) => {
      if (!pointsOf(f).every((p) => s.has(p))) return;
      for (const ends of linesOf(f, s)) {
        const key = [...ends].sort().join("");
        if (!lines.has(key)) lines.set(key, { ends, added: ends.some((p) => added.includes(p)) });
      }
    };
    e.given.forEach((f) => put(f));
    for (const x of steps) {
      if (x.do !== "use") continue;
      const t = library.get(x.theorem)!;
      const to = new Map([...t.points.map((p, j) => [p, x.with[j]!] as const), ...t.makes.map((p, j) => [p, x.makes[j]!] as const)]);
      for (const f of t.show) put(rename(f, (p) => to.get(p)!));
    }
    e.show.forEach((f) => put(f));
    return { points: Object.fromEntries(s), lines: [...lines.values()], added, impossible: when.length > 0 && i > 0 };
  }
  return null;
}

/** `words` says how to put each theorem, like "extend {A}{B} to {C}". */
export function inWords(steps: Step[], library: Map<string, Entry>, words: Record<string, string>, depth = 0): DrawingStep[] {
  return steps.flatMap((s): DrawingStep[] => {
    if (s.do === "split") {
      return s.cases.flatMap((c) => (c.steps.length > 0 ? [{ text: `suppose ${sayFact(c.when)}`, depth, kind: "case" as const }, ...inWords(c.steps, library, words, depth + 1)] : []));
    }
    const t = library.get(s.theorem)!;
    const to = new Map([...t.points.map((p, i) => [p, s.with[i]!] as const), ...t.makes.map((p, i) => [p, s.makes[i]!] as const)]);
    const said = words[s.theorem]?.replace(/\{([A-Z])\}/g, (_, p: string) => to.get(p) ?? p);
    return [{ text: said ?? `use ${s.theorem} on ${s.with.join(", ")}`, depth, kind: s.makes.length > 0 ? "draw" : "use" }];
  });
}
