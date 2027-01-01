/** Arithmetic on validity intervals. Dates are ISO days; null is unbounded. */

import type { Interval } from "../types.js";

export const ALWAYS: Interval = { from: null, to: null };

/** Intersect two validity intervals; null if they don't overlap. */
export function intersect(a: Interval, b: Interval): Interval | null {
  const from = a.from === null ? b.from : b.from === null ? a.from : a.from > b.from ? a.from : b.from;
  const to = a.to === null ? b.to : b.to === null ? a.to : a.to < b.to ? a.to : b.to;
  if (from !== null && to !== null && from > to) return null;
  return { from, to };
}

export function contains(i: Interval, date: string): boolean {
  if (i.from !== null && date < i.from) return false;
  if (i.to !== null && date > i.to) return false;
  return true;
}

/** Is every moment of `inner` also in `outer`? */
export function covers(outer: Interval, inner: Interval): boolean {
  return (
    (outer.from === null || (inner.from !== null && inner.from >= outer.from)) &&
    (outer.to === null || (inner.to !== null && inner.to <= outer.to))
  );
}

/** Shift by whole days. "2015" and "2015-03" mean their last day when moving on, their first when moving back. */
function shift(date: string, days: 1 | -1): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number?, number?];
  const t =
    d !== undefined
      ? Date.UTC(y, m! - 1, d)
      : days < 0
        ? Date.UTC(y, (m ?? 1) - 1, 1)
        : Date.UTC(m === undefined ? y + 1 : y, m ?? 0, 0);
  if (Number.isNaN(t)) throw new Error(`Not an ISO date: "${date}"`);
  return new Date(t + days * 86_400_000).toISOString().slice(0, 10);
}

/** The parts of `whole` that none of `holes` covers, in order. */
export function subtract(whole: Interval, holes: Interval[]): Interval[] {
  let left = [whole];
  for (const hole of holes) {
    left = left.flatMap((i) => {
      if (intersect(i, hole) === null) return [i];
      const out: Interval[] = [];
      if (hole.from !== null && (i.from === null || i.from < hole.from)) {
        out.push({ from: i.from, to: shift(hole.from, -1) });
      }
      if (hole.to !== null && (i.to === null || i.to > hole.to)) {
        out.push({ from: shift(hole.to, 1), to: i.to });
      }
      return out;
    });
  }
  return left.sort((a, b) => ((a.from ?? "") < (b.from ?? "") ? -1 : 1));
}

/** Cut all of time into stretches during which none of these intervals starts or ends. */
export function segments(intervals: Interval[]): Interval[] {
  const starts = new Set<string>();
  for (const i of intervals) {
    if (i.from !== null) starts.add(i.from);
    if (i.to !== null) starts.add(shift(i.to, 1));
  }
  const cuts = [...starts].sort();
  return [null, ...cuts].map((from, n) => ({
    from,
    to: cuts[n] === undefined ? null : shift(cuts[n], -1),
  }));
}
