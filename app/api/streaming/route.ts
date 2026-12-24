import { NextRequest, NextResponse } from "next/server";
import { streamingFor } from "@/lib/streaming";

export const dynamic = "force-dynamic";

// separate from /api/wiki so the page itself never waits on TMDB
export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "missing id" }, { status: 400 });
  return NextResponse.json(await streamingFor(id));
}
