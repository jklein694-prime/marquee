"use client";

// Live activity for the star chart: which titles are warm (heat fades over a few
// seconds) and which one is in the spotlight. StarChart reads both and paints.
// Consumers: PredictPanel (Screen Test — drip-paced considers) and GraphView
// (live chat activity — realtime bursts).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GraphNode, GraphLink } from "@/lib/vault";

// mirror of lib/agent.ts norm() — that module is server-only (pulls the agent SDK)
export const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// force-graph replaces link endpoint strings with node objects after layout
export function endId(end: GraphLink["source"]): string {
  return typeof end === "object" ? (end as unknown as GraphNode).id : end;
}

// "#rrggbb" (8-digit alpha suffix ignored) → [r, g, b]
export const rgb = (c: string): number[] => [
  parseInt(c.slice(1, 3), 16),
  parseInt(c.slice(3, 5), 16),
  parseInt(c.slice(5, 7), 16),
];

export interface Spot {
  id: string;
  label: string;
  thought: string;
}

interface HeatOpts {
  // auto-release the spotlight after this long without a new one, so the
  // live show winds down between turns. ponytail: fixed TTL, tune if it lingers
  spotTtlMs?: number;
  // keep repainting with nothing warm (the stream is active, the sky is dimmed)
  tickWhenIdle?: () => boolean;
}

export function useHeatEngine(
  graph: { nodes: GraphNode[]; links: GraphLink[] },
  { spotTtlMs, tickWhenIdle }: HeatOpts = {}
) {
  const [, setTick] = useState(0);
  const [spot, setSpot] = useState<Spot | null>(null);
  const heatRef = useRef<Map<string, number>>(new Map());
  const spotIdRef = useRef<string | null>(null);
  const spotAtRef = useRef(0);

  const maps = useMemo(
    () => ({
      nodeById: new Map(graph.nodes.map((n) => [n.id, n])),
      byNorm: new Map(graph.nodes.map((n) => [norm(n.id), n.id])),
    }),
    [graph]
  );
  // methods stay identity-stable across renders (safe effect deps) by reading
  // the latest maps through a ref
  const mapsRef = useRef(maps);
  const tickRef = useRef(tickWhenIdle);
  useEffect(() => {
    mapsRef.current = maps;
    tickRef.current = tickWhenIdle;
  });

  const resolve = useCallback((raw: string): { id: string; label: string } | undefined => {
    const { nodeById, byNorm } = mapsRef.current;
    const id = nodeById.has(raw) ? raw : byNorm.get(norm(raw));
    return id ? { id, label: nodeById.get(id)?.label ?? id } : undefined;
  }, []);

  // burst-friendly: every entry warms at once; only entries[0] takes the
  // spotlight, and only when asked
  const activate = useCallback((entries: Spot[], o?: { spotlight?: boolean }) => {
    for (const e of entries) heatRef.current.set(e.id, 1);
    if (o?.spotlight && entries.length) {
      spotIdRef.current = entries[0].id;
      spotAtRef.current = Date.now();
      setSpot(entries[0]);
    }
  }, []);

  const releaseSpot = useCallback(() => {
    spotIdRef.current = null;
    setSpot(null);
  }, []);

  const clear = useCallback(() => {
    heatRef.current.clear();
    releaseSpot();
  }, [releaseSpot]);

  useEffect(() => {
    let wasLive = false;
    const iv = window.setInterval(() => {
      const heat = heatRef.current;
      // ~3.5s half-life at 10Hz
      for (const [id, h] of heat) {
        const nh = h * 0.98;
        if (nh < 0.02) heat.delete(id);
        else heat.set(id, nh);
      }
      if (spotTtlMs && spotIdRef.current && Date.now() - spotAtRef.current > spotTtlMs)
        releaseSpot();
      // the spotlight stays warm through long thinking stretches
      if (spotIdRef.current)
        heat.set(spotIdRef.current, Math.max(heat.get(spotIdRef.current) ?? 0, 0.75));
      // a render repaints the flat chart, which otherwise sits idle; one more
      // after the last live tick puts the resting sky back
      const live = heat.size > 0 || !!spotIdRef.current || !!tickRef.current?.();
      if (live || wasLive) setTick((t) => t + 1);
      wasLive = live;
    }, 100);
    return () => window.clearInterval(iv);
  }, [spotTtlMs, releaseSpot]);

  return { spot, heatRef, resolve, activate, releaseSpot, clear };
}

// bottom-center subtitle: current node + thought; the changing key remounts
// the card so the rise animation replays per thought
export function SpotCard({ spot }: { spot: Spot | null }) {
  if (!spot) return null;
  return (
    <div
      key={spot.id + spot.thought}
      className="pointer-events-none absolute bottom-20 left-0 right-0 z-10 flex justify-center"
    >
      <div className="subtitle-rise max-w-[80%] rounded-2xl border border-border bg-surface-1/90 px-4 py-2 text-center backdrop-blur-sm">
        <div className="text-sm font-medium text-accent">{spot.label}</div>
        <div className="text-xs text-muted">{spot.thought}</div>
      </div>
    </div>
  );
}
