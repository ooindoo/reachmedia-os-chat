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
 * Writes accept the same flat shape, on pages of these three data sources
 * only, and only on properties a person can edit in Notion too (EDITABLE):
 * formulas, rollups, created/edited times, files and people stay read only.
 * Deleting moves the page to Notion's trash, from where it can be restored.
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

/** Property types the CRM may write. */
const EDITABLE = new Set([
  "title", "rich_text", "number", "select", "status", "multi_select",
  "date", "url", "email", "phone_number", "checkbox", "relation",
]);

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

export interface PropInfo { type: string; options?: string[] }
const schemas = new Map<string, { at: number; props: Record<string, PropInfo> }>();

async function propsOf(ds: string): Promise<Record<string, PropInfo>> {
  const hit = schemas.get(ds);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.props;
  const res = (await notion().dataSources.retrieve({ data_source_id: ds })) as Any;
  const props: Record<string, PropInfo> = {};
  for (const [name, p] of Object.entries(res.properties ?? {}) as [string, Any][]) {
    const opts = p[p.type]?.options as Any[] | undefined;
    props[name] = { type: p.type, ...(Array.isArray(opts) ? { options: opts.map((o) => String(o.name)) } : {}) };
  }
  schemas.set(ds, { at: Date.now(), props });
  return props;
}
async function schemaOf(ds: string): Promise<Record<string, string>> {
  return Object.fromEntries(Object.entries(await propsOf(ds)).map(([n, p]) => [n, p.type]));
}
const editableOf = (types: Record<string, string>) =>
  new Set(Object.keys(types).filter((n) => EDITABLE.has(types[n])));

/** Properties of one source with their type and, for menus, the choices (for the page's forms). */
export async function schemaFor(k: SourceKey): Promise<Record<string, PropInfo>> {
  return propsOf(SOURCES[k]);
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

/** Flat properties → Notion API properties, checked against the schema and the editable names. */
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
      case "email": out[key] = { email: s || null }; break;
      case "phone_number": out[key] = { phone_number: s || null }; break;
      case "checkbox": out[key] = { checkbox: v === true || s === "__YES__" || s === "true" }; break;
      case "multi_select": out[key] = { multi_select: s.split(",").map((x) => x.trim()).filter(Boolean).map((name) => ({ name })) }; break;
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

function sourceOf(ds: string): string {
  const key = Object.values(SOURCES).find((d) => sameDs(d, ds));
  if (!key) throw new Error("Questa tabella non si modifica dal CRM");
  return key;
}

/** The page, checked to belong to one of the CRM's data sources. */
async function ownPage(pageId: string): Promise<{ id: string; ds: string }> {
  const id = idOf(pageId);
  if (!id) throw new Error("Pagina non valida");
  const page = (await notion().pages.retrieve({ page_id: toNotionId(id) })) as Any;
  return { id, ds: sourceOf(page.parent?.data_source_id ?? "") };
}

export async function updatePage(pageId: string, flat: Any): Promise<FlatRow> {
  const { id, ds } = await ownPage(pageId);
  const types = await schemaOf(ds);
  const properties = toNotion(types, editableOf(types), flat);
  const res = await notion().pages.update({ page_id: toNotionId(id), properties } as Parameters<Client["pages"]["update"]>[0]);
  return flatten(res);
}

export async function createPages(dataSourceId: string, pages: { properties: Any }[]): Promise<FlatRow[]> {
  const ds = sourceOf(dataSourceId);
  if (!Array.isArray(pages) || !pages.length || pages.length > 30) throw new Error("Da 1 a 30 pagine per volta");
  const types = await schemaOf(ds);
  const allowed = editableOf(types);
  const made: FlatRow[] = [];
  for (const p of pages) {
    const properties = toNotion(types, allowed, p.properties);
    if (sameDs(ds, TASK_DATA_SOURCE_ID) && !properties.Stato) properties.Stato = { status: { name: "Not started" } };
    const res = await notion().pages.create({ parent: { type: "data_source_id", data_source_id: ds }, properties } as Parameters<Client["pages"]["create"]>[0]);
    made.push(flatten(res));
  }
  return made;
}

/** Moves a page to Notion's trash, or back out of it (restore = true). */
export async function trashPage(pageId: string, restore = false): Promise<FlatRow> {
  const { id } = await ownPage(pageId);
  const res = await notion().pages.update({ page_id: toNotionId(id), in_trash: !restore } as Parameters<Client["pages"]["update"]>[0]);
  return flatten(res);
}
