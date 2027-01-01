import type { Atom, CheckedProof, DocFocus, GraphLink, GraphPayload } from "../types";
import { About, sayFact } from "../things";
import Evidence from "./Evidence";
import ProofPanel from "./ProofPanel";

interface Props {
  entity: string;
  /** What modus proved about it. */
  proofs: CheckedProof[];
  graph: GraphPayload;
  onOpenSource: (focus: DocFocus) => void;
  onNavigate: (entity: string) => void;
  onClose: () => void;
  /** Ask what would change if a fact weren't true. */
  onImagine: (fact: Atom) => void;
}

function pretty(term: string): string {
  return term.replaceAll("_", " ");
}

function FactRow({
  link,
  direction,
  onOpenSource,
  onNavigate,
  onImagine,
}: {
  link: GraphLink;
  direction: "out" | "in";
  onOpenSource: (focus: DocFocus) => void;
  onNavigate: (entity: string) => void;
  onImagine: (fact: Atom) => void;
}) {
  const other = direction === "out" ? link.target : link.source;
  return (
    <div className="border-b border-hair px-4 py-2.5 last:border-b-0">
      <div className="flex items-baseline gap-1.5 text-[12.5px] leading-snug">
        {direction === "in" && (
          <button
            onClick={() => onNavigate(other)}
            className="font-medium text-fg underline-offset-2 hover:underline"
          >
            {other}
          </button>
        )}
        <span className="text-select">{pretty(link.relation)}</span>
        {direction === "out" && (
          <button
            onClick={() => onNavigate(other)}
            className="font-medium text-fg underline-offset-2 hover:underline"
          >
            {other}
          </button>
        )}
        <span className="ml-auto flex shrink-0 items-baseline gap-1.5">
          {(link.validFrom || link.validTo) && (
            <span className="text-[10px] tabular-nums text-dim" title="when this fact holds">
              {link.validFrom ?? "…"}→{link.validTo ?? ""}
            </span>
          )}
          <span className="text-[10.5px] tabular-nums text-dim">
            [{link.confidence.toFixed(2)}]
          </span>
        </span>
      </div>
      <Evidence path={link.sourceDoc} quote={link.evidenceQuote} start={link.spanStart} end={link.spanEnd} onOpenSource={onOpenSource} />
      <button
        onClick={() => onImagine({ subject: link.source, relation: link.relation, object: link.target })}
        aria-label={`What if it weren't true that ${sayFact({ subject: link.source, relation: link.relation, object: link.target })}?`}
        className="mt-1 text-[10.5px] text-dim underline-offset-2 transition-colors hover:text-fg hover:underline"
      >
        what if this weren’t true?
      </button>
    </div>
  );
}

/**
 * Everything the graph knows about one entity: each stored fact that touches
 * it, with its evidence one click away. Entity names inside rows navigate,
 * so the panel doubles as a browser for walking the graph fact by fact.
 */
export default function EntityPanel({ entity, proofs, graph, onOpenSource, onNavigate, onClose, onImagine }: Props) {
  const out = graph.links.filter((l) => l.source === entity);
  const inc = graph.links.filter((l) => l.target === entity);
  const isEvent = entity.startsWith("show:") || entity.startsWith("event:");

  return (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex items-center justify-between gap-2 border-b border-hair px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 rounded-full border border-focus/40 bg-focus/10 px-2 py-px text-[10px] font-semibold uppercase tracking-wide text-focus">
            {isEvent ? "event" : "entity"}
          </span>
          <span className="truncate text-[12.5px] font-medium text-fg">{entity}</span>
          <span className="shrink-0 text-[11px] text-dim">
            {out.length + inc.length} fact{out.length + inc.length === 1 ? "" : "s"}
          </span>
        </div>
        <button
          onClick={onClose}
          aria-label="Close entity panel"
          className="shrink-0 rounded-md px-2 py-1 text-xs text-muted transition-colors hover:bg-raised hover:text-fg"
        >
          ✕
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <About name={entity} className="border-b border-hair px-4 py-2.5 text-[12.5px]" />
        {proofs.length > 0 && (
          <ProofPanel key={entity} proofs={proofs} cites={out.filter((l) => l.relation === "cites").map((l) => l.target)} onNavigate={onNavigate} />
        )}
        {out.length > 0 && (
          <div>
            <div className="border-b border-hair bg-raised/40 px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">
              {entity} …
            </div>
            {out.map((l) => (
              <FactRow
                key={l.factId}
                link={l}
                direction="out"
                onOpenSource={onOpenSource}
                onNavigate={onNavigate}
                onImagine={onImagine}
              />
            ))}
          </div>
        )}
        {inc.length > 0 && (
          <div>
            <div className="border-b border-hair bg-raised/40 px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">
              … {entity}
            </div>
            {inc.map((l) => (
              <FactRow
                key={l.factId}
                link={l}
                direction="in"
                onOpenSource={onOpenSource}
                onNavigate={onNavigate}
                onImagine={onImagine}
              />
            ))}
          </div>
        )}
        {out.length + inc.length === 0 && (
          <div className="p-4 font-sans text-xs text-dim">no stored facts touch this entity</div>
        )}
      </div>
    </div>
  );
}
