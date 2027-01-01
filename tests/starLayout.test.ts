import { describe, expect, it } from "vitest";
import { layoutStars } from "@/lib/starLayout";
import type { GraphLink, GraphNode } from "@/lib/vault";

const nodes = [
  ...["A", "B"].map((id) => ({ id, label: id, kind: "genre", dim: "themes" })),
  ...Array.from({ length: 20 }, (_, i) => ({ id: `m${i}`, label: `m${i}`, kind: "movie", rating: (i % 7) + 4 })),
  // one real rating is free text
  { id: "odd", label: "odd", kind: "movie", rating: "S1: 8 / S2: 5", verdict: "liked" },
] as unknown as GraphNode[];
const links: GraphLink[] = Array.from({ length: 20 }, (_, i) => ({ source: `m${i}`, target: i % 2 ? "A" : "B" }));

describe("star chart layout", () => {
  for (const tall of [false, true])
    it(`places every node, repeatably and without overlap (${tall ? "phone" : "desktop"})`, () => {
      const sky = layoutStars(nodes, links, tall);
      expect(sky.regions).toHaveLength(2);
      expect(sky.stars.size).toBe(nodes.length);
      for (const s of sky.stars.values()) expect(Number.isFinite(s.x + s.y + s.z + s.r)).toBe(true);
      expect(layoutStars(nodes, links, tall)).toEqual(sky);
      const named = new Set(sky.regions.map((r) => r.id));
      const dots = [...sky.stars].filter(([id]) => !named.has(id)).map(([, s]) => s);
      dots.forEach((p, i) =>
        dots.slice(i + 1).forEach((q) => expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual(p.r + q.r))
      );
    });

  it("handles an empty wiki", () => expect(layoutStars([], []).regions).toEqual([]));
});
