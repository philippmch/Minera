// A plain overview of an object-centric log, read from its object-centric
// DFG (the model Minera discovers when an OCEL opens): how many events,
// objects and object types there are, what each object type goes through,
// which activities involve which object types, and where objects wait.
import type { OcelChangingValue, OcelDiscoveryResult, OcelUnderWay } from "./types";

type Pair = [string, string];
interface ActivityEntry { events?: unknown; unique_objects?: unknown; total_objects?: unknown; }
interface EdgeEntry { source_activity?: unknown; target_activity?: unknown; performance?: unknown; event_couples?: unknown; }
/** What one object type's activities hold together, in the answer of counts (summary=true). */
interface TypeTotals { objects?: unknown; events?: unknown; links?: unknown; }

export interface Count { name: string; count: number; }
export interface OcelTypeRow {
  type: string;
  objects: number;
  /** Distinct events that involve an object of this type. */
  events: number;
  /** Average number of events an object of this type takes part in. */
  eventsPerObject: number;
  /** Activities by how many events of this type's objects they hold. */
  activities: Count[];
  /** Activities that start / end this type's objects' lives, by objects. */
  starts: Count[];
  ends: Count[];
}
export interface OcelActivityRow {
  name: string;
  events: number;
  /** The object types this activity involves, with the average objects per event. */
  types: { type: string; perEvent: number }[];
}
export interface OcelWaitRow {
  type: string;
  source: string;
  target: string;
  /** How often an object went directly from source to target. */
  count: number;
  /** Median and total waiting time in seconds. */
  median: number;
  total: number;
}
export interface OcelOverview {
  events: number;
  objects: number;
  types: OcelTypeRow[];
  activities: OcelActivityRow[];
  waits: OcelWaitRow[];
  /** The share of all waiting the listed waits hold, per object type. */
  totalWait: number;
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const pairs = (value: unknown): Pair[] => Array.isArray(value) ? value.filter((item): item is Pair => Array.isArray(item) && item.length >= 2) : [];
const numbers = (value: unknown): number[] => Array.isArray(value) ? value.filter((item): item is number => typeof item === "number" && Number.isFinite(item)) : [];
// The app asks for counts (summary=true); a graph with every id holds lists.
const amount = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;
const listed = (value: unknown): number => amount(value) ?? strings(value).length;
const linked = (entry: ActivityEntry & { links?: unknown }): number => amount(entry.links) ?? pairs(entry.total_objects).length;
const byCount = (a: Count, b: Count) => b.count - a.count || a.name.localeCompare(b.name);

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function counts(map: unknown, key: "events" | "unique_objects"): Count[] {
  if (!record(map)) return [];
  return Object.entries(map).map(([name, entry]) => ({ name, count: listed((entry as ActivityEntry)?.[key]) }))
    .filter(item => item.count > 0).sort(byCount);
}

/** The overview of an object-centric DFG result; null when the result is not one. */
export function ocelOverview(result: OcelDiscoveryResult | null | undefined): OcelOverview | null {
  if (!result || result.variant !== "ocdfg" || !record(result.result)) return null;
  const model = result.result;
  const indep = record(model.activities_indep) ? model.activities_indep : {};
  const perType = record(model.activities_ot) ? model.activities_ot : {};
  const typeNames = strings(model.object_types);
  const typeTotals = record(model.type_totals) ? model.type_totals : {};
  let events = 0;
  const activities: OcelActivityRow[] = Object.entries(indep).map(([name, entry]) => {
    const count = listed((entry as ActivityEntry).events);
    events += count;
    const types = typeNames.flatMap(type => {
      const byActivity = perType[type];
      const item = record(byActivity) ? byActivity[name] as ActivityEntry | undefined : undefined;
      const links = item ? linked(item) : 0;
      return links && count ? [{ type, perEvent: links / count }] : [];
    });
    return { name, events: count, types };
  }).sort((a, b) => b.events - a.events || a.name.localeCompare(b.name));
  let objects = 0;
  const types: OcelTypeRow[] = typeNames.map(type => {
    const byActivity = record(perType[type]) ? perType[type] as Record<string, ActivityEntry> : {};
    const seenObjects = new Set<string>(), seenEvents = new Set<string>();
    let links = 0;
    const totals = record(typeTotals[type]) ? typeTotals[type] as TypeTotals : null;
    if (!totals) for (const entry of Object.values(byActivity)) {
      for (const object of strings(entry.unique_objects)) seenObjects.add(object);
      for (const event of strings(entry.events)) seenEvents.add(event);
      links += pairs(entry.total_objects).length;
    }
    const objectCount = amount(totals?.objects) ?? seenObjects.size, eventCount = amount(totals?.events) ?? seenEvents.size;
    links = amount(totals?.links) ?? links;
    objects += objectCount;
    const starts = record(model.start_activities) ? counts(model.start_activities[type], "unique_objects") : [];
    const ends = record(model.end_activities) ? counts(model.end_activities[type], "unique_objects") : [];
    return {
      type, objects: objectCount, events: eventCount,
      eventsPerObject: objectCount ? links / objectCount : 0,
      activities: counts(byActivity, "events"), starts, ends,
    };
  }).sort((a, b) => b.objects - a.objects || a.type.localeCompare(b.type));
  const waits: OcelWaitRow[] = [];
  let totalWait = 0;
  if (record(model.edges)) {
    for (const [type, edges] of Object.entries(model.edges)) {
      if (!record(edges)) continue;
      for (const entry of Object.values(edges) as EdgeEntry[]) {
        if (record(entry.performance)) {
          const { count, total, median } = entry.performance;
          const measured = amount(count), sum = amount(total), middle = amount(median);
          if (!measured || sum === null || middle === null || typeof entry.source_activity !== "string" || typeof entry.target_activity !== "string") continue;
          totalWait += sum;
          waits.push({ type, source: entry.source_activity, target: entry.target_activity, count: Math.max(measured, listed(entry.event_couples)), median: middle, total: sum });
          continue;
        }
        const times = numbers(entry.performance);
        if (!times.length || typeof entry.source_activity !== "string" || typeof entry.target_activity !== "string") continue;
        const total = times.reduce((sum, value) => sum + value, 0);
        totalWait += total;
        waits.push({ type, source: entry.source_activity, target: entry.target_activity, count: Math.max(times.length, pairs(entry.event_couples).length), median: median(times), total });
      }
    }
  }
  waits.sort((a, b) => b.total - a.total || b.count - a.count);
  return { events, objects, types, activities, waits, totalWait };
}

export interface ChangingValueRow {
  type: string;
  attribute: string;
  objects: number;
  changed: number;
  changes: number;
  /** Changes per object it changes for. */
  perObject: number;
  /** Whether nearly every object ends with a value of its own. */
  own: boolean;
  /** The values most objects end with, in words; how many different ones there are where no value stands out. */
  end: string;
}

/** The object attributes that change, those that change most often first. */
export function changingValueRows(values: OcelChangingValue[] | undefined): ChangingValueRow[] {
  return (values ?? []).map(value => {
    const share = (count: number) => { const part = count / Math.max(1, value.objects) * 100; return part > 99 && count < value.objects ? "over 99%" : part < 1 ? "under 1%" : `${Math.round(part)}%`; };
    const top = value.last_values, different = value.different_last_values;
    // Amounts and counters: every object has its own.
    const own = different === null || (top[0]?.[1] ?? 0) < Math.max(2, value.objects * .05);
    return {
      type: value.object_type, attribute: value.attribute, objects: value.objects, changed: value.changed, changes: value.changes,
      perObject: value.changed ? value.changes / value.changed : 0, own,
      end: own ? `${different === null ? "over 1,000" : different.toLocaleString("en-US")} different values`
        : top.map(([text, count]) => `${text || "(empty)"} (${share(count)})`).join(", ") + (different > top.length ? ` and ${(different - top.length).toLocaleString("en-US")} more` : ""),
    };
  }).sort((a, b) => b.changes - a.changes || a.type.localeCompare(b.type) || a.attribute.localeCompare(b.attribute));
}

/**
 * What an object type usually starts with. Of the objects under way when the log begins the first steps are missing: what
 * they start with here is whatever step came next, so the share is that of the others.
 */
export function usualStart(row: OcelTypeRow, underWay: OcelUnderWay | undefined): string {
  const [name, among, of] = underWay ? [underWay.start, underWay.start_objects, underWay.objects - underWay.under_way] : [row.starts[0]?.name, row.starts[0]?.count ?? 0, row.objects];
  return name === undefined ? "—" : `${name} (${Math.round(among / Math.max(1, of) * 100)}%)`;
}

/** Says which objects lack their first steps, those of the type with most of them first; null where none do. */
export function underWayNote(rows: OcelUnderWay[] | undefined): string | null {
  if (!rows?.length) return null;
  const count = (n: number) => n.toLocaleString("en-US");
  const parts = [...rows].sort((a, b) => b.under_way - a.under_way).slice(0, 3).map((row) => `${count(row.under_way)} of the ${count(row.objects)} objects of type “${row.object_type}”`);
  const named = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  const more = rows.length > 3 ? `, and some of ${rows.length - 3} more ${rows.length === 4 ? "type" : "types"},` : "";
  return `${named}${more} were already under way when the log begins. It lacks their first steps, so they look shorter than they were, and “Usually starts with” leaves them out.`;
}
