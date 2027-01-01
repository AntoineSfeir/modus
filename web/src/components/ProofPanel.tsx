import { useState } from "react";
import type { CheckedProof } from "../types";

const KIND = {
  axiom: "Euclid’s axiom",
  unstated: "Euclid never states this",
  theorem: "",
};

/** What modus worked out for itself about one theorem, down to each reason. */
export default function ProofPanel({ proofs, cites, onNavigate }: { proofs: CheckedProof[]; cites: string[]; onNavigate: (entity: string) => void }) {
  return (
    <div className="border-b border-hair">
      {proofs.map((p) => (
        <One key={p.name} proof={p} cites={cites} onNavigate={onNavigate} />
      ))}
    </div>
  );
}

function One({ proof, cites, onNavigate }: { proof: CheckedProof; cites: string[]; onNavigate: (entity: string) => void }) {
  const [open, setOpen] = useState(proof.reasons.length > 0 && proof.reasons.length <= 12);
  const gap = proof.kind !== "theorem";
  return (
    <section aria-label={`Proof of ${proof.name}`} className="px-4 py-3">
      <div className={`font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] ${gap ? "text-danger" : "text-proof"}`}>
        {gap ? "gap in Euclid’s proof" : "✓ proved by modus"}
      </div>
      <p className="mt-1.5 font-sans text-[12px] leading-snug text-fg">{proof.says}</p>
      <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-muted">
        <span className="text-dim">if</span> {proof.given.join(", ")}
        <br />
        <span className="text-dim">then</span> {proof.show.join(", ")}
      </p>
      {proof.note && <p className="mt-2 font-sans text-[11.5px] leading-snug text-muted">{proof.note}</p>}
      {!gap && (
        <>
          <div className="mt-2.5 font-sans text-[11px] text-dim">what it needs</div>
          <ul className="mt-0.5 space-y-1">
            {proof.uses.map((u) => (
              <li key={u.name} className="font-sans text-[11.5px] leading-snug text-muted">
                {u.entity ? (
                  <button onClick={() => onNavigate(u.entity!)} className="font-medium text-fg underline-offset-2 hover:underline">{u.entity}</button>
                ) : (
                  <span className="font-medium text-fg">{u.name}</span>
                )}
                {KIND[u.kind] && <span className={u.kind === "unstated" ? "text-danger" : "text-dim"}> · {u.entity ? "Euclid’s proof has a gap" : KIND[u.kind]}</span>}
                {u.says && !u.entity && <span className="block text-[11px] text-dim">{u.says}</span>}
              </li>
            ))}
          </ul>
          <p className="mt-2 font-sans text-[11px] text-dim">
            Euclid cites {cites.length > 0 ? cites.join(", ") : "nothing here"}.
          </p>
          <button
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            className="mt-2 font-mono text-[11px] text-proof underline-offset-2 hover:underline"
          >
            {open ? "hide" : "show"} all {proof.reasons.length} steps
          </button>
          {open && (
            <ol className="mt-1.5 space-y-1">
              {proof.reasons.map((r, i) => (
                <li key={i} className="flex gap-2 font-mono text-[11px] leading-snug">
                  <span className="w-6 shrink-0 text-right tabular-nums text-dim">{i + 1}</span>
                  <span>
                    <span className="text-fg">{r.says}</span>
                    <span className="block text-[10px] text-dim">
                      {r.because}
                      {r.from.length > 0 && ` · from ${r.from.map((f) => f + 1).join(", ")}`}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </section>
  );
}
