/**
 * Sense: tables, in CSV or markdown. Each row is a thing, named by its first
 * column; each other column says something about it. So
 *
 *   | Room | Width (m) |
 *   | A1   | 3.5       |     →  a1 type room,  a1 width_m 3.5
 *
 * PDFs work too, once something like mdgest (https://mdgest.dev) has turned
 * them into markdown. Cells that can't be read as one plain value are kept as
 * written, and what's missing is reported, never filled in.
 */

import type { Sensed, SensedFact } from "./ifc.js";

interface Cell { text: string; at: number }
interface Row { cells: Cell[]; at: number; raw: string }

const EMPTY = new Set(["", "-", "–", "—", "n/a", "na", "tbd", "?"]);

/** "Width (m)" → width_m. Relation names hold only letters, digits, and _. */
export function relationName(header: string): string {
  return header
    .toLowerCase()
    .replace(/²/g, "2")
    .replace(/³/g, "3")
    .replace(/%/g, " percent ")
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "");
}

/** Plain numbers lose their thousands separators; everything else stays as it is. */
function value(text: string): string {
  return /^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text) ? text.replaceAll(",", "") : text;
}

const unmark = (s: string) =>
  s
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)(.+?)\1/g, "$2")
    .replace(/\\([|*_`\\[\]])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

function readTable(title: string, header: string[], rows: Row[], out: Sensed): void {
  const names = header.map(relationName);
  const kind = names[0] || "row";
  const where = title ? `table "${title}"` : "a table";
  names.forEach((n, i) => {
    if (i > 0 && !n) out.gaps.push(`${where}: column ${i + 1} has no heading, so it was skipped`);
    if (i > 0 && n && names.indexOf(n) !== i) out.gaps.push(`${where}: two columns are called "${header[i]}", so the second was skipped`);
  });
  const counts = new Map<string, number>();
  for (const r of rows) {
    const key = (r.cells[0]?.text ?? "").toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const r of rows) {
    const subject = (r.cells[0]?.text ?? "").toLowerCase();
    if (EMPTY.has(subject)) {
      out.gaps.push(`${where}: a row has no name in its first column, so it was skipped: ${r.raw.slice(0, 60)}`);
      continue;
    }
    if (counts.get(subject)! > 1) {
      // Two rows with one name might be two things; joining them would mix their facts.
      out.gaps.push(`${where}: "${subject}" names ${counts.get(subject)} rows, so none of them was used`);
      counts.set(subject, 0);
      continue;
    }
    if (counts.get(subject) === 0) continue;
    const say = (relation: string, object: string): void => {
      const fact: SensedFact = { subject, relation, object: object.toLowerCase(), quote: r.raw, at: r.at };
      out.facts.push(fact);
    };
    say("type", kind.replaceAll("_", " "));
    if (r.cells.length !== header.length) out.gaps.push(`${where}: "${subject}" has ${r.cells.length} cells under ${header.length} headings`);
    names.forEach((n, i) => {
      if (i === 0 || !n || names.indexOf(n) !== i) return;
      const text = r.cells[i]?.text ?? "";
      if (EMPTY.has(text.toLowerCase())) out.gaps.push(`${where}: "${subject}" has no ${n}`);
      else say(n, value(text));
    });
  }
}

function splitMarkdown(line: string, at: number): Row {
  const cells: Cell[] = [];
  let start = 0;
  const push = (end: number) => cells.push({ text: unmark(line.slice(start, end)), at: at + start });
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") i++;
    else if (line[i] === "|") { push(i); start = i + 1; }
  }
  push(line.length);
  if (/^\s*\|/.test(line)) cells.shift();
  if (/(^|[^\\])\|\s*$/.test(line)) cells.pop();
  return { cells, at, raw: line };
}

export function senseMarkdown(text: string): Sensed {
  const out: Sensed = { facts: [], gaps: [] };
  const lines: { text: string; at: number }[] = [];
  for (let at = 0; at <= text.length; ) {
    const end = text.indexOf("\n", at) < 0 ? text.length : text.indexOf("\n", at);
    lines.push({ text: text.slice(at, end).replace(/\r$/, ""), at });
    at = end + 1;
  }
  let title = "";
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.text;
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const heading = /^#{1,6}\s+(.*?)\s*#*$/.exec(line);
    if (heading) title = unmark(heading[1]!);
    const rule = lines[i + 1]?.text ?? "";
    if (!line.includes("|") || !/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(rule) || !rule.includes("-")) continue;
    const header = splitMarkdown(line, 0).cells.map((c) => c.text);
    if (splitMarkdown(rule, 0).cells.length !== header.length) continue;
    const rows: Row[] = [];
    for (i += 2; i < lines.length && lines[i]!.text.includes("|"); i++) rows.push(splitMarkdown(lines[i]!.text, lines[i]!.at));
    i--;
    readTable(title, header, rows, out);
  }
  if (out.facts.length === 0 && out.gaps.length === 0) out.gaps.push("no tables found; prose needs `ingest`, which uses a language model");
  return out;
}

export function senseCsv(text: string): Sensed {
  const out: Sensed = { facts: [], gaps: [] };
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const comma = [",", ";", "\t"].reduce((a, b) => (firstLine.split(b).length > firstLine.split(a).length ? b : a));
  const rows: Row[] = [];
  let at = 0;
  while (at < text.length) {
    const start = at;
    const cells: Cell[] = [];
    for (let more = true; more; ) {
      const from = at;
      let cell = "";
      if (text[at] === '"') {
        for (at++; at < text.length && !(text[at] === '"' && text[at + 1] !== '"'); at++) {
          if (text[at] === '"') at++;
          cell += text[at];
        }
        at++;
      }
      while (at < text.length && text[at] !== comma && text[at] !== "\n") cell += text[at++];
      cells.push({ text: cell.replace(/\s+/g, " ").trim(), at: from });
      more = text[at] === comma;
      if (more) at++;
    }
    const raw = text.slice(start, at).replace(/\r$/, "");
    at++;
    if (raw.trim() !== "") rows.push({ cells, at: start, raw });
  }
  const [header, ...body] = rows;
  if (!header || body.length === 0) out.gaps.push("no rows found");
  else readTable("", header.cells.map((c) => c.text.replace(/^\uFEFF/, "")), body, out);
  return out;
}
