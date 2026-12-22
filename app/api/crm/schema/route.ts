import { NextResponse } from "next/server";
import { schemaFor, SOURCES, type SourceKey } from "@/lib/crm";

export const fetchCache = "force-no-store";
export const dynamic = "force-dynamic";

/** GET → { tasks, clients, inv }: each property's type and menu choices, for the CRM's forms. */
export async function GET() {
  try {
    const keys = Object.keys(SOURCES) as SourceKey[];
    const all = await Promise.all(keys.map((k) => schemaFor(k)));
    return NextResponse.json(Object.fromEntries(keys.map((k, i) => [k, all[i]])));
  } catch (err) {
    console.error("[crm/schema]", err);
    return NextResponse.json({ error: "Notion non risponde, riprovo tra poco." }, { status: 502 });
  }
}
