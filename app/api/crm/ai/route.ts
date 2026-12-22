import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { BOT_MODEL } from "@/lib/bot/config";

export const maxDuration = 60;

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

/**
 * POST { prompt } → { data }: the JSON object Claude answers with.
 * Used by the CRM to sort the "Lista lunga" into tasks and to split a task into small steps.
 */
export async function POST(req: NextRequest) {
  try {
    const { prompt } = await req.json();
    if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 20000) {
      return NextResponse.json({ error: "Testo mancante o troppo lungo" }, { status: 400 });
    }
    const res = await anthropic.messages.create({
      model: BOT_MODEL,
      max_tokens: 2000,
      messages: [{ role: "user", content: prompt }],
    });
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) throw new Error("Nessun JSON nella risposta");
    return NextResponse.json({ data: JSON.parse(m[0]) });
  } catch (err) {
    console.error("[crm/ai]", err);
    return NextResponse.json({ error: "Claude non ha risposto, riprova tra poco." }, { status: 502 });
  }
}
