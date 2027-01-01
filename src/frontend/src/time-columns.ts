// Round LM-C235: which of the reader's own columns (added-columns.ts) are a time, or are told by one. "Cases with 12 days or
// more from order to delivery take longer" says nothing, nor does it that the late ones do: they are left out of what goes
// with longer cases, as a log's own "made_sla" is. Set for the open log as end-marks.ts is, and sent to the helpers.
import type { AddedColumn } from "./added-columns";
import type { CaseMoment } from "./case-conditions";

export interface TimeColumns {
  /** Hold a time themselves. */
  times: readonly string[];
  /** Say something that follows from one ("Late"). */
  judged: readonly string[];
  /** Round LM-C239: times from step to step ("Since the step before"), which come to how long the case took. */
  between: readonly string[];
  /** And what says which steps a case takes: how often one was done so far, which one came before. */
  ways: readonly string[];
  /** Round LM-C348: which count the earlier cases with the same value of another column, or the time since the last, by that column. Round LM-C349: or say what the last one was like. */
  earlier?: ReadonlyMap<string, string>;
}
const NONE: TimeColumns = { times: [], judged: [], between: [], ways: [] };
let shown = NONE;

export const shownTimeColumns = (): TimeColumns => shown;
export function showTimeColumns(columns: TimeColumns | undefined): void { shown = columns ?? NONE; }
export const holdsTime = (name: string): boolean => shown.times.includes(name);
export const timeBetweenSteps = (name: string): boolean => shown.between.includes(name);
export const saysWay = (name: string): boolean => shown.ways.includes(name);
/** The column whose earlier cases it counts ("Earlier cases with this Customer": "case:Customer"). */
export const earlierOf = (name: string): string | undefined => shown.earlier?.get(name);
export const judgedByTime = (name: string): boolean => shown.judged.includes(name);

/** What a column counts of the earlier cases with the same value of another one. */
export const OF_EARLIER: ReadonlySet<string> = new Set(["earlier", "since", "took", "streak"]);
const TIMED: ReadonlySet<string> = new Set(["duration", "span", "gap"]);
export function timeColumnsOf(columns: readonly AddedColumn[] | undefined): TimeColumns {
  if (!columns?.length) return NONE;
  const times = new Set<string>(), judged = new Set<string>(), between = new Set<string>(), ways = new Set<string>(), earlier = new Map<string, string>();
  const among = (names: ReadonlySet<string>, key: string | undefined) => key !== undefined && names.has(key.replace(/^case:(?=.)/, "")), told = (key: string | undefined) => among(times, key) || among(judged, key);
  const ofStep = (of: CaseMoment | undefined) => of !== undefined && of.kind !== "column" && of.kind !== "date";
  for (const { name, kind, each, rules = [], terms = [], key, beside, among: whose } of columns) {
    if (each && terms.some((term) => term.kind === "time" ? ofStep(term.from) && ofStep(term.to) : among(between, term.key))) between.add(name);
    if (each && (beside && key === "concept:name" || among(ways, key) || terms.some((term) => term.kind === "turn" || term.kind === "place" || among(ways, term.key))
      || rules.some(({ when }) => when.some((line) => line.some((condition) => condition.kind === "repeated" || condition.kind === "beside" || among(ways, condition.key)))))) ways.add(name);
    if (kind === "previous") earlier.set(name, whose ?? "");
    if (kind === "number" && terms.length === 1 && OF_EARLIER.has(terms[0].kind)) earlier.set(name, terms[0].key ?? "");
    if (kind === "number" && terms.some((term) => term.kind === "time" || told(term.key))) times.add(name);
    if (kind === "rules" && rules.some(({ when }) => when.some((line) => line.some((condition) => TIMED.has(condition.kind) || condition.measure === "time" || told(condition.key) || told(condition.otherKey))))) judged.add(name);
  }
  return { times: [...times], judged: [...judged], between: [...between], ways: [...ways], ...(earlier.size ? { earlier } : {}) };
}
