import { useEffect, useState } from "react";
import { fetchSources, restore } from "../api";
import type { Change, SourceInfo } from "../types";
import { isWeb, sourceName } from "./Evidence";

interface Props {
  revision: number;
  onImagine: (change: Change) => void;
  onChanged: () => void;
  onClose: () => void;
}

/** Everywhere facts came from, and a way to stop trusting any of it. */
export default function SourcesPanel({ revision, onImagine, onChanged, onClose }: Props) {
  const [sources, setSources] = useState<SourceInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchSources()
      .then((s) => setSources(s.sources))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [revision]);

  return (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex items-center justify-between border-b border-hair px-4 py-2.5">
        <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">sources</span>
        <button onClick={onClose} aria-label="Close sources panel" className="rounded-md px-2 py-1 text-xs text-muted transition-colors hover:bg-raised hover:text-fg">
          ✕
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {error && <div className="m-4 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 font-sans text-xs text-danger">{error}</div>}
        {sources?.length === 0 && <div className="p-4 font-sans text-xs text-dim">no facts have a source yet</div>}
        {sources?.map((s) => (
          <div key={s.source} className="flex items-center gap-3 border-b border-hair px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <div className={`truncate text-[12.5px] ${s.retracted ? "text-dim line-through" : "text-fg"}`} title={s.source}>
                {isWeb(s.source) ? (
                  <a href={s.source} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
                    {sourceName(s.source)} ↗
                  </a>
                ) : (
                  sourceName(s.source)
                )}
              </div>
              <div className="text-[10.5px] text-dim">
                {s.facts} fact{s.facts === 1 ? "" : "s"}
                {s.about && ` about ${s.about}`} · {s.retracted ? "not used" : `read by ${s.extractors.join(", ")}`}
              </div>
            </div>
            {s.retracted ? (
              <button
                onClick={() =>
                  void restore(s.source)
                    .then(onChanged)
                    .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
                }
                className="shrink-0 rounded-lg border border-proof/50 px-2.5 py-1 text-[11px] text-proof transition-colors hover:bg-proof/10"
              >
                restore
              </button>
            ) : (
              <button
                onClick={() => onImagine({ source: s.source })}
                className="shrink-0 rounded-lg border border-line px-2.5 py-1 text-[11px] text-muted transition-colors hover:border-dim hover:text-fg"
              >
                what depends on it?
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
