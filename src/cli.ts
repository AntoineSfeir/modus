#!/usr/bin/env node
/**
 * modus CLI.
 *
 *   modus ingest <domain.json> <doc.md> [...more docs]   extract + verify + store
 *   modus load-rules <rules.json>                        load/replace rules by name
 *   modus ask "<subject> <relation> <object>"            prove a goal ("?x" = variable)
 *   modus facts                                          list stored facts
 *   modus alias <name> <canonical>                       merge an entity alias
 *   modus stats                                          counts
 *
 * Database path: MODUS_DB env var, default ./modus.db
 */

import "./env.js";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs, promisify } from "node:util";
import { Store } from "./db.js";
import { Chainer, renderProof } from "./reason/chainer.js";
import { extractDocument, loadSchema, storeTriples, TripleFileSchema } from "./extract.js";
import { parseGoal } from "./goal.js";
import { literalText, validateRule } from "./reason/literal.js";
import { parseRules, type RuleDraft } from "./reason/rulefile.js";
import type { DomainConfig, Rule, Split } from "./types.js";

function parseSplit(value: string | undefined): Split {
  if (value !== "train" && value !== "test") {
    throw new Error(`split must be "train" or "test", got ${JSON.stringify(value)}`);
  }
  return value;
}

/** Value of `--name value`, or undefined if the flag is absent. */
function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i < 0 ? undefined : (args[i + 1] ?? "");
}

const DB_PATH = process.env.MODUS_DB ?? "modus.db";

async function main(): Promise<void> {
  const [, , command, ...args] = process.argv;
  const store = new Store(DB_PATH);

  try {
    switch (command) {
      case "ingest": {
        const [domainPath, ...docs] = args;
        if (!domainPath || docs.length === 0) {
          throw new Error("usage: modus ingest <domain.json> <doc> [...docs]");
        }
        const domain = JSON.parse(readFileSync(domainPath, "utf8")) as DomainConfig;
        loadSchema(store, domain);
        for (const doc of docs) {
          const text = readFileSync(doc, "utf8");
          process.stdout.write(`Extracting ${doc} ... `);
          const result = await extractDocument(store, domain, doc, text);
          console.log(`${result.accepted} accepted, ${result.rejected.length} rejected`);
          for (const r of result.rejected) {
            console.log(`  ✗ ${r.triple} — ${r.reason}`);
          }
        }
        break;
      }

      case "import-triples": {
        const [domainPath, triplesPath] = args;
        if (!domainPath || !triplesPath) {
          throw new Error("usage: modus import-triples <domain.json> <triples.json>");
        }
        const domain = JSON.parse(readFileSync(domainPath, "utf8")) as DomainConfig;
        const file = TripleFileSchema.parse(JSON.parse(readFileSync(triplesPath, "utf8")));
        loadSchema(store, domain);
        let accepted = 0;
        let rejected = 0;
        for (const [doc, triples] of Object.entries(file.docs)) {
          const text = readFileSync(doc, "utf8");
          const result = storeTriples(store, domain, doc, text, triples, file.extractor);
          accepted += result.accepted;
          rejected += result.rejected.length;
          for (const x of result.rejected) console.log(`  ✗ ${doc}: ${x.triple} — ${x.reason}`);
        }
        console.log(`${accepted} accepted, ${rejected} rejected`);
        break;
      }

      case "sense": {
        const [path] = args;
        if (!path) throw new Error("usage: modus sense <file.ifc | .csv | .md>");
        const { senseFile } = await import("./senses/index.js");
        const { stored, gaps } = senseFile(store, path);
        console.log(`${stored} facts from ${path}`);
        if (gaps.length > 0) {
          console.log(`It leaves ${gaps.length} thing(s) open, so nothing is assumed complete:`);
          for (const g of gaps.slice(0, 12)) console.log(`  ? ${g}`);
          if (gaps.length > 12) console.log(`  …and ${gaps.length - 12} more`);
        }
        break;
      }

      case "load-schema": {
        const [domainPath] = args;
        if (!domainPath) throw new Error("usage: modus load-schema <domain.json>");
        const domain = JSON.parse(readFileSync(domainPath, "utf8")) as DomainConfig;
        loadSchema(store, domain);
        console.log(`Loaded types for ${domain.relations.length} relations.`);
        break;
      }

      case "load-rules": {
        const [rulesPath] = args;
        if (!rulesPath) throw new Error("usage: modus load-rules <rules.json>");
        const text = readFileSync(rulesPath, "utf8");
        const { rules: raw, complete } = rulesPath.endsWith(".json")
          ? { rules: JSON.parse(text) as RuleDraft[], complete: [] }
          : parseRules(text);
        raw.forEach(validateRule);
        for (const relation of complete) store.setComplete(relation);
        for (const r of raw) {
          store.insertRule({
            name: r.name,
            head: r.head,
            body: r.body,
            confidence: r.confidence,
            origin: "hand",
            status: "active",
          });
        }
        console.log(`Loaded ${raw.length} rules.`);
        for (const p of new Chainer(store).problems) console.log(`  ✗ ${p}`);
        break;
      }

      case "ask": {
        const atIdx = args.indexOf("--at");
        let at: string | null = null;
        let rest = args;
        if (atIdx >= 0) {
          at = args[atIdx + 1] ?? null;
          rest = args.filter((_, i) => i !== atIdx && i !== atIdx + 1);
        }
        const goal = parseGoal(rest.join(" "));
        const chainer = new Chainer(store);
        const answers = chainer.query(goal, { at });
        if (chainer.truncated) {
          console.log("Warning: the search hit its limit, so answers may be missing.");
        }
        if (answers.length === 0) {
          console.log(`No proof found${at ? ` as of ${at}` : ""}. (modus doesn't guess.)`);
          for (const relation of chainer.unknown) {
            console.log(
              `  It depends on something being absent from "${relation}", and those records aren't known to be complete.`,
            );
          }
          const missing = chainer.abduce(goal, { at });
          for (const m of missing) {
            console.log(
              `  …but if established: ${m.assume
                .map((a) => `(${a.subject} ${a.relation} ${a.object})`)
                .join(" and ")} — a proof would complete.`,
            );
          }
          break;
        }
        for (const answer of answers) {
          const bound = Object.entries(answer.bindings)
            .map(([v, val]) => `${v} = ${val}`)
            .join(", ");
          const corroborated =
            answer.proofCount > 1 ? `, ${answer.proofCount} proofs` : "";
          console.log(
            `\nAnswer${bound ? `: ${bound}` : ""}  (confidence ${answer.confidence.toFixed(2)}${corroborated})`,
          );
          console.log(renderProof(answer.proof, 1));
        }
        break;
      }

      case "check": {
        const { sweep } = await import("./reason/consistency.js");
        const { contradictions, incomplete } = sweep(store);
        const { TypeSystem } = await import("./reason/types.js");
        for (const clash of TypeSystem.of(store).clashes) {
          console.log(`TYPE CLASH: "${clash.entity}" is used as two different kinds of thing:`);
          for (const f of clash.facts) {
            console.log(`  (${f.subject}, ${f.relation}, ${f.object}) ← ${f.sourceDoc ?? f.extractor}`);
          }
          process.exitCode = 1;
        }
        if (incomplete.length > 0) {
          console.log(
            `INCOMPLETE: the search hit its limit in ${incomplete.length} place(s), so contradictions may be missing:`,
          );
          for (const i of incomplete.slice(0, 10)) console.log(`  ${i.subject} ${i.relation} ?`);
          if (incomplete.length > 10) console.log(`  …and ${incomplete.length - 10} more`);
          process.exitCode = 1;
        }
        if (contradictions.length === 0) {
          if (incomplete.length > 0) break;
          console.log(
            `No contradictions across ${store.constraints().length} constraints. The graph is consistent with itself.`,
          );
          break;
        }
        for (const c of contradictions) {
          console.log(
            `CONTRADICTION: ${c.subject} ${c.relation} → {${c.objects.join(", ")}} at overlapping times`,
          );
          for (const p of c.proofs) console.log(renderProof(p, 1));
          for (const [a, b] of c.sources) console.log(`  sources: ${a.join(" + ")}  vs  ${b.join(" + ")}`);
        }
        process.exitCode = 1;
        break;
      }

      case "retract": {
        const reason = flag(args, "--reason") ?? null;
        const reasonAt = args.indexOf("--reason");
        const docs = args.filter((_, i) => reasonAt < 0 || (i !== reasonAt && i !== reasonAt + 1));
        if (docs.length === 0) throw new Error("usage: modus retract <doc> [...docs] [--reason <text>]");
        const unknown = docs.filter((d) => !store.hasSource(d));
        if (unknown.length > 0) throw new Error(`No facts come from: ${unknown.join(", ")}`);
        const { impactOf } = await import("./reason/impact.js");
        const { lost, weakened, incomplete } = impactOf(store, () => {
          for (const d of docs) {
            console.log(`Retracted ${d} (${store.retractSource(d, reason)} facts)`);
          }
        });
        const show = (c: { subject: string; relation: string; object: string }) =>
          `${c.subject} ${c.relation} ${c.object}`;
        for (const c of lost) console.log(`  no longer provable: ${show(c)}`);
        for (const c of weakened) {
          console.log(`  less certain: ${show(c)}  (${c.before.toFixed(2)} → ${c.after.toFixed(2)})`);
        }
        console.log(`${lost.length} conclusions lost, ${weakened.length} weakened.`);
        if (incomplete) console.log("Warning: a search hit its limit, so this list may be missing some.");
        break;
      }

      case "concept": {
        const ignore = (flag(args, "--ignore") ?? "").split(",").filter(Boolean);
        const [path, relation, object = "yes"] = args.filter((a, i) => a !== "--ignore" && args[i - 1] !== "--ignore");
        if (!path || !relation) throw new Error("usage: modus concept <examples.json> <relation> [object] [--ignore <relation,...>]");
        const { positive, negative } = JSON.parse(readFileSync(path, "utf8")) as { positive: string[]; negative: string[] };
        const { describe, learnConcept } = await import("./evolve/concept.js");
        const examples = [
          ...positive.map((name) => ({ name, positive: true })),
          ...negative.map((name) => ({ name, positive: false })),
        ];
        const learned = learnConcept(store, { relation, object }, examples, ignore);
        for (const r of learned) {
          const id = store.insertRule({ name: r.name, head: r.head, body: r.body, confidence: r.confidence, origin: "mined", status: "active" });
          store.recordLineage(id, "activated", { shape: "concept", examples: examples.length, right: r.right, wrong: r.wrong });
          console.log(`  learned: ${describe(r)}  [${r.confidence}]  (${r.right} right, ${r.wrong} wrong)`);
        }
        if (learned.length === 0) console.log("Found no rule that tells these examples apart.");
        break;
      }

      case "learn": {
        const pins = new Map<string, string>();
        const rest: string[] = [];
        const pages: string[] = [];
        let web = false;
        for (let i = 0; i < args.length; i++) {
          if (args[i] === "--is") {
            const m = /^(.+?)=(Q\d+|https?:\/\/\S+)$/.exec(args[++i] ?? "");
            if (!m) throw new Error('--is takes "name=Q123" or "name=<page url>"');
            pins.set(m[1]!.toLowerCase(), m[2]!);
          } else if (args[i] === "--map") i++;
          else if (args[i] === "--page") pages.push(args[++i] ?? "");
          else if (args[i] === "--web") web = true;
          else rest.push(args[i]!);
        }
        if (rest.length === 0) throw new Error('usage: modus learn "<s> <r> <o>" [--web] [--page <url>] [--is "name=Q123"] [--map <relations.json>]');
        const goal = parseGoal(rest.join(" "));
        const mapPath = flag(args, "--map");
        const { lookupSources, worldRelations } = await import("./learn/lookup.js");
        const { learn } = await import("./learn/learn.js");
        const sources = lookupSources(store, { web, pages, pins, ...(mapPath ? { map: worldRelations(mapPath) } : {}) });
        const { answers, steps, unfinished } = await learn(store, goal, sources.canLookUp, sources.lookUp);
        for (const { need, result } of steps) {
          const asked = `${need.subject} ${need.relation}?`;
          if (result.kind === "found") console.log(`  looked up: ${asked}  →  ${result.facts.map((f) => f.object).join(", ")}   (${new URL(result.facts[0]!.source).host}${result.facts[0]!.extractor === "wikidata" ? "" : `, which describes it as: ${result.entity}`})`);
          else if (result.kind === "nothing") console.log(`  looked up: ${asked}  →  ${result.why}`);
          else {
            console.log(`  "${need.subject}" could mean several things, so nothing was stored. Say which with --is:`);
            for (const c of result.choices) console.log(`    --is "${need.subject}=${c.id}"   ${c.description}`);
          }
        }
        const sent = sources.report();
        if (sent.wikidata.length > 0) console.log(`  (names sent to Wikidata: ${sent.wikidata.join(", ")})`);
        for (const r of sent.rejected) console.log(`  ✗ thrown out: ${r}`);
        if (sent.wikipedia.length > 0) console.log(`  (searched Wikipedia for: ${sent.wikipedia.join("; ")})`);
        if (sent.usage.pages > 0) {
          console.log(`  (sent ${sent.usage.pages} page(s) and the questions to Claude to read: ${sent.usage.input} tokens in, ${sent.usage.output} out)`);
        }
        if (answers.length === 0) console.log(steps.length === 0 ? "Nothing to look up would help answer that." : "Still no proof.");
        if (unfinished) console.log("Stopped at the lookup limit; run it again to go further.");
        for (const a of answers) {
          const bound = Object.entries(a.bindings).map(([v, x]) => `${v} = ${x}`).join(", ");
          console.log(`\nAnswer${bound ? `: ${bound}` : ""}  (confidence ${a.confidence.toFixed(2)})`);
          console.log(renderProof(a.proof, 1));
        }
        break;
      }

      case "what-if": {
        const goals = (name: string) =>
          args.flatMap((a, i) => (args[i - 1] === name ? [parseGoal(a)] : []));
        const [remove, add] = [goals("--remove"), goals("--add")];
        if (remove.length + add.length === 0) {
          throw new Error('usage: modus what-if [--remove "<s> <r> <o>"] [--add "<s> <r> <o>"] [--show <relation,...>]');
        }
        const { whatIf } = await import("./reason/impact.js");
        const result = whatIf(store, { remove, add }, flag(args, "--show")?.split(","));
        const line = (c: { subject: string; relation: string; object: string }) => `${c.subject} ${c.relation} ${c.object}`;
        for (const c of result.gained) console.log(`  + ${line(c)}`);
        for (const c of result.lost) console.log(`  − ${line(c)}`);
        console.log(`Imagined only: ${result.gained.length} would become true, ${result.lost.length} would stop being true.`);
        if (result.incomplete) console.log("Warning: a search hit its limit, so this list may be missing some.");
        break;
      }

      case "complete": {
        if (args.length === 0) throw new Error("usage: modus complete <relation> [...relations]");
        for (const r of args) store.setComplete(r);
        console.log(`Treating as complete: ${args.join(", ")}. If one of these has no record, the answer is now "no".`);
        break;
      }

      case "restore": {
        if (args.length === 0) throw new Error("usage: modus restore <doc> [...docs]");
        for (const d of args) {
          console.log(store.restoreSource(d) ? `Restored ${d}` : `${d} was not retracted`);
        }
        break;
      }

      case "retractions": {
        for (const r of store.retractions()) {
          console.log(`${r.sourceDoc}  ${r.createdAt}${r.reason ? `  ${r.reason}` : ""}`);
        }
        break;
      }

      case "load-constraints": {
        const [path] = args;
        if (!path) throw new Error("usage: modus load-constraints <constraints.json>");
        const raw = JSON.parse(readFileSync(path, "utf8")) as { functional: string[] };
        for (const rel of raw.functional) store.addConstraint(rel, "functional");
        console.log(`Loaded ${raw.functional.length} functional constraints.`);
        break;
      }

      case "facts": {
        for (const f of store.allFacts()) {
          const src = f.sourceDoc ? ` ← ${f.sourceDoc}[${f.spanStart}..${f.spanEnd}]` : "";
          console.log(
            `#${f.id} (${f.subject}, ${f.relation}, ${f.object}) [${f.confidence.toFixed(2)}]${src}`,
          );
        }
        break;
      }

      case "alias": {
        const [alias, canonical] = args;
        if (!alias || !canonical) throw new Error("usage: modus alias <name> <canonical>");
        store.addAlias(alias, canonical);
        console.log(`"${alias}" now resolves to "${store.resolveEntity(alias)}".`);
        break;
      }

      case "load-evals": {
        const [evalsPath] = args;
        if (!evalsPath) throw new Error("usage: modus load-evals <evals.json>");
        const raw = JSON.parse(readFileSync(evalsPath, "utf8")) as Array<{
          goal: string;
          question?: string;
          at?: string;
          split?: string;
          expected: (Record<string, string> & { aliases?: string[] })[];
          acceptable?: string[];
        }>;
        store.clearEvalQuestions();
        for (const q of raw) {
          const aliases: Record<string, string> = {};
          const expected = q.expected.map(({ aliases: names = [], ...bindings }) => {
            const clean = Object.fromEntries(
              Object.entries(bindings).map(([k, v]) => [k, String(v).replaceAll("_", " ")]),
            );
            const [name] = Object.values(clean);
            if (name !== undefined) for (const alias of names) aliases[alias] = name;
            return clean;
          });
          store.insertEvalQuestion(parseGoal(q.goal), expected, {
            split: parseSplit(q.split ?? "train"),
            question: q.question ?? null,
            at: q.at ?? null,
            aliases,
            acceptable: q.acceptable ?? [],
          });
        }
        const test = store.evalQuestions("test").length;
        console.log(`Loaded ${raw.length} eval questions (${raw.length - test} train, ${test} test).`);
        break;
      }

      case "eval": {
        const { benchmark } = await import("./evolve/benchmark.js");
        const splitArg = flag(args, "--split");
        const questions = store.evalQuestions(
          splitArg === undefined ? undefined : parseSplit(splitArg),
        );
        const result = benchmark(store, questions, store.activeRules());
        console.log(
          `correct ${result.correct}/${result.expectedTotal} · spurious ${result.spurious} · rules ${store.activeRules().length}`,
        );
        for (const q of result.perQuestion) {
          const question = questions.find((x) => x.id === q.questionId);
          const g = question ? `${question.goal.subject} ${question.goal.relation} ${question.goal.object}` : `#${q.questionId}`;
          console.log(
            `  ${q.found === q.expected && q.spurious === 0 ? "✓" : "✗"} ${g}  (${q.found}/${q.expected}${q.spurious ? `, ${q.spurious} spurious` : ""})`,
          );
        }
        break;
      }

      case "evolve": {
        const { evolve } = await import("./evolve/evolve.js");
        const useLLM = args.includes("--llm");
        let proposer;
        if (useLLM) {
          const { proposeWithLLM } = await import("./evolve/propose.js");
          const proposals = await proposeWithLLM(store, new Set());
          console.log(`LLM proposed ${proposals.length} candidate rules.`);
          proposer = () => proposals;
        }
        const gate = flag(args, "--gate") ?? "strict";
        if (gate !== "strict" && gate !== "balanced") {
          throw new Error(`gate must be "strict" or "balanced", got "${gate}"`);
        }
        const report = evolve(store, { proposer, gate });
        for (const g of report.generations) {
          const acc = g.accepted
            ? `accepted ${g.accepted.name} (${g.accepted.shape}) → ${g.afterAccept?.correct}/${g.afterAccept?.expectedTotal} correct`
            : "no candidate survived the gate";
          console.log(`gen ${g.generation}: scored ${g.candidatesScored} candidates · ${acc}`);
          for (const miss of g.nearMisses.slice(0, 5)) {
            console.log(
              `    rejected ${miss.candidate.name}: +correct but ${miss.result.spurious} spurious`,
            );
          }
        }
        console.log(
          `evolution (train): ${report.before.correct}/${report.before.expectedTotal} → ${report.after.correct}/${report.after.expectedTotal} correct, ${report.after.spurious} spurious`,
        );
        if (store.evalQuestions("test").length > 0) {
          console.log("Held-out questions were not used. Score them with: eval --split test");
        } else {
          console.log("No held-out questions, so this only shows the rules fit what they were chosen on.");
        }
        break;
      }

      case "baseline": {
        const { runBaseline } = await import("./baseline.js");
        const mode = args[0];
        const out = flag(args, "--out");
        if ((mode !== "closed" && mode !== "open") || !out) {
          throw new Error("usage: modus baseline closed|open --out <answers.json> [--split test]");
        }
        const questions = store.evalQuestions(parseSplit(flag(args, "--split") ?? "test"));
        const docs = [...new Set(store.allFacts().flatMap((f) => f.sourceDoc ?? []))].sort();
        const result = await runBaseline(
          mode,
          questions,
          docs.map((path) => ({ path, text: readFileSync(path, "utf8") })),
        );
        writeFileSync(out, JSON.stringify(result, null, 1) + "\n");
        console.log(`Wrote ${result.answers.length} answers to ${out}.`);
        break;
      }

      case "compare": {
        const { compare } = await import("./baseline.js");
        const split = parseSplit(flag(args, "--split") ?? "test");
        const splitAt = args.indexOf("--split");
        const files = args.filter((_, i) => splitAt < 0 || (i !== splitAt && i !== splitAt + 1));
        console.log(compare(store, store.evalQuestions(split), files));
        break;
      }

      case "lineage": {
        const rules = store.allRules();
        const events = store.lineage();
        for (const r of rules) {
          const bodyStr = r.body
            .map(literalText)
            .join(" ∧ ");
          console.log(
            `${r.status === "active" ? "●" : "○"} ${r.name} [${r.status}, ${r.origin}] ${r.head.subject} ${r.head.relation} ${r.head.object} :- ${bodyStr}`,
          );
          for (const e of events.filter((x) => x.ruleId === r.id)) {
            console.log(`    ${e.createdAt} ${e.event} ${e.detail ? JSON.stringify(e.detail) : ""}`);
          }
        }
        break;
      }

      case "demo": {
        const [dir = "corpus/euclid"] = args;
        const { loadCollection } = await import("./collection.js");
        const { title, facts, gaps } = loadCollection(store, dir);
        console.log(`${title}: ${facts} facts. Now run the server and the UI, or ask something.`);
        for (const g of gaps) console.log(`  ? ${g}`);
        break;
      }

      case "discover": {
        const [file = "corpus/euclid/book-1.proofs", out] = args;
        const { readProofs, sayEntry, saySteps } = await import("./proof/language.js");
        const { discoverAll } = await import("./proof/discover.js");
        let text = `# Written by "modus discover", from the theorems in ${basename(file)}.\n# "drawn by modus" means it came up with the drawing and the cases itself. The rest keep\n# the proof they came with.\n\n`;
        for (const { entry, found } of discoverAll(readProofs(readFileSync(file, "utf8")), 45000)) {
          text += `${sayEntry(entry)}\n`;
          if (entry.kind !== "theorem") continue;
          console.log(found ? `✓ ${entry.name}: tried ${found.tried}, ${(found.ms / 1000).toFixed(1)}s\n${saySteps(found.steps, "    ")}` : `✗ ${entry.name}: found nothing, so it keeps the proof it came with\n`);
        }
        if (out) writeFileSync(out, text);
        break;
      }

      case "practise": {
        const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { rounds: { type: "string", default: "4" }, seconds: { type: "string", default: "60" }, copies: { type: "string", default: "8" }, keep: { type: "string", default: "8" }, job: { type: "string" } } });
        const { readProofs, sayEntry, sayFact } = await import("./proof/language.js");
        const { gather, practise, shape, useful } = await import("./proof/practise.js");
        if (values.job) {
          // One copy, started by the one below.
          const job = JSON.parse(readFileSync(values.job, "utf8")) as { library: string; hunches: string; tried: string[]; seed: number; ms: number };
          const s = practise(readProofs(job.library), job.seed, job.ms, readProofs(job.hunches), job.tried);
          const say = (ideas: typeof s.proved) => ({ text: ideas.map((i, n) => sayEntry({ ...i.entry, name: `idea ${n + 1}`, says: "-" })).join("\n"), seen: ideas.map((i) => i.seen) });
          writeFileSync(`${values.job}.out`, JSON.stringify({ figures: s.figures, proved: say(s.proved), hunches: say(s.hunches) }));
          break;
        }
        const out = positionals[0];
        if (!out) throw new Error("usage: modus practise <out.proofs> [file.proofs ...] [--rounds 4] [--seconds 60] [--copies 8] [--keep 8]");
        const from = positionals.length > 1 ? positionals.slice(1) : ["corpus/euclid/found.proofs", "corpus/euclid/more.proofs"];
        const library = from.flatMap((f) => readProofs(readFileSync(f, "utf8")));
        const found: typeof library = [];
        let hunches: ReturnType<typeof gather>["hunches"] = [];
        const tried = new Set<string>();
        const dir = mkdtempSync(join(tmpdir(), "modus-"));
        const say = (e: (typeof library)[number]) => `${e.given.map(sayFact).join(", ")} → ${e.show.map(sayFact).join(", ")}`;
        for (let round = 0; round < Number(values.rounds); round++) {
          const copies = Number(values.copies);
          const sessions = await Promise.all(Array.from({ length: copies }, async (_, i) => {
            const job = join(dir, `${round}-${i}.json`);
            // Each copy gets different hunches to come back to.
            const mine = hunches.slice(0, copies * 2).filter((_, n) => n % copies === i);
            writeFileSync(job, JSON.stringify({ library: [...library, ...found].map(sayEntry).join("\n"), hunches: mine.map((h, n) => sayEntry({ ...h.entry, name: `hunch ${n + 1}`, says: "-" })).join("\n"), tried: [...tried], seed: 1009 * (round * copies + i + 1), ms: Number(values.seconds) * 1000 }));
            await promisify(execFile)(process.execPath, [...process.execArgv, process.argv[1]!, "practise", "--job", job], { maxBuffer: 1e8 });
            const o = JSON.parse(readFileSync(`${job}.out`, "utf8")) as { figures: number; proved: { text: string; seen: number[] }; hunches: { text: string; seen: number[] } };
            const read = (x: { text: string; seen: number[] }) => readProofs(x.text).map((entry, n) => ({ entry, seen: x.seen[n]! }));
            return { figures: o.figures, proved: read(o.proved), hunches: read(o.hunches) };
          }));
          const old = { figures: 0, proved: [], hunches };
          const g = gather([...library, ...found], [...sessions, old], Number(values.keep));
          found.push(...g.kept);
          hunches = g.hunches;
          for (const s of sessions) for (const x of [...s.proved, ...s.hunches]) tried.add(shape(x.entry));
          console.log(`round ${round + 1}: ${sessions.reduce((t, s) => t + s.figures, 0)} figures, ${sessions.reduce((t, s) => t + s.proved.length, 0)} things proved, ${g.kept.length} kept`);
          for (const e of g.kept) console.log(`  ✓ ${e.name}: ${say(e)}`);
          const head = `# Written by "modus practise". It made up these theorems itself, from figures\n# drawn at random, and proved them. Nobody chose them.\n#\n# What it has never seen fail, but can't prove:\n${hunches.slice(0, 15).map((h) => `#   - ${say(h.entry)} (seen ${h.seen} times)`).join("\n")}\n\n`;
          writeFileSync(out, head + found.map(sayEntry).join("\n"));
        }
        const count = useful(found);
        console.log(`used again: ${[...count].map(([n, c]) => `${n} ${c}×`).join(", ") || "none yet"}`);
        console.log(`strongest hunches it can't prove:\n${hunches.slice(0, 8).map((h) => `  ? ${say(h.entry)} (seen ${h.seen} times)`).join("\n")}`);
        break;
      }

      case "prove": {
        const [name, file = "corpus/euclid/found.proofs"] = args;
        const { readProofs } = await import("./proof/language.js");
        const { checkAll } = await import("./proof/prove.js");
        const results = checkAll(readProofs(readFileSync(file, "utf8"))).filter((r) => (name ? r.name === name : r.kind === "theorem"));
        if (results.length === 0) throw new Error(`There's no ${name} in ${file}.`);
        for (const r of results) {
          console.log(`${r.ok ? "✓" : "✗"} ${r.name}: ${r.says}`);
          if (!r.ok) console.log(`    ${r.problem}`);
          else if (r.kind !== "theorem") console.log(`    taken as an axiom${r.kind === "unstated" ? ", because the source leans on it without justifying it" : ""}`);
          else console.log(`    needs ${r.uses.join(", ") || "only what it's given"}`);
          if (name) r.reasons.forEach((x, i) => console.log(`  ${String(i + 1).padStart(3)}. ${x.says}   ← ${x.because}${x.on ? ` (${x.on.join(" ")})` : ""}${x.from.length ? `, from ${x.from.map((f) => f + 1).join(", ")}` : ""}`));
        }
        if (results.some((r) => !r.ok)) process.exitCode = 1;
        break;
      }

      case "seed-demo": {
        const { seedDemo } = await import("./seed.js");
        const n = seedDemo(store, new URL("..", import.meta.url));
        console.log(`Seeded ${n} demo facts with verified spans.`);
        break;
      }

      case "stats": {
        console.log(`facts: ${store.factCount()}`);
        console.log(`rules: ${store.activeRules().length} active`);
        break;
      }

      default:
        console.log(
          [
            "modus — facts trace to sources, rules trace to evidence",
            "",
            "  ingest <domain.json> <doc> [...docs]",
            "  import-triples <domain.json> <triples.json>  (verify and store triples extracted elsewhere)",
            "  sense <file.ifc | .csv | .md>   (read a building model or tables; no LLM)",
            "  load-schema <domain.json>   (what kinds of entity each relation connects)",
            "  load-rules <file.rules | rules.json>",
            '  ask "<s> <r> <o>" [--at YYYY-MM-DD]   (?terms are variables; --at = as of a date)',
            "  check            (contradiction sweep over functional constraints)",
            "  load-constraints <constraints.json>",
            "  retract <doc> [...docs] [--reason <text>]   (stop trusting a source; lists what falls with it)",
            "  restore <doc> [...docs]",
            "  demo [folder]                   (load Euclid's Elements, Book I, or another folder with an about.json)",
            "  discover [file.proofs] [out.proofs]   (look for proofs without seeing the ones there)",
            "  practise <out.proofs> [file.proofs ...]   (make up theorems, and keep the ones it can prove)",
            "  prove [theorem] [file.proofs]   (check proofs, and show every reason for one of them)",
            "  concept <examples.json> <relation> [object] [--ignore <relation,...>]   (learn what examples have in common)",
            "  learn <goal> [--web] [--page <url>] [--is name=Q123]   (look up just the missing facts: Wikidata, then with --web, pages read by an LLM)",
            "  what-if [--remove <goal>] [--add <goal>] [--show <relation,...>]   (imagine a change; nothing is saved)",
            "  complete <relation> [...relations]   (nothing is missing from these, so silence means no)",
            "  retractions",
            "  facts",
            "  alias <name> <canonical>",
            "  seed-demo        (offline demo facts, no API needed)",
            "  load-evals <evals.json>",
            "  eval [--split train|test]   (score active rules)",
            "  baseline closed|open --out <answers.json>   (ask an LLM the same questions)",
            "  compare [answers.json ...] [--split test]   (score modus and baselines side by side)",
            "  evolve [--llm] [--gate strict|balanced]   (propose rules, keep what helps; balanced suits incomplete answer keys)",
            "  lineage          (every rule's history: proposed/validated/activated/rejected)",
            "  stats",
          ].join("\n"),
        );
    }
  } finally {
    store.close();
  }
}

// `modus … | head` closes the pipe early, which isn't an error.
process.stdout.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EPIPE") process.exit(0);
  throw err;
});

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
