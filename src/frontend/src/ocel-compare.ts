// Round RH: two object-centric logs held against each other, a kind of object at a time. The page compared their graphs: a fitness,
// and which steps and links only one of them has. That deliveries take two days longer since March, or that a third of the orders
// is not confirmed any more, it could not say, while two case logs are told of in sentences.
//
// Each kind's objects are read as the log they open as (ocel-in-short.ts), and the two logs of a kind are compared as Compare
// compares two exports (useComparison.ts): cases that began in the one and go on in the other are read on from there, and those
// still running are held to what the others had done by then.
import { runningCaseSlices } from "./case-target";
import { calendarSeconds } from "./calendar-seconds";
import { begunBesideSlices } from "./begun-beside";
import { compareSlices, comparisonLines, mostlyOpen, tooSoonToTell, withEvery, type Comparison, type GroupName, type Pair } from "./compare";
import { heldPairSlices } from "./every-beside";
import { casesOfLogSlices, flatSpan, joinLogSlices, type FlatCases } from "./flat-cases";
import { UTC_CLOCK } from "./log-clock";
import { missingInTable } from "./missing-values";
import { severalOf, type FlatLog, type OcelLine } from "./ocel-in-short";
import { shareText } from "./share-words";
import { slowBesideSlices } from "./slow-where";
import type { Slices } from "./slices";
import { longDuration } from "./timing-overview";

/** Lines told of one kind of object; the two logs of the kind opened side by side tell the rest. */
export const MOST_COMPARED = 5;
export interface OcelComparedKind {
  /** The kind as the open log calls it, and as the other one does. */
  type: string; other: string;
  /** Of the log that is told of first, then of the one it is held against. */
  objects: Pair<number>;
  /** Steps of an average object, and what a typical one takes from its first to its last, in seconds; null where too many still run to say. */
  steps: Pair<number>; took: Pair<number> | null;
  /** Nothing about them differs beyond chance. */
  alike: boolean;
  lines: OcelLine[]; more: number;
}
/** What the two logs are as a whole. */
export interface OcelComparedAll {
  /** The other log ends later than the open one: it is told of first, held against the open one. */
  otherFirst: boolean;
  /** When each begins and ends (ms), the open log's first; null without a time. */
  spans: Pair<readonly [number, number] | null>;
  /** Steps only the open log has, and only the other one. */
  only: Pair<readonly string[]>;
}

/** Of kinds, steps and logs: "Purchase_Order" of one export is "purchase order" of the next. */
export const plainKind = (name: string): string => name.trim().replace(/[\s_-]+/g, " ").toLowerCase();

function spanOfLogs(logs: readonly FlatLog[]): readonly [number, number] | null {
  let first = Infinity, last = -Infinity;
  for (const { traces } of logs) for (const { events } of traces) { const begun = Date.parse(events[0].timestamp), ended = Date.parse(events[events.length - 1].timestamp); if (begun < first) first = begun; if (ended > last) last = ended; }
  return first <= last ? [first, last] : null;
}
/** The two logs, all their kinds read: which is told of first, and what steps only one of them has. */
export function compareAll(own: readonly FlatLog[], others: readonly FlatLog[]): OcelComparedAll {
  const spans = [spanOfLogs(own), spanOfLogs(others)] as const, stepsOf = (logs: readonly FlatLog[]) => new Map(logs.flatMap(({ names }) => names.map((name) => [plainKind(name), name])));
  const [here, there] = [stepsOf(own), stepsOf(others)], onlyIn = (steps: Map<string, string>, beside: Map<string, string>) => [...steps].flatMap(([key, name]) => beside.has(key) ? [] : [name]);
  return { otherFirst: (spans[1]?.[1] ?? -Infinity) > (spans[0]?.[1] ?? -Infinity), spans, only: [onlyIn(here, there), onlyIn(there, here)] };
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** The steps a line names; the logs' names are no steps. */
const named = (line: OcelLine, but: readonly string[]): string[] => [...line.map((run) => typeof run === "string" ? run : run.b).join("").matchAll(/“([^”]*)”/g)].map(([, name]) => name).filter((name) => !but.includes(name));

/** One kind's objects of two logs, those of `logs[0]` told of first. `told`: steps only one of the logs has, which stand above all kinds. */
export function* compareKindSlices({ type, names, logs, told }: { type: string; names: Pair<string>; logs: Pair<FlatLog>; told: readonly string[] }): Slices<Omit<OcelComparedKind, "other">> {
  const tables: Pair<FlatCases> = [yield* casesOfLogSlices(logs[0].traces, logs[0].names), yield* casesOfLogSlices(logs[1].traces, logs[1].names)], joined = yield* joinLogSlices({ table: tables[0], clock: UTC_CLOCK }, { table: tables[1], clock: UTC_CLOCK });
  const own = tables[0].ids.length, size = joined.table.ids.length, read = yield* begunBesideSlices(joined.table, [own, size]), table = read.table, running = new Uint8Array(size);
  running.set(yield* runningCaseSlices(tables[0])); running.set(yield* runningCaseSlices(tables[1]), own);
  const logEnds = [{ until: own, end: flatSpan(tables[0])?.[1] ?? NaN }, { until: size, end: flatSpan(tables[1])?.[1] ?? NaN }];
  const held = yield* heldPairSlices({ table, sides: joined.sides, read, logs: tables, names, running, targets: [], logEnds, measure: calendarSeconds, duration: longDuration });
  const found = yield* compareSlices(held.asFar?.table ?? table, held.sides, calendarSeconds, [], null, null, [], held.asFar?.running ?? running, yield* missingInTable(table));
  const steps = tables.map(({ ids, steps: all }) => all.length / Math.max(1, ids.length)) as unknown as Pair<number>, base = { type, objects: [own, size - own] as const, steps };
  if (!found) return { ...base, took: null, alike: false, lines: [], more: 0 };
  const whole = withEvery({ ...found, ...(held.kinds ? { byLog: held.kinds } : {}), ...(held.within ? { within: held.within } : {}) }, held.sides, joined.sides, null), slow = held.soon ? null : yield* slowBesideSlices({ table, running }, held.sides, calendarSeconds, null);
  const compared: Comparison = held.soon ? tooSoonToTell(whole, held.soon) : slow ? { ...whole, slow } : whole;
  // The sentences are those of case logs; what stands in quotes is the log's own.
  const inItsWords = (text: string) => text.replace(" are cases with ", " have ").split(/(“[^”]*”)/).map((part) => part.startsWith("“") ? part : part.replace(/\bcases\b/g, severalOf(type)).replace(/\bCases\b/g, upper(severalOf(type)))).join("");
  const words = (name: string): GroupName => ({ short: name, words: `the ${severalOf(type)} of “${name}”` });
  const lines = comparisonLines(compared, [words(names[0]), words(names[1])], { duration: longDuration, share: shareText, given: null }).map(({ text }) => text.map((run) => typeof run === "string" ? inItsWords(run) : { ...run, b: inItsWords(run.b) }) as OcelLine);
  // What a step only one log has does to the shares is not told again of every kind that goes through it.
  const news = lines.filter((line) => { const steps = named(line, names); return !steps.length || steps.some((step) => !told.includes(step)); }), open = mostlyOpen(compared);
  return { ...base, took: open || compared.far ? null : [compared.groups[0].median, compared.groups[1].median], alike: !open && !compared.far && !compared.durationsApart && !compared.meansApart && news.every((line) => !named(line, names).length),
    lines: news.slice(0, MOST_COMPARED), more: Math.max(0, news.length - MOST_COMPARED) };
}
