import { useEffect, useRef, useState } from "react";
import { fetchNeeds, learn } from "../api";
import type { LearnLine, LookupStep, Needs, Sent } from "../types";
import { sourceName } from "./Evidence";

interface Props {
  goal: string;
  /** Facts were stored; `proved` when the question now has an answer. */
  onLearned: (proved: boolean) => void;
}

const pretty = (s: string) => s.replaceAll("_", " ");
const question = (n: { subject: string; relation: string }) => `${n.subject} — ${pretty(n.relation)}?`;

/**
 * Offers to look up what a proof is missing. Nothing leaves this computer
 * until a button is pressed, and the first names to be sent are shown first.
 */
export default function LookupPanel({ goal, onLearned }: Props) {
  const [needs, setNeeds] = useState<Needs | null>(null);
  const [steps, setSteps] = useState<LookupStep[]>([]);
  const [looking, setLooking] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [web, setWeb] = useState(false);
  const [pins, setPins] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);

  useEffect(() => {
    let gone = false;
    fetchNeeds(goal)
      .then((n) => !gone && setNeeds(n))
      .catch((e: unknown) => !gone && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      gone = true;
      stop.current?.abort(); // leaving also stops the spending
    };
  }, [goal]);

  async function run(useWeb: boolean, chosen: Record<string, string>) {
    const mine = new AbortController();
    stop.current = mine;
    setRunning(true);
    setWeb(useWeb);
    setPins(chosen);
    setSteps([]);
    setOutcome(null);
    setSent(null);
    setError(null);
    let found = false;
    let ended = false;
    let choosing = false;
    let proved = false;
    const onLine = (line: LearnLine) => {
      if (mine.signal.aborted) return;
      if (line.type === "looking") setLooking(question(line.need));
      else if (line.type === "step") {
        setLooking(null);
        setSteps((s) => [...s, line]);
        found ||= line.result.kind === "found";
        choosing ||= line.result.kind === "ambiguous";
      } else {
        ended = true;
        setSent(line.sent);
        if (line.type === "error") setError(line.error);
        else {
          proved = line.proved;
          if (!proved && !choosing) {
            setOutcome(line.unfinished ? "that’s the limit for one go; look again to go further" : line.steps === 0 ? "nothing there would help" : "still no proof");
          }
        }
      }
    };
    try {
      await learn(goal, useWeb, chosen, mine.signal, onLine);
      if (!ended && !mine.signal.aborted) setError("the connection was lost before it finished");
    } catch (e) {
      if (!mine.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    }
    setLooking(null);
    setRunning(false);
    if (mine.signal.aborted) setOutcome("stopped");
    if (found) onLearned(proved);
  }

  if (!needs) return error ? <div className="mt-3 text-[11px] text-danger">{error}</div> : null;
  if (needs.web.length === 0 && needs.wikidata.length === 0) return null;

  const button = "rounded-lg border px-3 py-1.5 text-[11.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40";
  const first = [...new Set([...needs.wikidata, ...needs.web].map(question))];

  return (
    <div className="mt-3 rounded-xl border border-proof/30 bg-proof/5 p-3 text-left" aria-live="polite">
      <div className="mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-proof">look it up online</div>
      {!running && steps.length === 0 && (
        <div className="text-[11.5px] text-muted">
          it would start by asking:
          <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-fg">
            {first.slice(0, 4).map((q) => (
              <li key={q}>{q}</li>
            ))}
            {first.length > 4 && <li className="text-dim">and {first.length - 4} more</li>}
          </ul>
        </div>
      )}

      <ul className="space-y-2">
        {steps.map((s, i) => (
          <li key={i} className="text-[11.5px] leading-snug">
            <span className="font-mono text-muted">{question(s.need)}</span>
            {s.result.kind === "found" && (
              <div className="text-fg">
                <span className="text-proof">✓</span> {s.result.facts.map((f) => f.object).join(", ")}
                <span className="text-dim"> · {sourceName(s.result.facts[0]!.source)}</span>
                {s.result.facts[0]!.extractor !== "wikidata" && s.result.entity && (
                  <div className="text-[10.5px] text-dim">the page is about: {s.result.entity}</div>
                )}
              </div>
            )}
            {s.result.kind === "nothing" && <div className="text-dim">– {s.result.why}</div>}
            {s.result.kind === "ambiguous" && (
              <div className="mt-1">
                <div className="text-focus">which “{s.need.subject}” do you mean?</div>
                <div className="mt-1 max-h-52 space-y-1 overflow-y-auto">
                  {s.result.choices.map((c) => (
                    <button
                      key={c.id}
                      disabled={running}
                      onClick={() => void run(web, { ...pins, [s.need.subject]: c.id })}
                      className="block w-full rounded-lg border border-line bg-bg px-2.5 py-1.5 text-left transition-colors hover:border-focus disabled:opacity-50"
                    >
                      <span className="text-fg">{c.description}</span>
                      <span className="block text-[10px] text-dim">{c.id.startsWith("http") ? sourceName(c.id) : `wikidata · ${c.id}`}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {looking && <div className="mt-2 animate-pulse font-mono text-[11px] text-muted">looking up {looking}</div>}
      {outcome && <div className="mt-2 text-[11.5px] text-muted">{outcome}</div>}
      {error && <div className="mt-2 text-[11.5px] text-danger">{error}</div>}
      {sent && sent.rejected.length > 0 && (
        <div className="mt-2 text-[10.5px] text-dim">thrown out: {sent.rejected.join("; ")}</div>
      )}
      {sent && sent.usage.pages > 0 && (
        <div className="mt-2 text-[10.5px] text-dim">
          Claude read {sent.usage.pages} page{sent.usage.pages === 1 ? "" : "s"}
        </div>
      )}

      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {running ? (
          <button onClick={() => stop.current?.abort()} className={`${button} border-line text-muted hover:text-fg`}>
            stop
          </button>
        ) : (
          <>
            {needs.wikidata.length > 0 && (
              <button onClick={() => void run(false, pins)} className={`${button} border-proof/50 bg-proof/10 text-proof hover:bg-proof/20`}>
                Wikidata · free
              </button>
            )}
            <button
              onClick={() => void run(true, pins)}
              disabled={!needs.canRead}
              className={`${button} border-select/50 bg-select/10 text-select hover:bg-select/20`}
            >
              {needs.wikidata.length > 0 ? "also read web pages" : "read web pages"} · about 1¢ each
            </button>
          </>
        )}
      </div>
      {!running && (
        <div className="mt-2 text-[10.5px] leading-snug text-dim">
          {needs.canRead && needs.wikidata.length === 0
            ? "sends these names to Wikipedia, and the questions and pages to Claude, 6 pages at most. Any names found on the way may also go to Wikidata."
            : needs.canRead
            ? "sends these names, and any found on the way, to Wikidata. Reading web pages also sends them to Wikipedia, and the questions and pages to Claude, 6 pages at most."
            : "sends these names, and any found on the way, to Wikidata. To read web pages too, put ANTHROPIC_API_KEY in .env and restart the server."}
        </div>
      )}
    </div>
  );
}
