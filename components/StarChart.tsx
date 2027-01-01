"use client";

// The taste graph, drawn as a star chart. Layout lives in lib/starLayout.ts;
// this file only paints it. 3D is the same chart seen in perspective: every
// frame projects the stars onto the canvas, so both views share all painting.
// Loaded with ssr: false (the canvas library touches window).
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import ForceGraph2D, { type ForceGraphMethods } from "react-force-graph-2d";
import type { GraphNode, GraphLink } from "@/lib/vault";
import { layoutStars, hash, ratingOf, NAME_SIZE, type Region } from "@/lib/starLayout";
import { graphPalette } from "@/lib/theme";
import { endId, rgb } from "./useHeatEngine";

// x/y are what is drawn this frame; hx/hy/hz are where the star lives
type Home = { hx: number; hy: number; hz: number };
type Placed = GraphNode & Home & { x: number; y: number; r: number; s: number; fog: number; near: number };
const REST = { yaw: -0.5, pitch: 0.2 }; // the angle 3D settles at
type Graph = { nodes: GraphNode[]; links: GraphLink[] };

// what the floating controls cover at the top and bottom of the pane
const TOP = 48;
const BOTTOM = 68;

const P = graphPalette();
const SKY = P.background;
const INK = P.label;
const AMBER = P.accent;
function starColor(n: GraphNode): string {
  if (n.kind === "genre") return P.category;
  if (n.kind !== "movie") return INK;
  // 8s burn lower than 9s and 10s, so the favorites carry the chart
  if (n.verdict === "loved") return (ratingOf(n) ?? 0) < 9 ? P.lovedSoft : P.loved;
  return n.verdict === "liked" ? P.liked : n.verdict === "disliked" ? P.disliked : P.meh;
}

// categories and taste notes stay off the full chart; they surface on zoom
const MINOR_FROM = 1.7;
const isMinor = (n: GraphNode) => n.kind === "genre" || n.kind === "taste";

const fade = (hex: string, a: number) => `rgba(${rgb(hex).join(",")},${a})`;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export default function StarChart({
  width,
  height,
  base,
  live,
  selected,
  neighborIds,
  heatRef,
  streaming,
  spotId,
  focusId,
  depth,
  paused,
  fitSignal,
  onSelect,
}: {
  width: number;
  height: number;
  base: Graph; // the wiki's graph: decides the sky
  live: Graph; // base plus titles forming mid-turn
  selected: GraphNode | null;
  neighborIds: Set<string> | null;
  heatRef: MutableRefObject<Map<string, number>>;
  streaming: () => boolean; // Louie is working right now
  spotId?: string; // the page Louie is on
  focusId?: string; // a forming title to hold in the middle, always named
  depth: boolean; // 3D
  paused: boolean; // off screen: no render loop
  fitSignal?: number; // change it to frame the whole chart again
  onSelect: (n: GraphNode | null) => void;
}) {
  const fgRef = useRef<ForceGraphMethods | undefined>(undefined);
  const [hover, setHover] = useState<string | null>(null);
  const tall = height > width * 1.3;
  const sky = useMemo(() => layoutStars(base.nodes, base.links, tall), [base, tall]);
  const regionAt = useMemo(() => new Map(sky.regions.map((r) => [r.id, r])), [sky]);

  // own copies: painting moves them every frame
  const graphData = useMemo(() => {
    const at = new Map<string, { x: number; y: number; z: number; r: number }>(sky.stars);
    const links = live.links.map((l) => ({ ...l, source: endId(l.source), target: endId(l.target) }));
    const nodes = live.nodes.map((n) => {
      let p = at.get(n.id);
      if (!p) {
        // forming title: appears beside whatever it attached to
        const l = n.id !== focusId && links.find((l) => l.source === n.id || l.target === n.id);
        const other = l && (l.source === n.id ? l.target : l.source);
        const by = other ? at.get(other) : undefined;
        const a = hash(n.id) * Math.PI * 2;
        const d = by ? 22 : 50;
        p = { x: (by?.x ?? 0) + Math.cos(a) * d, y: (by?.y ?? 0) + Math.sin(a) * d, z: by?.z ?? 0, r: 2.6 };
        if (n.id === focusId) p = { x: sky.bounds.x, y: sky.bounds.y, z: 0, r: 6 };
        at.set(n.id, p);
      }
      const home = { hx: p.x, hy: p.y, hz: p.z };
      return { ...n, ...home, x: p.x, y: p.y, fx: p.x, fy: p.y, r: p.r, s: 1, fog: 1, near: 0 };
    });
    return { nodes, links };
  }, [sky, live, focusId]);
  const nodeAt = useMemo(
    () => new Map(graphData.nodes.map((n) => [n.id, n as Placed])),
    [graphData]
  );
  // label priority: region names are separate; then rating, then how connected
  const ranked = useMemo(() => {
    const deg = new Map<string, number>();
    for (const l of graphData.links)
      for (const id of [l.source, l.target]) deg.set(id, (deg.get(id) ?? 0) + 1);
    return (graphData.nodes as Placed[])
      .filter((n) => !regionAt.has(n.id))
      .map((n) => {
        const d = deg.get(n.id) ?? 0;
        const rating = n.kind === "movie" ? ratingOf(n) ?? 6 : 0;
        // how far past the full chart you must zoom before this label shows
        const from =
          n.kind === "movie"
            ? rating >= 10 ? 0 : rating >= 9 ? 1.5 : rating >= 8 ? 2.2 : 3
            : n.kind === "genre" ? (d >= 20 ? 1.8 : 3) : n.kind === "ghost" ? 0 : 3;
        return { n, from, rank: rating * 10 + Math.min(d, 9) };
      })
      .sort((a, b) => b.rank - a.rank);
  }, [graphData, regionAt]);

  // half-width of the sky at any angle it can be turned to
  const swing = useMemo(
    () => Math.max(60, ...[...sky.stars.values()].map((s) => Math.hypot(s.x - sky.bounds.x, s.z))),
    [sky]
  );
  const fit = Math.max(
    0.05,
    depth
      ? Math.min(width / (swing * 2), (height - TOP - BOTTOM) / (sky.bounds.h * 1.12))
      : Math.min(width / sky.bounds.w, (height - TOP - BOTTOM) / sky.bounds.h)
  );
  const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ms = () => (still() ? 0 : 600);

  // --- 3D: turn the sky about its center, then apply perspective
  const spin = useRef({ yaw: 0, pitch: 0, to: null as { yaw: number; pitch: number } | null, drift: true });
  const over = useRef(false);
  const touch = useRef(false); // fingers do not hover
  const project = (n: Home, yaw: number, pitch: number) => {
    const dx = n.hx - sky.bounds.x;
    const dy = n.hy - sky.bounds.y;
    const x = dx * Math.cos(yaw) + n.hz * Math.sin(yaw);
    const z = n.hz * Math.cos(yaw) - dx * Math.sin(yaw);
    const near = dy * Math.sin(pitch) + z * Math.cos(pitch);
    const s = (swing * 3) / (swing * 3 - near);
    return {
      x: sky.bounds.x + x * s,
      y: sky.bounds.y + (dy * Math.cos(pitch) - z * Math.sin(pitch)) * s,
      s,
      near,
      fog: clamp(0.66 + (0.5 * near) / swing, 0.25, 1),
    };
  };
  // the angle that brings a star to the front, by the shorter way round
  const facing = (n: Home) => {
    const turn = Math.atan2(sky.bounds.x - n.hx, n.hz) - spin.current.yaw;
    return { yaw: spin.current.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)), pitch: 0.15 };
  };
  const moveSky = () => {
    const v = spin.current;
    if (depth && v.to) {
      const ease = still() ? 1 : 0.08;
      v.yaw += (v.to.yaw - v.yaw) * ease;
      v.pitch += (v.to.pitch - v.pitch) * ease;
      if (Math.abs(v.to.yaw - v.yaw) + Math.abs(v.to.pitch - v.pitch) < 0.002) v.to = null;
    } else if (depth && v.drift && !over.current && !selected && !still()) {
      v.yaw += 0.0007; // barely turning, until you touch it: that is what shows the depth
    }
    const nodes = graphData.nodes as Placed[];
    for (const n of nodes)
      Object.assign(
        n,
        depth ? project(n, v.yaw, v.pitch) : { x: n.hx, y: n.hy, s: 1, fog: 1, near: 0 }
      );
    if (depth) nodes.sort((a, b) => a.near - b.near); // far stars first
  };
  useEffect(() => {
    // start flat, so switching to 3D tilts the chart you were just looking at
    if (depth) spin.current = { yaw: 0, pitch: 0, to: REST, drift: true };
  }, [depth]);
  useEffect(() => {
    const n = spotId ? nodeAt.get(spotId) : undefined;
    if (depth && n && !selected && spotId !== focusId) spin.current.to = facing(n); // follow Louie
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spotId]);

  // one finger or the mouse turns the sky; wheel and pinch still zoom
  const grips = useRef(new Map<number, { x: number; y: number }>());
  const turn = {
    onPointerDown: (e: React.PointerEvent) => {
      touch.current = e.pointerType === "touch";
      if ((e.target as HTMLElement).tagName === "CANVAS")
        grips.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    },
    onPointerMove: (e: React.PointerEvent) => {
      over.current = true;
      const from = grips.current.get(e.pointerId);
      if (!from) return;
      if (e.pointerType === "mouse" && !e.buttons) {
        grips.current.delete(e.pointerId); // released outside the window
        return;
      }
      grips.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!depth || grips.current.size > 1) return;
      const v = spin.current;
      const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
      if (!dx && !dy) return;
      v.to = null;
      v.drift = false;
      v.yaw += dx * 0.006;
      v.pitch = clamp(v.pitch - dy * 0.006, -1.2, 1.2);
    },
    onPointerUp: (e: React.PointerEvent) => grips.current.delete(e.pointerId),
    onPointerCancel: (e: React.PointerEvent) => grips.current.delete(e.pointerId),
    onPointerLeave: (e: React.PointerEvent) => {
      grips.current.delete(e.pointerId);
      over.current = false;
    },
  };
  const showAll = (t: number) => {
    fgRef.current?.centerAt(sky.bounds.x, sky.bounds.y + (BOTTOM - TOP) / 2 / fit, t);
    fgRef.current?.zoom(fit, t);
  };

  // space the detail panel covers: right side on desktop, bottom half on a phone
  const panel = () =>
    !selected
      ? { panelW: 0, panelH: 0 }
      : window.matchMedia("(min-width: 768px)").matches
        ? { panelW: Math.min(344, width * 0.5), panelH: 0 }
        : { panelW: 0, panelH: height * 0.55 };

  // reframe when the pane changes size (not on every refetch: keep your place)
  useEffect(() => {
    showAll(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height, depth]);

  useEffect(() => {
    if (fitSignal) showAll(ms());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitSignal]);
  useEffect(() => {
    const apply = () => {
      if (paused || document.hidden) fgRef.current?.pauseAnimation();
      else fgRef.current?.resumeAnimation();
    };
    apply();
    document.addEventListener("visibilitychange", apply);
    return () => document.removeEventListener("visibilitychange", apply);
  }, [paused]);

  // selecting frames the title and its connections in the space the panel leaves
  useEffect(() => {
    if (!selected || !neighborIds) return;
    const around = [...neighborIds].flatMap((id) => nodeAt.get(id) ?? []);
    const self = nodeAt.get(selected.id);
    if (!self) return;
    const to = facing(self);
    if (depth) spin.current.to = to;
    const pts = around.map((n) => (depth ? project(n, to.yaw, to.pitch) : { x: n.hx, y: n.hy }));
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const { panelW, panelH } = panel();
    const k = clamp(
      Math.min((width - panelW) / (x1 - x0 + 150), (height - panelH) / (y1 - y0 + 90)),
      fit * 0.6,
      fit * 3.2
    );
    fgRef.current?.zoom(k, ms());
    fgRef.current?.centerAt((x0 + x1) / 2 + panelW / 2 / k, (y0 + y1) / 2 + panelH / 2 / k, ms());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const fontRef = useRef("sans-serif");
  useEffect(() => {
    fontRef.current = getComputedStyle(document.body).fontFamily;
  }, []);

  const heat = (id: string) => heatRef.current.get(id) ?? 0;
  const touches = (l: { source: unknown; target: unknown }, id?: string | null) =>
    !!id && (endId(l.source as string) === id || endId(l.target as string) === id);
  // a theme touches 100+ titles: its name lights up, its lines stay quiet
  // and only the page Louie is on shows its lines, or a busy turn is a tangle
  const linkHeat = (l: { source: unknown; target: unknown }) =>
    spotId && spotId !== focusId && !regionAt.has(spotId) && touches(l, spotId) ? heat(spotId) : 0;
  const shown = (n: GraphNode, k: number) =>
    !isMinor(n) || k / fit >= MINOR_FROM || heat(n.id) > 0.05 || !!neighborIds?.has(n.id);
  // stars grow slower than the map, so zooming in opens up space between them
  const radius = (n: Placed, k: number) => n.r * n.s * Math.pow(Math.max(1, k / fit), -0.45);
  const nameSize = (k: number) => clamp(NAME_SIZE * k, 9, 19) / k;

  const nameBox = (r: Region, n: Placed, k: number): [number, number, number, number] => {
    const size = nameSize(k) * n.s;
    const w = (Math.max(...r.lines.map((l) => l.length)) * size * 0.84) / 2;
    const h = (r.lines.length * size * 1.15) / 2;
    return [n.x - w, n.y - h, n.x + w, n.y + h];
  };
  // turned in 3D, one theme can pass behind another: the nearer name wins
  const namesInView = (k: number) => {
    const all = sky.regions.map((r) => {
      const n = nodeAt.get(r.id)!;
      return { r, n, box: nameBox(r, n, k) };
    });
    if (!depth) return all;
    const first = (id: string) => (selected?.id === id ? 2 : neighborIds?.has(id) ? 1 : 0);
    all.sort((a, b) => first(b.r.id) - first(a.r.id) || b.n.near - a.n.near);
    const kept: typeof all = [];
    for (const c of all)
      if (kept.every(({ box: [x0, y0, x1, y1] }) =>
        c.box[0] > x1 || c.box[2] < x0 || c.box[1] > y1 || c.box[3] < y0))
        kept.push(c);
    return kept;
  };

  // theme names and figures, underneath the stars
  const paintSky = (ctx: CanvasRenderingContext2D, k: number) => {
    moveSky();
    const quiet = neighborIds ? 0.25 : 1;
    ctx.save();
    ctx.lineWidth = 0.8 / k;
    ctx.strokeStyle = fade(INK, 0.26 * quiet);
    ctx.beginPath();
    for (const r of sky.regions)
      for (const [a, b] of r.figure) {
        const [p, q] = [nodeAt.get(a)!, nodeAt.get(b)!];
        // stop short of each star, the way printed charts do
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        const [ux, uy] = [(q.x - p.x) / d, (q.y - p.y) / d];
        const shrink = Math.pow(Math.max(1, k / fit), -0.45);
        const [pr, qr] = [p.r * p.s * shrink + 3 / k, q.r * q.s * shrink + 3 / k];
        if (d < pr + qr + 3) continue;
        ctx.moveTo(p.x + ux * pr, p.y + uy * pr);
        ctx.lineTo(q.x - ux * qr, q.y - uy * qr);
      }
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.strokeStyle = SKY;
    ctx.lineJoin = "round";
    for (const { r, n } of namesInView(k)) {
      const size = nameSize(k) * n.s;
      ctx.font = `500 ${size}px ${fontRef.current}`;
      ctx.letterSpacing = `${size * 0.16}px`;
      ctx.lineWidth = size * 0.7;
      const on = selected?.id === r.id || hover === r.id || heat(r.id) > 0.3;
      const lit = neighborIds?.has(r.id);
      ctx.fillStyle = on ? AMBER : fade(INK, (lit ? 0.9 : neighborIds ? 0.2 : 0.62) * n.fog);
      r.lines.forEach((line, i) => {
        const [x, y] = [n.x + size * 0.08, n.y + (i - (r.lines.length - 1) / 2) * size * 1.15];
        ctx.strokeText(line, x, y); // break any figure line passing behind
        ctx.fillText(line, x, y);
      });
    }
    ctx.restore();
  };

  const paintStar = (n: Placed, ctx: CanvasRenderingContext2D, k: number) => {
    if (regionAt.has(n.id)) return;
    const h = heat(n.id);
    const hot = h > 0.05;
    const r = radius(n, k) + h * 3;
    const color = hot ? AMBER : starColor(n);
    const isOn = selected?.id === n.id || hover === n.id;
    if (!shown(n, k)) return;
    let alpha = n.fog;
    if (neighborIds) alpha = neighborIds.has(n.id) || hot ? 1 : 0.13 * n.fog;
    else if (!hot && !isOn && streaming()) alpha = 0.45 * n.fog;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    if (n.kind === "movie") {
      ctx.fillStyle = color;
      ctx.arc(n.x, n.y, r, 0, 2 * Math.PI);
      ctx.fill();
    } else if (n.kind === "genre") {
      // smaller categories (people, platforms, eras…): a diamond
      const s = r * 1.25;
      ctx.moveTo(n.x, n.y - s);
      ctx.lineTo(n.x + s, n.y);
      ctx.lineTo(n.x, n.y + s);
      ctx.lineTo(n.x - s, n.y);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    } else if (n.kind === "taste") {
      ctx.moveTo(n.x - r, n.y);
      ctx.lineTo(n.x + r, n.y);
      ctx.moveTo(n.x, n.y - r);
      ctx.lineTo(n.x, n.y + r);
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(0.7, 1 / k);
      ctx.stroke();
    } else {
      // not seen yet: an open circle (dashed while it is still forming)
      if (n.kind === "ghost") ctx.setLineDash([1.6, 1.2]);
      ctx.arc(n.x, n.y, r, 0, 2 * Math.PI);
      if (n.id === focusId) {
        ctx.fillStyle = SKY; // stands clear of whatever it sits over
        ctx.fill();
      }
      ctx.strokeStyle = hot ? AMBER : INK;
      ctx.lineWidth = Math.max(0.8, 1.1 / k);
      ctx.stroke();
    }
    if (isOn) {
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(n.x, n.y, r + 4 / k + 1, 0, 2 * Math.PI);
      ctx.strokeStyle = AMBER;
      ctx.lineWidth = 1.5 / k;
      ctx.stroke();
    }
    ctx.restore();
  };

  // titles, best-rated first; one that would touch another is left out until
  // you zoom in far enough for it to fit
  const paintLabels = (ctx: CanvasRenderingContext2D, k: number) => {
    const zoom = k / fit;
    const size = 11.5 / k;
    const taken: [number, number, number, number][] = [];
    for (const { box } of namesInView(k)) taken.push(box);
    // visible stars block labels too (a label only ever starts clear of its own)
    for (const { n } of ranked)
      if (n.r >= 2.6 && shown(n, k) && (!neighborIds || neighborIds.has(n.id))) {
        const r = radius(n, k);
        taken.push([n.x - r, n.y - r, n.x + r, n.y + r]);
      }
    // labels stay inside the part of the chart you can actually see
    const fg = fgRef.current;
    if (!fg) return; // the very first frame paints before the ref attaches
    const { panelW, panelH } = panel();
    const a = fg.screen2GraphCoords(6, 6);
    const b = fg.screen2GraphCoords(width - panelW - 6, height - panelH - 6);
    ctx.save();
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.lineJoin = "round";
    const draw = (n: Placed, force: boolean) => {
      if (n.x < a.x || n.x > b.x || n.y < a.y || n.y > b.y) return;
      const on = selected?.id === n.id || hover === n.id;
      ctx.font = `${on ? 600 : 400} ${size}px ${fontRef.current}`;
      // taste notes are whole sentences cut at 40 characters
      const text = n.kind === "taste" ? `${n.label.trim()}…` : n.label;
      const w = ctx.measureText(text).width;
      const pad = radius(n, k) + 5 / k + heat(n.id) * 3;
      const h = size * 0.62;
      // right of the star, else left, below, above
      const spots = [
        [n.x + pad, n.y],
        [n.x - pad - w, n.y],
        [n.x - w / 2, n.y + pad + h],
        [n.x - w / 2, n.y - pad - h],
      ];
      // a name that must show steps further off rather than cover another
      if (force)
        for (const m of [3, 5, 7])
          spots.push([n.x - w / 2, n.y + pad + h * m], [n.x - w / 2, n.y - pad - h * m]);
      const inside = spots.filter(([x]) => x > a.x && x + w < b.x);
      const free = inside.find(([x, y]) =>
        taken.every(([a, b, c, d]) => x > c || x + w < a || y - h > d || y + h < b)
      );
      if (!free && !force) return;
      const [x, y] = free ?? inside[0] ?? spots[0];
      taken.push([x - 3 / k, y - h, x + w + 3 / k, y + h]);
      ctx.strokeStyle = fade(SKY, 0.85);
      ctx.lineWidth = 3 / k;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = on || heat(n.id) > 0.5 ? AMBER : fade(INK, 0.88 * (neighborIds ? 1 : n.fog));
      ctx.fillText(text, x, y);
    };
    const first = new Set<string>();
    for (const id of [selected?.id, hover, focusId, spotId]) {
      const n = id ? nodeAt.get(id) : undefined;
      if (n && !regionAt.has(n.id) && !first.has(n.id)) {
        first.add(n.id);
        draw(n, true);
      }
    }
    for (const { n, from } of ranked) {
      if (first.has(n.id)) continue;
      const wanted = neighborIds ? neighborIds.has(n.id) : zoom >= from * 0.98;
      if (wanted || heat(n.id) > 0.5) draw(n, false);
    }
    ctx.restore();
  };

  return (
    <div
      className={`h-full w-full touch-none ${depth ? "cursor-grab active:cursor-grabbing" : ""}`}
      role="group"
      aria-label="Star chart of your taste graph"
      {...turn}
    >
      <ForceGraph2D
        ref={fgRef}
        width={width}
        height={height}
        graphData={graphData}
        backgroundColor={SKY}
        // the flat chart repaints only when something changed; 3D is always moving
        autoPauseRedraw={!depth}
        cooldownTicks={0}
        enableNodeDrag={false}
        // in 3D a one-finger drag turns the sky; two fingers still pinch and pan
        enablePanInteraction={(e) =>
          !depth || ((e as unknown as TouchEvent).touches?.length ?? 0) > 1
        }
        minZoom={fit * 0.6}
        maxZoom={fit * 14}
        nodeLabel={() => ""}
        onRenderFramePre={paintSky}
        onRenderFramePost={paintLabels}
        nodeCanvasObject={(n, ctx, k) => paintStar(n as unknown as Placed, ctx, k)}
        // tap targets: never smaller than a fingertip-ish 11px radius; a theme's
        // target is its name
        nodePointerAreaPaint={(node, color, ctx, k) => {
          const n = node as unknown as Placed;
          const region = regionAt.get(n.id);
          if (!region && !shown(n, k)) return;
          ctx.fillStyle = color;
          if (region) {
            if (!namesInView(k).some((v) => v.r.id === n.id)) return;
            const [x0, y0, x1, y1] = nameBox(region, n, k);
            ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
            return;
          }
          ctx.beginPath();
          ctx.arc(n.x, n.y, Math.max(radius(n, k) + 3 / k, 11 / k), 0, 2 * Math.PI);
          ctx.fill();
        }}
        linkVisibility={(l) =>
          touches(l as GraphLink, selected?.id) || linkHeat(l as GraphLink) > 0.15 || !!(l as { ghost?: boolean }).ghost
        }
        linkColor={(l) => {
          const h = linkHeat(l as GraphLink);
          if (focusId && touches(l as GraphLink, focusId)) return fade(AMBER, 0.6);
          if (h > 0.15) return fade(AMBER, focusId ? 0.2 : 0.15 + 0.6 * h);
          return touches(l as GraphLink, selected?.id)
            ? fade(AMBER, (neighborIds?.size ?? 0) > 40 ? 0.22 : 0.5)
            : fade(INK, 0.25);
        }}
        linkWidth={1}
        onNodeHover={(n) => setHover(touch.current ? null : ((n as GraphNode | null)?.id ?? null))}
        onNodeClick={(n) => onSelect(n as unknown as GraphNode)}
        onBackgroundClick={() => onSelect(null)}
      />
    </div>
  );
}
