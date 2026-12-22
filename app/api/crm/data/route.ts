import { NextRequest, NextResponse } from "next/server";
import { readSource, SOURCES, type SourceKey } from "@/lib/crm";

// The CRM must always see Notion as it is now (Next 14 caches GET fetches otherwise).
export const fetchCache = "force-no-store";
export const dynamic = "force-dynamic";

/** GET /api/crm/data?k=tasks|clients|inv → { results: FlatRow[] } (tasks: only not Done). */
export async function GET(req: NextRequest) {
  const k = req.nextUrl.searchParams.get("k") ?? "";
  if (!(k in SOURCES)) return NextResponse.json({ error: "Tabella sconosciuta" }, { status: 400 });
  try {
    return NextResponse.json({ results: await readSource(k as SourceKey) });
  } catch (err) {
    console.error("[crm/data]", k, err);
    return NextResponse.json({ error: "Notion non risponde, riprovo tra poco." }, { status: 502 });
  }
}
