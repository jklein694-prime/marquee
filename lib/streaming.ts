import { enrichCached, tmdbEnabled } from "./watchlist";

export type Streaming =
  | { status: "ok"; services: string[] }
  | { status: "no-key" }
  | { status: "unavailable" }; // TMDB unreachable, or it has no such title

/** Where a title streams on US subscription services, looked up live (cached 24h). */
export async function streamingFor(title: string): Promise<Streaming> {
  if (!tmdbEnabled()) return { status: "no-key" };
  const { streaming } = await enrichCached({ title, media: "movie" });
  return streaming ? { status: "ok", services: streaming } : { status: "unavailable" };
}
