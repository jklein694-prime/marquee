// A manual second look, not an API call: JustWatch's API needs a partner token.
export const justWatchUrl = (title: string) =>
  `https://www.justwatch.com/us/search?q=${encodeURIComponent(title.replace(/\s*\(\d{4}\)\s*$/, ""))}`;
