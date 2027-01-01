import { useState } from "react";
import type { CheckedProof, Figure } from "../types";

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
      {proof.figure && <Drawing figure={proof.figure} />}
      {!gap && (
        <div className="mt-2 font-sans text-[11.5px] leading-snug text-muted">
          {proof.drawing.length === 0 ? (
            <p>Nothing needs to be drawn.</p>
          ) : (
            <>
              <p className={proof.drawnBy === "modus" ? "text-proof" : "text-dim"}>
                {proof.drawnBy === "modus" ? "modus came up with this" : "a person chose what to draw here; modus found the reasons"}
              </p>
              <ul className="mt-1 space-y-0.5">
                {proof.drawing.map((d, i) => (
                  <li key={i} style={{ paddingLeft: d.depth * 12 }} className={d.kind === "case" ? "text-fg" : ""}>{d.text}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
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

/** The figure, with what was added to it in green. */
function Drawing({ figure }: { figure: Figure }) {
  const all = Object.values(figure.points);
  const [xs, ys] = [all.map((p) => p[0]), all.map((p) => p[1])];
  const [left, top] = [Math.min(...xs), Math.max(...ys)];
  const scale = Math.min(330 / (Math.max(...xs) - left || 1), 170 / (top - Math.min(...ys) || 1));
  const at = (p: string): [number, number] => [(figure.points[p]![0] - left) * scale + 24, (top - figure.points[p]![1]) * scale + 20];
  const width = (Math.max(...xs) - left) * scale + 48;
  const height = (top - Math.min(...ys)) * scale + 40;
  const middle = [width / 2, height / 2];
  return (
    <figure className="mt-2.5">
      <svg role="img" aria-label={`Figure with points ${Object.keys(figure.points).join(", ")}`} viewBox={`0 0 ${width} ${height}`} style={{ width, maxWidth: "100%" }}>
        {figure.lines.map(({ ends: [a, b], added }) => (
          <line key={a + b} x1={at(a)[0]} y1={at(a)[1]} x2={at(b)[0]} y2={at(b)[1]} strokeWidth={1.5} strokeDasharray={added ? "4 3" : undefined} className={added ? "stroke-proof" : "stroke-muted"} />
        ))}
        {Object.keys(figure.points).map((p) => {
          const [x, y] = at(p);
          const away = Math.hypot(x - middle[0]!, y - middle[1]!) || 1;
          const isNew = figure.added.includes(p);
          return (
            <g key={p} className={isNew ? "fill-proof" : "fill-fg"}>
              <circle cx={x} cy={y} r={2.5} />
              <text x={x + ((x - middle[0]!) / away) * 12} y={y + ((y - middle[1]!) / away) * 12} textAnchor="middle" dominantBaseline="central" className="font-mono text-[11px]">{p}</text>
            </g>
          );
        })}
      </svg>
      {figure.impossible && <figcaption className="font-sans text-[10.5px] text-dim">Not to scale: this case turns out to be impossible, which is the point.</figcaption>}
    </figure>
  );
}
