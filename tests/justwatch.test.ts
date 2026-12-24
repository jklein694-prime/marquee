import { describe, expect, it } from "vitest";
import { justWatchUrl } from "@/lib/justwatch";

describe("justWatchUrl", () => {
  it("searches the US site by title without the year", () => {
    expect(justWatchUrl("Hitch (2005)")).toBe("https://www.justwatch.com/us/search?q=Hitch");
  });
  it("encodes punctuation", () => {
    expect(justWatchUrl("Fast & Furious")).toBe("https://www.justwatch.com/us/search?q=Fast%20%26%20Furious");
  });
});
