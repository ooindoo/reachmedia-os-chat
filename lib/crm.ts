/**
 * Data layer of the CRM page (/crm): Task, Clienti and Fatture in Notion,
 * through the project's own Notion integration (NOTION_TOKEN).
 *
 * Rows go to the page "flattened", one value per property, in the shape the
 * page already uses: plain text for title/text/select/status, numbers,
 * `date:<Name>:start` / `date:<Name>:is_datetime`, and relations as a JSON
 * array of page URLs. Page URLs are always https://www.notion.so/<32 hex>, so
 * the page can read the ID back without a title in the way.
 *
 * Writes accept the same flat shape and only the properties in WRITABLE, and
 * only on pages of these three data sources.
 */
import { Client } from "@notionhq/client";
import { CLIENTI_DATA_SOURCE_ID, TASK_DATA_SOURCE_ID } from "./bot/config";
import { toNotionId } from "./notion";

export const FATTURE_DATA_SOURCE_ID = "e77f5852-3535-4274-b1b2-da547b7b0885";

export const SOURCES = {
  tasks: TASK_DATA_SOURCE_ID,
  clients: CLIENTI_DATA_SOURCE_ID,
  inv: FATTURE_DATA_SOURCE_ID,
} as const;
export type SourceKey = keyof typeof SOURCES;

/** What the page may change: the CRM's own actions, nothing else. */
const WRITABLE: Record<string, Set<string>> = {
  [TASK_DATA_SOURCE_ID]: new Set(["Task", "Stato", "Deadline", "Priorità", "Cliente", "Note"]),
  [FATTURE_DATA_SOURCE_ID]: new Set([
    "Descrizione", "Cliente", "Importo lordo", "Anno", "Mese", "Stato pagamento", "Tipo documento",
  ]),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = Record<string, any>;
export type FlatRow = Record<string, string | number | null>;

let client: Client | null = null;
function notion(): Client {
  if (!client) client = new Client({ auth: process.env.NOTION_TOKEN });
  return client;
}

const hex = (id: string) => id.replace(/-/g, "").toLowerCase();
export const pageUrl = (id: string) => `https://www.notion.so/${hex(id)}`;
/** The 32-hex ID inside a Notion URL or ID, or "". */
export function idOf(v: string): string {
  const m = String(v ?? "").replace(/-/g, "").match(/([0-9a-f]{32})(?:[?#].*)?$/i);
  return m ? m[1].toLowerCase() : "";
}
const sameDs = (a: string, b: string) => hex(a) === hex(b);

// ── Schema ────────────────────────────────────────────────────────────────────

const schemas = new Map<string, { at: number; types: Record<string, string> }>();

async function schemaOf(ds: string): Promise<Record<string, string>> {
  const hit = schemas.get(ds);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.types;
  const res = (await notion().dataSources.retrieve({ data_source_id: ds })) as Any;
  const types: Record<string, string> = {};
  for (const [name, p] of Object.entries(res.properties ?? {})) types[name] = (p as Any).type;
  schemas.set(ds, { at: Date.now(), types });
  return types;
}

// ── Read ──────────────────────────────────────────────────────────────────────

const plain = (rt: Any[] | undefined) => (rt ?? []).map((t) => t.plain_text ?? "").join("");

function flatValue(p: Any): string | number | null {
  switch (p.type) {
    case "title": return plain(p.title);
    case "rich_text": return plain(p.rich_text);
    case "number": return p.number;
    case "select": return p.select?.name ?? "";
    case "status": return p.status?.name ?? "";
    case "multi_select": return (p.multi_select ?? []).map((o: Any) => o.name).join(", ");
    case "url": return p.url ?? "";
    case "email": return p.email ?? "";
    case "phone_number": return p.phone_number ?? "";
    case "checkbox": return p.checkbox ? "__YES__" : "__NO__";
    case "relation": return JSON.stringify((p.relation ?? []).map((r: Any) => pageUrl(r.id)));
    case "formula": {
      const f = p.formula ?? {};
      return f[f.type] ?? null;
    }
    case "created_time": return p.created_time;
    case "last_edited_time": return p.last_edited_time;
    default: return null;
  }
}

export function flatten(page: Any): FlatRow {
  const row: FlatRow = { url: pageUrl(page.id) };
  for (const [name, p] of Object.entries(page.properties ?? {}) as [string, Any][]) {
    if (p.type === "date") {
      const start: string | null = p.date?.start ?? null;
      row[`date:${name}:start`] = start;
      row[`date:${name}:end`] = p.date?.end ?? null;
      row[`date:${name}:is_datetime`] = start && start.includes("T") ? 1 : 0;
    } else {
      row[name] = flatValue(p);
    }
  }
  return row;
}

const FILTERS: Partial<Record<SourceKey, Any>> = {
  tasks: { property: "Stato", status: { does_not_equal: "Done" } },
};
const SORTS: Partial<Record<SourceKey, Any[]>> = {
  tasks: [{ property: "Deadline", direction: "ascending" }],
};

/** All rows of one source (tasks: only the ones not Done). */
export async function readSource(k: SourceKey): Promise<FlatRow[]> {
  const rows: FlatRow[] = [];
  let cursor: string | undefined;
  for (let n = 0; n < 20; n++) {
    const res = (await notion().dataSources.query({
      data_source_id: SOURCES[k],
      ...(FILTERS[k] ? { filter: FILTERS[k] } : {}),
      ...(SORTS[k] ? { sorts: SORTS[k] } : {}),
      start_cursor: cursor,
      page_size: 100,
    } as unknown as Parameters<Client["dataSources"]["query"]>[0])) as Any;
    rows.push(...(res.results as Any[]).filter((p) => !p.in_trash && !p.archived).map(flatten));
    if (!res.has_more) break;
    cursor = res.next_cursor ?? undefined;
  }
  return rows;
}

// ── Write ─────────────────────────────────────────────────────────────────────

function chunks(s: string) {
  const out: Any[] = [];
  for (let i = 0; i < s.length && out.length < 100; i += 2000) out.push({ text: { content: s.slice(i, i + 2000) } });
  return out;
}

/** Flat properties → Notion API properties, checked against the schema and WRITABLE. */
export function toNotion(types: Record<string, string>, allowed: Set<string>, flat: Any): Any {
  const out: Any = {};
  const dates: Record<string, { start?: string | null; isDT?: boolean }> = {};
  for (const [key, v] of Object.entries(flat ?? {})) {
    const dm = key.match(/^date:(.+):(start|is_datetime)$/);
    if (dm) {
      const d = (dates[dm[1]] ??= {});
      if (dm[2] === "start") d.start = v == null || v === "" ? null : String(v);
      else d.isDT = Number(v) === 1;
      continue;
    }
    if (!allowed.has(key)) throw new Error(`Campo non modificabile dal CRM: ${key}`);
    const type = types[key];
    const s = v == null ? "" : String(v);
    switch (type) {
      case "title": out[key] = { title: chunks(s) }; break;
      case "rich_text": out[key] = { rich_text: chunks(s) }; break;
      case "number": out[key] = { number: v === "" || v == null ? null : Number(v) }; break;
      case "select": out[key] = { select: s ? { name: s } : null }; break;
      case "status": out[key] = { status: { name: s } }; break;
      case "url": out[key] = { url: s || null }; break;
      case "relation": {
        const list = Array.isArray(v) ? v : s.startsWith("[") ? JSON.parse(s) : s ? [s] : [];
        out[key] = { relation: list.map((x: string) => idOf(x)).filter(Boolean).map((id: string) => ({ id: toNotionId(id) })) };
        break;
      }
      default: throw new Error(`Tipo di campo non gestito: ${key} (${type ?? "sconosciuto"})`);
    }
  }
  for (const [name, d] of Object.entries(dates)) {
    if (!allowed.has(name) || types[name] !== "date") throw new Error(`Campo non modificabile dal CRM: ${name}`);
    if (!d.start) { out[name] = { date: null }; continue; }
    const start = d.isDT === false ? d.start.slice(0, 10) : d.start;
    if (!/^\d{4}-\d{2}-\d{2}/.test(start)) throw new Error(`Data non valida: ${start}`);
    out[name] = { date: { start } };
  }
  return out;
}

function allowedFor(ds: string): { ds: string; allowed: Set<string> } {
  const key = Object.keys(WRITABLE).find((d) => sameDs(d, ds));
  if (!key) throw new Error("Questa tabella non si modifica dal CRM");
  return { ds: key, allowed: WRITABLE[key] };
}

export async function updatePage(pageId: string, flat: Any): Promise<FlatRow> {
  const id = idOf(pageId);
  if (!id) throw new Error("Pagina non valida");
  const page = (await notion().pages.retrieve({ page_id: toNotionId(id) })) as Any;
  const parent = page.parent?.data_source_id ?? "";
  const { ds, allowed } = allowedFor(parent);
  const properties = toNotion(await schemaOf(ds), allowed, flat);
  const res = await notion().pages.update({ page_id: toNotionId(id), properties } as Parameters<Client["pages"]["update"]>[0]);
  return flatten(res);
}

export async function createPages(dataSourceId: string, pages: { properties: Any }[]): Promise<FlatRow[]> {
  const { ds, allowed } = allowedFor(dataSourceId);
  if (!Array.isArray(pages) || !pages.length || pages.length > 30) throw new Error("Da 1 a 30 pagine per volta");
  const types = await schemaOf(ds);
  const made: FlatRow[] = [];
  for (const p of pages) {
    const properties = toNotion(types, allowed, p.properties);
    if (sameDs(ds, TASK_DATA_SOURCE_ID) && !properties.Stato) properties.Stato = { status: { name: "Not started" } };
    const res = await notion().pages.create({ parent: { type: "data_source_id", data_source_id: ds }, properties } as Parameters<Client["pages"]["create"]>[0]);
    made.push(flatten(res));
  }
  return made;
}
