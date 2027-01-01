// Star-chart layout for the 2D taste graph. Deterministic — the same wiki always
// draws the same sky, so the chart never reshuffles between turns.
//   region   = a genre/theme with enough titles to name a patch of sky
//   position = inside the home region, leaning toward a title's other regions
//   size     = the user's rating
// Self-check: npx vitest run tests/starLayout.test.ts
import type { GraphNode, GraphLink } from "./vault";

export interface Star {
  x: number;
  y: number;
  z: number; // depth, used only by the 3D view
  r: number;
}
export interface Region {
  id: string;
  lines: string[]; // name, one word per line
  x: number;
  y: number;
  w: number; // half extents of the name block, world units
  h: number;
  figure: [string, string][]; // star-to-star lines joining the top-rated titles
}
export interface StarLayout {
  stars: Map<string, Star>;
  regions: Region[];
  bounds: { x: number; y: number; w: number; h: number }; // center + size
}

export const NAME_SIZE = 13; // region name font size, world units
const LINE = 15;

// one rating is free text ("S1-2: 8 / S3-4: 5"); its verdict still sizes it
const VERDICT_RATING: Record<string, number> = { loved: 8, liked: 7, meh: 6, disliked: 4 };
export function ratingOf(n: GraphNode): number | undefined {
  return typeof n.rating === "number" ? n.rating : VERDICT_RATING[n.verdict ?? ""];
}

export function starRadius(n: GraphNode): number {
  if (n.kind === "watchlist") return 2.6;
  if (n.kind !== "movie") return 1.8;
  const r = ratingOf(n) ?? 6;
  return r >= 10 ? 6.2 : r >= 9 ? 4.6 : r >= 8 ? 3.5 : r >= 7 ? 2.7 : r >= 5 ? 2.1 : 1.8;
}

// stable pseudo-random in [0,1) from a string
export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

const end = (e: unknown) => (typeof e === "object" ? (e as GraphNode).id : (e as string));

/** tall: shape the sky for a portrait phone instead of a desktop pane */
export function layoutStars(nodes: GraphNode[], links: GraphLink[], tall = false): StarLayout {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  for (const l of links) {
    const [a, b] = [end(l.source), end(l.target)];
    adj.get(a)?.push(b);
    adj.get(b)?.push(a);
  }
  const isTitle = (n?: GraphNode) => n?.kind === "movie" || n?.kind === "watchlist";
  const titles = nodes.filter(isTitle);

  // --- regions: categories big enough to name, small enough to mean something
  const size = new Map<string, number>();
  for (const n of nodes)
    if (n.kind === "genre" && (n.dim === "genres" || n.dim === "themes"))
      size.set(n.id, adj.get(n.id)!.filter((id) => isTitle(byId.get(id))).length);
  const minSize = Math.max(3, titles.length * 0.065);
  const named = new Set([...size].filter(([, c]) => c >= minSize).map(([id]) => id));
  // home = the most specific region a title belongs to
  const homeOf = (id: string) =>
    adj.get(id)!
      .filter((c) => named.has(c))
      .sort((a, b) => size.get(a)! - size.get(b)! || (a < b ? -1 : 1))[0] as string | undefined;
  let members = new Map<string, string[]>();
  for (;;) {
    members = new Map([...named].map((id) => [id, []]));
    for (const t of titles) {
      const h = homeOf(t.id);
      if (h) members.get(h)!.push(t.id);
    }
    const [smallest] = [...members].sort((a, b) => a[1].length - b[1].length);
    if (!smallest || smallest[1].length >= Math.max(2, titles.length * 0.025)) break;
    named.delete(smallest[0]); // its titles fall through to their next region
  }

  // --- place regions: shared titles attract, circles must not overlap
  const regions = [...members]
    .sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))
    .map(([id, m], i) => {
      const lines = id.toUpperCase().split(" ");
      const a = i * 2.39996;
      return {
        id,
        lines,
        x: 70 * Math.sqrt(i) * Math.cos(a),
        y: 70 * Math.sqrt(i) * Math.sin(a),
        w: (Math.max(...lines.map((l) => l.length)) * NAME_SIZE * 0.84) / 2,
        h: (lines.length * LINE) / 2,
        figure: [] as [string, string][],
        rad: 26 + 9.5 * Math.sqrt(m.length),
      };
    });
  const regionAt = new Map(regions.map((r) => [r.id, r]));
  const shared = (a: string, b: string) => {
    const s = new Set(adj.get(a));
    return adj.get(b)!.filter((id) => s.has(id) && isTitle(byId.get(id))).length;
  };
  const pairs = regions.flatMap((a, i) =>
    regions.slice(i + 1).map((b) => ({
      a,
      b,
      pull: shared(a.id, b.id) / Math.min(size.get(a.id)!, size.get(b.id)!),
    }))
  );
  for (let it = 0; it < 400; it++) {
    for (const { a, b, pull } of pairs) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      const gap = d - (a.rad + b.rad);
      const f = gap < 0 ? gap * 0.25 : gap * 0.02 * pull;
      a.x += (dx / d) * f;
      a.y += (dy / d) * f;
      b.x -= (dx / d) * f;
      b.y -= (dy / d) * f;
    }
    for (const r of regions) {
      r.x *= tall ? 0.96 : 0.995;
      r.y *= tall ? 0.999 : 0.995;
    }
  }

  // --- place titles, then hang everything else off the titles it links to
  type Body = Star & { id: string; tx: number; ty: number };
  const stars = new Map<string, Body>();
  const scatter = (id: string, spread: number) => {
    const a = hash(id) * Math.PI * 2;
    const d = spread * Math.sqrt(hash(id + "~"));
    return [Math.cos(a) * d, Math.sin(a) * d];
  };
  const reach = Math.max(60, ...regions.map((r) => Math.hypot(r.x, r.y) + r.rad));
  const put = (n: GraphNode, x: number, y: number, spread: number) => {
    const [ox, oy] = scatter(n.id, spread);
    stars.set(n.id, { id: n.id, r: starRadius(n), z: 0, x: x + ox, y: y + oy, tx: x + ox, ty: y + oy });
  };
  const strays: GraphNode[] = [];
  for (const t of titles) {
    const home = regionAt.get(homeOf(t.id) ?? "");
    if (!home) {
      strays.push(t);
      continue;
    }
    const others = adj.get(t.id)!.flatMap((c) => (c !== home.id && regionAt.get(c)) || []);
    let [x, y] = [home.x, home.y];
    if (others.length) {
      const dx = others.reduce((s, r) => s + r.x, 0) / others.length - home.x;
      const dy = others.reduce((s, r) => s + r.y, 0) / others.length - home.y;
      const lean = (home.rad * 0.45) / Math.max(home.rad, Math.hypot(dx, dy));
      x += dx * lean;
      y += dy * lean;
    }
    put(t, x, y, home.rad * 0.8);
  }
  for (const r of regions) stars.set(r.id, { id: r.id, r: 0, z: 0, x: r.x, y: r.y, tx: r.x, ty: r.y });
  // a director or era sits in the region most of its titles call home, not at
  // the average of all of them (which would pile everything up mid-chart)
  const minor = nodes.filter((n) => !isTitle(n) && !regionAt.has(n.id));
  const hang = (n: GraphNode) => {
    const near = adj.get(n.id)!.flatMap((id) => {
      const at = stars.get(id);
      return at ? [{ at, home: regionAt.has(id) ? id : homeOf(id) ?? "" }] : [];
    });
    if (!near.length) return false;
    const votes = new Map<string, number>();
    for (const p of near) votes.set(p.home, (votes.get(p.home) ?? 0) + 1);
    const top = [...votes].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0];
    const kin = near.filter((p) => p.home === top);
    put(
      n,
      kin.reduce((s, p) => s + p.at.x, 0) / kin.length,
      kin.reduce((s, p) => s + p.at.y, 0) / kin.length,
      30
    );
    return true;
  };
  // categories first, so a title known only by its director can sit beside them
  const left = [...minor, ...strays].filter((n) => !hang(n)).filter((n) => !hang(n));
  for (const n of left) {
    const a = hash(n.id) * Math.PI * 2; // linked to nothing at all: the rim
    put(n, Math.cos(a) * reach * (tall ? 0.45 : 0.85), Math.sin(a) * reach * 0.85, 0);
  }

  // ponytail: O(n²) relaxation, ~100ms at 500 nodes; grid-bucket past ~2000
  const bodies = [...stars.values()].filter((b) => !regionAt.has(b.id));
  for (let it = 0; it < 180; it++) {
    for (let i = 0; i < bodies.length; i++) {
      const p = bodies[i];
      if (it < 140) {
        p.x += (p.tx - p.x) * 0.04;
        p.y += (p.ty - p.y) * 0.04;
      }
      for (let j = i + 1; j < bodies.length; j++) {
        const q = bodies[j];
        const min = p.r + q.r + 7;
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        if (dx > min || dx < -min || dy > min || dy < -min) continue;
        const d = Math.hypot(dx, dy) || 0.01;
        if (d >= min) continue;
        const f = ((min - d) / d) * 0.4;
        p.x -= dx * f;
        p.y -= dy * f;
        q.x += dx * f;
        q.y += dy * f;
      }
      // keep the sky behind each region's name clear
      for (const r of regions) {
        const ox = r.w + p.r + 4 - Math.abs(p.x - r.x);
        const oy = r.h + p.r + 4 - Math.abs(p.y - r.y);
        if (ox <= 0 || oy <= 0) continue;
        if (ox < oy) p.x += p.x < r.x ? -ox : ox;
        else p.y += p.y < r.y ? -oy : oy;
      }
    }
  }

  // --- depth: each region floats at its own distance, its stars around it
  const depthOf = new Map(
    regions.map((r, i) => [r.id, (((i * 0.618034) % 1) * 2 - 1) * reach * (tall ? 0.28 : 0.6)])
  );
  for (const s of stars.values()) {
    let near = regions[0];
    for (const r of regions)
      if (Math.hypot(s.x - r.x, s.y - r.y) < Math.hypot(s.x - near.x, s.y - near.y)) near = r;
    const own = regionAt.has(s.id) ? 0 : (hash(s.id + "z") * 2 - 1) * (near?.rad ?? 60) * (tall ? 0.5 : 0.75);
    s.z = (near ? depthOf.get(near.id)! : 0) + own;
  }

  // --- figures: shortest path-web through each region's best titles
  for (const r of regions) {
    const best = members
      .get(r.id)!
      .filter((id) => byId.get(id)!.kind === "movie" && (ratingOf(byId.get(id)!) ?? 0) >= 8)
      .sort(
        (a, b) =>
          ratingOf(byId.get(b)!)! - ratingOf(byId.get(a)!)! ||
          adj.get(b)!.length - adj.get(a)!.length
      )
      .slice(0, 7);
    const joined = best.slice(0, 1);
    const open = new Set(best.slice(1));
    while (open.size) {
      let pick: [string, string] | null = null;
      let min = Infinity;
      for (const a of joined)
        for (const b of open) {
          const [p, q] = [stars.get(a)!, stars.get(b)!];
          const d = Math.hypot(p.x - q.x, p.y - q.y);
          if (d < min) [min, pick] = [d, [a, b]];
        }
      r.figure.push(pick!);
      joined.push(pick![1]);
      open.delete(pick![1]);
    }
  }

  const all = [...stars.values()];
  const xs = [...all.map((s) => s.x), ...regions.flatMap((r) => [r.x - r.w, r.x + r.w])];
  const ys = all.map((s) => s.y);
  const [x0, x1] = all.length ? [Math.min(...xs), Math.max(...xs)] : [0, 0];
  const [y0, y1] = all.length ? [Math.min(...ys), Math.max(...ys)] : [0, 0];
  return {
    stars,
    regions,
    bounds: { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0 + 40, h: y1 - y0 + 40 },
  };
}
