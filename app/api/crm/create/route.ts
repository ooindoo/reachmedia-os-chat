import { NextRequest, NextResponse } from "next/server";
import { createPages } from "@/lib/crm";

/** POST { data_source_id, pages: [{ properties }] } → new Task or Fatture rows in Notion. */
export async function POST(req: NextRequest) {
  try {
    const { data_source_id, pages } = await req.json();
    if (!data_source_id || !Array.isArray(pages)) {
      return NextResponse.json({ error: "Richiesta non valida" }, { status: 400 });
    }
    return NextResponse.json({ pages: await createPages(String(data_source_id), pages) });
  } catch (err) {
    console.error("[crm/create]", err);
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
