/** Tests for the senses, on a tiny hand-written building in millimetres. */

import { loadCollection } from "./collection.js";
import { senseElements } from "./senses/elements.js";
import { whatIf } from "./reason/impact.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Store } from "./db.js";
import { parseGoal } from "./goal.js";
import { Chainer } from "./reason/chainer.js";
import { parseRules } from "./reason/rulefile.js";
import { senseIfc } from "./senses/ifc.js";
import { senseCsv, senseMarkdown } from "./senses/table.js";

// Ground floor: hall (0-4m) and kitchen (4-8m), no wall between them. A door
// leads from the hall to the street and another from the kitchen to a cupboard.
// A stair climbs from the hall to the landing. The shed door joins nothing.
let id = 100;
const lines: string[] = [];
const add = (type: string, args: string) => { lines.push(`#${++id}=${type}(${args});`); return `#${id}`; };
const point = (...c: number[]) => add("IFCCARTESIANPOINT", `(${c.map((n) => n.toFixed(1)).join(",")})`);
const up = add("IFCDIRECTION", "(0.,0.,1.)");
const frame = (x: number, y: number, z: number) =>
  add("IFCLOCALPLACEMENT", `$,${add("IFCAXIS2PLACEMENT3D", `${point(x, y, z)},$,$`)}`);
const box = (w: number, d: number, h: number) => {
  const line = add("IFCPOLYLINE", `(${[[0, 0], [w, 0], [w, d], [0, d], [0, 0]].map((p) => point(...p)).join(",")})`);
  const solid = add("IFCEXTRUDEDAREASOLID", `${add("IFCARBITRARYCLOSEDPROFILEDEF", `.AREA.,$,${line}`)},${add("IFCAXIS2PLACEMENT3D", `${point(0, 0, 0)},$,$`)},${up},${h}.`);
  return add("IFCPRODUCTDEFINITIONSHAPE", `$,$,(${add("IFCSHAPEREPRESENTATION", `$,'Body','SweptSolid',(${solid})`)})`);
};
const room = (n: string, called: string, x: number, z: number, w: number) =>
  add("IFCSPACE", `'g',$,'${n}','',$,${frame(x, 0, z)},${box(w, 4000, 2500)},'${called}',.ELEMENT.,.INTERNAL.,$`);
const door = (tag: string, width: number) => add("IFCDOOR", `'g',$,'Door; it''s ${tag}',$,$,$,$,'${tag}',2000.,${width}.`);
const bound = (space: string, element: string, geometry: string, kind: string, side: string) =>
  add("IFCRELSPACEBOUNDARY", `'g',$,'1stLevel',$,${space},${element},${geometry},.${kind}.,.${side}.`);
const edge = (x: number) => {
  const line = add("IFCPOLYLINE", `(${point(x, 0)},${point(x, 4000)})`);
  return add("IFCCONNECTIONSURFACEGEOMETRY", `${add("IFCSURFACEOFLINEAREXTRUSION", `${add("IFCARBITRARYOPENPROFILEDEF", `.CURVE.,$,${line}`)},${add("IFCAXIS2PLACEMENT3D", `${point(0, 0, 0)},$,$`)},${up},2500.`)},$`);
};
add("IFCUNITASSIGNMENT", `(${add("IFCSIUNIT", "*,.LENGTHUNIT.,.MILLI.,.METRE.")})`);
const ground = add("IFCBUILDINGSTOREY", "'g',$,'Ground',$,$,$,$,$,.ELEMENT.,0.");
const upper = add("IFCBUILDINGSTOREY", "'g',$,'Upper',$,$,$,$,$,.ELEMENT.,3000.");
const hall = room("1", "Hall", 0, 0, 4000);
const kitchen = room("2", "Kitchen", 4000, 0, 4000);
const cupboard = room("3", "Cupboard", 8000, 0, 1000);
const landing = room("4", "Landing", 2000, 3000, 2000);
const cell = room("5", "Cell", 20000, 0, 2000);
const [front, inner, shed] = [door("F1", 900), door("K1", 700), door("S1", 800)];
// It stops 100 mm short of the landing's edge, and its rail rises above it.
const lower = add("IFCSTAIRFLIGHT", `'g',$,'lower',$,$,${frame(500, 1000, 0)},${box(500, 1000, 1500)},$`);
const higher = add("IFCSTAIRFLIGHT", `'g',$,'higher',$,$,${frame(1000, 1000, 1500)},${box(900, 1000, 1800)},$`);
const stair = add("IFCSTAIR", "'g',$,'Main stair',$,$,$,$,'ST1',.STRAIGHT_RUN_STAIR.");
add("IFCRELAGGREGATES", `'g',$,$,$,${stair},(${lower},${higher})`);
add("IFCRELAGGREGATES", `'g',$,$,$,${ground},(${[hall, kitchen, cupboard, cell].join(",")})`);
add("IFCRELAGGREGATES", `'g',$,$,$,${upper},(${landing})`);
add("IFCRELCONTAINEDINSPATIALSTRUCTURE", `'g',$,$,$,(${[front, inner, shed].join(",")}),${ground}`);
bound(hall, front, "$", "PHYSICAL", "EXTERNAL");
bound(kitchen, inner, "$", "PHYSICAL", "INTERNAL");
bound(cupboard, inner, "$", "PHYSICAL", "INTERNAL");
bound(hall, "$", edge(4000), "VIRTUAL", "INTERNAL");
bound(kitchen, "$", edge(0), "VIRTUAL", "INTERNAL");

const text = `ISO-10303-21;\nDATA;\n${lines.join("\n")}\nENDSEC;`;
const { facts, gaps } = senseIfc(text);
const said = new Set(facts.map((f) => `${f.subject} ${f.relation} ${f.object}`));
for (const f of facts) assert.equal(text.slice(f.at, f.at + f.quote.length), f.quote, "every fact quotes its source");
for (const expected of [
  "room 1 called hall", "door f1 width_m 0.9", "upper elevation_m 3", "door f1 on_storey ground", "door f1 joins room 1",
  "door f1 leads outside", "room 1 open_to room 2", "stair st1 starts_in room 1", "door s1 unplaced yes",
]) assert.ok(said.has(expected), `missing: ${expected}`);
assert.ok(!said.has("room 1 open_edge unknown"), "a matched edge isn't a loose end");
assert.ok(gaps.some((g) => g.includes("S1") && g.includes("isn't linked to any room")));

const store = new Store(":memory:");
const { rules, complete } = parseRules(readFileSync(new URL("../corpus/buildings/egress.rules", import.meta.url), "utf8"));
for (const r of rules) store.insertRule({ ...r, origin: "hand", status: "active" });
for (const f of facts) {
  store.insertFact({ subject: f.subject, relation: f.relation, object: f.object, sourceDoc: "tiny", evidenceQuote: f.quote, spanStart: f.at, spanEnd: f.at + f.quote.length, confidence: 1, extractor: "ifc", validFrom: null, validTo: null });
}
const ask = (goal: string) => new Chainer(store).query(parseGoal(goal)).map((a) => Object.values(a.bindings)[0]!).sort();
assert.deepEqual(complete, [], "the rules don't claim a model is complete");
assert.deepEqual(ask("?r escapes_by door_f1"), ["room 1", "room 2", "room 3", "room 4"]);
assert.deepEqual(ask("?r trapped yes"), [], "nothing is ruled out until the records are declared complete");
for (const r of ["type", "joins", "leads", "open_to", "open_edge", "open_ended", "starts_in", "ends_in", "on_storey", "elevation_m", "leads_to", "reaches", "loose_end", "exit", "escapes_by"]) store.setComplete(r);
assert.deepEqual(ask("?r trapped yes"), ["room 5"]);
assert.deepEqual(ask("?d narrow yes"), ["door k1"]);

// ── Tables ───────────────────────────────────────────────────────────────────
{
  const md = `# Doors

Intro | not a table

| Door | Width (m) | Fire **rating** | Cost |
|:-----|----------:|---|---|
| D1 | 0.9 | 30 \\| 60 | 1,250 |
| [D2](x) | 1.1 | - | 90 |
| D3 | 1.0 | 30 | 5 |
| D3 | 2.0 | 60 | 6 |

\`\`\`
| Not | Real |
|---|---|
| x | y |
\`\`\`
`;
  const r = senseMarkdown(md);
  const said = r.facts.map((f) => `${f.subject} ${f.relation} ${f.object}`);
  assert.deepEqual(said, [
    "d1 type door", "d1 width_m 0.9", "d1 fire_rating 30 | 60", "d1 cost 1250", "d2 type door", "d2 width_m 1.1", "d2 cost 90",
  ]);
  for (const f of r.facts) assert.equal(md.slice(f.at, f.at + f.quote.length), f.quote);
  assert.equal(r.gaps.length, 2, "an empty cell, and two rows with one name");
  assert.equal(senseMarkdown("just prose").gaps.length, 1);
}
{
  const csv = '\uFEFFPart;"Mass (kg)";Note\r\n"Bolt ""M8""";0.02;"two\nlines"\r\nNut;;x\r\n';
  const r = senseCsv(csv);
  assert.deepEqual(r.facts.map((f) => `${f.subject}/${f.relation}/${f.object}`), [
    'bolt "m8"/type/part', 'bolt "m8"/mass_kg/0.02', 'bolt "m8"/note/two lines', "nut/type/part", "nut/note/x",
  ]);
  for (const f of r.facts) assert.equal(csv.slice(f.at, f.at + f.quote.length), f.quote);
  assert.deepEqual(r.gaps, ['a table: "nut" has no mass_kg']);
}

// ── Euclid ───────────────────────────────────────────────────────────────────
{
  const s = new Store(":memory:");
  const { gaps } = loadCollection(s, "corpus/euclid");
  assert.deepEqual(gaps, ["proposition 6: cites nothing, so what it relies on isn't known"]);
  const text = readFileSync("corpus/euclid/book-1.elements", "utf8");
  for (const f of s.allFacts()) assert.equal(text.slice(f.spanStart!, f.spanEnd!), f.evidenceQuote);

  const ask = (goal: string) => new Chainer(s).query(parseGoal(goal));
  const numbers = (goal: string) => ask(goal).map((a) => Number(Object.values(a.bindings)[0]!.replace("proposition ", ""))).sort((a, b) => a - b);
  const all = Array.from({ length: 48 }, (_, i) => i + 1);
  // Well known: these, and only these, are true without the parallel postulate.
  const neutral = [...all.slice(0, 28), 31];
  assert.deepEqual(numbers("?p does_not_need parallel_postulate"), neutral);
  assert.equal(ask("pythagorean_theorem rests_on parallel_postulate").length, 1);
  assert.deepEqual(numbers("?p proved yes"), all);
  const fallen = whatIf(s, { remove: [parseGoal("postulate_5 accepted yes")] }, ["proved"]);
  assert.deepEqual(fallen.lost.map((c) => Number(c.subject.split(" ")[1])).sort((a, b) => a - b), all.filter((n) => !neutral.includes(n)));
  assert.deepEqual(fallen.gained, []);
  assert.deepEqual(ask("postulate_5 theorems_resting_on_it ?n").map((a) => a.bindings["?n"]), ["19"]);
  assert.deepEqual(s.about()?.proofs?.["proposition 6"]?.[0]?.uses.map((u) => u.entity).sort(), ["proposition 3", "proposition 4"]);
  assert.equal(s.about()?.proofs?.["proposition 2"]?.[0]?.figure?.impossible, false);
  assert.throws(() => loadCollection(s, "corpus/euclid"), /already has facts/);

  const odd = senseElements("## Postulate 1\n\nA.\n\n## Proposition 2\n\nB.\nSo; [Post. 1, I. 9] and [I. x] and [an aside].\n");
  assert.deepEqual(odd.facts.filter((f) => f.relation === "cites").map((f) => [f.object, f.quote]), [["postulate 1", "B.\nSo; [Post. 1, I. 9]"]]);
  assert.equal(odd.gaps.length, 2);
}

console.log("All sense tests passed.");
