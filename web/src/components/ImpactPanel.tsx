import { useEffect, useState } from "react";
import { fetchWhatIf, retract } from "../api";
import type { Change, Impact } from "../types";
import { About, sayFact } from "../things";
import { sourceName } from "./Evidence";

interface Props {
  change: Change;
  /** Something was really changed. */
  onChanged: () => void;
  onClose: () => void;
  /** What would fall, once it's been worked out. */
  onFallen: (names: Set<string>) => void;
}

const pretty = (s: string) => s.replaceAll("_", " ");

/** What would fall if a fact weren't true, or a source were undone. */
export default function ImpactPanel({ change, onChanged, onClose, onFallen }: Props) {
  const [impact, setImpact] = useState<Impact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const source = "source" in change ? change.source : null;

  useEffect(() => {
    let gone = false;
    setImpact(null);
    setError(null);
    fetchWhatIf(change)
      .then((i) => {
        if (gone) return;
        setImpact(i);
        onFallen(new Set(i.lost.map((c) => c.subject)));
      })
      .catch((e: unknown) => !gone && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      gone = true;
      onFallen(new Set());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [change]);

  async function undo() {
    if (!source) return;
    setBusy(true);
    try {
      await retract(source);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  // The removed fact itself isn't news.
  const removed = "remove" in change ? change.remove : null;
  const lost = impact?.lost.filter((c) => !(removed && c.subject === removed.subject && c.relation === removed.relation && c.object === removed.object)) ?? [];
  const row = (mark: string, cls: string, c: { subject: string; relation: string; object: string }, tail?: string) => (
    <li key={`${mark}${c.subject}|${c.relation}|${c.object}`} className="flex gap-2 text-[12px] leading-snug">
      <span className={cls}>{mark}</span>
      <span className="text-fg">
        {c.subject} <span className="text-select">{pretty(c.relation)}</span> {c.object !== "yes" && c.object}
        <About name={c.subject} className="line-clamp-1" />
        {tail && <span className="ml-1.5 tabular-nums text-dim">{tail}</span>}
      </span>
    </li>
  );

  return (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex items-center justify-between border-b border-hair px-4 py-2.5">
        <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">what if</span>
        <button onClick={onClose} aria-label="Close what-if panel" className="rounded-md px-2 py-1 text-xs text-muted transition-colors hover:bg-raised hover:text-fg">
          ✕
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 font-sans">
        <div className="text-[13px] leading-snug text-fg">
          {removed ? (
            <>
              {removed.object === "yes" ? (
                <>suppose <b>{removed.subject}</b> weren’t {pretty(removed.relation)}</>
              ) : (
                <>suppose it weren’t true that <b>{sayFact(removed)}</b></>
              )}
              <About name={removed.subject} className="mt-1" />
            </>
          ) : (
            <>suppose <b className="break-words">{sourceName(source!)}</b> couldn’t be trusted</>
          )}
        </div>
        <div className="mt-1 text-[11px] text-dim">only imagined — nothing has been changed</div>
        {error && <div className="mt-3 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</div>}
        {!impact && !error && <div className="mt-4 text-xs text-dim">working it out…</div>}
        {impact && (
          <>
            {lost.length + impact.weakened.length + impact.gained.length === 0 && (
              <div className="mt-4 text-[12.5px] text-muted">nothing else would change</div>
            )}
            {lost.length > 0 && (
              <section className="mt-4">
                <h3 className="mb-1.5 text-[11px] text-dim">could no longer be proved ({lost.length})</h3>
                <ul className="space-y-1">{lost.map((c) => row("−", "text-danger", c))}</ul>
              </section>
            )}
            {impact.weakened.length > 0 && (
              <section className="mt-4">
                <h3 className="mb-1.5 text-[11px] text-dim">would be less certain ({impact.weakened.length})</h3>
                <ul className="space-y-1">
                  {impact.weakened.map((c) => row("↓", "text-focus", c, `${Math.round(c.before * 100)}% → ${Math.round(c.after * 100)}%`))}
                </ul>
              </section>
            )}
            {impact.gained.length > 0 && (
              <section className="mt-4">
                <h3 className="mb-1.5 text-[11px] text-dim">would become true ({impact.gained.length})</h3>
                <ul className="space-y-1">{impact.gained.map((c) => row("+", "text-proof", c))}</ul>
              </section>
            )}
            {impact.incomplete && <div className="mt-4 text-[11px] text-focus">the search hit its limit, so some may be missing</div>}
          </>
        )}
      </div>
      {source && impact && (
        <div className="border-t border-hair px-4 py-3">
          <button
            onClick={() => void undo()}
            disabled={busy}
            className="rounded-lg border border-danger/50 bg-danger/10 px-3 py-1.5 text-[12px] font-medium text-danger transition-colors hover:bg-danger/20 disabled:opacity-50"
          >
            stop using this source
          </button>
          <span className="ml-2.5 font-sans text-[11px] text-dim">you can restore it from “sources”</span>
        </div>
      )}
    </div>
  );
}
