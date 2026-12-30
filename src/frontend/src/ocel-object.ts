// Round RH: one object of an object-centric log and everything that happened to it. "What about order 99012?" had no page: the
// tables tell of kinds of objects only, and the order had to be found in its kind's own log, which knows nothing of its parcel.
//
// The story of an object is its own steps and, between them, those of the objects that belong to it: the parcel's failed delivery is
// why the order waits. Customers and staff, who are in everything, are named at a step and bring none of their own.
import { countedLog, type FlatLog } from "./ocel-in-short";

export type OcelStoryLog = FlatLog & { ids: string[][] };
export interface OcelObjectId { type: string; id: string }
export interface FoundObject extends OcelObjectId { steps: number; /** Its first and last step (ms). */ first: number; last: number }
export interface FoundObjects { found: FoundObject[]; /** How many more there are. */ more: number }
export interface ObjectStep {
  step: string; time: number;
  /** Whether the object itself is in it. */ own: boolean;
  /** The others in it, those of one kind together. */
  with: { type: string; ids: string[]; more: number }[];
  /** Of its own steps: seconds since the one before; `usual`: what others of its kind typically take there, where it is far off. */
  waited?: number; usual?: number;
  values: [name: string, value: string][];
}
export interface ObjectStory extends OcelObjectId {
  first: number; last: number;
  /** What a typical one of its kind takes, in seconds. */ typical: number;
  values: [name: string, value: string][];
  steps: ObjectStep[]; /** Steps left out at the end. */ more: number;
  /** Objects that belong to it, whose steps are among these; and kinds of which there are too many. */
  beside: OcelObjectId[]; crowded: { type: string; count: number }[];
}

const MOST_FOUND = 12, MOST_STEPS = 200, MOST_OF_A_KIND = 24, MOST_WITH = 6;
/** So many times what others take there, and this part of what its kind takes in all, is told beside a wait. */
const FAR_LONGER = 3, WORTH = 0.05, ENOUGH = 10;

const plain = (text: string) => text.trim().toLowerCase(), timeOf = (text: string) => Date.parse(text);

/** The objects whose id is, begins with or holds the text, in this order. */
export function foundObjects(logs: readonly OcelStoryLog[], asked: string): FoundObjects {
  const text = plain(asked), ranks: { log: OcelStoryLog; place: number; rank: number }[] = [];
  if (!text) return { found: [], more: 0 };
  for (const log of logs) log.traces.forEach(({ case_id }, place) => { const id = plain(case_id), at = id.indexOf(text); if (at >= 0) ranks.push({ log, place, rank: id === text ? 0 : at ? 2 : 1 }); });
  ranks.sort((a, b) => a.rank - b.rank);
  return { found: ranks.slice(0, MOST_FOUND).map(({ log, place }) => { const { case_id: id, events } = log.traces[place]; return { type: log.type, id, steps: events.length, first: timeOf(events[0].timestamp), last: timeOf(events[events.length - 1].timestamp) }; }), more: Math.max(0, ranks.length - MOST_FOUND) };
}

/** Which objects are in each event, by its id. */
interface Members { log: OcelStoryLog; places: number[] }
const held = new WeakMap<OcelStoryLog, Map<string, number[]>>();
function membersOf(log: OcelStoryLog): Map<string, number[]> {
  let own = held.get(log);
  if (!own) { held.set(log, own = new Map()); log.ids.forEach((ids, place) => { for (const id of ids) { const there = own!.get(id); if (!there) own!.set(id, [place]); else if (there[there.length - 1] !== place) there.push(place); } }); }
  return own;
}
const counted = new WeakMap<OcelStoryLog, ReturnType<typeof countedLog>>();
const countsOf = (log: OcelStoryLog) => { let own = counted.get(log); if (!own) counted.set(log, own = countedLog(log)); return own; };
/** `kinds`: what is known of the objects beside it stands with those ("employees", "employees role"). */
const valuesOf = (attributes: Readonly<Record<string, unknown>> | undefined, kinds: readonly string[]): [string, string][] => Object.entries(attributes ?? {}).flatMap(([name, value]): [string, string][] => value === null || value === undefined || value === "" || kinds.some((kind) => name === kind || name.startsWith(`${kind} `)) ? [] : [[name, String(value)]]);

export function objectStory(logs: readonly OcelStoryLog[], { type, id }: OcelObjectId, aside: readonly string[]): ObjectStory | null {
  const log = logs.find((one) => one.type === type), place = log?.traces.findIndex(({ case_id }) => case_id === id) ?? -1;
  if (!log || place < 0) return null;
  const trace = log.traces[place], own = new Set(log.ids[place]), beside: Members[] = [], crowded: ObjectStory["crowded"] = [], events = new Map<string, { log: OcelStoryLog; place: number; at: number; own: boolean }>();
  log.ids[place].forEach((event, at) => { if (!events.has(event)) events.set(event, { log, place, at, own: true }); });
  if (!aside.includes(type)) for (const other of logs) {
    if (aside.includes(other.type)) continue;
    const members = membersOf(other), places = [...new Set([...own].flatMap((event) => members.get(event) ?? []))].filter((at) => other !== log || at !== place);
    if (places.length > MOST_OF_A_KIND) { crowded.push({ type: other.type, count: places.length }); continue; }
    if (places.length) beside.push({ log: other, places });
    for (const there of places) other.ids[there].forEach((event, at) => { if (!events.has(event)) events.set(event, { log: other, place: there, at, own: false }); });
  }
  const kinds = logs.map((one) => one.type), { performance } = countsOf(log), typical = performance!.case_duration!.median, step = (index: number) => trace.events[index].activity;
  const usualAt = (at: number): number | undefined => { const found = performance!.edges!.find(({ source, target }) => source === step(at - 1) && target === step(at)); return found && found.stats.count >= ENOUGH ? found.stats.median : undefined; };
  const steps = [...events].map(([event, { log: from, place: there, at, own: isOwn }]): ObjectStep => {
    const { activity, timestamp, attributes, resource } = from.traces[there].events[at], waited = isOwn && at ? Math.max(0, (timeOf(timestamp) - timeOf(trace.events[at - 1].timestamp)) / 1000) : undefined, usual = waited === undefined ? undefined : usualAt(at);
    const beheld = logs.flatMap((other) => { const ids = (membersOf(other).get(event) ?? []).filter((one) => other !== log || one !== place).map((one) => other.traces[one].case_id); return ids.length ? [{ type: other.type, ids: ids.slice(0, MOST_WITH), more: Math.max(0, ids.length - MOST_WITH) }] : []; });
    const far = waited !== undefined && usual !== undefined && waited > FAR_LONGER * usual && waited - usual > WORTH * typical;
    return { step: from.names[activity], time: timeOf(timestamp), own: isOwn, with: beheld, values: [...(resource && !beheld.some(({ ids }) => ids.includes(resource)) ? [["Done by", resource] as [string, string]] : []), ...valuesOf(attributes, kinds)],
      ...(waited === undefined ? {} : { waited }), ...(far ? { usual } : {}) };
  }).sort((a, b) => a.time - b.time);
  return { type, id, first: timeOf(trace.events[0].timestamp), last: timeOf(trace.events[trace.events.length - 1].timestamp), typical, values: valuesOf(trace.attributes, beside.map(({ log: other }) => other.type)), steps: steps.slice(0, MOST_STEPS), more: Math.max(0, steps.length - MOST_STEPS),
    beside: beside.flatMap(({ log: other, places }) => places.map((at) => ({ type: other.type, id: other.traces[at].case_id }))), crowded };
}

/** Objects by their ids with all that belongs to them, and the ids the logs do not have. */
export interface OwnObjects { ids: string[]; missing: string[] }

/** Round RH: orders with their items, parcels and invoices, to be kept as a log. Of `aside`, and of kinds an object shares with very many, none come along. */
export function withWhatBelongs(logs: readonly OcelStoryLog[], asked: readonly string[], aside: readonly string[]): OwnObjects {
  const ids = new Set<string>(), missing: string[] = [];
  for (const id of asked) {
    let known = false;
    for (const log of logs) {
      const place = log.traces.findIndex(({ case_id }) => case_id === id);
      if (place < 0) continue;
      known = true; ids.add(id);
      if (aside.includes(log.type)) continue;
      for (const other of logs) {
        if (aside.includes(other.type)) continue;
        const members = membersOf(other), places = new Set(log.ids[place].flatMap((event) => members.get(event) ?? []));
        if (places.size <= MOST_OF_A_KIND) for (const there of places) ids.add(other.traces[there].case_id);
      }
    }
    if (!known) missing.push(id);
  }
  return { ids: [...ids], missing };
}
