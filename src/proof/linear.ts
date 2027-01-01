/** Exact arithmetic on sums of quantities: lengths, angles, and areas. */

export class Frac {
  private constructor(readonly n: bigint, readonly d: bigint) {}
  static of(n: bigint | number, d: bigint | number = 1n): Frac {
    let [a, b] = [BigInt(n), BigInt(d)];
    if (b < 0n) [a, b] = [-a, -b];
    let [x, y] = [a < 0n ? -a : a, b];
    while (y) [x, y] = [y, x % y];
    return x > 1n ? new Frac(a / x, b / x) : new Frac(a, b);
  }
  plus(o: Frac): Frac { return Frac.of(this.n * o.d + o.n * this.d, this.d * o.d); }
  times(o: Frac): Frac { return Frac.of(this.n * o.n, this.d * o.d); }
  over(o: Frac): Frac { return Frac.of(this.n * o.d, this.d * o.n); }
  get negative(): Frac { return new Frac(-this.n, this.d); }
  get sign(): number { return this.n > 0n ? 1 : this.n < 0n ? -1 : 0; }
  less(o: Frac): boolean { return this.n * o.d < o.n * this.d; }
  toString(): string { return this.d === 1n ? String(this.n) : `${this.n}/${this.d}`; }
}
export const ZERO = Frac.of(0);
export const ONE = Frac.of(1);

/** A sum: quantity → how many of it. Never holds zeros. */
export type Sum<K = string> = Map<K, Frac>;

export function addTo<K>(to: Sum<K>, from: Sum<K>, times: Frac = ONE): Sum<K> {
  for (const [k, v] of from) {
    const total = (to.get(k) ?? ZERO).plus(v.times(times));
    if (total.sign === 0) to.delete(k);
    else to.set(k, total);
  }
  return to;
}

/** A sum rewritten using known equations, and how much of each equation that took. */
export interface Reduced { rest: Sum; used: Sum<number> }

/** Known equations, each "this sum is zero", kept in solved form. */
export class Equations {
  private rows = new Map<string, Reduced>();

  copy(): Equations {
    const c = new Equations();
    c.rows = new Map(this.rows);
    return c;
  }

  /** sum = rest + (a combination of known zeros). */
  reduce(sum: Sum): Reduced {
    const rest = new Map(sum);
    const used: Sum<number> = new Map();
    for (const [k, v] of sum) {
      const row = this.rows.get(k);
      if (!row) continue;
      addTo(rest, row.rest, v.negative);
      addTo(used, row.used, v);
    }
    return { rest, used };
  }

  /** Returns false if it was already known. */
  add(sum: Sum, id: number): boolean {
    const { rest, used } = this.reduce(sum);
    const first = [...rest.keys()].sort()[0];
    if (first === undefined) return false;
    const scale = ONE.over(rest.get(first)!);
    const row: Reduced = {
      rest: addTo(new Map(), rest, scale),
      used: addTo(new Map([[id, scale]]), used, scale.negative),
    };
    for (const [k, r] of this.rows) {
      const v = r.rest.get(first);
      if (v) this.rows.set(k, { rest: addTo(new Map(r.rest), row.rest, v.negative), used: addTo(new Map(r.used), row.used, v.negative) });
    }
    this.rows.set(first, row);
    return true;
  }
}

/**
 * Find weights, none negative, that make the columns add up to the target.
 * With no target, find weights adding to one that make them cancel out.
 * (Phase one of the simplex method, with Bland's rule so it always ends.)
 */
export function combine(columns: Sum[], target: Sum | null): Map<number, Frac> | null {
  const names = [...new Set([...columns, target ?? new Map<string, Frac>()].flatMap((c) => [...c.keys()]))];
  const rows = names.map((k) => {
    const goal = target?.get(k) ?? ZERO;
    const flip = goal.sign < 0;
    const fix = (f: Frac) => (flip ? f.negative : f);
    return [...columns.map((c) => fix(c.get(k) ?? ZERO)), fix(goal)];
  });
  if (!target) rows.push([...columns.map(() => ONE), ONE]);
  const n = columns.length;
  // Each row starts out held up by a stand-in, numbered from n; the aim is to need none.
  const basis = rows.map((_, i) => n + i);
  const cost = Array.from({ length: n + 1 }, (_, j) => rows.reduce((s, r) => s.plus(r[j]!), ZERO));
  for (;;) {
    const enter = cost.findIndex((c, j) => j < n && c.sign > 0);
    if (enter < 0) break;
    let leave = -1;
    let best = ZERO;
    rows.forEach((r, i) => {
      if (r[enter]!.sign <= 0) return;
      const ratio = r[n]!.over(r[enter]!);
      if (leave < 0 || ratio.less(best) || (!best.less(ratio) && basis[i]! < basis[leave]!)) [leave, best] = [i, ratio];
    });
    if (leave < 0) return null;
    const pivot = rows[leave]!;
    const by = pivot[enter]!;
    pivot.forEach((v, j) => (pivot[j] = v.over(by)));
    for (const r of [...rows, cost]) {
      if (r === pivot || r[enter]!.sign === 0) continue;
      const times = r[enter]!.negative;
      pivot.forEach((v, j) => (r[j] = r[j]!.plus(v.times(times))));
    }
    basis[leave] = enter;
  }
  if (cost[n]!.sign !== 0) return null;
  return new Map(basis.flatMap((b, i) => (b < n && rows[i]![n]!.sign > 0 ? [[b, rows[i]![n]!] as const] : [])));
}
