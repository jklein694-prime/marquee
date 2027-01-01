"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import StreamingInfo from "./StreamingInfo";
import type { GraphNode, GraphLink } from "@/lib/vault";
import { Markdown } from "./Markdown";
import { useHeatEngine, SpotCard, endId, norm } from "./useHeatEngine";
import { onThinking, type ThinkingEvent } from "@/lib/liveThinking";
import { graphPalette } from "@/lib/theme";
import { useGraph, type GraphData } from "@/lib/graphClient";
import { Chip, IconButton, Sheet } from "./ui";
import { FitIcon, InfoIcon } from "./icons";

const StarChart = dynamic(() => import("./StarChart"), { ssr: false });

type WikiPage = { title: string; content: string };
// keyed by the node it was fetched for: a selection whose page has not landed
// yet is "loading" by derivation, with no state write inside an effect
type WikiState = { forId: string; page: WikiPage | "missing" };

const VERB_TEXT: Record<ThinkingEvent["verb"], string> = {
  read: "reading the wiki…",
  write: "updating the wiki…",
  scan: "scanning the wiki…",
  dispatch: "dispatching a research agent…",
  research: "researching on TMDB…",
};

const KIND_LABEL: Record<GraphNode["kind"], string> = {
  movie: "Title",
  genre: "Category",
  watchlist: "On your watchlist",
  taste: "Taste note",
  ghost: "Forming",
};

// --- live ghosts: things the stream touches that aren't graph nodes yet ---
// (TMDB candidates, pages mid-write). They materialize, attach, and at turn
// end either resolve into real nodes (refetch) or dissolve.

type GhostSet = { nodes: GraphNode[]; links: GraphLink[] };
const EMPTY_GHOSTS: GhostSet = { nodes: [], links: [] };
const GHOST_CAP = 40; // full storm — oldest evicted as new arrive
const GHOST_TTL = 45_000;

interface GhostOp {
  newGhost?: string; // create a ghost with this id (resolve missed)
  birthAnchor?: string; // last real spotlight at event time — attachment edge
  anchor: string; // node id (real or ghost) the event centers on
  connect: string[]; // resolved wikilink target ids → anchor connects to each
}

// pure: applies buffered ops in one pass; returns the SAME object when nothing
// changed so the graphData identity (and the d3 sim) stays untouched
function growGhosts(g: GhostSet, ops: GhostOp[], realIds: Set<string>, realEdges: Set<string>, now: number): GhostSet {
  let changed = false;
  let nodes = g.nodes.slice() as (GraphNode & { bornAt?: number })[];
  let links = g.links.slice();
  const drop = (dead: Set<string>) => {
    nodes = nodes.filter((n) => !dead.has(n.id));
    links = links.filter((l) => !dead.has(endId(l.source)) && !dead.has(endId(l.target)));
    changed = true;
  };
  const stale = new Set(nodes.filter((n) => (n.bornAt ?? now) < now - GHOST_TTL).map((n) => n.id));
  if (stale.size) drop(stale);
  const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const have = new Set(links.map((l) => edgeKey(endId(l.source), endId(l.target))));
  const exists = (id: string) => realIds.has(id) || nodes.some((n) => n.id === id);
  const addEdge = (a: string, b: string) => {
    if (a === b || !exists(a) || !exists(b)) return;
    const k = edgeKey(a, b);
    if (realEdges.has(k) || have.has(k)) return;
    have.add(k);
    links.push({ source: a, target: b, ghost: true } as GraphLink);
    changed = true;
  };
  for (const op of ops) {
    if (op.newGhost && !nodes.some((n) => norm(n.id) === norm(op.newGhost!))) {
      if (nodes.length >= GHOST_CAP) {
        const oldest = [...nodes].sort((a, b) => (a.bornAt ?? 0) - (b.bornAt ?? 0))[0];
        drop(new Set([oldest.id]));
      }
      nodes.push({ id: op.newGhost, label: op.newGhost, kind: "ghost", bornAt: now } as GraphNode);
      changed = true;
      if (op.birthAnchor) addEdge(op.newGhost, op.birthAnchor);
    }
    for (const t of op.connect) addEdge(op.anchor, t);
  }
  return changed ? { nodes, links } : g;
}

function GraphView({
  version,
  mode,
  onModeChange,
  active = true,
}: {
  version: number;
  mode: "2d" | "3d";
  onModeChange: (m: "2d" | "3d") => void;
  /** false while the panel is mounted but hidden: no fetches, no render loop */
  active?: boolean;
}) {
  // one shared copy of the graph; a turn end (version bump) refetches once
  // for every panel that draws it, and stale data stays up until it lands
  const data = useGraph(version, active);
  // ghosts belong to the data they were grown on: a refetch makes candidates
  // that became real pages reappear as permanent nodes and the rest dissolve,
  // in the same render, by derivation rather than an effect
  const [ghostState, setGhostState] = useState<{ for: GraphData; ghosts: GhostSet }>({ for: data, ghosts: EMPTY_GHOSTS });
  const ghosts = ghostState.for === data ? ghostState.ghosts : EMPTY_GHOSTS;
  const ghostsRef = useRef(ghosts);
  useEffect(() => {
    ghostsRef.current = ghosts;
  }, [ghosts]);
  const pendingOpsRef = useRef<GhostOp[]>([]);
  const lastRealSpotRef = useRef<string | null>(null);
  const lastEventAtRef = useRef(0); // any stream activity → the graph breathes
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 600, height: 600 });
  const [selected, setSelected] = useState<GraphNode | null>(null);
  const [wiki, setWiki] = useState<WikiState | null>(null);
  const [fitSignal, setFitSignal] = useState(0);

  // cached lookup sets (rebuilt only when the real graph changes)
  const realIds = useMemo(() => new Set(data.nodes.map((n) => n.id)), [data]);
  const realEdges = useMemo(() => {
    const s = new Set<string>();
    for (const l of data.links) {
      const a = endId(l.source);
      const b = endId(l.target);
      s.add(a < b ? `${a}|${b}` : `${b}|${a}`);
    }
    return s;
  }, [data]);
  const degree = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of data.links) {
      for (const id of [endId(l.source), endId(l.target)]) m.set(id, (m.get(id) ?? 0) + 1);
    }
    return m;
  }, [data]);
  const counts = useMemo(
    () => ({
      titles: data.nodes.filter((n) => n.kind === "movie").length,
      categories: data.nodes.filter((n) => n.kind === "genre").length,
    }),
    [data]
  );
  const realRef = useRef({ realIds, realEdges });
  const dataRef = useRef(data);
  useEffect(() => {
    realRef.current = { realIds, realEdges };
    dataRef.current = data;
  }, [realIds, realEdges, data]);

  // merged view the graphs + engine consume; identity changes only when a
  // flush lands
  const liveData = useMemo(
    () =>
      ghosts.nodes.length || ghosts.links.length
        ? { nodes: [...data.nodes, ...ghosts.nodes], links: [...data.links, ...ghosts.links] }
        : data,
    [data, ghosts]
  );

  // ignore the 0x0 readings while the panel is hidden (display: none)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth > 0 && el.clientHeight > 0) setSize({ width: el.clientWidth, height: el.clientHeight });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!selected) return;
    let stale = false;
    const forId = selected.id;
    fetch(`/api/wiki?id=${encodeURIComponent(forId)}`)
      .then((r) => (r.ok ? r.json() : "missing"))
      .then((page: WikiPage | "missing") => !stale && setWiki({ forId, page }))
      .catch(() => !stale && setWiki({ forId, page: "missing" }));
    return () => {
      stale = true;
    };
  }, [selected]);
  // the page for the current selection, "loading" until it lands
  const wikiPage: WikiPage | "missing" | "loading" | null = !selected
    ? null
    : wiki?.forId === selected.id
      ? wiki.page
      : "loading";

  // desktop: a click anywhere outside the graph closes the detail card.
  // pointerdown, not mousedown — iOS never synthesizes mouse events on plain
  // elements. On phones the Sheet's own backdrop handles closing.
  useEffect(() => {
    if (!selected) return;
    function handleOutside(e: PointerEvent) {
      if (!containerRef.current?.contains(e.target as Node)) setSelected(null);
    }
    document.addEventListener("pointerdown", handleOutside);
    return () => document.removeEventListener("pointerdown", handleOutside);
  }, [selected]);
  const [legendOpen, setLegendOpen] = useState(false);
  const closeSelected = useCallback(() => setSelected(null), []);

  const neighborIds = useMemo(() => {
    if (!selected) return null;
    const ids = new Set([selected.id]);
    for (const l of data.links) {
      const s = endId(l.source);
      const t = endId(l.target);
      if (s === selected.id) ids.add(t);
      if (t === selected.id) ids.add(s);
    }
    return ids;
  }, [selected, data]);

  // heat and spotlight only: StarChart reads them as it paints
  const engine = useHeatEngine(liveData, {
    spotTtlMs: 8000,
    tickWhenIdle: () => Date.now() - lastEventAtRef.current < 6000,
  });

  // flush buffered ghost ops ≤2×/s, so a burst of events is one update
  useEffect(() => {
    let lastData = dataRef.current;
    const iv = window.setInterval(() => {
      const now = Date.now();
      if (dataRef.current !== lastData) {
        // a refetch landed: ops buffered against the old graph are void
        lastData = dataRef.current;
        pendingOpsRef.current = [];
        lastRealSpotRef.current = null;
      }
      const hasStale = ghostsRef.current.nodes.some(
        (n) => ((n as GraphNode & { bornAt?: number }).bornAt ?? now) < now - GHOST_TTL
      );
      if (!pendingOpsRef.current.length && !hasStale) return;
      const ops = pendingOpsRef.current.splice(0);
      const { realIds, realEdges } = realRef.current;
      const base = dataRef.current;
      setGhostState((s) => {
        const cur = s.for === base ? s.ghosts : EMPTY_GHOSTS;
        const next = growGhosts(cur, ops, realIds, realEdges, now);
        return next === cur && s.for === base ? s : { for: base, ghosts: next };
      });
    }, 500);
    return () => window.clearInterval(iv);
  }, []);

  // live show: Louie's chat/silent-turn activity lights the graph while this
  // tab is open — purely observational, dropped when unmounted
  const [liveLabel, setLiveLabel] = useState("");
  const liveTimerRef = useRef(0);
  const lastSpotRef = useRef(0);
  useEffect(() => {
    return onThinking((ev) => {
      lastEventAtRef.current = Date.now();
      setLiveLabel(VERB_TEXT[ev.verb]);
      window.clearTimeout(liveTimerRef.current);
      liveTimerRef.current = window.setTimeout(() => setLiveLabel(""), 4000);
      // wikilinks seen in the write/read payload → background burst on the
      // linked existing nodes (no spotlight steal)
      const linked = (ev.links ?? []).map((l) => engine.resolve(l)).filter((h): h is { id: string; label: string } => !!h);
      if (linked.length) engine.activate(linked.map((h) => ({ ...h, thought: "" })));
      if (!ev.key) return;
      const hit = engine.resolve(ev.key);
      const anchorId = hit?.id ?? ev.key; // miss → a ghost forms under this id
      const isGhost = !hit || ghostsRef.current.nodes.some((n) => n.id === hit.id);
      // burst rule: everything lights, only the first anchor per ~3s window
      // takes the camera and subtitle
      const first = Date.now() - lastSpotRef.current > 3000;
      if (first) lastSpotRef.current = Date.now();
      if (hit && !isGhost) lastRealSpotRef.current = hit.id;
      const thought =
        ev.verb === "research"
          ? "checking this candidate…"
          : ev.verb === "write"
            ? isGhost
              ? "writing a new page…"
              : "updating this page…"
            : "reading the wiki page…";
      engine.activate([{ id: anchorId, label: hit?.label ?? ev.key, thought }], { spotlight: first });
      // ghost creation + connections are buffered; the 500ms flush applies them
      if (!hit || linked.length) {
        pendingOpsRef.current.push({
          newGhost: hit ? undefined : ev.key,
          birthAnchor: hit ? undefined : (lastRealSpotRef.current ?? undefined),
          anchor: anchorId,
          connect: linked.map((h) => h.id),
        });
      }
    });
    // resolve/activate are identity-stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // names inside a page are links to other stars: travel there
  function followLink(e: React.MouseEvent) {
    const href = (e.target as HTMLElement).closest("a")?.getAttribute("href");
    if (!href?.startsWith("#")) return;
    e.preventDefault();
    const name = norm(decodeURIComponent(href.slice(1)));
    const bare = (id: string) => norm(id.replace(/\s*\(\d{4}\)$/, ""));
    const hit = data.nodes.find((n) => norm(n.id) === name) ?? data.nodes.find((n) => bare(n.id) === name);
    if (hit) setSelected(hit);
  }

  const selectedDegree = selected ? (degree.get(selected.id) ?? 0) : 0;

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden">
      {data.nodes.length === 0 ? (
        <div className="flex h-full items-center justify-center text-sm text-muted">
          The taste graph is empty — talk movies and watch it grow.
        </div>
      ) : (
        <StarChart
          width={size.width}
          height={size.height}
          base={data}
          live={liveData}
          selected={selected}
          neighborIds={neighborIds}
          heatRef={engine.heatRef}
          streaming={() => !!engine.spot || Date.now() - lastEventAtRef.current < 6000}
          spotId={engine.spot?.id}
          depth={mode === "3d"}
          paused={!active}
          fitSignal={fitSignal}
          onSelect={(n) => setSelected((cur) => (n && cur?.id !== n.id ? n : null))}
        />
      )}

      {data.nodes.length > 0 && (
        <div className="pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-2 rounded-full border border-border bg-surface-1/80 py-1.5 pl-2.5 pr-3.5 text-xs text-muted backdrop-blur-sm">
          <span aria-hidden className={`h-2 w-2 rounded-full bg-accent shadow-[0_0_10px_var(--accent)] ${liveLabel ? "animate-pulse" : ""}`} />
          {liveLabel || `${counts.titles} titles · ${counts.categories} categories`}
        </div>
      )}

      {data.nodes.length > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center">
          <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-border bg-surface-1/85 p-1 backdrop-blur-md">
            {(["2d", "3d"] as const).map((m) => (
              <Chip key={m} selected={mode === m} onClick={() => onModeChange(m)} className="rounded-full border-transparent px-4">
                {m === "2d" ? "Chart" : "3D"}
              </Chip>
            ))}
            <span aria-hidden className="mx-0.5 h-6 w-px bg-border-strong" />
            <IconButton label="Show whole chart" className="rounded-full" onClick={() => setFitSignal((n) => n + 1)}>
              <FitIcon size={18} />
            </IconButton>
            <IconButton label="Legend" className="rounded-full" aria-expanded={legendOpen} onClick={() => setLegendOpen((v) => !v)}>
              <InfoIcon size={18} />
            </IconButton>
          </div>
        </div>
      )}
      {legendOpen && (
        <div className="absolute bottom-20 left-1/2 z-10 w-64 -translate-x-1/2 rounded-2xl border border-border bg-surface-1/95 p-4 text-sm backdrop-blur-sm md:text-xs">
          <Key />
        </div>
      )}

      <SpotCard spot={engine.spot} />
      <Sheet
        open={!!selected}
        onClose={closeSelected}
        eyebrow={selected ? `${KIND_LABEL[selected.kind]} · ${selectedDegree} ${selectedDegree === 1 ? "link" : "links"}` : undefined}
        title={selected ? (typeof wikiPage === "object" && wikiPage ? wikiPage.title : selected.label) : ""}
      >
        {selected && (
          <div key={selected.id} className="break-words pb-2" onClickCapture={followLink}>
            {(selected.kind === "movie" || selected.kind === "watchlist") && (
              <StreamingInfo key={selected.id} id={selected.id} />
            )}
            {wikiPage === "loading" && <div className="text-muted">Loading…</div>}
            {wikiPage === "missing" &&
              // taste nodes are synthesized from a hub bullet, so the bullet is
              // the content — reporting it "missing" read like a broken page
              (selected.text ? (
                <Markdown text={selected.text} />
              ) : (
                <div className="text-muted">Not written up yet — this title is linked from other pages but has no page of its own.</div>
              ))}
            {typeof wikiPage === "object" && wikiPage && <Markdown text={wikiPage.content.replace(/^\s*#\s.*\n/, "")} />}
          </div>
        )}
      </Sheet>
    </div>
  );
}

function Key() {
  const p = graphPalette();
  const star = (fill: string, r: number) => <circle cx="8" cy="8" r={r} fill={fill} />;
  const items: [string, React.ReactNode][] = [
    ["loved", star(p.loved, 6)],
    ["liked", star(p.liked, 4)],
    ["meh, or no verdict yet", star(p.meh, 3)],
    ["disliked", star(p.disliked, 2.6)],
    ["on your watchlist", <circle key="w" cx="8" cy="8" r="4" fill="none" stroke={p.label} strokeWidth="1.3" />],
    ["person, platform, era… (zoom in)", <path key="c" d="M8 4l4 4-4 4-4-4z" fill={p.category} />],
    ["a taste note (zoom in)", <path key="t" d="M5 8h6M8 5v6" stroke={p.label} strokeWidth="1.2" />],
  ];
  return (
    <>
      <ul>
        {items.map(([label, mark]) => (
          <li key={label} className="flex items-center gap-2.5 py-1 text-fg">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className="shrink-0">
              {mark}
            </svg>
            {label}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-muted">Bigger means you rated it higher. Faint lines join your top-rated titles in each theme.</p>
    </>
  );
}

export default memo(GraphView);
