/** Where `learn` looks things up: Wikidata first, then, if allowed, web pages. */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Store } from "../db.js";
import { LiveWorld, Web, type World } from "./web.js";
import { Wikidata, type Fetch, type Lookup } from "./wikidata.js";

export interface LookupOptions {
  /** Also read web pages with a language model, which costs money. */
  web?: boolean;
  /** Read these pages instead of searching. Implies web. */
  pages?: string[];
  /** What a name stands for: a Wikidata entry (Q123), or a page's address. */
  pins?: Map<string, string>;
  /** Relation → Wikidata property. */
  map?: Record<string, string>;
  /** Stand-ins for the outside world, for tests. */
  fetchJson?: Fetch;
  world?: World & { usage?: { input: number; output: number; pages: number } };
}

export function worldRelations(path = fileURLToPath(new URL("../../corpus/world/relations.json", import.meta.url))): Record<string, string> {
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
}

export interface Sources {
  canLookUp: (relation: string) => boolean;
  lookUp: (name: string, relation: string) => Promise<Lookup>;
  /** What has been sent out so far, and what was thrown away. */
  report: () => { wikidata: string[]; wikipedia: string[]; rejected: string[]; usage: { input: number; output: number; pages: number } };
}

export function lookupSources(store: Store, options: LookupOptions = {}): Sources {
  const { pages = [], pins = new Map<string, string>(), map = worldRelations() } = options;
  const wikidata = new Wikidata(options.fetchJson, pins);
  const world = options.world ?? new LiveWorld();
  const reader = options.web || pages.length > 0 ? new Web(world, pages, pins) : null;
  // What only rules ever conclude isn't written down anywhere, so its premises
  // are looked up instead. A relation that has been read from a source can be.
  const stored = new Set(store.allFacts().map((f) => f.relation));
  const concluded = new Set(store.activeRules().map((r) => r.head.relation).filter((r) => !stored.has(r)));
  const property = (relation: string) => (Object.hasOwn(map, relation) ? map[relation] : undefined);
  return {
    canLookUp: (r) => property(r) !== undefined || (reader !== null && !concluded.has(r)),
    async lookUp(name, relation) {
      const pinnedToPage = pins.get(name.toLowerCase())?.startsWith("http");
      if (pinnedToPage && !reader) throw new Error(`"${name}" is tied to a web page, so reading web pages must be allowed (--web)`);
      const p = property(relation);
      const known = p && pages.length === 0 && !pinnedToPage ? await wikidata.lookUp(name, p, relation.replaceAll("_", " ")) : null;
      return known && (known.kind !== "nothing" || !reader) ? known : reader!.lookUp(name, relation);
    },
    report: () => ({
      wikidata: wikidata.asked,
      wikipedia: reader?.asked ?? [],
      rejected: reader?.rejected ?? [],
      usage: world.usage ?? { input: 0, output: 0, pages: 0 },
    }),
  };
}
