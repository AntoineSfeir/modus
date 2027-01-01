import { useEffect, useMemo, useRef } from "react";
import ForceGraph2D, { type ForceGraphMethods } from "react-force-graph-2d";
import type { Collection, GraphLink, GraphPayload } from "../types";
import type { ProofHighlight } from "../proof";
import { layers } from "../layers";
import { themeColors } from "../theme";

interface Props {
  graph: GraphPayload;
  highlight: ProofHighlight | null;
  width: number;
  height: number;
  /** Current theme id — canvas colors are re-read when it changes. */
  theme: string;
  /** Things to show in red: what would fall in a what-if. */
  fallen: Set<string>;
  /** Things modus has proved itself, which get a green ring. */
  proofs?: Collection["proofs"];
  /** "layers" puts each thing after what it rests on. */
  layout?: "layers";
  /** Click an entity to inspect its facts. */
  onNodeClick?: (id: string) => void;
  /** Click a fact's edge to jump to its evidence. */
  onLinkClick?: (link: GraphLink) => void;
}

/** hex → rgba string for canvas fills that need transparency. */
function alpha(hex: string, a: number): string {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** More things than this don't fit on screen legibly. */
const BIG = 60;

interface FGNode {
  id: string;
  degree: number;
  also: string[];
  statement: string | null;
  x?: number;
  y?: number;
  fx?: number;
  fy?: number;
}

interface FGLink {
  source: string | FGNode;
  target: string | FGNode;
  relation: string;
  factId: number;
  confidence: number;
}

function endpointId(end: string | FGNode): string {
  return typeof end === "string" ? end : end.id;
}

function endpoint(end: string | FGNode): FGNode | null {
  return typeof end === "string" ? null : end;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** The library shows this as HTML, and some of it comes from web pages. */
function tooltip(n: FGNode): string {
  const name = [n.id, ...n.also].map(escapeHtml).join(" · ");
  return `<div style="max-width:320px">${name}${n.statement ? `<br/><i>${escapeHtml(n.statement)}</i>` : ` — ${n.degree} fact${n.degree === 1 ? "" : "s"}`}</div>`;
}

/**
 * Force-directed knowledge-graph explorer.
 * With a proof selected: its edges run animated particles, its nodes glow,
 * relation names appear on the proof edges, and everything else recedes.
 */
export default function GraphView({
  graph,
  highlight,
  width,
  height,
  theme,
  fallen,
  proofs,
  layout,
  onNodeClick,
  onLinkClick,
}: Props) {
  const fgRef = useRef<ForceGraphMethods<FGNode, FGLink> | undefined>(undefined);

  // The canvas can't use CSS variables; read the theme's live values once per switch.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const c = useMemo(() => themeColors(), [theme]);

  // react-force-graph mutates its data; hand it a copy keyed to the payload.
  // Things already on screen keep their places when facts come and go.
  const placed = useRef<FGNode[]>([]);
  const data = useMemo(() => {
    const at = new Map(placed.current.map((n) => [n.id, n]));
    // What kind of thing something is, and plain yeses, would tie everything to one dot.
    const links = graph.links.filter((l) => l.relation !== "type" && l.target !== "yes");
    const linked = new Set(links.flatMap((l) => [l.source, l.target]));
    const nodes: FGNode[] = graph.nodes
      .filter((n) => linked.has(n.id))
      // Names people know get their labels first.
      .sort((a, b) => b.also.length - a.also.length)
      .map((n) => ({ ...n, x: at.get(n.id)?.x, y: at.get(n.id)?.y }));
    placed.current = nodes;
    return { nodes, links: links.map((l) => ({ ...l })) as FGLink[] };
  }, [graph]);

  // Show everything; in a big graph, show the proof instead.
  const lit = highlight?.entities;
  const proofOnly = !layout && data.nodes.length > BIG && lit !== undefined && lit.size > 0;
  const fit = (ms: number) =>
    proofOnly ? fgRef.current?.zoomToFit(ms, 120, (n) => lit.has(String(n.id))) : fgRef.current?.zoomToFit(ms, 70);

  // In layers, every place is worked out, to fill the space there is.
  useEffect(() => {
    if (!layout || width === 0 || height === 0) return;
    const ends = data.links.map((l) => ({ source: endpointId(l.source), target: endpointId(l.target) }));
    const places = layers(data.nodes.map((n) => n.id), ends, width, height);
    for (const n of data.nodes) {
      const at = places.get(n.id)!;
      n.fx = n.x = at.x;
      n.fy = n.y = at.y;
    }
    fgRef.current?.d3ReheatSimulation();
  }, [data, layout, width, height]);

  // Names already drawn this frame, so that others don't land on top of them.
  const drawn = useRef<[left: number, top: number, right: number, bottom: number][]>([]);

  // Once early, so there's something to see, and once when it has settled.
  const settled = useRef(false);
  useEffect(() => {
    settled.current = false;
    // Without a limit, groups with no link between them push each other off screen.
    fgRef.current?.d3Force("charge")?.distanceMax?.(120);
    const t = setTimeout(() => fit(400), 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // Again when a side pane opens or closes, or a different proof is picked.
  useEffect(() => {
    const t = setTimeout(() => fit(300), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height, proofOnly ? highlight : null]);

  const collapsing = fallen.size > 0;
  const active = !collapsing && highlight !== null && highlight.factIds.size > 0;
  const litFact = (l: FGLink) => active && highlight.factIds.has(l.factId);
  const downFact = (l: FGLink) => collapsing && fallen.has(endpointId(l.source));
  const litNode = (id: string) => active && highlight.entities.has(id);

  return (
    <ForceGraph2D<FGNode, FGLink>
      ref={fgRef}
      width={width}
      height={height}
      graphData={data}
      backgroundColor="rgba(0,0,0,0)"
      enableNodeDrag={true}
      onRenderFramePre={() => {
        drawn.current = [];
      }}
      cooldownTime={3000}
      onEngineStop={() => {
        // Only the first time: later stops follow the user's own dragging.
        if (settled.current) return;
        settled.current = true;
        fit(400);
      }}
      onNodeClick={(n) => onNodeClick?.(n.id)}
      onLinkClick={(l) => {
        const full = graph.links.find((gl) => gl.factId === l.factId);
        if (full) onLinkClick?.(full);
      }}
      linkCurvature={0.12}
      linkColor={(l) => (litFact(l) ? c.proof : downFact(l) ? alpha(c.danger, 0.35) : c.line)}
      linkWidth={(l) => (litFact(l) ? 2 : 1)}
      linkLineDash={(l) => (active && !litFact(l) ? [2, 3] : null)}
      linkDirectionalArrowLength={(l) => (litFact(l) ? 5 : 3.5)}
      linkDirectionalArrowRelPos={0.92}
      linkDirectionalParticles={(l) => (litFact(l) ? 2 : 0)}
      linkDirectionalParticleWidth={2.6}
      linkDirectionalParticleSpeed={0.0065}
      linkDirectionalParticleColor={() => c.proof}
      linkLabel={(l) =>
        escapeHtml(`${endpointId(l.source)} — ${l.relation.replaceAll("_", " ")} → ${endpointId(l.target)}`)
      }
      linkCanvasObjectMode={() => "after"}
      linkCanvasObject={(link, ctx, globalScale) => {
        // Relation names ride the proof edges.
        if (!litFact(link)) return;
        const a = endpoint(link.source);
        const b = endpoint(link.target);
        if (!a || !b) return;
        const mx = ((a.x ?? 0) + (b.x ?? 0)) / 2;
        const my = ((a.y ?? 0) + (b.y ?? 0)) / 2;
        const fontSize = 9.5 / globalScale;
        ctx.font = `500 ${fontSize}px ui-monospace, monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const label = link.relation;
        const w = ctx.measureText(label).width;
        ctx.fillStyle = alpha(c.bg, 0.85);
        ctx.fillRect(mx - w / 2 - 3 / globalScale, my - fontSize * 0.75, w + 6 / globalScale, fontSize * 1.5);
        ctx.fillStyle = c.proof;
        ctx.fillText(label, mx, my);
      }}
      nodeLabel={(n) => tooltip(n)}
      nodeCanvasObject={(node, ctx, globalScale) => {
        const lit = litNode(node.id);
        const down = collapsing && fallen.has(node.id);
        const faded = active && !lit;
        const isEvent = node.id.startsWith("show:") || node.id.startsWith("event:");
        const r = Math.min(3.5 + node.degree * 0.9, 8);

        ctx.save();
        if (faded) ctx.globalAlpha = 0.4;

        if (lit) {
          ctx.shadowColor = c.proof;
          ctx.shadowBlur = 14;
        }
        ctx.beginPath();
        if (isEvent) {
          // Events are diamonds: happenings, not things.
          const x = node.x ?? 0;
          const y = node.y ?? 0;
          ctx.moveTo(x, y - r);
          ctx.lineTo(x + r, y);
          ctx.lineTo(x, y + r);
          ctx.lineTo(x - r, y);
          ctx.closePath();
        } else {
          ctx.arc(node.x ?? 0, node.y ?? 0, r, 0, 2 * Math.PI);
        }
        ctx.fillStyle = lit ? c.proof : down ? c.danger : c.dim;
        ctx.fill();
        ctx.shadowBlur = 0;

        // 2px surface ring so overlapping marks stay separable.
        ctx.lineWidth = 2 / globalScale;
        ctx.strokeStyle = c.bg;
        ctx.stroke();
        if (proofs?.[node.id]?.some((p) => p.kind === "theorem")) {
          ctx.beginPath();
          ctx.arc(node.x ?? 0, node.y ?? 0, r + 2 / globalScale, 0, 2 * Math.PI);
          ctx.lineWidth = 1.5 / globalScale;
          ctx.strokeStyle = c.proof;
          ctx.stroke();
        }

        const fontSize = 11 / globalScale;
        ctx.font = `${lit ? 600 : 400} ${fontSize}px "JetBrains Mono Variable", ui-monospace, monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillStyle = lit || down ? c.fg : faded ? c.dim : c.muted;
        const name = node.also[0] ?? node.id;
        const half = ctx.measureText(name).width / 2;
        const top = (node.y ?? 0) + r + 3 / globalScale;
        const box = [(node.x ?? 0) - half, top, (node.x ?? 0) + half, top + fontSize] as const;
        const free = drawn.current.every(([l, t, rt, b]) => box[2] < l || box[0] > rt || box[3] < t || box[1] > b);
        if (lit || free) {
          ctx.fillText(name, node.x ?? 0, top);
          drawn.current.push([...box]);
        }
        ctx.restore();
      }}
      nodePointerAreaPaint={(node, color, ctx) => {
        // Hit target bigger than the mark.
        ctx.beginPath();
        ctx.arc(node.x ?? 0, node.y ?? 0, 12, 0, 2 * Math.PI);
        ctx.fillStyle = color;
        ctx.fill();
      }}
    />
  );
}
