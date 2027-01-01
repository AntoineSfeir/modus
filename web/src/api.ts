import type {
  Answer,
  Change,
  Collection,
  GraphPayload,
  Impact,
  LearnLine,
  LineageEvent,
  MissingPremises,
  Needs,
  Rule,
  SourceInfo,
  SweepReport,
} from "./types";

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return (await res.json()) as T;
}

export function fetchGraph(): Promise<GraphPayload> {
  return get<GraphPayload>("/api/graph");
}

export function fetchRules(): Promise<{ rules: Rule[] }> {
  return get<{ rules: Rule[] }>("/api/rules");
}

export function fetchAbout(): Promise<{ about: Collection | null }> {
  return get("/api/about");
}

export interface Vocab {
  entities: string[];
  relations: string[];
  /** Relations that could be looked up, though nothing is stored about them yet. */
  lookups: string[];
  docs: string[];
}

export function fetchVocab(): Promise<Vocab> {
  return get<Vocab>("/api/vocab");
}

export function fetchLineage(): Promise<{ rules: Rule[]; events: LineageEvent[] }> {
  return get<{ rules: Rule[]; events: LineageEvent[] }>("/api/lineage");
}

export function fetchDoc(path: string): Promise<{ path: string; text: string }> {
  return get<{ path: string; text: string }>(
    `/api/doc?path=${encodeURIComponent(path)}`,
  );
}

export function fetchCheck(): Promise<SweepReport> {
  return get<SweepReport>("/api/check");
}

async function post<T>(url: string, data: unknown, signal?: AbortSignal): Promise<T> {
  const res = await send(url, data, signal);
  return (await res.json()) as T;
}

async function send(url: string, data: unknown, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
    signal,
  });
  if (!res.ok) {
    const { error } = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(error ?? `${url}: ${res.status}`);
  }
  return res;
}

export function ask(
  goal: string,
  at?: string | null,
): Promise<{ answers: Answer[]; missing: MissingPremises[]; truncated: boolean }> {
  return post("/api/ask", { goal, at: at ?? null });
}

/** What a question would need looked up. Nothing is sent online. */
export function fetchNeeds(goal: string): Promise<Needs> {
  return post("/api/needs", { goal });
}

/** Look up what's missing, reporting each step as it happens. */
export async function learn(
  goal: string,
  web: boolean,
  pins: Record<string, string>,
  signal: AbortSignal,
  onLine: (line: LearnLine) => void,
): Promise<void> {
  const res = await send("/api/learn", { goal, web, pins }, signal);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const lines = (rest + value).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) if (line) onLine(JSON.parse(line) as LearnLine);
  }
}

export function fetchWhatIf(change: Change): Promise<Impact> {
  return post("/api/what-if", change);
}

export function fetchSources(): Promise<{ sources: SourceInfo[] }> {
  return get("/api/sources");
}

export function retract(source: string): Promise<{ facts: number }> {
  return post("/api/retract", { source });
}

export function restore(source: string): Promise<unknown> {
  return post("/api/restore", { source });
}
