"use client";

import { useEffect, useId, useRef, useState } from "react";
import * as d3 from "d3";
import type { RiskLevel, SimulatorAccount, SimulatorHistoryItem } from "@/lib/api";
import { formatAmount } from "@/lib/utils";

interface LiveGraphProps {
  accounts: SimulatorAccount[];
  txns: SimulatorHistoryItem[];
  height?: number;
}

interface NodeDatum {
  id: string;
  label: string;
  risk: number;
  color: string;
  x?: number;
  y?: number;
}

interface LinkDatum {
  key: string;
  source: string | NodeDatum;
  target: string | NodeDatum;
  transaction: SimulatorHistoryItem;
}

interface GraphState {
  nodes: NodeDatum[];
  links: LinkDatum[];
  nodeMap: Map<string, NodeDatum>;
  linkMap: Map<string, LinkDatum>;
  nodeSel: d3.Selection<SVGGElement, NodeDatum, SVGGElement, unknown> | null;
  edgeSel: d3.Selection<SVGLineElement, LinkDatum, SVGGElement, unknown> | null;
  container: d3.Selection<SVGGElement, unknown, null, undefined>;
  sim: d3.Simulation<NodeDatum, LinkDatum>;
  W: number;
  H: number;
}

function riskColor(risk: number) {
  return risk >= 75
    ? "var(--accent-red)"
    : risk >= 50
      ? "var(--accent-amber)"
      : "var(--graph-neutral)";
}

const transferColors: Record<RiskLevel, string> = {
  low: "var(--graph-neutral)",
  medium: "var(--accent-amber)",
  high: "var(--accent-red)",
  critical: "color-mix(in srgb, var(--accent-red) 78%, var(--text-primary))",
};

export function LiveGraph({ accounts, txns, height = 320 }: LiveGraphProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const stateRef = useRef<GraphState | null>(null);
  const [counts, setCounts] = useState({ nodes: 0, edges: 0 });
  const markerId = useId();

  // Seed node lookup for labels / colors
  const accountMap = useRef(new Map<string, SimulatorAccount>());
  useEffect(() => {
    const map = new Map<string, SimulatorAccount>();
    for (const a of accounts) map.set(a.account_id, a);
    accountMap.current = map;
  }, [accounts]);

  // Initialize canvas + force simulation once
  useEffect(() => {
    if (!svgRef.current) return;
    const svg = d3.select(svgRef.current);
    svg.selectAll("*").remove();

    const rect = svgRef.current.getBoundingClientRect();
    const W = Math.max(rect.width, 200) || 600;
    const H = rect.height || height;

    const defs = svg.append("defs");
    for (const [level, color] of Object.entries(transferColors)) {
      defs
        .append("marker")
        .attr("id", `${markerId}-arrow-${level}`)
        .attr("viewBox", "0 -5 10 10")
        .attr("refX", 16)
        .attr("refY", 0)
        .attr("markerWidth", 4)
        .attr("markerHeight", 4)
        .attr("orient", "auto")
        .append("path")
        .attr("d", "M0,-5L10,0L0,5")
        .attr("fill", color);
    }

    const filter = defs
      .append("filter")
      .attr("id", "sim-glow")
      .attr("x", "-50%")
      .attr("y", "-50%")
      .attr("width", "200%")
      .attr("height", "200%");
    filter.append("feGaussianBlur").attr("stdDeviation", 4).attr("result", "blur");
    filter
      .append("feComposite")
      .attr("in", "SourceGraphic")
      .attr("in2", "blur")
      .attr("operator", "over");

    const container = svg.append("g").attr("class", "container");
    container.append("g").attr("class", "edge-layer");
    container.append("g").attr("class", "node-layer");

    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.4, 3])
      .on("zoom", (e) => container.attr("transform", e.transform));
    svg.call(zoom);

    const nodes: NodeDatum[] = [];
    const links: LinkDatum[] = [];

    const sim = d3
      .forceSimulation<NodeDatum>(nodes)
      .alphaDecay(0.03)
      .velocityDecay(0.4)
      .alphaMin(0.001)
      .force(
        "link",
        d3
          .forceLink<NodeDatum, LinkDatum>(links)
          .id((d) => d.id)
          .distance(120)
          .strength(0.55),
      )
      .force("charge", d3.forceManyBody().strength(-260))
      .force("center", d3.forceCenter(W / 2, H / 2))
      .force("collision", d3.forceCollide(32));

    stateRef.current = {
      nodes,
      links,
      nodeMap: new Map(),
      linkMap: new Map(),
      nodeSel: null,
      edgeSel: null,
      container,
      sim,
      W,
      H,
    };

    sim.on("tick", () => {
      const s = stateRef.current;
      if (!s) return;
      if (s.edgeSel) {
        s.edgeSel
          .attr("x1", (d) => (d.source as NodeDatum).x ?? 0)
          .attr("y1", (d) => (d.source as NodeDatum).y ?? 0)
          .attr("x2", (d) => (d.target as NodeDatum).x ?? 0)
          .attr("y2", (d) => (d.target as NodeDatum).y ?? 0);
      }
      if (s.nodeSel) {
        s.nodeSel.attr("transform", (d) => `translate(${d.x ?? 0},${d.y ?? 0})`);
      }
    });

    return () => {
      sim.stop();
      stateRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const renderGraph = (s: GraphState) => {
    const sim = s.sim;

    // Edges keyed by "sender->receiver"
    let edgeSel = s.container
      .select<SVGGElement>(".edge-layer")
      .selectAll<SVGLineElement, LinkDatum>("line")
      .data(s.links, (d) => d.key);

    const edgeEnter = edgeSel.enter().append("line").attr("stroke-linecap", "round");
    edgeEnter.append("title");
    edgeSel = edgeEnter.merge(edgeSel);

    edgeSel.select("title").text(({ transaction: t }) =>
      `${t.sender} → ${t.receiver} · ${formatAmount(t.amount)} · ${t.risk_level} risk · ${t.status.replace(/_/g, " ")}`,
    );
    edgeSel
      .attr("marker-end", ({ transaction }) => `url(#${markerId}-arrow-${transaction.risk_level})`)
      .attr("stroke-dasharray", ({ transaction }) => transaction.status !== "success" ? "7,5" : null)
      .attr("stroke", ({ transaction }) => transferColors[transaction.risk_level])
      .attr("stroke-width", ({ transaction }) =>
        ({ low: 1.3, medium: 2.1, high: 2.8, critical: 3.5 })[transaction.risk_level],
      )
      .attr("stroke-opacity", ({ transaction }) => transaction.risk_level === "low" ? 0.65 : 1)
      .attr("x1", (d) => (d.source as NodeDatum).x ?? 0)
      .attr("y1", (d) => (d.source as NodeDatum).y ?? 0)
      .attr("x2", (d) => (d.target as NodeDatum).x ?? 0)
      .attr("y2", (d) => (d.target as NodeDatum).y ?? 0);
    edgeSel.exit().remove();
    s.edgeSel = edgeSel;

    // Nodes keyed by id
    let nodeSel = s.container
      .select<SVGGElement>(".node-layer")
      .selectAll<SVGGElement, NodeDatum>(".node")
      .data(s.nodes, (d) => d.id);

    const nodeEnter = nodeSel
      .enter()
      .append("g")
      .attr("class", "node")
      .style("cursor", "pointer");

    nodeEnter
      .append("circle")
      .attr("r", 7)
      .attr("fill", (d) => d.color)
      .attr("fill-opacity", 0.85)
      .attr("stroke", "color-mix(in srgb, var(--text-muted) 22%, transparent)")
      .attr("stroke-width", 1.2)
      .attr("filter", (d) => (d.risk >= 50 ? "url(#sim-glow)" : ""))
      .transition()
      .duration(400)
      .delay((_, i) => i * 40)
      .attr("r", (d) => (d.risk >= 75 ? 15 : d.risk >= 50 ? 12 : 9));

    nodeEnter
      .append("text")
      .text((d) => d.label)
      .attr("dy", 22)
      .attr("text-anchor", "middle")
      .style("fill", "var(--text-secondary)")
      .style("font-size", "9px");

    nodeSel = nodeEnter.merge(nodeSel);
    nodeSel.select("circle").attr("fill", (d) => d.color);
    nodeSel.attr("transform", (d) => `translate(${d.x ?? 0},${d.y ?? 0})`);
    s.nodeSel = nodeSel;

    sim.nodes(s.nodes);
    (sim.force("link") as d3.ForceLink<NodeDatum, LinkDatum>).links(s.links);
  };

  useEffect(() => {
    const s = stateRef.current;
    if (!s) return;

    const latestByPair = new Map<string, SimulatorHistoryItem>();
    for (const tx of txns) {
      const key = `${tx.sender}->${tx.receiver}`;
      if (!latestByPair.has(key)) latestByPair.set(key, tx);
    }

    let changed = false;
    let added = false;
    for (const [key, tx] of latestByPair) {
      const existing = s.linkMap.get(key);
      if (existing?.transaction === tx || (existing && existing.transaction.timestamp > tx.timestamp)) continue;

      for (const [id, risk] of [[tx.sender, tx.sender_risk], [tx.receiver, tx.receiver_risk]] as const) {
        const node = s.nodeMap.get(id);
        if (node) {
          if (risk > node.risk) {
            node.risk = risk;
            node.color = riskColor(risk);
          }
        } else {
          const seed = accountMap.current.get(id);
          const newNode = {
            id,
            label: seed?.name ?? id,
            risk,
            color: risk >= 50 ? riskColor(risk) : seed?.avatar_color ?? riskColor(risk),
            x: s.W / 2 + (Math.random() - 0.5) * 160,
            y: s.H / 2 + (Math.random() - 0.5) * 160,
          };
          s.nodeMap.set(id, newNode);
          s.nodes.push(newNode);
        }
      }

      if (existing) {
        existing.transaction = tx;
      } else {
        const link = { key, source: tx.sender, target: tx.receiver, transaction: tx };
        s.linkMap.set(key, link);
        s.links.push(link);
        added = true;
      }
      changed = true;
    }

    if (changed) renderGraph(s);
    if (added) {
      s.sim.alpha(0.5).restart();
      setCounts({ nodes: s.nodes.length, edges: s.links.length });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txns]);

  return (
    <div className="relative w-full" style={{ height, overflow: "hidden" }}>
      <svg
        ref={svgRef}
        width="100%"
        height="100%"
        style={{ display: "block", width: "100%", height: "100%" }}
      />
      <div
        style={{
          position: "absolute",
          bottom: 8,
          left: 10,
          display: "flex",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
          right: 10,
          fontSize: 9,
          color: "var(--text-muted)",
          fontFamily: "JetBrains Mono, monospace",
        }}
      >
        <span>{counts.nodes} accounts · {counts.edges} routes</span>
        {Object.entries(transferColors).map(([level, color]) => (
          <span key={level} className="flex items-center gap-1 capitalize">
            <span aria-hidden="true" style={{ width: 12, borderTop: `2px solid ${color}` }} />
            {level}
          </span>
        ))}
        <span>Dashed = unsettled</span>
      </div>
    </div>
  );
}
