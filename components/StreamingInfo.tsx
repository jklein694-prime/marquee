"use client";

import { useEffect, useState } from "react";
import { justWatchUrl } from "@/lib/justwatch";
import type { Streaming } from "@/lib/streaming";

/** Live "where to stream" line for a title's detail card. Mount with key={id}. */
export default function StreamingInfo({ id }: { id: string }) {
  const [info, setInfo] = useState<Streaming | null>(null);

  useEffect(() => {
    let stale = false;
    fetch(`/api/streaming?id=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : { status: "unavailable" }))
      .catch(() => ({ status: "unavailable" }))
      .then((s: Streaming) => !stale && setInfo(s));
    return () => {
      stale = true;
    };
  }, [id]);

  const text = !info
    ? "Checking…"
    : info.status === "no-key"
      ? "Add a TMDB key to see this."
      : info.status === "unavailable"
        ? "Couldn't check right now."
        : info.services.join(" · ") || "Not on a US subscription service.";

  return (
    <div className="mb-3 rounded bg-accent-muted px-2 py-1.5 text-sm">
      <span className="font-medium text-accent">Streaming:</span> {text}
      {info?.status === "ok" && <div className="text-xs text-muted">Data: JustWatch via TMDB</div>}
      <a href={justWatchUrl(id)} target="_blank" rel="noopener noreferrer" className="block text-xs text-accent underline">
        Double-check on JustWatch
      </a>
    </div>
  );
}
