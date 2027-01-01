/**
 * Comes up with what to draw. Given a theorem and nothing else, it tries
 * drawings built from what's already been shown, and looks at cases where
 * something is undecided. Sketches pick out the promising ones. Whatever it
 * finds is only a suggestion: `check` decides, as it does for anyone's proof.
 * What has been useful before is tried sooner.
 */

import { distance, drawMade, isTrue, random, type Random, type Sketch, sketch } from "./figure.js";
import { type Fact, Kernel, pointsOf, rename, type Theorem } from "./kernel.js";
import { type Entry, sayFact, saySteps, type Step } from "./language.js";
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
  /** A new point seems to be one that was there already. */
  lands: boolean;
}

export interface Found {
  steps: Step[];
  tried: number;
  ms: number;
}

const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
class OutOfTime extends Error {}

const use = (theorem: string, points: string[], makes: string[]): Use => ({ do: "use", theorem, with: points, makes, line: 0 });
const ask = (split: Split["split"]): Split => ({ do: "split", split, so: [], cases: [], line: 0 });
const renameUse = (s: Use, to: (p: string) => string): Use => ({ ...s, with: s.with.map(to), makes: s.makes.map(to) });
function renameSteps(steps: Step[], to: (p: string) => string): Step[] {
  return steps.map((s) => {
    if (s.do === "use") return renameUse(s, to);
    const split = s.split.by === "where" ? { ...s.split, point: to(s.split.point) }
      : s.split.by === "size" ? { ...s.split, sum: (rename({ kind: "equal", sum: s.split.sum }, to) as Extract<Fact, { sum: unknown }>).sum }
      : s.split.by === "meet" ? { ...s.split, at: s.split.at.map(to), point: to(s.split.point) }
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
  /** Only look at drawings where a new point lands on an old one. */
  private landing = false;
  /** Points where two lines are supposed to meet, while showing that they can't. */
  private meetings = new Set<string>();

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
    const root = Kernel.start(entry.points, entry.given);
    // Where two points might be one, what to draw may depend on it.
    const maybe = entry.makes.length === 0 ? [] : choose(entry.points, 2).filter(([a, b]) => a! < b! && !root.holds({ kind: "apart", at: [a!, b!] }) && !root.holds({ kind: "same", at: [a!, b!] }));
    const time = () => budget - (performance.now() - start);
    // A short look at every way to go about it, then longer ones.
    for (const share of maybe.length > 0 ? [300, budget / (1 + 2 * maybe.length)] : [budget]) {
      const whole = this.look(entry, root, Math.min(share, time()), start);
      if (whole) return whole;
      for (const at of maybe) {
        const cases: Split["cases"] = [];
        let tried = 0;
        for (const kind of ["same", "apart"] as const) {
          const when: Fact = { kind, at };
          const given = [...entry.given, when];
          const found = this.look({ ...entry, given }, Kernel.start(entry.points, given), Math.min(share, time()), performance.now());
          if (!found) break;
          tried += found.tried;
          cases.push({ when, steps: found.steps });
        }
        if (cases.length < 2) continue;
        const steps: Step[] = [{ ...ask({ by: "place", at: at as [string, string] }), cases }];
        if (check({ ...entry, steps }, this.library).ok) return { steps, tried, ms: performance.now() - start };
      }
    }
    return null;
  }

  /** Work out everything about a figure that takes no new points and no cases. */
  consider(k: Kernel, sketches: Sketch[]): void {
    this.prover = new Prover(this.library);
    this.facts = this.worthTrying();
    const done = () => k.holds({ kind: "absurd" }) !== null;
    if (!this.prover.think(k, done)) this.useFacts(k, sketches, done);
  }

  private worthTrying(): Theorem[] {
    return [...this.library.values()].filter((t) => t.kind === "theorem" && t.makes.length === 0 && !EVERYWHERE.includes(t.name));
  }

  private look(entry: Entry, root: Kernel, budget: number, start: number): Found | null {
    this.deadline = performance.now() + budget;
    this.tried = 0;
    this.prover = new Prover(this.library);
    this.facts = this.worthTrying();
    const sketches = [1, 2, 3].map(() => sketch(entry.points, entry.given, this.r)).filter((s) => s !== null);
    try {
      // Simple ideas first: fewer things to draw, then fewer cases.
      const passes: [depth: number, splits: number, more?: number][] = entry.makes.length > 0
        ? [[1, 0], [2, 0], [1, 3], [2, 3], [1, 3, 1], [2, 3, 1], [3, 0], [4, 0], [3, 3]]
        : [[0, 1], [0, 3], [1, 1, 1], [1, 1], [1, 3], [2, 1], [2, 3], [3, 1], [3, 3], [4, 3]];
      for (const [depth, splits, more = 0] of passes) {
        this.landing = entry.makes.length === 0 && more > 0;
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
    const used = this.useFacts(k, sketches, done, goals);
    if (done()) return used;
    const divide = (questions: Split[]): Step[] | null => {
      for (const split of splits > 0 ? questions : []) {
        const cases = this.solveCases(k, split, sketches, goals, depth, splits - 1, fresh);
        if (cases) return [...used, { ...split, cases }];
      }
      return null;
    };
    const where = this.undecided(k, fresh, sketches);
    const apart = missing(k, goals).find((g) => g.kind === "parallel");
    if (apart && !k.names.some((p) => this.meetings.has(p))) {
      const point = LETTERS.find((l) => !k.names.includes(l))!;
      const branch = k.supposeMeeting(apart.at, point).fork();
      this.meetings.add(point);
      const steps = (() => { try { return this.solve(branch, [], [{ kind: "absurd" }], depth, splits, [point]); } finally { this.meetings.delete(point); } })();
      if (steps) {
        const split: Split = { ...ask({ by: "meet", at: apart.at, point }), cases: [{ when: { kind: "line", at: [...apart.at.slice(0, 2), point] }, steps }] };
        const others = goals.filter((g) => g !== apart);
        const again = k.supposeMeeting(apart.at, point);
        const works = (() => {
          // A step that only worked because of something since left out is an error, not an answer.
          try { return this.prover.run(again, steps, [{ kind: "absurd" }]); } catch (err) { if (err instanceof OutOfTime) throw err; return false; }
        })();
        if (!works || !k.never(apart.at, again)) return null;
        const rest = this.solve(k, sketches, others, depth, splits, fresh);
        if (rest) return [...used, split, ...rest];
      }
    }
    const size = where.length > 0 || (this.landing && depth > 0) ? [] : this.unsettled(k, goals);
    // With several goals, comparing sizes is a guess at which matters, so it comes last.
    const first = divide(goals.length === 1 ? [...where, ...size] : where);
    if (first) return first;
    const last = () => (goals.length === 1 ? null : divide(size));
    if (depth === 0) return last();
    const seen = new Set(skip);
    for (const o of this.options(k.names, sketches, k)) {
      if (seen.has(o.key) || (this.landing && !o.lands)) continue;
      seen.add(o.key);
      const next = k.fork();
      if (!this.draw(next, [o.step])) continue;
      const rest = this.solve(next, o.sketches, goals, depth - 1, splits, o.step.makes, seen);
      if (rest) return [...used, o.step, ...rest];
    }
    return last();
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
    if (split.by === "meet") return null;
    if (split.by !== "where") return k.options(split)?.facts ?? null;
    const either = k.known().map((x) => x.fact).filter((f) => f.kind === "either" && f.of.some((o) => "at" in o && o.at.includes(split.point))).at(-1);
    return either?.kind === "either" ? either.of : null;
  }

  /** Where a new point might be. */
  private undecided(k: Kernel, fresh: string[], sketches: Sketch[]): Split[] {
    const holds = (kind: "apart" | "same" | "between" | "ray", ...at: string[]) => k.holds({ kind, at }) !== null;
    const out: Split[] = [];
    for (const p of fresh) {
      const either = this.casesOf(k, ask({ by: "where", point: p }));
      if (either && !either.some((f) => k.holds(f))) return [ask({ by: "where", point: p })];
    }
    for (const p of sketches.length > 0 ? fresh : []) {
      const q = k.names.find((n) => !fresh.includes(n) && sketches.every((s) => together(s, n, p)));
      if (q && !holds("same", p, q) && !holds("apart", p, q)) return [ask({ by: "place", at: [p, q] })];
    }
    for (const { at } of k.placed("line")) {
      if (!at.some((p) => fresh.includes(p))) continue;
      const [a, b, c] = at as [string, string, string];
      const met = at.find((p) => this.meetings.has(p));
      if (met) {
        // Look from the end that more is known about.
        const busy = (p: string) => k.placed("triangle").filter((t) => t.at.includes(p)).length + k.placed("between").filter((t) => t.at.includes(p)).length;
        const [v, toward] = at.filter((p) => p !== met).sort((x, y) => busy(y) - busy(x)) as [string, string];
        if (holds("apart", v, toward) && !holds("ray", v, toward, met) && !holds("between", toward, v, met) && !holds("same", v, met)) out.push(ask({ by: "side", at: [v, toward, met] }));
        continue;
      }
      const pair = ([[a, b], [b, c], [a, c]] as const).find(([x, y]) => !holds("apart", x, y));
      if (pair) { if (!holds("same", ...pair)) out.push(ask({ by: "place", at: [...pair] })); }
      else if (!holds("between", a, b, c) && !holds("between", b, c, a) && !holds("between", c, a, b)) out.push(ask({ by: "order", at: [a, b, c] }));
    }
    return out.slice(0, 2);
  }

  /** Which of two things is bigger, or whether points are in a line, when a goal turns on it. */
  private unsettled(k: Kernel, goals: Fact[]): Split[] {
    const goal = missing(k, goals)[0];
    if (goal?.kind === "line") return k.holds({ kind: "triangle", at: goal.at }) ? [] : [ask({ by: "line", at: goal.at as [string, string, string] })];
    if (!goal || !("sum" in goal)) return [];
    const facts = k.options({ by: "size", sum: goal.sum })!.facts;
    // Once one of the cases is known, asking again won't help.
    return facts.some((f) => k.holds(f)) ? [] : [ask({ by: "size", sum: goal.sum })];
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
  private useFacts(k: Kernel, sketches: Sketch[], done: () => boolean, goals: Fact[] = []): Use[] {
    // Which of two things is bigger only matters if that's what's asked, or to rule something out.
    const sizes = sketches.length === 0 || goals.length === 0 || goals.some((g) => g.kind === "more" || g.kind === "apart" || g.kind === "absurd");
    const facts = sizes ? this.facts : this.facts.filter((t) => t.show.some((f) => f.kind !== "more"));
    // A figure is come back to with more to spend, so what was used on it before still counts.
    const steps = this.applied.get(k) ?? [];
    this.applied.set(k, steps);
    const used = this.prover.usedOn(k);
    for (let round = 0; round < 3; round++) {
      let added = false;
      // Many ways to use a theorem need the same things. Ask about each once, until something changes.
      const answers = new Map<string, boolean>();
      const holds = (f: Fact): boolean => {
        const key = sayFact(f);
        let yes = answers.get(key);
        // What a sketch shows to be false can't follow, so there's no need to work it out.
        if (yes === undefined) answers.set(key, (yes = sketches.every((s) => isTrue(f, s)) && k.holds(f) !== null));
        return yes;
      };
      for (const t of facts) {
        for (const to of this.matches(k, t, holds)) {
          const points = t.points.map((p) => to.get(p)!);
          const key = `${t.name} ${points.join("")}`;
          if (used.has(key)) continue;
          const result = k.apply(t, to);
          if (result !== "no") used.add(key);
          if (result !== "new") continue;
          added = true;
          answers.clear();
          steps.push(use(t.name, points, []));
        }
      }
      if (!added || this.prover.think(k, done)) break;
    }
    return steps;
  }

  /** Ways to match a theorem's points to a figure's, going by its triangles and lines. */
  private matches(k: Kernel, t: Theorem, holds: (f: Fact) => boolean): Map<string, string>[] {
    let all: Map<string, string>[] = [new Map()];
    const left = new Set(t.given);
    /** Drop a match as soon as something it needs isn't so. */
    const check = () => {
      for (const g of [...left]) {
        const points = pointsOf(g);
        if (!points.every((p) => all[0]?.has(p))) continue;
        left.delete(g);
        const seen = new Map<string, boolean>();
        all = all.filter((m) => {
          const key = points.map((p) => m.get(p)!).join("");
          let yes = seen.get(key);
          if (yes === undefined) seen.set(key, (yes = holds(rename(g, (p) => m.get(p)!))));
          return yes;
        });
      }
    };
    for (const g of t.given) {
      if (g.kind !== "triangle" && g.kind !== "between" && g.kind !== "parallel") continue;
      const ways = k.placed(g.kind).flatMap(({ at: [a, b, c, d] }) => (g.kind === "parallel" ? [[a, b, c, d], [b, a, c, d], [a, b, d, c], [b, a, d, c], [c, d, a, b], [d, c, a, b], [c, d, b, a], [d, c, b, a]] : g.kind === "between" ? [[a, b, c], [c, b, a]] : [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) as string[][]);
      all = all.flatMap((m) => ways.flatMap((w) => {
        const next = new Map(m);
        for (const [i, p] of g.at.entries()) {
          if ((next.get(p) ?? w[i]) !== w[i]) return [];
          next.set(p, w[i]!);
        }
        return [next];
      }));
      check();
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
        // In the same place as something already there? That's no use for making something
        // new, but for proving, showing that they're one point can be the whole idea.
        // It says more when it's the point that was wanted than when it's one that came along.
        const landed = k ? step.makes.map((m) => points.some((p) => next.every((s) => together(s, p, m)))) : [];
        let lands = landed[0] ? 2 : landed.includes(true) ? 1 : 0;
        if (k && lands) {
          // It isn't an idea if it's there by definition.
          const there = k.fork();
          if (!this.draw(there, [step])) continue;
          while (there.consequences());
          if (step.makes.some((m) => points.some((p) => there.holds({ kind: "same", at: [p, m] })))) lands = 0;
        }
        if (!lands && next.some((s) => step.makes.every((m) => points.some((p) => together(s, p, m))))) continue;
        // What has been proved says more than what it was proved from.
        const score = useful * 0.5 + coincidences(next[0], points, step.makes.at(-1)!) + (t.kind === "theorem" ? 0.1 : 0) + lands * 20;
        const key = `${t.name}(${pick.join("")})`;
        // Two ways to draw the same points are one idea.
        const where = sketches.length > 1 && !lands ? next.map((s) => step.makes.map((p) => s.get(p)!.map((x) => x.toFixed(5)).join()).join(" ")).join(";") : key;
        const old = out.get(where);
        if (!old || old.score < score) out.set(where, { step, sketches: next, score, key, lands: lands > 0 });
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

const together = (s: Sketch, a: string, b: string) => distance(s.get(a)!, s.get(b)!) < 1e-6;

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
