// Design tokens for code that paints outside the DOM (the star chart
// canvas, the PWA manifest). app/globals.css is the source of truth;
// this reads the custom properties once per page load. The fallback table is
// only for environments with no document (SSR of a client component's first
// pass, tests) and mirrors the CSS so a missing token never paints black.

const FALLBACK: Record<string, string> = {
  "--surface-0": "#0c0a08",
  "--surface-1": "#14110e",
  "--fg": "#e8dcc8",
  "--muted": "#a89d90",
  "--accent": "#f5b942",
  "--verdict-loved": "#f5b942",
  "--verdict-loved-soft": "#cf9d48",
  "--verdict-liked": "#ecdcb8",
  "--verdict-meh": "#8f857a",
  "--verdict-disliked": "#d4573f",
  "--node-category": "#e07b39",
};

/** The page background, for server-rendered metadata (theme-color, manifest). */
export const PAGE_BACKGROUND = FALLBACK["--surface-0"];

let cache: Record<string, string> | null = null;

/** Read one token ("--accent") as the browser resolved it. */
export function token(name: string): string {
  if (cache?.[name]) return cache[name];
  let value = "";
  if (typeof document !== "undefined") {
    value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    cache ??= {};
    if (value) cache[name] = value;
  }
  return value || FALLBACK[name] || "#ff00ff";
}

export interface GraphPalette {
  background: string;
  label: string;
  accent: string;
  loved: string;
  lovedSoft: string;
  liked: string;
  meh: string;
  disliked: string;
  category: string;
}

let palette: GraphPalette | null = null;

/** Every color the taste graph paints with, resolved once. */
export function graphPalette(): GraphPalette {
  if (palette) return palette;
  const p: GraphPalette = {
    background: token("--surface-0"),
    label: token("--fg"),
    accent: token("--accent"),
    loved: token("--verdict-loved"),
    lovedSoft: token("--verdict-loved-soft"),
    liked: token("--verdict-liked"),
    meh: token("--verdict-meh"),
    disliked: token("--verdict-disliked"),
    category: token("--node-category"),
  };
  // only memoize a real DOM read; the fallback stays re-readable
  if (typeof document !== "undefined") palette = p;
  return p;
}
