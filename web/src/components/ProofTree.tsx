import type { Atom, DocFocus, ProofNode } from "../types";
import { About, useSay } from "../things";
import Evidence from "./Evidence";

interface Props {
  node: ProofNode;
  depth?: number;
  onOpenSource: (focus: DocFocus) => void;
  activeSource: DocFocus | null;
  /** Ask what would change if a fact weren't true. */
  onImagine?: (fact: Atom) => void;
}

/**
 * Recursive proof-tree inspector. Rule applications nest with guide lines;
 * fact leaves carry their evidence quote and open the source at the exact span.
 */
export default function ProofTree({ node, depth = 0, onOpenSource, activeSource, onImagine }: Props) {
  const goal = useSay()(node.goal);
  const conf = node.confidence.toFixed(2);

  if (node.fact) {
    const f = node.fact;
    const hasSource = f.sourceDoc !== null && f.spanStart !== null && f.spanEnd !== null;
    const isActive =
      hasSource &&
      activeSource?.path === f.sourceDoc &&
      activeSource?.start === f.spanStart;
    return (
      <div className="mt-2">
        <div className="flex items-start gap-2">
          <span className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full bg-proof" />
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] leading-snug text-fg">
              {goal} <span className="tabular-nums text-dim">[{conf}]</span>
              {(node.interval.from || node.interval.to) && (
                <span className="ml-1.5 text-[10px] tabular-nums text-dim">
                  {node.interval.from ?? "…"}→{node.interval.to ?? ""}
                </span>
              )}
            </div>
            {f.relation !== "type" && <About name={f.object} className="mt-0.5" />}
            <Evidence
              path={f.sourceDoc}
              quote={f.evidenceQuote}
              start={f.spanStart}
              end={f.spanEnd}
              extractor={f.extractor}
              active={isActive}
              onOpenSource={onOpenSource}
            />
            {onImagine && (
              <button
                onClick={() => onImagine({ subject: f.subject, relation: f.relation, object: f.object })}
                className="mt-1 text-[10.5px] text-dim underline-offset-2 transition-colors hover:text-fg hover:underline"
              >
                what if this weren’t true?
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={depth === 0 ? "" : "mt-2"}>
      <div className="text-[12.5px] leading-snug text-fg">
        {node.computed ?? goal}{" "}
        {!node.computed && <span className="tabular-nums text-dim">[{conf}]</span>}
        {(node.interval.from || node.interval.to) && (
          <span className="ml-1.5 text-[10px] tabular-nums text-dim">
            {node.interval.from ?? "…"}→{node.interval.to ?? ""}
          </span>
        )}
      </div>
      {node.rule && <div className="mt-0.5 flex items-center gap-1.5">
        <span className="rounded-full border border-select/40 bg-select/10 px-2 py-px text-[10px] text-select">
          {node.rule.name}
        </span>
        <span className="text-[10px] tabular-nums text-dim">
          rule conf {node.rule.confidence.toFixed(2)}
        </span>
      </div>}
      <div className="ml-[2px] mt-1 border-l border-line pl-3">
        {(node.children ?? []).map((child, i) => (
          <ProofTree
            key={i}
            node={child}
            depth={depth + 1}
            onOpenSource={onOpenSource}
            activeSource={activeSource}
            onImagine={onImagine}
          />
        ))}
      </div>
    </div>
  );
}
