/** Senses: readers that turn a kind of source into facts without a language model. */

import { readFileSync } from "node:fs";
import { extname } from "node:path";
import type { Store } from "../db.js";
import { senseElements } from "./elements.js";
import { senseIfc, type Sensed } from "./ifc.js";
import { senseCsv, senseMarkdown } from "./table.js";

interface Sense {
  name: string;
  encoding: BufferEncoding;
  read: (text: string) => Sensed;
}

const SENSES: Record<string, Sense> = {
  ".ifc": { name: "ifc", encoding: "latin1", read: senseIfc },
  ".elements": { name: "citations", encoding: "utf8", read: senseElements },
  ".csv": { name: "table", encoding: "utf8", read: senseCsv },
  ".md": { name: "table", encoding: "utf8", read: senseMarkdown },
};

/** Read a file and store what it says. All of it, or nothing if something fails. */
export function senseFile(store: Store, path: string): { stored: number; gaps: string[] } {
  const sense = SENSES[extname(path).toLowerCase()];
  if (!sense) throw new Error(`No sense for "${extname(path)}" files. Known: ${Object.keys(SENSES).join(", ")}`);
  const { facts, gaps } = sense.read(readFileSync(path, sense.encoding));
  store.db.transaction(() => {
    // Reading a file again replaces what it said before.
    store.db.prepare("DELETE FROM facts WHERE source_doc = ? AND extractor = ?").run(path, sense.name);
    for (const f of facts) {
      store.insertFact({
        subject: f.subject,
        relation: f.relation,
        object: f.object,
        sourceDoc: path,
        evidenceQuote: f.quote,
        spanStart: f.at,
        spanEnd: f.at + f.quote.length,
        confidence: 1,
        extractor: sense.name,
        validFrom: null,
        validTo: null,
      });
    }
  })();
  return { stored: facts.length, gaps };
}
