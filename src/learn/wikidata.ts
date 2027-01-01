/**
 * Looking facts up in Wikidata, a free public database of structured facts.
 * No language model: a name is matched to an entry, and the entry's own
 * statements are read. If a name could mean several things, nothing is stored
 * and the choices are reported instead.
 */

import type { Interval } from "../types.js";

const API = "https://www.wikidata.org/w/api.php";
/** Entries are volunteer-written and not checked here. */
const WIKIDATA_CONFIDENCE = 0.8;

export type Fetch = (url: string) => Promise<unknown>;

export interface Found {
  object: string;
  interval: Interval;
  /** A link to the exact statement. */
  source: string;
  quote: string;
  confidence: number;
  extractor: string;
}

export type Lookup =
  | { kind: "found"; entity: string; facts: Found[] }
  | { kind: "ambiguous"; choices: { id: string; description: string }[] }
  | { kind: "nothing"; why: string };

/** Polite by default: names itself, and waits when told to. */
export const fetchJson: Fetch = async (url) => {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      headers: { "user-agent": "modus/0.1 (knowledge base research tool)" },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) return res.json();
    const wait = Number(res.headers.get("retry-after") ?? 2);
    if ((res.status !== 429 && res.status < 500) || attempt >= 2 || !(wait <= 20)) {
      const later = res.status === 429 ? `: too many requests, try again in ${wait > 0 ? `${wait} s` : "a while"}` : "";
      throw new Error(`Wikidata answered ${res.status}${later}`);
    }
    await new Promise((done) => setTimeout(done, wait * 1000));
  }
};

interface Snak { snaktype: string; datavalue?: { type: string; value: unknown } }
interface Statement { id: string; rank: string; mainsnak: Snak; qualifiers?: Record<string, Snak[]> }
interface Entry {
  labels?: { en?: { value: string } };
  descriptions?: { en?: { value: string } };
  claims?: Record<string, Statement[]>;
}

/** A date known only to the year covers the whole year: from its first day, to its last. */
function day(snak: Snak | undefined, edge: "from" | "to"): string | null {
  const v = snak?.datavalue?.value as { time: string; precision: number } | undefined;
  const m = v && /^\+(\d{4})-(\d{2})-(\d{2})/.exec(v.time);
  if (!m || v.precision < 9) return null;
  const [year, month, date] = [m[1]!, m[2]!, m[3]!];
  if (v.precision >= 11) return `${year}-${month}-${date}`;
  const m0 = v.precision === 10 ? Number(month) : edge === "from" ? 1 : 12;
  return edge === "from"
    ? `${year}-${String(m0).padStart(2, "0")}-01`
    : new Date(Date.UTC(Number(year), m0, 0)).toISOString().slice(0, 10);
}

export class Wikidata {
  private entries = new Map<string, Entry>();
  /** What was sent, so it can be shown. */
  readonly asked: string[] = [];

  constructor(
    private fetchFn: Fetch = fetchJson,
    /** Names already tied to one entry: by the user, or because a statement pointed at it. */
    private pinned: Map<string, string> = new Map(),
    /** Pause between requests, in milliseconds. */
    private pace = 300,
  ) {}

  private last = 0;

  private async call(params: Record<string, string>): Promise<unknown> {
    const wait = this.last + this.pace - Date.now();
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
    this.last = Date.now();
    return this.fetchFn(`${API}?${new URLSearchParams({ format: "json", ...params })}`);
  }

  private async load(ids: string[]): Promise<void> {
    const wanted = [...new Set(ids)].filter((id) => !this.entries.has(id));
    for (let i = 0; i < wanted.length; i += 50) {
      const data = (await this.call({
        action: "wbgetentities", ids: wanted.slice(i, i + 50).join("|"), props: "labels|descriptions|claims", languages: "en",
      })) as { entities?: Record<string, Entry> };
      for (const [id, e] of Object.entries(data.entities ?? {})) this.entries.set(id, e);
    }
  }

  private statements(id: string, property: string): Statement[] {
    const all = (this.entries.get(id)?.claims?.[property] ?? []).filter((s) => s.rank !== "deprecated" && s.mainsnak.snaktype === "value");
    return all;
  }

  private async candidates(name: string): Promise<string[]> {
    const pin = this.pinned.get(name.toLowerCase());
    if (pin) return [pin];
    this.asked.push(name);
    const data = (await this.call({ action: "wbsearchentities", search: name, language: "en", uselang: "en", type: "item", limit: "10" })) as {
      search?: { id: string; match?: { text?: string } }[];
    };
    // Only entries actually called this, not ones that merely start with it.
    return (data.search ?? []).filter((s) => s.match?.text?.toLowerCase() === name.toLowerCase()).map((s) => s.id);
  }

  /** @param label what to call the property in the evidence */
  async lookUp(name: string, property: string, label = property): Promise<Lookup> {
    const ids = await this.candidates(name);
    if (ids.length === 0) return { kind: "nothing", why: `nothing there is called "${name}"` };
    await this.load(ids);
    const having = ids.filter((id) => this.statements(id, property).length > 0);
    if (having.length === 0) return { kind: "nothing", why: `no entry called "${name}" says` };
    if (having.length > 1) {
      return {
        kind: "ambiguous",
        choices: having.map((id) => ({ id, description: this.entries.get(id)?.descriptions?.en?.value ?? "no description" })),
      };
    }
    const id = having[0]!;
    const statements = this.statements(id, property);
    await this.load(statements.flatMap((s) => {
      const v = s.mainsnak.datavalue;
      return v?.type === "wikibase-entityid" ? [(v.value as { id: string }).id] : [];
    }));
    const facts = statements.flatMap((s): Found[] => {
      const object = this.text(s.mainsnak);
      if (object === null) return [];
      // The statement says exactly which entry it means, so that's what the name
      // stands for from here on.
      const target = s.mainsnak.datavalue?.value as { id?: string } | undefined;
      if (target?.id && !this.pinned.has(object.toLowerCase())) this.pinned.set(object.toLowerCase(), target.id);
      const interval = { from: day(s.qualifiers?.P580?.[0], "from"), to: day(s.qualifiers?.P582?.[0], "to") };
      const entity = this.entries.get(id)?.labels?.en?.value ?? name;
      return [{ object, interval, source: `https://www.wikidata.org/wiki/${id}#${property}`, quote: `${entity} (${id}): ${label === property ? property : `${label} (${property})`} = ${object}`, confidence: WIKIDATA_CONFIDENCE, extractor: "wikidata" }];
    });
    return facts.length > 0
      ? { kind: "found", entity: id, facts }
      : { kind: "nothing", why: `the entry for "${name}" has no value modus can read` };
  }

  private text(snak: Snak): string | null {
    const v = snak.datavalue;
    if (v?.type === "wikibase-entityid") return this.entries.get((v.value as { id: string }).id)?.labels?.en?.value ?? null;
    if (v?.type === "string") return v.value as string;
    if (v?.type === "quantity") return String(Number((v.value as { amount: string }).amount));
    if (v?.type === "time") return day(snak, "from");
    return null;
  }
}
