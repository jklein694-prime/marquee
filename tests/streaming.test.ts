import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { streamingFor } from "@/lib/streaming";

const reply = (body: unknown) => new Response(JSON.stringify(body));

function fakeTmdb(providers: string[]) {
  const fetch = vi.fn(async (url: URL) =>
    url.pathname.endsWith("/search/multi")
      ? reply({
          results: [{ id: 1, media_type: "movie", title: url.searchParams.get("query"), release_date: "2005-02-11", popularity: 1 }],
        })
      : reply({
          id: 1,
          title: "x",
          "watch/providers": { results: { US: { flatrate: providers.map((provider_name) => ({ provider_name })) } } },
        })
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("streamingFor", () => {
  beforeEach(() => vi.stubEnv("TMDB_API_KEY", "test-key"));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("lists US subscription services, one per platform", async () => {
    fakeTmdb(["Netflix", "Netflix Standard with Ads", "Hulu"]);
    expect(await streamingFor("Hitch (2005)")).toEqual({ status: "ok", services: ["Netflix", "Hulu"] });
  });

  it("returns an empty list when no subscription carries the title", async () => {
    fakeTmdb([]);
    expect(await streamingFor("Forrest Gump (1994)")).toEqual({ status: "ok", services: [] });
  });

  it("reports unavailable when TMDB cannot be reached", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    expect(await streamingFor("Offline Movie (2001)")).toEqual({ status: "unavailable" });
  });

  it("reports no-key without calling TMDB", async () => {
    vi.stubEnv("TMDB_API_KEY", "");
    const fetch = fakeTmdb(["Netflix"]);
    expect(await streamingFor("Keyless Movie (2002)")).toEqual({ status: "no-key" });
    expect(fetch).not.toHaveBeenCalled();
  });
});
