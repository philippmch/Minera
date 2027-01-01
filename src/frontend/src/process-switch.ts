// Round SO: a log that holds several processes, and the way from one of them to the next.
//
// A hospital's log held emergencies, planned surgery and a day clinic. The Event log said so and offered to keep one of them; Process
// models drew 22 of 25 steps as "one or the other, again and again", Conformance found that 99% of the cases fit that, and Rules looked
// for what all three keep to. Each of the three by itself had a clear diagram, rules of its own and a cause nobody was told of. Who began
// on one of those views never read the line on the Event log, and the way from the first process to the second was clearing a filter,
// going back there, and keeping the next.
import type { FilterOptions } from "./api";
import { leavesOut } from "./app-logic";
import { saysNothing } from "./attribute-breakdown";
import { NO_VALUE } from "./case-columns";
import { runningCaseSlices } from "./case-target";
import { fewestOf } from "./chance";
import { flatSpan, type FlatCases } from "./flat-cases";
import { kindWaySlices } from "./kind-ways";
import { countedOfSlices } from "./over-time";
import { inChunks, sharedSlices, type Slices } from "./slices";

/** The processes of a log: the values of the column that tells them apart, those with the most cases first. */
export interface Processes { label: string; /** The column as a condition of the filters names it. */ key: string; of: readonly { value: string; cases: number }[]; all: number; }

/** Those of the log as opened (`table`); null for a log of one process. Found once a log. */
export const processSlices = (table: FlatCases): Slices<Processes | null> => processesOf(table, [], () => findProcesses(table));
const processesOf = sharedSlices<Processes | null>();

function* findProcesses(table: FlatCases): Slices<Processes | null> {
  if (!table.columns?.size) return null;
  const end = flatSpan(table)?.[1] ?? NaN;
  // The same cases are asked as for "In short", so that both say it or neither.
  const ways = yield* kindWaySlices(yield* countedOfSlices({ table, running: yield* runningCaseSlices(table, end), end }));
  if (!ways?.key || !ways.level) return null;
  const column = table.columns.get(`${ways.level}:${ways.key}`);
  if (!column) return null;
  const held = new Int32Array(column.values.length), size = table.ids.length, fewest = fewestOf(size);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (column.of[index] !== NO_VALUE) held[column.of[index]]++; });
  const of = column.values.flatMap((value, at) => held[at] >= fewest && !saysNothing(value) ? [{ value, cases: held[at] }] : []).sort((a, b) => b.cases - a.cases);
  return of.length > 1 ? { label: ways.label, key: ways.level === "case" ? `case:${ways.key}` : ways.key, of, all: size } : null;
}

const own = (key: string) => key.startsWith("case:") ? key.slice(5) : null;

/** The filters without any on the column that tells the processes apart; those on one step's value there stay. */
export function withoutProcess(applied: FilterOptions | null, key: string): FilterOptions {
  const filters: FilterOptions = { ...applied }, conditions = filters.attributeConditions?.filter((condition) => condition.key !== key || condition.activity);
  if (filters.attributeConditions) { if (conditions!.length) filters.attributeConditions = conditions; else delete filters.attributeConditions; }
  if (filters.caseAttributeKey !== undefined && filters.caseAttributeKey === own(key)) { delete filters.caseAttributeKey; delete filters.keepCaseAttributeValues; delete filters.removeCaseAttributeValues; delete filters.caseAttributeValuesText; }
  if (filters.attributeKey === key && filters.attributeMode === "traces" && !filters.attributeActivity) { delete filters.attributeKey; delete filters.attributeMode; delete filters.keepAttributeValues; delete filters.removeAttributeValues; delete filters.attributeValuesText; }
  return filters;
}

/** The filters with this process alone, or with all of them (null); whatever else is filtered stays. */
export function withProcess(applied: FilterOptions | null, { key }: Pick<Processes, "key">, value: string | null): FilterOptions {
  const rest = withoutProcess(applied, key);
  return value === null ? rest : { ...rest, attributeConditions: [...rest.attributeConditions ?? [], { key, keep: [value] }] };
}

/** Which processes the filters leave: all of them (null), or these. */
export function shownProcesses(applied: FilterOptions | null, { key, of }: Processes): ReadonlySet<string> | null {
  const kept: (readonly string[])[] = [], left: string[] = [], add = (keep?: readonly string[], remove?: readonly string[]) => { if (keep?.length) kept.push(keep); left.push(...remove ?? []); };
  for (const condition of applied?.attributeConditions ?? []) if (condition.key === key && !condition.activity) add(condition.keep, condition.remove);
  if (applied?.caseAttributeKey !== undefined && applied.caseAttributeKey === own(key)) add(applied.keepCaseAttributeValues, applied.removeCaseAttributeValues);
  if (applied?.attributeKey === key && applied.attributeMode === "traces" && !applied.attributeActivity) add(applied.keepAttributeValues, applied.removeAttributeValues);
  if (!kept.length && !left.length) return null;
  return new Set(of.map(({ value }) => value).filter((value) => kept.every((values) => values.includes(value)) && !left.includes(value)));
}

/** The processes by the names their values are given by now: those renamed to one are one. Null where one is left. */
export function namedProcesses(processes: Processes, { renameValues }: Pick<FilterOptions, "renameValues">): Processes | null {
  const names = new Map((renameValues ?? []).filter(([key]) => key === processes.key).map(([, from, to]) => [from, to]));
  if (!names.size) return processes;
  const held = new Map<string, number>();
  for (const { value, cases } of processes.of) { const name = names.get(value) ?? value; held.set(name, (held.get(name) ?? 0) + cases); }
  return held.size > 1 ? { ...processes, of: [...held].map(([value, cases]) => ({ value, cases })).sort((a, b) => b.cases - a.cases) } : null;
}

/** Whether the numbers of cases beside the names are those a click shows: nothing else is filtered. */
export const nothingElse = (applied: FilterOptions | null, key: string): boolean => !leavesOut(withoutProcess(applied, key));

/** What one process by itself tells on a view that all together do not. */
export const WHY_ONE: Readonly<Partial<Record<string, string>>> = {
  log: "“In short” is about all of them together. Pick one and it says what stands out in that one.",
  report: "The report is about all of them together. Pick one for a report on that one.",
  model: "The diagram is of all of them together. Pick one to see how it goes by itself.",
  conformance: "All of them are held against one model together, which then allows nearly anything. Pick one to check it by itself.",
  rules: "Found below is what holds for all of them together. Pick one to find its own rules, and what comes of leaving a step out.",
};
