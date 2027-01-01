/**
 * The HTTP layer over the store and the reasoner, for the web app.
 *
 *   GET  /api/graph          nodes + links derived from stored facts
 *   GET  /api/about          what this knowledge is, and questions to try
 *   GET  /api/rules          active rules
 *   GET  /api/lineage        every rule and how it came to be
 *   GET  /api/vocab          names and relations to suggest
 *   GET  /api/check          contradictions
 *   GET  /api/doc?path=...   source document text (corpus files only)
 *   GET  /api/sources        where facts came from, including undone sources
 *   POST /api/ask            { goal, at? } → answers with proof trees
 *   POST /api/needs          { goal } → what would be looked up. Sends nothing.
 *   POST /api/learn          { goal, web?, pins? } → looks it up, one JSON line per step
 *   POST /api/what-if        { remove: atom } or { source } → what would change
 *   POST /api/retract        { source }
 *   POST /api/restore        { source }
 */

import { readFileSync } from "node:fs";
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Store } from "./db.js";
import { parseGoal } from "./goal.js";
import { learn } from "./learn/learn.js";
import { lookupSources, worldRelations, type LookupOptions } from "./learn/lookup.js";
import { needs } from "./learn/needs.js";
import { Chainer } from "./reason/chainer.js";
import { sweep } from "./reason/consistency.js";
import { whatIf, whatIfRetracted } from "./reason/impact.js";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CORPUS_ROOT = resolve(REPO_ROOT, "corpus");
const MAX_BODY = 100_000;

class Refused extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const text = z.string().min(1).max(1000);
const AtomBody = z.object({ subject: text, relation: text, object: text });
const AskBody = z.object({ goal: text, at: z.string().nullish() });
const LearnBody = z.object({
  goal: text,
  web: z.boolean().default(false),
  pins: z.record(z.string(), z.string().regex(/^(Q\d+|https?:\/\/\S+)$/)).default({}),
});
const WhatIfBody = z.union([z.object({ remove: AtomBody }), z.object({ source: text })]);
const SourceBody = z.object({ source: text });

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
}

const isLocal = (host: string) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);

/**
 * Any site open in the same browser can send requests to this computer. These
 * can spend money and change what's stored, so only this app may make them.
 */
function guard(req: IncomingMessage): void {
  const { host = "", origin } = req.headers;
  if (!isLocal(host)) throw new Refused(403, "only this computer may use this");
  if (origin !== undefined && !isLocal(origin.replace(/^https?:\/\//, ""))) throw new Refused(403, "other sites may not use this");
  // A page elsewhere can't send this type without asking permission first.
  if (req.method === "POST" && !/^application\/json\b/.test(req.headers["content-type"] ?? "")) {
    throw new Refused(415, "send application/json");
  }
}

async function body<T>(req: IncomingMessage, shape: z.ZodType<T>): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Refused(413, "too much was sent");
    chunks.push(chunk);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Refused(400, "that isn't JSON");
  }
  const parsed = shape.safeParse(raw);
  if (!parsed.success) throw new Refused(400, z.prettifyError(parsed.error));
  return parsed.data;
}

function buildGraph(store: Store) {
  const degree = new Map<string, number>();
  const statements = new Map<string, string>();
  const links = store.allFacts().map((f) => {
    // The passage that says what a thing is also describes it.
    if (f.relation === "type" && f.evidenceQuote) statements.set(f.subject, f.evidenceQuote);
    degree.set(f.subject, (degree.get(f.subject) ?? 0) + 1);
    degree.set(f.object, (degree.get(f.object) ?? 0) + 1);
    return {
      source: f.subject,
      target: f.object,
      relation: f.relation,
      factId: f.id,
      confidence: f.confidence,
      sourceDoc: f.sourceDoc,
      evidenceQuote: f.evidenceQuote,
      spanStart: f.spanStart,
      spanEnd: f.spanEnd,
      validFrom: f.validFrom,
      validTo: f.validTo,
    };
  });
  const also = new Map<string, string[]>();
  for (const [alias, name] of store.aliases()) also.set(name, [...(also.get(name) ?? []), alias]);
  const nodes = [...degree.entries()].map(([id, d]) => ({ id, degree: d, also: also.get(id) ?? [], statement: statements.get(id) ?? null }));
  return { nodes, links };
}

export interface ApiOptions {
  /** Can web pages be read? Needs a key for the language model. */
  canRead: boolean;
  /** Stand-ins for the outside world, for tests. */
  outside?: Pick<LookupOptions, "fetchJson" | "world">;
}

export function createApi(store: Store, { canRead, outside = {} }: ApiOptions): RequestListener {
  let learning = false;

  const routes: Record<string, (req: IncomingMessage, res: ServerResponse, url: URL) => void | Promise<void>> = {
    "GET /api/graph": (_, res) => json(res, 200, buildGraph(store)),
    "GET /api/about": (_, res) => json(res, 200, { about: store.about() }),
    "GET /api/rules": (_, res) => json(res, 200, { rules: store.activeRules() }),
    "GET /api/lineage": (_, res) => json(res, 200, { rules: store.allRules(), events: store.lineage() }),
    "GET /api/sources": (_, res) => json(res, 200, { sources: store.sources() }),

    "GET /api/vocab": (_, res) => {
      const facts = store.allFacts();
      const relations = new Set([...facts.map((f) => f.relation), ...store.activeRules().map((r) => r.head.relation)]);
      json(res, 200, {
        entities: [...new Set([...facts.flatMap((f) => [f.subject, f.object]), ...store.aliases().map(([alias]) => alias)])].sort(),
        relations: [...relations].sort(),
        lookups: Object.keys(worldRelations()).filter((r) => !relations.has(r)).sort(),
        docs: [...new Set(facts.map((f) => f.sourceDoc).filter(Boolean))],
      });
    },

    "GET /api/check": (_, res) => {
      const { contradictions, incomplete } = sweep(store);
      json(res, 200, { constraints: store.constraints().length, contradictions, incomplete });
    },

    "GET /api/doc": (_, res, url) => {
      const rel = url.searchParams.get("path") ?? "";
      const abs = resolve(REPO_ROOT, rel);
      if (!abs.startsWith(CORPUS_ROOT + sep)) throw new Refused(403, "only corpus documents are served");
      json(res, 200, { path: rel, text: readFileSync(abs, "utf8") });
    },

    "POST /api/ask": async (req, res) => {
      const { goal, at = null } = await body(req, AskBody);
      const chainer = new Chainer(store);
      const parsed = parse(goal);
      const answers = chainer.query(parsed, { at });
      const truncated = chainer.truncated;
      // When nothing is provable, say what evidence would complete a proof.
      const missing = answers.length === 0 ? chainer.abduce(parsed, { at }) : [];
      json(res, 200, { answers, missing, truncated });
    },

    "POST /api/needs": async (req, res) => {
      const goal = parse((await body(req, AskBody)).goal);
      const free = lookupSources(store, outside);
      const paid = lookupSources(store, { ...outside, web: true });
      const ask = (s: typeof free) => needs(store, goal, s.canLookUp).map(({ subject, relation }) => ({ subject, relation }));
      json(res, 200, { wikidata: ask(free), web: ask(paid), canRead });
    },

    "POST /api/learn": async (req, res) => {
      const { goal, web, pins } = await body(req, LearnBody);
      const parsed = parse(goal);
      if (web && !canRead) throw new Refused(400, "reading web pages needs ANTHROPIC_API_KEY in .env, then a restart");
      if (learning) throw new Refused(409, "already looking something up; wait for it to finish");
      learning = true;
      // Leaving the page stops the spending.
      const stop = new AbortController();
      res.on("close", () => stop.abort());
      const send = (line: unknown) => void (stop.signal.aborted || res.write(`${JSON.stringify(line)}\n`));
      const sources = lookupSources(store, { ...outside, web, pins: new Map(Object.entries(pins).map(([n, id]) => [n.toLowerCase(), id])) });
      res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
      try {
        const { answers, steps, unfinished } = await learn(store, parsed, sources.canLookUp, sources.lookUp, {
          onStart: (need) => send({ type: "looking", need }),
          onStep: (step) => send({ type: "step", ...step }),
          signal: stop.signal,
        });
        send({ type: "done", proved: answers.length > 0, steps: steps.length, unfinished, sent: sources.report() });
      } catch (err) {
        send({ type: "error", error: err instanceof Error ? err.message : String(err), sent: sources.report() });
      } finally {
        learning = false;
        res.end();
      }
    },

    "POST /api/what-if": async (req, res) => {
      const change = await body(req, WhatIfBody);
      if ("source" in change) {
        known(change.source);
        return json(res, 200, whatIfRetracted(store, change.source));
      }
      if (store.matchFacts(change.remove).length === 0) throw new Refused(404, "no such fact");
      json(res, 200, whatIf(store, { remove: [change.remove] }));
    },

    "POST /api/retract": async (req, res) => {
      const { source } = await body(req, SourceBody);
      known(source);
      json(res, 200, { facts: store.retractSource(source, "undone in the web app") });
    },

    "POST /api/restore": async (req, res) => {
      const { source } = await body(req, SourceBody);
      if (!store.restoreSource(source)) throw new Refused(404, "that source wasn't undone");
      json(res, 200, {});
    },
  };

  const parse = (goal: string) => {
    try {
      return parseGoal(goal);
    } catch (err) {
      throw new Refused(400, err instanceof Error ? err.message : String(err));
    }
  };
  const known = (source: string) => {
    if (!store.hasSource(source)) throw new Refused(404, "no facts come from there");
  };

  return (req, res) => {
    void (async () => {
      try {
        guard(req);
        const url = new URL(req.url ?? "/", "http://localhost");
        const route = `${req.method} ${url.pathname}`;
        if (!Object.hasOwn(routes, route)) throw new Refused(404, "not found");
        await routes[route]!(req, res, url);
      } catch (err) {
        if (res.headersSent) return void res.end();
        json(res, err instanceof Refused ? err.status : 500, { error: err instanceof Error ? err.message : String(err) });
      }
    })();
  };
}
