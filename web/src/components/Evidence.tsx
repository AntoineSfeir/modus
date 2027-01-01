import type { DocFocus } from "../types";

interface Props {
  path: string | null;
  quote: string | null;
  start: number | null;
  end: number | null;
  extractor?: string;
  active?: boolean;
  onOpenSource: (focus: DocFocus) => void;
}

export function isWeb(source: string): boolean {
  return /^https?:\/\//.test(source);
}

/** A source's name, short enough to read: the file, or the site and page. */
export function sourceName(source: string): string {
  if (!isWeb(source)) return source.split("/").pop() ?? source;
  const { host, pathname } = new URL(source);
  const page = pathname.split("/").pop() ?? "";
  let name = page;
  try {
    name = decodeURIComponent(page);
  } catch {
    // Not encoded the usual way; show it as it is.
  }
  return `${host.replace(/^www\./, "")} · ${name.replaceAll("_", " ")}`;
}

/** The sentence behind a fact: opens the document at that spot, or the web page. */
export default function Evidence({ path, quote, start, end, extractor, active, onOpenSource }: Props) {
  const cls = `mt-1 block w-full rounded-md border-l-2 px-2.5 py-1.5 text-left text-[12px] leading-snug transition-colors ${
    active
      ? "border-select bg-select/10 text-fg"
      : "border-line bg-raised/70 text-muted hover:border-select/70 hover:text-fg"
  }`;
  const body = (arrow: string) => (
    <>
      <span className="break-words font-serif italic">“{quote}”</span>
      <span className="mt-0.5 block text-[10px] text-dim">
        {path && sourceName(path)}
        {extractor && ` · ${extractor}`}
        {arrow}
      </span>
    </>
  );
  if (path !== null && isWeb(path)) {
    return (
      <a href={path} target="_blank" rel="noreferrer" className={cls} title={`Open ${path} in a new tab`}>
        {body(" ↗")}
      </a>
    );
  }
  if (path !== null && start !== null && end !== null) {
    return (
      <button onClick={() => onOpenSource({ path, start, end })} className={cls} title={`Open ${path} at the cited passage`}>
        {body("")}
      </button>
    );
  }
  return (
    <div className="mt-0.5 text-[11px] text-dim">
      {path ? `from ${sourceName(path)}` : "asserted without a document"}
      {extractor && ` (${extractor})`}
    </div>
  );
}
