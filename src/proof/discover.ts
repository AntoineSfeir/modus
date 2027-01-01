/**
 * Comes up with what to draw. Given a theorem and nothing else, it tries
 * drawings built from what's already been shown, and looks at cases where
 * something is undecided. Sketches pick out the promising ones. Whatever it
 * finds is only a suggestion: `check` decides, as it does for anyone's proof.
 * What has been useful before is tried sooner.
 */

import { distance, drawMade, isTrue, random, type Random, type Sketch, sketch } from "./figure.js";
import { type Fact, Kernel, pointsOf, rename, type Theorem } from "./kernel.js";
import { type Entry, saySteps, type Step } from "./language.js";
import { check, EVERYWHERE, missing, Prover } from "./prove.js";

type Use = Extract<Step, { do: "use" }>;
type Split = Extract<Step, { do: "split" }>;

/** Something that can be drawn. */
interface Move {
  theorem: Entry;
  /** How often it has been part of a proof. */
  useful: number;
}

interface Option {
  step: Use;
  sketches: Sketch[];
  score: number;
  key: string;
}

export interface Found {
  steps: Step[];
  tried: number;
  ms: number;
}

const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
class OutOfTime extends Error {}

const use = (theorem: string, points: string[], makes: string[]): Use => ({ do: "use", theorem, with: points, makes, line: 0 });
const renameUse = (s: Use, to: (p: string) => string): Use => ({ ...s, with: s.with.map(to), makes: s.makes.map(to) });
function renameSteps(steps: Step[], to: (p: string) => string): Step[] {
  return steps.map((s) => {
    if (s.do === "use") return renameUse(s, to);
    const split = s.split.by === "where" ? { ...s.split, point: to(s.split.point) }
      : s.split.by === "size" ? { ...s.split, sum: (rename({ kind: "equal", sum: s.split.sum }, to) as Extract<Fact, { sum: unknown }>).sum }
      : "at" in s.split ? { ...s.split, at: s.split.at.map(to) as never } : s.split;
    return { ...s, split, so: s.so.map((f) => rename(f, to)), cases: s.cases.map((c) => ({ when: rename(c.when, to), steps: renameSteps(c.steps, to) })) };
  });
}

/** Every theorem used, including inside cases. */
const usedIn = (steps: Step[]): string[] => steps.flatMap((s) => (s.do === "use" ? [s.theorem] : s.cases.flatMap((c) => usedIn(c.steps))));

export class Discoverer {
  private moves = new Map<string, Move>();
  private library = new Map<string, Entry>();
  private r: Random = random(11);
  private prover!: Prover;
  private facts: Theorem[] = [];
  private applied = new WeakMap<Kernel, Use[]>();
  private deadline = 0;
  private tried = 0;

  /** Something that can be used from now on. Only its own proofs (`found`) teach it what's useful. */
  learn(entry: Entry, found: boolean): void {
    this.library.set(entry.name, entry);
    if (entry.makes.length > 0) this.moves.set(entry.name, { theorem: entry, useful: 0 });
    if (!found) return;
    for (const name of usedIn(entry.steps)) {
      const move = this.moves.get(name);
      if (move) move.useful++;
    }
  }

  find(entry: Entry, budget = 20000): Found | null {
    const start = performance.now();
    this.deadline = start + budget;
    this.tried = 0;
    this.prover = new Prover(this.library);
    this.facts = [...this.library.values()].filter((t) => t.kind === "theorem" && t.makes.length === 0 && !EVERYWHERE.includes(t.name));
    const sketches = [1, 2, 3].map(() => sketch(entry.points, entry.given, this.r)).filter((s) => s !== null);
    const root = Kernel.start(entry.points, entry.given);
    try {
      // Simple ideas first: fewer things to draw, then fewer cases.
      const passes: [depth: number, splits: number, more?: number][] = entry.makes.length > 0
        ? [[1, 0], [2, 0], [1, 3], [2, 3], [1, 3, 1], [2, 3, 1], [3, 0], [4, 0], [3, 3]]
        : [[0, 1], [0, 3], [1, 1], [1, 3], [2, 1], [2, 3], [3, 1], [3, 3], [4, 3]];
      for (const [depth, splits, more = 0] of passes) {
        const steps = entry.makes.length > 0 ? this.make(entry, root, sketches, depth, splits, more) : this.solve(root, sketches, entry.show, depth, splits, []);
        if (steps) {
          const proof = this.shorten(entry, steps);
          if (!proof) throw new Error(`${entry.name}: the search and the checker disagree about\n${saySteps(steps)}`);
          return { steps: proof, tried: this.tried, ms: performance.now() - start };
        }
      }
    } catch (err) {
      if (!(err instanceof OutOfTime)) throw err;
    }
    return null;
  }

  /** Leave out whatever turns out not to be needed. Null if it doesn't check out after all. */
  private shorten(entry: Entry, steps: Step[]): Step[] | null {
    const works = (s: Step[]) => check({ ...entry, steps: s }, this.library).ok;
    if (!works(steps)) return null;
    const without = (all: Step[], put: (s: Step[]) => Step[]): Step[] => {
      let now = all;
      for (let i = now.length - 1; i >= 0; i--) {
        const less = now.filter((_, j) => j !== i);
        if (works(put(less))) { now = less; continue; }
        const s = now[i]!;
        if (s.do !== "split") continue;
        for (let c = 0; c < s.cases.length; c++) {
          const swap = (list: Step[]): Step[] => now.map((x, j) => (j === i && x.do === "split" ? { ...x, cases: x.cases.map((k, n) => (n === c ? { ...k, steps: list } : k)) } : x));
          now = swap(without((now[i] as Split).cases[c]!.steps, (list) => put(swap(list))));
        }
        now = now.map((x, j) => (j === i && x.do === "split" ? { ...x, cases: x.cases.filter((k) => k.steps.length > 0) } : x));
      }
      return now;
    };
    return without(steps, (s) => s);
  }

  // ── Drawing something asked for ───────────────────────────────────────────

  /** Sketch first: only a drawing where the result looks right is worth proving. */
  private make(entry: Entry, root: Kernel, sketches: Sketch[], depth: number, splits: number, more: number): Step[] | null {
    /** Drawings that look right but need something more to prove: for when nothing easier works. */
    const harder: (() => Step[] | null)[] = [];
    const go = (points: string[], now: Sketch[], steps: Use[], skip: Set<string>, left: number): Step[] | null => {
      if (steps.length > 0) {
        const made = points.filter((p) => !entry.points.includes(p));
        for (const names of choose(made, entry.makes.length)) {
          // The last thing drawn has to matter, or this was looked at before.
          if (!steps.at(-1)!.makes.some((p) => names.includes(p))) continue;
          const to = (p: string) => (entry.makes.includes(p) ? names[entry.makes.indexOf(p)]! : p);
          const goals = entry.show.map((f) => rename(f, to));
          if (!goals.every((g) => now.every((s) => isTrue(g, s)))) continue;
          const attempt = (more: number, splits: number): Step[] | null => {
            const k = root.fork();
            const rest = this.draw(k, steps) ? this.solve(k, now, goals, more, splits, steps.flatMap((s) => s.makes)) : null;
            // Give what was asked for the name it was asked for by.
            const spare = (p: string) => (names.includes(p) ? entry.makes[names.indexOf(p)]! : entry.makes.includes(p) ? names[entry.makes.indexOf(p)]! : p);
            return rest && renameSteps([...steps, ...rest], spare);
          };
          if (splits > 0) { harder.push(() => attempt(more, splits)); continue; }
          const found = attempt(0, 0);
          if (found) return found;
        }
      }
      if (left === 0) return null;
      const seen = new Set(skip);
      for (const o of this.options(points, now, null)) {
        if (seen.has(o.key)) continue;
        seen.add(o.key);
        this.tick();
        const found = go([...points, ...o.step.makes], o.sketches, [...steps, o.step], seen, left - 1);
        if (found) return found;
      }
      return null;
    };
    const found = go(entry.points, sketches, [], new Set(), depth);
    if (found) return found;
    for (const h of harder.slice(0, 100)) {
      const steps = h();
      if (steps) return steps;
    }
    return null;
  }

  // ── Working out why ───────────────────────────────────────────────────────

  private tick(): void {
    this.tried++;
    if (performance.now() > this.deadline) throw new OutOfTime();
  }

  private done = (k: Kernel, goals: Fact[]) => goals.every((g) => missing(k, [g]).length === 0) || k.holds({ kind: "absurd" }) !== null;

  /** Steps that settle the goals, using up to `depth` more moves and `splits` more divisions into cases. */
  private solve(k: Kernel, sketches: Sketch[], goals: Fact[], depth: number, splits: number, fresh: string[], skip = new Set<string>()): Step[] | null {
    this.tick();
    const done = () => this.done(k, goals);
    if (this.prover.think(k, done)) return [...(this.applied.get(k) ?? [])];
    const used = this.useFacts(k, done);
    if (done()) return used;
    if (splits > 0) {
      for (const split of this.undecided(k, goals, fresh)) {
        const cases = this.solveCases(k, split, sketches, goals, depth, splits - 1, fresh);
        if (cases) return [...used, { ...split, cases }];
      }
    }
    if (depth === 0) return null;
    const seen = new Set(skip);
    for (const o of this.options(k.names, sketches, k)) {
      if (seen.has(o.key)) continue;
      seen.add(o.key);
      const next = k.fork();
      if (!this.draw(next, [o.step])) continue;
      const rest = this.solve(next, o.sketches, goals, depth - 1, splits, o.step.makes, seen);
      if (rest) return [...used, o.step, ...rest];
    }
    return null;
  }

  private solveCases(k: Kernel, split: Split, sketches: Sketch[], goals: Fact[], depth: number, splits: number, fresh: string[]): Split["cases"] | null {
    const options = this.casesOf(k, split);
    if (!options) return null;
    const cases: Split["cases"] = [];
    for (const when of options) {
      const branch = k.suppose(when).fork();
      const steps = this.solve(branch, sketches.filter((s) => isTrue(when, s)), goals, depth, splits, fresh);
      if (!steps) return null;
      cases.push({ when, steps });
    }
    return cases;
  }

  private casesOf(k: Kernel, { split }: Split): Fact[] | null {
    if (split.by !== "where") return k.options(split)?.facts ?? null;
    const either = k.known().map((x) => x.fact).filter((f) => f.kind === "either" && f.of.some((o) => "at" in o && o.at.includes(split.point))).at(-1);
    return either?.kind === "either" ? either.of : null;
  }

  /** Questions whose answer would help: where a new point is, or which of two things is bigger. */
  private undecided(k: Kernel, goals: Fact[], fresh: string[]): Split[] {
    const ask = (split: Split["split"]): Split => ({ do: "split", split, so: [], cases: [], line: 0 });
    const holds = (kind: "apart" | "same" | "between" | "ray", ...at: string[]) => k.holds({ kind, at }) !== null;
    const out: Split[] = [];
    for (const p of fresh) {
      const either = this.casesOf(k, ask({ by: "where", point: p }));
      if (either && !either.some((f) => k.holds(f))) return [ask({ by: "where", point: p })];
    }
    for (const { at } of k.placed("line")) {
      if (!at.some((p) => fresh.includes(p))) continue;
      const [a, b, c] = at as [string, string, string];
      const pair = ([[a, b], [b, c], [a, c]] as const).find(([x, y]) => !holds("apart", x, y));
      if (pair) { if (!holds("same", ...pair)) out.push(ask({ by: "place", at: [...pair] })); }
      else if (!holds("between", a, b, c) && !holds("between", b, c, a) && !holds("between", c, a, b)) out.push(ask({ by: "order", at: [a, b, c] }));
    }
    const goal = goals[0]!;
    if (out.length === 0 && goals.length === 1 && "sum" in goal) {
      const facts = k.options({ by: "size", sum: goal.sum })!.facts;
      // Once one of the cases is known, asking again won't help.
      if (!facts.some((f) => k.holds(f))) out.push(ask({ by: "size", sum: goal.sum }));
    }
    return out.slice(0, 2);
  }

  private draw(k: Kernel, steps: Use[]): boolean {
    for (const s of steps) {
      const t = this.library.get(s.theorem)!;
      const to = new Map([...t.points.map((p, i) => [p, s.with[i]!] as const), ...t.makes.map((p, i) => [p, s.makes[i]!] as const)]);
      if (k.apply(t, to) === "no") {
        while (k.consequences());
        if (k.apply(t, to) === "no") return false;
      }
    }
    return true;
  }

  /** Theorems that aren't tried everywhere, tried everywhere. */
  private useFacts(k: Kernel, done: () => boolean): Use[] {
    // A figure is come back to with more to spend, so what was used on it before still counts.
    const steps = this.applied.get(k) ?? [];
    this.applied.set(k, steps);
    const used = this.prover.usedOn(k);
    for (let round = 0; round < 3; round++) {
      let added = false;
      for (const t of this.facts) {
        for (const to of this.matches(k, t)) {
          const points = t.points.map((p) => to.get(p)!);
          const key = `${t.name} ${points.join("")}`;
          if (used.has(key)) continue;
          const result = k.apply(t, to);
          if (result !== "no") used.add(key);
          if (result !== "new") continue;
          added = true;
          steps.push(use(t.name, points, []));
        }
      }
      if (!added || this.prover.think(k, done)) break;
    }
    return steps;
  }

  /** Ways to match a theorem's points to a figure's, going by its triangles and lines. */
  private matches(k: Kernel, t: Theorem): Map<string, string>[] {
    let all: Map<string, string>[] = [new Map()];
    for (const g of t.given) {
      if (g.kind !== "triangle" && g.kind !== "between") continue;
      const ways = k.placed(g.kind).flatMap(({ at: [a, b, c] }) => (g.kind === "between" ? [[a, b, c], [c, b, a]] : [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) as string[][]);
      all = all.flatMap((m) => ways.flatMap((w) => {
        const next = new Map(m);
        for (const [i, p] of g.at.entries()) {
          if ((next.get(p) ?? w[i]) !== w[i]) return [];
          next.set(p, w[i]!);
        }
        return [next];
      }));
    }
    return all.filter((m) => t.points.every((p) => m.has(p)));
  }

  /** What could be drawn next, most promising first. */
  private options(points: string[], sketches: Sketch[], k: Kernel | null): Option[] {
    const free = LETTERS.filter((l) => !points.includes(l));
    const out = new Map<string, Option>();
    for (const { theorem: t, useful } of this.moves.values()) {
      for (const pick of assign(points, t, sketches, k)) {
        const step = use(t.name, pick, free.slice(0, t.makes.length));
        const drawn = sketches.map((s) => this.extend(s, step));
        if (drawn.some((d) => d === null)) continue;
        const next = drawn as Sketch[];
        // In the same place as something already there?
        if (next.some((s) => step.makes.every((m) => points.some((p) => distance(s.get(p)!, s.get(m)!) < 1e-6)))) continue;
        // What has been proved says more than what it was proved from.
        const score = useful * 0.5 + coincidences(next[0], points, step.makes.at(-1)!) + (t.kind === "theorem" ? 0.1 : 0);
        const key = `${t.name}(${pick.join("")})`;
        // Two ways to draw the same points are one idea.
        const where = next.length > 1 ? next.map((s) => step.makes.map((p) => s.get(p)!.map((x) => x.toFixed(5)).join()).join(" ")).join(";") : key;
        const old = out.get(where);
        if (!old || old.score < score) out.set(where, { step, sketches: next, score, key });
      }
    }
    // Take turns between kinds of move, so that one kind doesn't crowd out the rest.
    const turn = new Map<string, number>();
    return [...out.values()].sort((a, b) => b.score - a.score).map((o) => {
      const kind = o.step.theorem;
      const n = turn.get(kind) ?? 0;
      turn.set(kind, n + 1);
      return { o, rank: n - o.score / 4 };
    }).sort((a, b) => a.rank - b.rank).map((x) => x.o);
  }

  private extend(s: Sketch, step: Use): Sketch | null {
    const t = this.library.get(step.theorem)!;
    const made = drawMade(t, step.with.map((p) => s.get(p)!), this.library);
    if (made.some((p) => !p || !p.every(Number.isFinite))) return null;
    return new Map([...s, ...step.makes.map((p, i) => [p, made[i]!] as const)]);
  }
}

/** How many lengths to a new point match ones already there. Coincidences are where theorems come from. */
function coincidences(s: Sketch | undefined, points: string[], made: string): number {
  if (!s) return 0;
  const old: number[] = [];
  points.forEach((a, i) => points.slice(i + 1).forEach((b) => old.push(distance(s.get(a)!, s.get(b)!))));
  const to = points.map((p) => distance(s.get(p)!, s.get(made)!));
  return to.filter((d, i) => old.some((o) => Math.abs(o - d) < 1e-6) || to.some((e, j) => j > i && Math.abs(e - d) < 1e-6)).length;
}

/** Points to use for a theorem, leaving out those where what it needs is known to be missing. */
function assign(points: string[], t: Entry, sketches: Sketch[], k: Kernel | null): string[][] {
  const out: string[][] = [];
  const last = t.given.map((g) => Math.max(...pointsOf(g).map((p) => t.points.indexOf(p))));
  const go = (pick: string[]) => {
    for (const [i, g] of t.given.entries()) {
      if (last[i] !== pick.length - 1) continue;
      const f = rename(g, (p) => pick[t.points.indexOf(p)]!);
      if ("at" in f && new Set(f.at).size < f.at.length) return;
      if (sketches.length > 0 ? !sketches.every((s) => isTrue(f, s)) : k !== null && k.holds(f) === null) return;
    }
    if (pick.length === t.points.length) out.push(pick);
    else for (const p of points) go([...pick, p]);
  };
  go([]);
  return out;
}

/** Ordered choices of n things. */
function choose(from: string[], n: number): string[][] {
  if (n === 0) return [[]];
  return from.flatMap((f) => choose(from.filter((x) => x !== f), n - 1).map((rest) => [f, ...rest]));
}

export interface Discovery {
  entry: Entry;
  /** Null for axioms, and for theorems whose proof it didn't find. */
  found: Found | null;
}

/**
 * Goes through theorems in order, looking for a proof of each without seeing
 * the one it came with. Later ones build on what was found. Where it finds
 * nothing, the proof that was there is kept, so that the rest can still use the result.
 */
export function* discoverAll(entries: Entry[], budget: number): Generator<Discovery> {
  const d = new Discoverer();
  for (const e of entries) {
    const found = e.kind === "theorem" ? d.find({ ...e, steps: [] }, budget) : null;
    const entry: Entry = found ? { ...e, steps: found.steps, by: "modus" } : e;
    d.learn(entry, found !== null);
    yield { entry, found };
  }
}
