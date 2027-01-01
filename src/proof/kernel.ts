/**
 * The part that has to be right. A Kernel holds what is known about one
 * figure. The only ways to add to it are `apply`, `consequences` and `cases`,
 * and each checks that the addition follows. Whatever looks for proofs works
 * through these, so it can fail to find one but can't make one up.
 *
 * What is taken on trust here: the rules in `consequences` (what "between"
 * means, that the parts of a line, angle or triangle add up, and that all
 * right angles are equal), that a line has two sides (`sides`), and that three
 * separate points either lie in a line, one between the others, or make a
 * triangle.
 */

import { addTo, combine, Equations, ONE, type Sum } from "./linear.js";

export type Fact =
  | { kind: "apart" | "same"; at: string[] }
  /** Three points not in one line. */
  | { kind: "triangle"; at: string[] }
  /** Three points in one line, some perhaps the same. */
  | { kind: "line"; at: string[] }
  /** The second is strictly between the others. */
  | { kind: "between"; at: string[] }
  /** From the first, the other two are in the same direction. */
  | { kind: "ray"; at: string[] }
  /** The line through the first two and the line through the last two never meet. */
  | { kind: "parallel"; at: string[] }
  /** The sum is zero, or more than zero. */
  | { kind: "equal" | "more"; sum: Sum }
  /** At least one of these. */
  | { kind: "either"; of: Fact[] }
  | { kind: "absurd" };

type Placed = Extract<Fact, { at: string[] }>;

export interface Known {
  fact: Fact;
  rule: string;
  /** For a theorem, the points it was used on. */
  on?: string[];
  /** What it was concluded from. */
  from: number[];
}

/** Something that can be used in proofs: an axiom, or a theorem already checked. */
export interface Theorem {
  name: string;
  points: string[];
  given: Fact[];
  /** Points it says exist. */
  makes: string[];
  show: Fact[];
}

/** Ways to divide into cases, one of which must be true. */
export type Split = { by: "size"; sum: Sum } | { by: "place"; at: [string, string] } | { by: "order"; at: [string, string, string] }
  /** From the first, whether the third is towards the second, the other way, or right there. */
  | { by: "side"; at: [string, string, string] }
  /** Whether three points are in a line or make a triangle. */
  | { by: "line"; at: [string, string, string] } | { by: "either"; fact: Fact };

export const length = (a: string, b: string) => `s ${[a, b].sort().join(" ")}`;
export const angle = (a: string, v: string, b: string) => `a ${v} ${[a, b].sort().join(" ")}`;
export const area = (a: string, b: string, c: string) => `t ${[a, b, c].sort().join(" ")}`;
export const RIGHT = "right";

export function difference(left: string[], right: string[]): Sum {
  const sum: Sum = new Map();
  for (const k of left) addTo(sum, new Map([[k, ONE]]));
  for (const k of right) addTo(sum, new Map([[k, ONE.negative]]));
  return sum;
}
export const equal = (left: string[], right: string[]): Fact => ({ kind: "equal", sum: difference(left, right) });
export const opposite = (sum: Sum): Sum => addTo(new Map(), sum, ONE.negative);

/** Renames the points in a fact. */
export function rename(fact: Fact, to: (point: string) => string): Fact {
  if (fact.kind === "absurd") return fact;
  if (fact.kind === "either") return { ...fact, of: fact.of.map((f) => rename(f, to)) };
  if ("at" in fact) return { ...fact, at: fact.at.map(to) };
  const sum: Sum = new Map();
  for (const [k, v] of fact.sum) {
    const [kind, ...p] = k.split(" ");
    const q = p.map(to);
    const key = kind === "s" ? length(q[0]!, q[1]!) : kind === "a" ? angle(q[1]!, q[0]!, q[2]!) : kind === "t" ? area(q[0]!, q[1]!, q[2]!) : k;
    addTo(sum, new Map([[key, v]]));
  }
  return { ...fact, sum };
}

export function pointsOf(f: Fact): string[] {
  if (f.kind === "absurd") return [];
  if (f.kind === "either") return f.of.flatMap(pointsOf);
  if ("at" in f) return f.at;
  return [...f.sum.keys()].flatMap((k) => k.split(" ").slice(1));
}

/** Renaming can leave nonsense, like a triangle with two corners the same. */
function sayable(f: Fact): boolean {
  if (f.kind === "absurd") return true;
  if (f.kind === "either") return f.of.every(sayable);
  const distinct = (p: string[]) => new Set(p).size === p.length;
  return "at" in f ? distinct(f.at) : [...f.sum.keys()].every((k) => distinct(k.split(" ").slice(1)));
}

const sumKey = (sum: Sum): string => [...sum].map(([k, v]) => `${v}*${k}`).sort().join("+");

/** One way of writing each fact: "A-B-C" and "C-B-A" say the same. */
export function keyOf(f: Fact): string {
  if (f.kind === "absurd") return f.kind;
  if (f.kind === "either") return `either ${f.of.map(keyOf).sort().join(" | ")}`;
  if (!("at" in f)) return `${f.kind} ${sumKey(f.sum)}`;
  const p = [...f.at];
  if (f.kind === "between") { if (p[0]! > p[2]!) p.reverse(); }
  else if (f.kind === "ray") p.splice(1, 2, ...p.slice(1).sort());
  else if (f.kind === "parallel") p.splice(0, 4, ...[p.slice(0, 2).sort().join(" "), p.slice(2).sort().join(" ")].sort().join(" ").split(" "));
  else p.sort();
  return `${f.kind} ${p.join(" ")}`;
}

export class Kernel {
  private facts = new Map<string, number>();
  private equations = new Equations();
  private points: Set<string>;
  private supposed: { key: string; by: Kernel } | null = null;
  private simple = new Map<string, string>();
  /** Equations that came to nothing new, and so never will. */
  private settled = new Set<string>();
  /** What's known to be more than nothing, until something new is known. */
  private sizes: { id: number; rest: Sum; used: Sum<number> }[] | null = null;
  /** Values that fit everything known, each of which has shown that something doesn't follow. */
  private examples: Map<string, number>[] = [];
  private fine = false;

  /** The log is shared with offshoots, so that reasons can be followed. */
  private constructor(readonly log: Known[], points: Iterable<string>) {
    this.points = new Set(points);
  }

  static start(points: string[], given: Fact[]): Kernel {
    if (new Set(points).size !== points.length) throw new Error("a point is named twice");
    const k = new Kernel([], points);
    for (const f of given) {
      if (!sayable(f)) throw new Error("a given makes no sense");
      k.record(f, "given", []);
    }
    return k;
  }

  // ── What is known ─────────────────────────────────────────────────────────

  get names(): string[] { return [...this.points]; }

  /** The log entries that are true in this figure, rather than in some case of it. */
  known(): Known[] { return [...this.facts.values()].map((id) => this.log[id]!); }

  private record(fact: Fact, rule: string, from: number[], on?: string[]): boolean {
    if (!sayable(fact)) return false;
    for (const p of pointsOf(fact)) if (!this.points.has(p)) throw new Error(`there is no point ${p} yet`);
    const key = keyOf(fact);
    if (this.facts.has(key) || this.settled.has(key)) return false;
    const id = this.log.length;
    if (fact.kind === "equal") {
      if (!this.equations.add(fact.sum, id)) {
        this.settled.add(key);
        return false;
      }
      this.simple.clear();
    }
    this.facts.set(key, id);
    if (fact.kind === "equal" || fact.kind === "more" || fact.kind === "apart" || fact.kind === "triangle") [this.sizes, this.examples, this.fine] = [null, [], false];
    this.log.push({ fact, rule, from, ...(on ? { on } : {}) });
    return true;
  }

  private id(kind: Placed["kind"], ...at: string[]): number | undefined {
    return this.facts.get(keyOf({ kind, at }));
  }

  placed(kind: Placed["kind"]): { at: string[]; id: number }[] {
    return [...this.facts].filter(([k]) => k.startsWith(`${kind} `)).map(([k, id]) => ({ at: k.split(" ").slice(1), id }));
  }

  /** A quantity in its simplest known form, so that equal quantities look the same. */
  simplest(quantity: string): string {
    let s = this.simple.get(quantity);
    if (s === undefined) this.simple.set(quantity, (s = sumKey(this.equations.reduce(new Map([[quantity, ONE]])).rest)));
    return s;
  }

  /** Is this sum made only of things more than nothing? With null: do such things cancel out? */
  private positive(target: Sum | null, extra?: Sum): number[] | null {
    const equations = extra ? this.equations.copy() : this.equations;
    if (extra) equations.add(extra, -1);
    const goal = target ? equations.reduce(target) : null;
    if (goal && goal.rest.size === 0) return null; // it is nothing
    if (!extra) {
      if (!goal && this.fine) return null;
      if (goal && this.examples.some((values) => [...goal.rest].reduce((t, [k, v]) => t + (Number(v.n) / Number(v.d)) * (values.get(k) ?? 0), 0) < -1e-7)) return null;
    }
    const list = extra ? this.positives(equations) : (this.sizes ??= this.positives(equations));
    const weights = combine(list.map((p) => p.rest), goal?.rest ?? null, extra || !goal ? undefined : (values) => {
      // Something left out of the values could be anything, so it can't be used for that.
      if (list.every((p) => [...p.rest].reduce((t, [k, v]) => t + (Number(v.n) / Number(v.d)) * (values.get(k) ?? 0), 0) > -1e-9)) this.examples.push(values);
    });
    if (!weights) {
      if (!extra && !goal) this.fine = true;
      return null;
    }
    const ids = new Set<number>(goal?.used.keys());
    for (const i of weights.keys()) {
      ids.add(list[i]!.id);
      for (const id of list[i]!.used.keys()) ids.add(id);
    }
    ids.delete(-1);
    return [...ids];
  }

  private positives(equations: Equations): { id: number; rest: Sum; used: Sum<number> }[] {
    const all = new Map<string, { id: number; rest: Sum; used: Sum<number> }>();
    const more = (sum: Sum, id: number) => {
      const r = equations.reduce(sum);
      const key = sumKey(r.rest);
      if (!all.has(key)) all.set(key, { id, ...r });
    };
    const one = (k: string, id: number) => more(new Map([[k, ONE]]), id);
    for (const [key, id] of this.facts) {
      const f = this.log[id]!.fact;
      if (f.kind === "more") more(f.sum, id);
      if (f.kind === "apart") one(length(f.at[0]!, f.at[1]!), id);
      if (f.kind === "triangle") {
        const [, a, b, c] = key.split(" ") as [string, string, string, string];
        for (const q of [angle(a, b, c), angle(b, a, c), angle(a, c, b), area(a, b, c)]) one(q, id);
      }
    }
    return [...all.values()];
  }

  /** What a fact follows from, by arithmetic and definition alone; null if it doesn't. */
  holds(fact: Fact): number[] | null {
    if (!sayable(fact)) return null;
    const id = this.facts.get(keyOf(fact));
    if (id !== undefined) return [id];
    if (fact.kind === "equal") {
      const { rest, used } = this.equations.reduce(fact.sum);
      return rest.size === 0 ? [...used.keys()] : null;
    }
    if (fact.kind === "more") return this.positive(fact.sum);
    if (fact.kind === "absurd") return this.positive(null);
    if (fact.kind === "apart") return this.positive(new Map([[length(fact.at[0]!, fact.at[1]!), ONE]]));
    if (fact.kind === "triangle") return this.bent(fact.at as [string, string, string]);
    return null;
  }

  /** If none of three separate points can be between the others, they make a triangle. */
  private bent([a, b, c]: [string, string, string]): number[] | null {
    const ids = new Set<number>();
    for (const [x, m, y] of [[a, b, c], [b, c, a], [c, a, b]] as const) {
      const apart = this.holds({ kind: "apart", at: [x, m] });
      const why = apart && this.positive(null, difference([length(x, m), length(m, y)], [length(x, y)]));
      if (!why) return null;
      for (const i of [...apart, ...why]) ids.add(i);
    }
    return [...ids];
  }

  // ── Ways to add to it ─────────────────────────────────────────────────────

  /** Use a theorem. `to` says which points to use for its own, including new ones it makes. */
  apply(theorem: Theorem, to: Map<string, string>): "no" | "nothing new" | "new" {
    const at = (p: string) => {
      const q = to.get(p);
      if (q === undefined) throw new Error(`${theorem.name} needs to know what ${p} is`);
      return q;
    };
    for (const p of theorem.points) if (!this.points.has(at(p))) throw new Error(`there is no point ${at(p)} yet`);
    const from = new Set<number>();
    for (const g of theorem.given) {
      const why = this.holds(rename(g, at));
      if (!why) return "no";
      why.forEach((id) => from.add(id));
    }
    const made = theorem.makes.map(at);
    if (new Set(made).size !== made.length) throw new Error("a new point is named twice");
    for (const p of made) this.addPoint(p);
    let added = false;
    for (const s of theorem.show) added = this.record(rename(s, at), theorem.name, [...from], theorem.points.map(at)) || added;
    return added ? "new" : "nothing new";
  }

  /** A separate copy for trying things out. Nothing done to it counts here. */
  fork(): Kernel { return this.copy([...this.log]); }

  private copy(log: Known[]): Kernel {
    const k = new Kernel(log, this.points);
    k.facts = new Map(this.facts);
    k.equations = this.equations.copy();
    k.settled = new Set(this.settled);
    [k.sizes, k.examples, k.fine] = [this.sizes, [...this.examples], this.fine];
    return k;
  }

  /** A separate copy in which something more is supposed. It only counts once `cases` accepts it. */
  suppose(fact: Fact): Kernel {
    const k = this.copy(this.log);
    k.supposed = { key: keyOf(fact), by: this };
    k.record(fact, "supposed", []);
    return k;
  }

  /** Suppose two lines meet, at a new point. It only counts once `never` accepts it. */
  supposeMeeting(at: string[], point: string): Kernel {
    if (at.length !== 4) throw new Error("two lines have four points");
    const k = this.copy(this.log);
    k.addPoint(point);
    k.supposed = { key: `meeting ${keyOf({ kind: "parallel", at })}`, by: this };
    const [a, b, c, d] = at as [string, string, string, string];
    k.record({ kind: "line", at: [a, b, point] }, "supposed", []);
    k.record({ kind: "line", at: [c, d, point] }, "supposed", []);
    return k;
  }

  /** If supposing that two lines meet is absurd, they're parallel. */
  never(at: string[], branch: Kernel): boolean {
    const fact: Fact = { kind: "parallel", at };
    if (branch.supposed?.by !== this || branch.supposed.key !== `meeting ${keyOf(fact)}`) return false;
    const why = [branch.holds({ kind: "absurd" }), this.holds({ kind: "apart", at: at.slice(0, 2) }), this.holds({ kind: "apart", at: at.slice(2) })];
    if (why.some((w) => !w)) return false;
    this.record(fact, "they can't meet", why.flatMap((w) => w!));
    return true;
  }

  private addPoint(p: string): void {
    if (this.points.has(p)) throw new Error(`there is already a point ${p}`);
    this.points.add(p);
  }

  /** The cases of a split, and what it takes for one of them to have to be true. */
  options(split: Split): { facts: Fact[]; from: number[] } | null {
    if (split.by === "size") return { facts: [{ kind: "equal", sum: split.sum }, { kind: "more", sum: split.sum }, { kind: "more", sum: opposite(split.sum) }], from: [] };
    if (split.by === "place") return { facts: [{ kind: "same", at: split.at }, { kind: "apart", at: split.at }], from: [] };
    if (split.by === "either") {
      const from = this.holds(split.fact);
      return from && split.fact.kind === "either" ? { facts: split.fact.of, from } : null;
    }
    if (split.by === "line") return { facts: [{ kind: "line", at: split.at }, { kind: "triangle", at: split.at }], from: [] };
    if (split.by === "side") {
      const [v, a, p] = split.at;
      const from = [this.holds({ kind: "line", at: split.at }), this.holds({ kind: "apart", at: [v, a] })];
      if (from.some((f) => !f)) return null;
      return { facts: [{ kind: "ray", at: [v, a, p] }, { kind: "between", at: [a, v, p] }, { kind: "same", at: [v, p] }], from: from.flatMap((f) => f!) };
    }
    const [a, b, c] = split.at;
    const needs: Fact[] = [{ kind: "line", at: [a, b, c] }, { kind: "apart", at: [a, b] }, { kind: "apart", at: [b, c] }, { kind: "apart", at: [a, c] }];
    const from = needs.map((f) => this.holds(f));
    if (from.some((f) => !f)) return null;
    return { facts: [[a, b, c], [b, c, a], [c, a, b]].map((at) => ({ kind: "between", at })), from: from.flatMap((f) => f!) };
  }

  /** If the goals are true in every case, or the case is absurd, they are true. */
  cases(split: Split, branches: Kernel[], goals: Fact[]): boolean {
    const options = this.options(split);
    if (!options) return false;
    const from = new Set(options.from);
    for (const o of options.facts) {
      const branch = branches.find((b) => b.supposed?.by === this && b.supposed.key === keyOf(o));
      if (!branch) return false;
      const why = branch.holds({ kind: "absurd" }) ?? goals.map((g) => branch.holds(g));
      for (const w of why) {
        if (w === null) return false;
        for (const id of typeof w === "number" ? [w] : w) from.add(id);
      }
    }
    for (const g of goals) this.record(g, "every case", [...from]);
    return true;
  }

  /** Whatever follows from the meaning of points and lines. True if anything was new. */
  consequences(): boolean {
    let added = false;
    const add = (fact: Fact, from: number[], rule = "order") => (added = this.record(fact, rule, from) || added);

    for (const { at: [a, b], id } of this.placed("same") as { at: [string, string]; id: number }[]) {
      for (const p of this.points) add(equal([length(a, p)], [length(b, p)]), [id]);
      // Whatever is known of either is true of the other.
      for (const other of [...this.facts.values()]) {
        const f = this.log[other]!.fact;
        if (!pointsOf(f).some((p) => p === a || p === b)) continue;
        if (f.kind === "apart" && f.at.includes(a) && f.at.includes(b)) add({ kind: "absurd" }, [id, other]);
        add(rename(f, (p) => (p === a ? b : p)), [id, other]);
        add(rename(f, (p) => (p === b ? a : p)), [id, other]);
      }
    }
    for (const { at, id } of this.placed("between")) {
      const [a, m, b] = at as [string, string, string];
      for (const pair of [[a, m], [m, b], [a, b]]) add({ kind: "apart", at: pair }, [id]);
      add({ kind: "line", at }, [id]);
      add({ kind: "ray", at: [a, m, b] }, [id]);
      add({ kind: "ray", at: [b, m, a] }, [id]);
      add(equal([length(a, m), length(m, b)], [length(a, b)]), [id]);
    }
    const rays = this.placed("ray").flatMap(({ at: [v, x, y], id }) => [{ v: v!, x: x!, y: y!, id }, { v: v!, x: y!, y: x!, id }]);
    for (const r of rays) {
      add({ kind: "apart", at: [r.v, r.x] }, [r.id]);
      add({ kind: "line", at: [r.v, r.x, r.y] }, [r.id]);
      for (const s of rays) if (s.v === r.v && s.x === r.y) add({ kind: "ray", at: [r.v, r.x, s.y] }, [r.id, s.id]);
      if (this.id("between", r.v, r.y, r.x) === undefined && this.id("between", r.v, r.x, r.y) === undefined) {
        // The nearer of two in the same direction is between.
        const [far, near] = [length(r.v, r.x), length(r.v, r.y)];
        const why = this.positive(difference([far], [near]));
        if (why) add({ kind: "between", at: [r.v, r.y, r.x] }, [r.id, ...why]);
        const level = this.holds(equal([far], [near]));
        if (level) add({ kind: "same", at: [r.x, r.y] }, [r.id, ...level]);
      }
    }
    const betweens = this.placed("between") as { at: [string, string, string]; id: number }[];
    for (const { at, id } of betweens) {
      for (const [a, m, b] of [at, [...at].reverse()] as string[][]) {
        for (const r of rays) if (r.v === m && r.x === b) add({ kind: "between", at: [a!, m!, r.y] }, [id, r.id]);
      }
      const [a, m, b] = at;
      for (const r of rays) if (r.v === m && r.x === a && r.y === b) add({ kind: "absurd" }, [id, r.id]);
      const turned = this.id("between", m, a, b) ?? this.id("between", a, b, m);
      if (turned !== undefined) add({ kind: "absurd" }, [id, turned]);
    }
    const lines = this.placed("line");
    for (const l of lines) {
      for (const m of lines) {
        if (m.id <= l.id) continue;
        const both = l.at.filter((p) => m.at.includes(p));
        if (both.length !== 2) continue;
        const apart = this.id("apart", ...both);
        if (apart === undefined) continue;
        const ends = [...l.at, ...m.at].filter((p) => !both.includes(p));
        for (const p of both) add({ kind: "line", at: [p, ...ends] }, [l.id, m.id, apart]);
      }
    }
    for (const { at, id } of this.placed("parallel")) {
      const [a, b, c, d] = at as [string, string, string, string];
      for (const pair of [[a, b], [c, d]]) add({ kind: "apart", at: pair }, [id]);
      // Nothing on one line is on the other.
      for (const three of [[a, b, c], [a, b, d], [c, d, a], [c, d, b]]) add({ kind: "triangle", at: three }, [id]);
      for (const [one, other] of [[[a, b], [c, d]], [[c, d], [a, b]]] as [string[], string[]][]) {
        for (const l of lines) {
          if (!one.every((p) => l.at.includes(p))) continue;
          const z = l.at.find((p) => !one.includes(p))!;
          const met = this.id("line", ...other, z);
          if (met !== undefined) add({ kind: "absurd" }, [id, l.id, met]);
          for (const keep of one) {
            const apart = this.id("apart", keep, z);
            if (apart !== undefined) add({ kind: "parallel", at: [keep, z, ...other] }, [id, l.id, apart]);
          }
        }
      }
    }
    for (const { at, id } of this.placed("triangle")) {
      const [a, b, c] = at as [string, string, string];
      for (const pair of [[a, b], [b, c], [a, c]]) add({ kind: "apart", at: pair }, [id]);
      const flat = this.id("line", ...at);
      if (flat !== undefined) add({ kind: "absurd" }, [id, flat]);
      for (const line of lines) {
        const off = at.filter((p) => !line.at.includes(p));
        if (off.length !== 1) continue;
        const z = line.at.find((p) => !at.includes(p))!;
        for (const keep of at.filter((p) => p !== off[0])) {
          const apart = this.id("apart", keep, z);
          if (apart !== undefined) add({ kind: "triangle", at: [keep, z, off[0]!] }, [id, line.id, apart]);
        }
      }
    }
    for (const p of this.points) {
      for (const { v, x, y, id } of rays) {
        const [t, u] = [this.id("triangle", v, x, p), this.id("triangle", v, y, p)];
        if (x < y && t !== undefined && u !== undefined) add(equal([angle(x, v, p)], [angle(y, v, p)]), [id, t, u]);
      }
      for (const { at: [a, m, b], id } of betweens) {
        const t = [this.id("triangle", a, b, p), this.id("triangle", a, m, p), this.id("triangle", m, b, p)];
        if (t.includes(undefined)) continue;
        const from = [id, ...(t as number[])];
        add(equal([angle(a, p, m), angle(m, p, b)], [angle(a, p, b)]), from);
        add(equal([area(a, m, p), area(m, b, p)], [area(a, b, p)]), from);
        const level = this.holds(equal([angle(a, m, p)], [angle(b, m, p)]));
        if (level) add(equal([angle(a, m, p)], [RIGHT]), [...from, ...level], "Def. 10 and Post. 4");
      }
    }
    // Slower, so only once there's nothing simpler left to find.
    return added || this.sides();
  }

  /**
   * A line has two sides. Going from a point to another in the same direction
   * from somewhere on the line stays on one side; passing through the line
   * crosses over. So no two points are both across from each other and together,
   * and a line that runs inside an angle cuts it in two parts that add up.
   */
  private sides(): boolean {
    let added = false;
    const add = (fact: Fact, from: number[]) => (added = this.record(fact, "two sides of a line", from) || added);
    type Step = { to: string; crosses: boolean; from: number[] };
    type Side = { crosses: boolean; from: number[]; start: string };
    const betweens = this.placed("between") as { at: [string, string, string]; id: number }[];
    const rays = this.placed("ray") as { at: [string, string, string]; id: number }[];
    const parallels = this.placed("parallel");
    const points = [...this.points].sort();
    const all = new Map<string, Map<string, Side>>();
    for (const [i, a] of points.entries()) {
      for (const b of points.slice(i + 1)) {
        const apart = this.id("apart", a, b);
        if (apart === undefined) continue;
        /** Why a point is on this line, or null if it isn't known to be. */
        const on = (p: string): number[] | null => {
          if (p === a || p === b) return [];
          const id = this.id("line", a, b, p);
          return id === undefined ? null : [id];
        };
        const off = (p: string) => (p === a || p === b ? undefined : this.id("triangle", a, b, p));
        const steps = new Map<string, Step[]>();
        const link = (x: string, y: string, crosses: boolean, from: number[]) => {
          const [t, u] = [off(x), off(y)];
          if (t === undefined || u === undefined) return;
          for (const [p, to] of [[x, y], [y, x]] as const) (steps.get(p) ?? steps.set(p, []).get(p)!).push({ to, crosses, from: [...from, t, u] });
        };
        for (const { at: [x, m, y], id } of betweens) { const why = on(m); if (why) link(x, y, true, [id, ...why]); }
        for (const { at: [v, x, y], id } of rays) { const why = on(v); if (why) link(x, y, false, [id, ...why]); }
        for (const { at, id } of parallels) {
          for (const [one, other] of [[at.slice(0, 2), at.slice(2)], [at.slice(2), at.slice(0, 2)]] as [string[], string[]][]) {
            if (one.includes(a) && one.includes(b)) link(other[0]!, other[1]!, false, [id]);
          }
        }
        const side = new Map<string, Side>();
        for (const start of steps.keys()) {
          if (side.has(start)) continue;
          side.set(start, { crosses: false, from: [], start });
          const queue = [start];
          for (const p of queue) {
            const here = side.get(p)!;
            for (const s of steps.get(p)!) {
              const crosses = here.crosses !== s.crosses;
              const there = side.get(s.to);
              if (!there) {
                side.set(s.to, { crosses, from: [...here.from, ...s.from], start });
                queue.push(s.to);
              } else if (there.crosses !== crosses) {
                add({ kind: "absurd" }, [...new Set([...here.from, ...s.from, ...there.from])]);
                return added;
              }
            }
          }
        }
        all.set(`${a} ${b}`, side);
      }
    }
    const together = (v: string, w: string, x: string, y: string): number[] | null => {
      const side = all.get([v, w].sort().join(" "));
      const [p, q] = [side?.get(x), side?.get(y)];
      return p && q && p.start === q.start && p.crosses === q.crosses ? [...p.from, ...q.from] : null;
    };
    for (const { at, id } of this.placed("triangle")) {
      for (const v of at) {
        const [x, y] = at.filter((p) => p !== v) as [string, string];
        for (const p of points) {
          if (at.includes(p)) continue;
          const one = together(v, x, y, p);
          const other = one && together(v, y, x, p);
          if (other) add(equal([angle(x, v, p), angle(p, v, y)], [angle(x, v, y)]), [...new Set([id, ...one, ...other])]);
        }
      }
    }
    return added;
  }
}
