/**
 * Lays out things that rest on other things: what rests on nothing along the
 * bottom, everything else one level above the highest thing it rests on.
 */

interface Link {
  source: string;
  target: string;
}

export function layers(names: string[], links: Link[], width: number, height: number): Map<string, { x: number; y: number }> {
  const below = new Map<string, string[]>(names.map((n) => [n, []]));
  const above = new Map<string, string[]>(names.map((n) => [n, []]));
  for (const l of links) {
    below.get(l.source)?.push(l.target);
    above.get(l.target)?.push(l.source);
  }

  // Anything not connected to the main structure stands to one side of it.
  const group = new Map<string, number>();
  const sizes: number[] = [];
  for (const n of names) {
    if (group.has(n)) continue;
    const queue = [n];
    group.set(n, sizes.length);
    for (const at of queue) {
      for (const next of [...below.get(at)!, ...above.get(at)!]) {
        if (group.has(next)) continue;
        group.set(next, sizes.length);
        queue.push(next);
      }
    }
    sizes.push(queue.length);
  }
  const main = sizes.indexOf(Math.max(...sizes));

  const level = new Map<string, number>();
  const levelOf = (n: string, path: Set<string>): number => {
    const known = level.get(n);
    if (known !== undefined) return known;
    if (path.has(n)) return 0; // going in a circle
    path.add(n);
    const l = Math.max(-1, ...below.get(n)!.map((b) => levelOf(b, path))) + 1;
    path.delete(n);
    level.set(n, l);
    return l;
  };
  const rows: string[][] = [];
  const aside: string[] = [];
  for (const n of names) {
    const l = levelOf(n, new Set());
    if (group.get(n) === main) (rows[l] ??= []).push(n);
    else aside.push(n);
  }

  // Put each thing near the middle of what it's connected to, a few times over.
  const x = new Map<string, number>();
  const spread = (row: string[]) => row.forEach((n, i) => x.set(n, ((i + 0.5) / row.length) * width));
  rows.forEach(spread);
  for (let pass = 0; pass < 8; pass++) {
    const near = pass % 2 === 0 ? below : above;
    for (const row of pass % 2 === 0 ? rows : [...rows].reverse()) {
      const middle = new Map(
        row.map((n) => {
          const xs = near.get(n)!.map((m) => x.get(m)!).filter((v) => v !== undefined);
          return [n, xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : x.get(n)!];
        }),
      );
      row.sort((a, b) => middle.get(a)! - middle.get(b)!);
      spread(row);
    }
  }

  const step = height / Math.max(rows.length, 1);
  const placed = new Map<string, { x: number; y: number }>();
  rows.forEach((row, l) => {
    // Alternate up and down a little, so neighbouring names don't collide.
    row.forEach((n, i) => placed.set(n, { x: x.get(n)!, y: height - (l + 0.5) * step + (row.length > 5 ? (i % 2 === 0 ? 0.2 : -0.2) * step : 0) }));
  });
  aside.forEach((n, i) => placed.set(n, { x: width + 110, y: height * 0.5 + (i - aside.length / 2) * 55 }));
  return placed;
}
