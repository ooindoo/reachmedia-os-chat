import { NextRequest, NextResponse } from "next/server";
import { updatePage } from "@/lib/crm";

/** POST { page_id, properties } → changes one Task or Fattura in Notion. */
export async function POST(req: NextRequest) {
  try {
    const { page_id, properties } = await req.json();
    if (!page_id || !properties || typeof properties !== "object") {
      return NextResponse.json({ error: "Richiesta non valida" }, { status: 400 });
    }
    return NextResponse.json({ page: await updatePage(String(page_id), properties) });
  } catch (err) {
    console.error("[crm/update]", err);
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
