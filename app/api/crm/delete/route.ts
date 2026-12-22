import { NextRequest, NextResponse } from "next/server";
import { trashPage } from "@/lib/crm";

/** POST { page_id, restore? } → moves a Task, Cliente or Fattura to Notion's trash, or back. */
export async function POST(req: NextRequest) {
  try {
    const { page_id, restore } = await req.json();
    if (!page_id) return NextResponse.json({ error: "Richiesta non valida" }, { status: 400 });
    return NextResponse.json({ page: await trashPage(String(page_id), restore === true) });
  } catch (err) {
    console.error("[crm/delete]", err);
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
