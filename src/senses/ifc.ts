/**
 * Sense: building models (IFC, the open format architects' tools export).
 * Turns a model into facts about rooms, doors, stairs, and how they connect.
 * No language model: the file already says what things are, and where they
 * touch is worked out from their shapes. Every fact quotes the line it's from.
 *
 * What can't be placed is stated as a fact too (`door 12 unplaced yes`), since
 * a missing connection must never pass for a wall.
 */

import type { Atom } from "../types.js";

export interface SensedFact extends Atom {
  /** Verbatim text in the source, and where it starts. */
  quote: string;
  at: number;
}

export interface Sensed {
  facts: SensedFact[];
  /** What the source leaves open, in words. */
  gaps: string[];
}

// ── STEP, the text format underneath ─────────────────────────────────────────

type Value = string | number | null | { ref: string } | { word: string } | Value[];
interface Entity { id: string; type: string; raw: string; at: number; args: Value[] }

function decode(s: string): string {
  return s
    .replaceAll("''", "'")
    .replace(/\\X2\\([0-9A-F]+)\\X0\\/g, (_, hex: string) =>
      hex.match(/.{4}/g)!.map((h) => String.fromCharCode(parseInt(h, 16))).join(""))
    .replace(/\\X\\([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\S\\(.)/g, (_, c: string) => String.fromCharCode(c.charCodeAt(0) + 128));
}

function parseArgs(text: string): Value[] {
  const stack: Value[][] = [[]];
  const token = /'((?:[^']|'')*)'|#(\d+)|\.(\w+)\.|([-+]?\d+\.?\d*(?:[eE][-+]?\d+)?)|(\()|(\))|[$*]|\w+/g;
  for (let m = token.exec(text); m; m = token.exec(text)) {
    const top = stack.at(-1)!;
    if (m[1] !== undefined) top.push(decode(m[1]));
    else if (m[2] !== undefined) top.push({ ref: m[2] });
    else if (m[3] !== undefined) top.push({ word: m[3] });
    else if (m[4] !== undefined) top.push(Number(m[4]));
    else if (m[5]) { const list: Value[] = []; top.push(list); stack.push(list); }
    else if (m[6]) { if (stack.length > 1) stack.pop(); }
    else if (m[0] === "$" || m[0] === "*") top.push(null);
    // A bare word is a type wrapper, as in IFCLENGTHMEASURE(2.1): its value follows.
  }
  return stack[0]!;
}

class Step {
  private byId = new Map<string, Entity>();
  private byType = new Map<string, Entity[]>();

  constructor(text: string) {
    const line = /#(\d+)\s*=\s*([A-Z0-9_]+)\s*\(((?:'(?:[^']|'')*'|[^';])*)\)\s*;/g;
    for (let m = line.exec(text); m; m = line.exec(text)) {
      let args: Value[] | undefined;
      const body = m[3]!;
      const e: Entity = {
        id: m[1]!, type: m[2]!, raw: m[0], at: m.index,
        // Most entities are never looked at, so they're parsed on demand.
        get args() { return (args ??= parseArgs(body)); },
      };
      this.byId.set(e.id, e);
      const list = this.byType.get(e.type);
      if (list) list.push(e);
      else this.byType.set(e.type, [e]);
    }
  }

  all(...types: string[]): Entity[] {
    return types.flatMap((t) => this.byType.get(t) ?? []);
  }

  follow(v: Value | undefined): Entity | null {
    return v !== null && typeof v === "object" && "ref" in v ? (this.byId.get(v.ref) ?? null) : null;
  }

  many(v: Value | undefined): Entity[] {
    return Array.isArray(v) ? v.map((x) => this.follow(x)).filter((e) => e !== null) : [];
  }
}

const word = (v: Value | undefined): string => (v !== null && typeof v === "object" && "word" in v ? v.word : "");
const num = (v: Value | undefined): number | null => (typeof v === "number" ? v : null);

// ── Geometry ─────────────────────────────────────────────────────────────────

type Point = [number, number, number];
/** Axes x, y, z, then origin. */
type Frame = [Point, Point, Point, Point];
const WORLD: Frame = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]];

const turn = (f: Frame, p: Point): Point =>
  [0, 1, 2].map((i) => f[0][i]! * p[0] + f[1][i]! * p[1] + f[2][i]! * p[2]) as Point;
const place = (f: Frame, p: Point): Point => turn(f, p).map((v, i) => v + f[3][i]!) as Point;
const compose = (a: Frame, b: Frame): Frame => [turn(a, b[0]), turn(a, b[1]), turn(a, b[2]), place(a, b[3])];
const cross = (a: Point, b: Point): Point =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (p: Point): Point => {
  const n = Math.hypot(...p) || 1;
  return [p[0] / n, p[1] / n, p[2] / n];
};

class Shapes {
  private frames = new Map<string, Frame>();
  constructor(private step: Step) {}

  point(e: Entity | null): Point {
    const c = (e?.args[0] as number[] | undefined) ?? [];
    return [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0];
  }

  /** An axis placement, 2D or 3D. */
  private axes(e: Entity | null): Frame {
    if (!e) return WORLD;
    const origin = this.point(this.step.follow(e.args[0]));
    if (e.type === "IFCAXIS2PLACEMENT2D") {
      const d = this.step.follow(e.args[1]);
      const x = d ? unit(this.point(d)) : WORLD[0];
      return [x, [-x[1], x[0], 0], WORLD[2], origin];
    }
    const [zAxis, xAxis] = [this.step.follow(e.args[1]), this.step.follow(e.args[2])];
    const z = zAxis ? unit(this.point(zAxis)) : WORLD[2];
    const hint = xAxis ? this.point(xAxis) : WORLD[0];
    const y = unit(cross(z, hint));
    return [cross(y, z), y, z, origin];
  }

  /** Where an object's own coordinates sit in the building. */
  frame(placement: Entity | null): Frame {
    if (!placement || placement.type !== "IFCLOCALPLACEMENT") return WORLD;
    const known = this.frames.get(placement.id);
    if (known) return known;
    const f = compose(this.frame(this.step.follow(placement.args[0])), this.axes(this.step.follow(placement.args[1])));
    this.frames.set(placement.id, f);
    return f;
  }

  /** Every corner of an object's shape, in building coordinates. */
  corners(object: Entity): Point[] {
    const shape = this.step.follow(object.args[6]);
    const out: Point[] = [];
    for (const rep of this.step.many(shape?.args[2])) {
      if (rep.args[1] !== "Body") continue;
      for (const item of this.step.many(rep.args[3])) this.collect(item, this.frame(this.step.follow(object.args[5])), out);
    }
    return out;
  }

  private collect(item: Entity | null, f: Frame, out: Point[]): void {
    if (!item) return;
    const { step } = this;
    switch (item.type) {
      case "IFCEXTRUDEDAREASOLID": {
        const local = compose(f, this.axes(step.follow(item.args[1])));
        const along = this.point(step.follow(item.args[2])).map((v) => v * (num(item.args[3]) ?? 0)) as Point;
        for (const p of this.outline(step.follow(item.args[0]))) {
          out.push(place(local, p), place(local, [p[0] + along[0], p[1] + along[1], p[2] + along[2]]));
        }
        return;
      }
      case "IFCMAPPEDITEM": {
        const source = step.follow(item.args[0]);
        const target = step.follow(item.args[1]);
        let to: Frame = WORLD;
        if (target) {
          const [x, y] = [step.follow(target.args[0]), step.follow(target.args[1])];
          const ax = x ? unit(this.point(x)) : WORLD[0];
          const ay = y ? unit(this.point(y)) : WORLD[1];
          to = [ax, ay, cross(ax, ay), this.point(step.follow(target.args[2]))];
        }
        const inner = compose(f, compose(to, this.axes(step.follow(source?.args[0]))));
        for (const i of step.many(step.follow(source?.args[1])?.args[3])) this.collect(i, inner, out);
        return;
      }
      case "IFCBOOLEANCLIPPINGRESULT":
      case "IFCBOOLEANRESULT":
        return this.collect(step.follow(item.args[1]), f, out);
      default: {
        // Surfaces and breps: whatever points they're built from.
        const seen = new Set<string>();
        const walk = (e: Entity | null) => {
          if (!e || seen.has(e.id)) return;
          seen.add(e.id);
          if (e.type === "IFCCARTESIANPOINT") out.push(place(f, this.point(e)));
          else if (!e.type.startsWith("IFCAXIS2")) for (const a of e.args.flat(3)) walk(step.follow(a));
        };
        walk(item);
      }
    }
  }

  /** The corners of a flat profile, in order. */
  outline(profile: Entity | null): Point[] {
    const { step } = this;
    if (profile?.type === "IFCRECTANGLEPROFILEDEF") {
      const [w, h] = [(num(profile.args[3]) ?? 0) / 2, (num(profile.args[4]) ?? 0) / 2];
      const f = this.axes(step.follow(profile.args[2]));
      return ([[-w, -h, 0], [w, -h, 0], [w, h, 0], [-w, h, 0]] as Point[]).map((p) => place(f, p));
    }
    const curve = (c: Entity | null): Point[] => {
      if (c?.type === "IFCPOLYLINE") return step.many(c.args[0]).map((p) => this.point(p));
      if (c?.type === "IFCCOMPOSITECURVE") return step.many(c.args[0]).flatMap((s) => curve(step.follow(s.args[2])));
      if (c?.type === "IFCTRIMMEDCURVE") {
        return [c.args[1], c.args[2]].flatMap((t) => step.many(t).map((p) => this.point(p)));
      }
      return [];
    };
    return curve(step.follow(profile?.args[2]));
  }

  /** The floor plan of a room: the outline it was extruded from, or the faces it stands on. */
  footprint(room: Entity): { floor: number; outlines: Point[][] } | null {
    const frame = this.frame(this.step.follow(room.args[5]));
    for (const rep of this.step.many(this.step.follow(room.args[6])?.args[2])) {
      for (const item of this.step.many(rep.args[3])) {
        let solid: Entity | null = item;
        while (solid?.type.startsWith("IFCBOOLEAN")) solid = this.step.follow(solid.args[1]);
        if (solid?.type === "IFCFACETEDBREP" || solid?.type === "IFCFACEBASEDSURFACEMODEL") {
          const shells = solid.type === "IFCFACETEDBREP" ? [this.step.follow(solid.args[0])] : this.step.many(solid.args[0]);
          const faces = shells.flatMap((shell) => this.step.many(shell?.args[0])).map((face) => {
            const loop = this.step.follow(this.step.many(face.args[0])[0]?.args[0]);
            return this.step.many(loop?.args[0]).map((p) => place(frame, this.point(p)));
          });
          const floor = faces.flat().reduce((z, p) => Math.min(z, p[2]), Infinity);
          const flat = faces.filter((face) => face.length > 2 && face.every((p) => Math.abs(p[2] - floor) < 1e-3));
          if (flat.length > 0) return { floor, outlines: flat };
          continue;
        }
        if (solid?.type !== "IFCEXTRUDEDAREASOLID") continue;
        const f = compose(frame, this.axes(this.step.follow(solid.args[1])));
        const outline = this.outline(this.step.follow(solid.args[0])).map((p) => place(f, p));
        if (outline.length > 2) return { floor: outline[0]![2], outlines: [outline] };
      }
    }
    return null;
  }

  /** The bottom edge of an upright boundary, in building coordinates. */
  edge(surface: Entity | null, room: Entity): [Point, Point] | null {
    const s = surface?.type === "IFCCONNECTIONSURFACEGEOMETRY" ? this.step.follow(surface.args[0]) : surface;
    if (s?.type !== "IFCSURFACEOFLINEAREXTRUSION") return null;
    const line = this.step.follow(this.step.follow(s.args[0])?.args[2]);
    if (line?.type !== "IFCPOLYLINE") return null;
    const points = this.step.many(line.args[0]);
    if (points.length !== 2) return null;
    const f = compose(this.frame(this.step.follow(room.args[5])), this.axes(this.step.follow(s.args[1])));
    return points.map((p) => place(f, this.point(p))) as [Point, Point];
  }
}

function inside(p: Point, outline: Point[]): boolean {
  let odd = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [a, b] = [outline[i]!, outline[j]!];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
  }
  return odd;
}

/** How far two edges run along the same line. */
function sharedLength(a: [Point, Point], b: [Point, Point], tolerance: number): number {
  const d = unit([a[1][0] - a[0][0], a[1][1] - a[0][1], 0]);
  const along = (p: Point) => (p[0] - a[0][0]) * d[0] + (p[1] - a[0][1]) * d[1];
  const off = (p: Point) => Math.abs((p[1] - a[0][1]) * d[0] - (p[0] - a[0][0]) * d[1]);
  if (off(b[0]) > tolerance || off(b[1]) > tolerance) return 0;
  const [b0, b1] = [along(b[0]), along(b[1])];
  return Math.min(along(a[1]), Math.max(b0, b1)) - Math.max(0, Math.min(b0, b1));
}

// ── The model as facts ───────────────────────────────────────────────────────

const PREFIX: Record<string, number> = { MILLI: 1e-3, CENTI: 1e-2, DECI: 1e-1, KILO: 1e3 };

/** What one of the file's units is in metres (or square metres). */
function unitScale(step: Step, kind: "LENGTHUNIT" | "AREAUNIT"): number {
  const scale = (u: Entity | null): number => {
    if (u?.type === "IFCSIUNIT") return (PREFIX[word(u.args[2])] ?? 1) ** (kind === "AREAUNIT" ? 2 : 1);
    const measure = step.follow(u?.args[3]);
    const value = (measure?.args.flat(2) ?? []).find((v) => typeof v === "number") as number | undefined;
    return (value ?? 1) * (measure ? scale(step.follow(measure.args.at(-1))) : 1);
  };
  const units = step.many(step.all("IFCUNITASSIGNMENT")[0]?.args[0]);
  return scale(units.find((u) => word(u.args[1]) === kind) ?? null);
}

const WIDEST_GAP = 0.05; // metres between edges that count as the same line
const NARROWEST_OPENING = 0.3;
const STEP_HEIGHT = 0.4;
const ONE_STEP = 0.4;

export function senseIfc(text: string): Sensed {
  const step = new Step(text);
  const shapes = new Shapes(step);
  const metre = unitScale(step, "LENGTHUNIT");
  const facts: SensedFact[] = [];
  const gaps: string[] = [];
  const round = (n: number) => String(Number(n.toFixed(3)));
  const say = (subject: string, relation: string, object: string, e: Entity) => {
    const clean = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
    facts.push({ subject: clean(subject), relation, object: clean(object), quote: e.raw.slice(0, 200), at: e.at });
  };

  // Names people would recognise, made unique where the file repeats them.
  const names = new Map<string, string>();
  const name = (kind: string, entities: Entity[], label: (e: Entity) => Value | undefined) => {
    const taken = new Map<string, number>();
    for (const e of entities) taken.set(String(label(e)), (taken.get(String(label(e))) ?? 0) + 1);
    for (const e of entities) {
      const own = label(e);
      names.set(e.id, typeof own === "string" && own !== "" && taken.get(own) === 1 ? `${kind} ${own}` : `${kind} #${e.id}`);
    }
    return entities;
  };
  const storeys = step.all("IFCBUILDINGSTOREY");
  for (const s of storeys) names.set(s.id, String(s.args[2] ?? `storey #${s.id}`));
  const rooms = name("room", step.all("IFCSPACE"), (e) => e.args[2]);
  const doors = name("door", step.all("IFCDOOR", "IFCDOORSTANDARDCASE"), (e) => e.args[7]);
  const windows = name("window", step.all("IFCWINDOW", "IFCWINDOWSTANDARDCASE"), (e) => e.args[7]);
  const stairs = name("stair", step.all("IFCSTAIR"), (e) => e.args[7]);
  const nameOf = (e: Entity) => names.get(e.id)!;

  for (const s of storeys) {
    say(nameOf(s), "type", "storey", s);
    const z = num(s.args[9]);
    if (z !== null) say(nameOf(s), "elevation_m", round(z * metre), s);
  }
  for (const r of rooms) {
    say(nameOf(r), "type", "room", r);
    if (typeof r.args[7] === "string" && r.args[7]) say(nameOf(r), "called", r.args[7], r);
  }
  for (const [kind, list] of [["door", doors], ["window", windows]] as const) {
    for (const e of list) {
      say(nameOf(e), "type", kind, e);
      const [height, width] = [num(e.args[8]), num(e.args[9])];
      if (width !== null) say(nameOf(e), "width_m", round(width * metre), e);
      if (height !== null) say(nameOf(e), "height_m", round(height * metre), e);
    }
  }
  for (const s of stairs) say(nameOf(s), "type", "stair", s);

  // Which storey things are on.
  for (const rel of step.all("IFCRELAGGREGATES", "IFCRELCONTAINEDINSPATIALSTRUCTURE")) {
    const contained = rel.type === "IFCRELCONTAINEDINSPATIALSTRUCTURE";
    const whole = step.follow(rel.args[contained ? 5 : 4]);
    if (whole?.type !== "IFCBUILDINGSTOREY") continue;
    for (const part of step.many(rel.args[contained ? 4 : 5])) {
      if (names.has(part.id)) say(nameOf(part), "on_storey", nameOf(whole), part);
    }
  }

  // Floor areas.
  const area = unitScale(step, "AREAUNIT");
  for (const rel of step.all("IFCRELDEFINESBYPROPERTIES")) {
    const set = step.follow(rel.args[5]);
    if (set?.type !== "IFCELEMENTQUANTITY") continue;
    const quantity = step.many(set.args[5]).find((q) => q.type === "IFCQUANTITYAREA");
    const value = num(quantity?.args[3]);
    for (const r of step.many(rel.args[4])) {
      if (r.type === "IFCSPACE" && value !== null) say(nameOf(r), "area_m2", round(value * area), quantity!);
    }
  }

  // What touches what.
  const joined = new Map<string, Set<string>>();
  const open: { room: Entity; rel: Entity; edge: [Point, Point] | null; outside: boolean }[] = [];
  for (const rel of step.all("IFCRELSPACEBOUNDARY", "IFCRELSPACEBOUNDARY1STLEVEL", "IFCRELSPACEBOUNDARY2NDLEVEL")) {
    const room = step.follow(rel.args[4]);
    const element = step.follow(rel.args[5]);
    if (!room || room.type !== "IFCSPACE") continue;
    const outside = word(rel.args[8]).startsWith("EXTERNAL");
    if (element?.type.startsWith("IFCDOOR")) {
      const sides = joined.get(element.id) ?? new Set();
      joined.set(element.id, sides);
      if (!sides.has(nameOf(room))) say(nameOf(element), "joins", nameOf(room), rel);
      if (outside && !sides.has("outside")) say(nameOf(element), "leads", "outside", rel);
      sides.add(nameOf(room));
      if (outside) sides.add("outside");
    } else if (element?.type.startsWith("IFCWINDOW")) {
      say(nameOf(element), "lights", nameOf(room), rel);
    } else if (!element && word(rel.args[7]) === "VIRTUAL") {
      open.push({ room, rel, edge: shapes.edge(step.follow(rel.args[6]), room), outside });
    }
  }
  for (const d of doors) {
    const sides = joined.get(d.id)?.size ?? 0;
    if (sides >= 2) continue;
    say(nameOf(d), sides === 0 ? "unplaced" : "one_sided", "yes", d);
    gaps.push(`${nameOf(d)} (${d.args[2]}) ${sides === 0 ? "isn't linked to any room" : "is linked to only one room"}`);
  }

  // Rooms with no wall between them: their open edges run along the same line.
  const paired = new Set<string>();
  for (const a of open) {
    let matched = false;
    for (const b of open) {
      if (a.room === b.room || !a.edge || !b.edge || Math.abs(a.edge[0][2] - b.edge[0][2]) * metre > STEP_HEIGHT) continue;
      if (sharedLength(a.edge, b.edge, WIDEST_GAP / metre) * metre < NARROWEST_OPENING) continue;
      matched = true;
      const key = [nameOf(a.room), nameOf(b.room)].sort().join("|");
      if (!paired.has(key)) say(nameOf(a.room), "open_to", nameOf(b.room), a.rel);
      paired.add(key);
    }
    const length = a.edge ? Math.hypot(a.edge[1][0] - a.edge[0][0], a.edge[1][1] - a.edge[0][1]) * metre : Infinity;
    if (!matched && length >= NARROWEST_OPENING) {
      say(nameOf(a.room), "open_edge", a.outside ? "outside" : "unknown", a.rel);
      gaps.push(`${nameOf(a.room)} has an open edge onto ${a.outside ? "the outside" : "something unidentified"}`);
    }
  }

  // Which rooms each stair starts and ends in.
  const plans = rooms.flatMap((room) => {
    const plan = shapes.footprint(room);
    if (plan) return [{ room, ...plan }];
    gaps.push(`${nameOf(room)}: its shape couldn't be read, so a stair into it would be missed`);
    return [];
  });
  const parts = new Map<string, Entity[]>();
  for (const rel of step.all("IFCRELAGGREGATES")) {
    const whole = step.follow(rel.args[4]);
    if (whole?.type === "IFCSTAIR") parts.set(whole.id, step.many(rel.args[5]));
  }
  for (const s of stairs) {
    const flights = (parts.get(s.id) ?? []).filter((p) => p.type === "IFCSTAIRFLIGHT" || p.type === "IFCSLAB");
    const corners = [s, ...flights].flatMap((e) => shapes.corners(e));
    const heights = corners.map((p) => p[2]);
    const low = heights.reduce((x, y) => Math.min(x, y), Infinity);
    const peak = heights.reduce((x, y) => Math.max(x, y), -Infinity);
    // Parts of a stair can rise past the floor it serves, so its top is the
    // highest floor it gets to.
    const floors = plans.map((r) => r.floor).filter((z) => z > low + STEP_HEIGHT / metre && z < peak + STEP_HEIGHT / metre);
    const high = floors.reduce((x, y) => Math.max(x, y), -Infinity);
    const end = (level: number) => corners.filter((p) => Math.abs(p[2] - level) * metre < STEP_HEIGHT);
    const middle = (ps: Point[]) => [0, 1].map((i) => ps.reduce((sum, p) => sum + p[i]!, 0) / (ps.length || 1));
    const [bottom, top] = [middle(end(low)), middle(end(high))];
    const uphill = unit([top[0]! - bottom[0]!, top[1]! - bottom[1]!, 0]);
    for (const [relation, level, what, way] of [["starts_in", low, "bottom", -1], ["ends_in", high, "top", 1]] as const) {
      const reach = (distance: number) => {
        const near = end(level).map((p): Point => [p[0] + uphill[0] * distance * way, p[1] + uphill[1] * distance * way, p[2]]);
        return plans.filter((r) => Math.abs(r.floor - level) * metre < STEP_HEIGHT && near.some((p) => r.outlines.some((o) => inside(p, o))));
      };
      // A stair may stop at the room's edge, so if it's in none, take one step off it.
      const inRoom = reach(0);
      const found = inRoom.length > 0 ? inRoom : reach(ONE_STEP / metre);
      for (const f of found) say(nameOf(s), relation, nameOf(f.room), s);
      if (found.length === 0) {
        say(nameOf(s), "open_ended", what, s);
        gaps.push(`${nameOf(s)}: no room found at its ${what}`);
      }
    }
  }
  return { facts, gaps };
}
