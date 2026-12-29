// Round PY: the values of an object-centric log's objects over time ("/api/ocel/object-values"): how many orders wait at
// which status, what a depot has in stock, how long objects stay at a value. An object counts from its first event until the
// step that ends it, so that what is long done does not pile up.

import { backendFetch } from "./backend-fetch";
import { appendOcelLog, nameAnsweredOcelLog } from "./ocel-log-upload";
import { ocelFileOf } from "./ocel-io";
import { markObjectCentricFile } from "./json-table";

export interface OcelAttributeAbout { attribute: string; numbers: boolean; /** Null: more than a thousand. */ different: number | null; changes: number }
export interface OcelTypeAttributes { object_type: string; objects: number; attributes: OcelAttributeAbout[] }

export interface OcelValueSeries {
  /** Null for the objects without any value, or, with `others`, for the values that have no series of their own. */
  value: string | null;
  others?: number;
  /** How many objects have it, on average over each period. */
  average: number[];
  /** Times it gave way to another value, and how long it lasted then: half of the times, nine out of ten. */
  left: number; typical_s: number | null; long_s: number | null;
  /** Objects still going on that have it when the log ends, and since when half of them do. */
  now: number; waiting_s: number | null;
  /** Objects that are over and ended with it. */
  ended: number;
}
export interface OcelValueLine { object: string; last: number | null; average: (number | null)[] }
export interface OcelValueHistory {
  object_type: string; attribute: string;
  /** "own": nearly every object has a value of its own, and there is nothing to draw. */
  kind: "values" | "numbers" | "own";
  objects: number; in_progress: number; without_value: number;
  ended_by: string[];
  step_ms: number; end_ms: number; starts_ms: number[];
  values?: OcelValueSeries[];
  least?: number; most?: number; total?: number[]; having_it?: number[]; lines?: OcelValueLine[];
  different: number;
  /** Values with how many objects ever had them, had them first, and have them last. */
  choices: [value: string, ever: number, first: number, last: number][];
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

async function ask(file: File, query: string, family: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const form = new FormData();
  appendOcelLog(form, file, file.name);
  const response = await backendFetch(`/api/ocel/object-values${query}`, { method: "POST", body: form, ...(signal ? { signal } : {}) });
  const answer: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(record(answer) && answer.error ? String(answer.error) : `The server answered with ${response.status}.`);
  if (!record(answer) || answer.family !== family) throw new Error("The server's answer about the objects' values cannot be read.");
  return answer;
}

/** The object types with the attributes that have values. */
export async function requestOcelAttributes(file: File, signal?: AbortSignal): Promise<OcelTypeAttributes[]> {
  return (await ask(file, "", "OCEL_OBJECT_ATTRIBUTES", signal)).types as OcelTypeAttributes[];
}

/** Round QB: what a log of some objects cannot tell by itself: the steps that end an object of the type in the log they were
    taken from, and when that one ends. Repairs that all wait for their part end with the same step, as if it ended them. */
interface WholeLog { type: string; ended_by: readonly string[]; end_ms: number }
/** For a log opened here the log it was taken from, for any other what its chart said last. */
const takenFrom = new WeakMap<File, WholeLog>(), charted = new WeakMap<File, WholeLog>();
function ofWhole(file: File, type: string): Record<string, string> {
  const whole = takenFrom.get(file);
  return whole?.type === type ? { ended_by_json: JSON.stringify(whole.ended_by), until_ms: String(whole.end_ms) } : {};
}

export async function requestOcelValueHistory(file: File, type: string, attribute: string, signal?: AbortSignal): Promise<OcelValueHistory> {
  const history = await ask(file, `?${new URLSearchParams({ object_type: type, attribute_key: attribute, ...ofWhole(file, type) })}`, "OCEL_VALUE_HISTORY", signal) as unknown as OcelValueHistory;
  charted.set(file, { type, ended_by: history.ended_by, end_ms: history.end_ms });
  return history;
}

export interface OcelValueGroup {
  /** A value, or an object's id; numbers have limits instead (null: none on that side). */
  name?: string; from?: number | null; below?: number | null;
  objects: number;
  /** By value (OcelValueReasons.values): how often it gave way to another one, and how long it usually lasted, in seconds. */
  stays: ([times: number, typical_s: number] | null)[];
  /** By pair of OcelValueReasons.turns: the share that goes on from the one value to the other. */
  shares: (number | null)[];
}
/** A way to part the objects: by an attribute of theirs, by the object of another type they are with, or by its attribute. */
export interface OcelValueDimension { type: string | null; attribute: string | null; different: number; groups: OcelValueGroup[] }
export interface OcelValueFinding {
  value: string;
  /** With it the figures are the shares that go on to this value, without it seconds. */
  next?: string;
  /** Round QA: with it they are the shares that still have the value when the log ends, for longer than these seconds (as hardly any had it before). */
  still_s?: number;
  dimension: number;
  name?: string; from?: number;
  count: number; others: number; typical: number; others_typical: number;
}
export interface OcelValueReasons {
  values: { value: string; times: number; left: number; begins: [step: string, times: number][]; next: [value: string | null, times: number][] }[];
  /** What is told to come more often after a value. */
  turns: [value: string, next: string][];
  dimensions: OcelValueDimension[];
  findings: OcelValueFinding[];
}

/** What the values begin with and give way to, and whose last longer or go another way. */
export async function requestOcelValueReasons(file: File, type: string, attribute: string, signal?: AbortSignal): Promise<OcelValueReasons> {
  return await ask(file, `?${new URLSearchParams({ object_type: type, attribute_key: attribute, reasons: "true", ...ofWhole(file, type) })}`, "OCEL_VALUE_REASONS", signal) as unknown as OcelValueReasons;
}

const figure = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 6 });
/** "customer's contract", "workshop", "brand". */
export const dimensionName = ({ type, attribute }: Pick<OcelValueDimension, "type" | "attribute">): string => type === null ? attribute ?? "" : attribute === null ? type : `${type}’s ${attribute}`;
export function groupName({ name, from, below }: Pick<OcelValueGroup, "name" | "from" | "below">): string {
  if (name !== undefined) return name || "(empty)";
  if (typeof from !== "number") return `under ${figure(below ?? 0)}`;
  return typeof below === "number" ? `${figure(from)} to under ${figure(below)}` : `${figure(from)} or more`;
}
/** "where the brand is Norda", "with workshop Essen". */
export const whereGroup = (dimension: Pick<OcelValueDimension, "type" | "attribute">, group: Pick<OcelValueGroup, "name" | "from" | "below">): string =>
  dimension.attribute === null ? `with ${dimension.type} ${groupName(group)}` : `where the ${dimensionName(dimension)} is ${groupName(group)}`;
export const percent = (share: number) => share > 0 && share < 0.01 ? "under 1%" : `${Math.round(share * 100)}%`;
/** What a difference is, in words; `lasts` writes a number of seconds. */
export function findingText(finding: OcelValueFinding, dimensions: readonly OcelValueDimension[], lasts: (seconds: number) => string): string {
  const where = whereGroup(dimensions[finding.dimension], finding);
  if (finding.still_s !== undefined) return `${percent(finding.typical)} of those that come to “${finding.value}” ${where} are still there after more than ${lasts(finding.still_s)}, otherwise ${percent(finding.others_typical)}.`;
  return finding.next === undefined
    ? `“${finding.value}” usually lasts ${lasts(finding.typical)} ${where}, otherwise ${lasts(finding.others_typical)}.`
    : `After “${finding.value}” comes “${finding.next}” in ${percent(finding.typical)} ${where}, otherwise in ${percent(finding.others_typical)}.`;
}
/** The most frequent ones, as "Repair 92%, Test 8%"; one that nearly always comes stands without a share. */
export function mostly(counts: readonly (readonly [string | null, number])[], of: number, none = "no value"): string {
  const told = counts.filter(([, times]) => times >= of * 0.05 || times === counts[0][1]);
  return told.map(([name, times]) => `${name ?? none}${times >= of * 0.95 ? "" : ` ${percent(times / of)}`}`).join(", ");
}

/** What a filter leaves of the log, as a log to open; `called` ends its name. */
async function openedLog(file: File, asked: Record<string, string>, called: string, signal?: AbortSignal): Promise<File> {
  const form = new FormData();
  appendOcelLog(form, file, file.name);
  const query = new URLSearchParams({ ...asked, output: "0", open_output: "true" });
  const response = await backendFetch(`/api/ocel/filter?${query}`, { method: "POST", body: form, ...(signal ? { signal } : {}) });
  if (!response.ok) {
    const answer: unknown = await response.json().catch(() => null);
    throw new Error(record(answer) && answer.error ? String(answer.error) : `The server answered with ${response.status}.`);
  }
  const log = await ocelFileOf(response);
  signal?.throwIfAborted();
  if (!log) throw new Error("The server's log of these objects cannot be read.");
  const base = file.name.replace(/\.gz$/i, "").replace(/\.[^.]+$/, "");
  const named = new File([log], `${base} (${asked.object_type}, ${called.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").slice(0, 60)}).json${log.type === "application/gzip" ? ".gz" : ""}`, { type: log.type });
  const known = takenFrom.get(file), whole = known?.type === asked.object_type ? known : charted.get(file);
  if (whole?.type === asked.object_type) takenFrom.set(named, whole);
  markObjectCentricFile(named);
  nameAnsweredOcelLog(named, response);
  return named;
}

/** The objects of a type that end with a value, their events and the other objects in these. */
export const ocelLogOfValue = (file: File, type: string, attribute: string, value: string, signal?: AbortSignal): Promise<File> =>
  openedLog(file, { variant: "object_values", object_type: type, attribute_key: attribute, values_json: JSON.stringify([value]), moment: "last" }, value || `no ${attribute}`, signal);

/** Round QA: the filter for the objects a finding speaks of. */
export function findingFilter(type: string, attribute: string, finding: OcelValueFinding, dimensions: readonly OcelValueDimension[]): Record<string, string> {
  const by = dimensions[finding.dimension];
  return {
    variant: "object_value_group", object_type: type, attribute_key: attribute, value: finding.value,
    ...(finding.next === undefined ? {} : { next: finding.next }), ...(finding.still_s === undefined ? {} : { still: "true" }),
    ...(by.type === null ? {} : { by_type: by.type }), ...(by.attribute === null ? {} : { by_attribute: by.attribute }),
    ...(finding.name === undefined ? { by_from: String(finding.from) } : { by_name: finding.name }),
  };
}
export const ocelLogOfFinding = (file: File, type: string, attribute: string, finding: OcelValueFinding, dimensions: readonly OcelValueDimension[], signal?: AbortSignal): Promise<File> =>
  openedLog(file, { ...findingFilter(type, attribute, finding, dimensions), ...ofWhole(file, type) }, `${finding.value}${finding.next === undefined ? "" : ` to ${finding.next}`}, ${groupName(finding)}`, signal);

const HOUR = 3_600_000, DAY = 24 * HOUR;
const month = (date: Date) => date.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
const two = (value: number) => String(value).padStart(2, "0");

/** What a period is called under the chart, and in full beside it. */
export function periodName(start: number, step: number, full = false): string {
  const date = new Date(start), day = `${date.getUTCDate()} ${month(date)}`, clock = `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}${step < 60_000 ? `:${two(date.getUTCSeconds())}` : ""}`;
  if (step >= 364 * DAY) return full ? `${day} ${date.getUTCFullYear()}` : String(date.getUTCFullYear());
  if (step >= 28 * DAY) return `${full ? `${day} ` : `${month(date)} `}${date.getUTCFullYear()}`;
  if (step >= DAY) return full ? `${step >= 7 * DAY ? `${step / DAY} days from ` : step > DAY ? `${step / DAY} days from ` : ""}${day} ${date.getUTCFullYear()}` : day;
  return full ? `${day} ${date.getUTCFullYear()}, ${clock}` : date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && step >= 60_000 ? day : `${day}, ${clock}`;
}
/** "day", "week", "6 hours": what a figure is the average of. */
export function periodLength(step: number): string {
  const [size, name] = step % (7 * DAY) === 0 ? [7 * DAY, "week"] : step % DAY === 0 ? [DAY, "day"] : step % HOUR === 0 ? [HOUR, "hour"] : step % 60_000 === 0 ? [60_000, "minute"] : [1000, "second"];
  return step === size ? name : `${step / (size as number)} ${name}s`;
}

export interface ChartBox { left: number; right: number; top: number; floor: number }
/** Where each period begins on the axis, and the end. */
export function periodPlaces({ starts_ms, end_ms }: Pick<OcelValueHistory, "starts_ms" | "end_ms">, box: ChartBox): number[] {
  const from = starts_ms[0], length = Math.max(1, end_ms - from);
  return [...starts_ms, end_ms].map((time) => box.left + (time - from) / length * (box.right - box.left));
}
/** Which periods, about `most` of them, have their name under the chart, and what the names tell apart (periodName's step). */
export function namedPeriods({ starts_ms, step_ms }: Pick<OcelValueHistory, "starts_ms" | "step_ms">, places: readonly number[], most: number): { at: number[]; step: number } {
  const count = starts_ms.length;
  let every = Math.max(1, Math.ceil(count / most)), first = 0, step = step_ms;
  if (step_ms < DAY && every * step_ms >= DAY) {
    // Names a day or more apart say the day alone, where it begins.
    const day = DAY / step_ms;
    every = Math.ceil(every / day) * day;
    first = Math.max(0, starts_ms.findIndex((start) => start % DAY === 0));
    step = DAY;
  }
  const at = Array.from({ length: Math.ceil((count - first) / every) }, (_, index) => first + index * every);
  // The first period may be cut short by the start of the log: its name would run into the next one.
  return { at: at.length > 1 && places[at[1]] - places[at[0]] < (places[count] - places[0]) / most * 0.7 ? at.slice(1) : at, step };
}

/** The series one on top of the other, each as the outline of its steps; and the height of all. */
export function stackedSteps(series: readonly (readonly number[])[], places: readonly number[], box: ChartBox): { top: number; paths: string[] } {
  const count = places.length - 1, sums = new Array<number>(count).fill(0);
  const levels = series.map((values) => { const under = [...sums]; values.forEach((value, index) => { sums[index] += value; }); return { under, over: [...sums] }; });
  const top = Math.max(0, ...sums) || 1, y = (value: number) => (box.floor - value / top * (box.floor - box.top)).toFixed(1);
  return {
    top: Math.max(0, ...sums),
    paths: levels.map(({ under, over }) => {
      let path = "";
      for (let index = 0; index < count; index++) path += `${index ? "L" : "M"}${places[index].toFixed(1)},${y(over[index])}L${places[index + 1].toFixed(1)},${y(over[index])}`;
      for (let index = count - 1; index >= 0; index--) path += `L${places[index + 1].toFixed(1)},${y(under[index])}L${places[index].toFixed(1)},${y(under[index])}`;
      return `${path}Z`;
    }),
  };
}

/** A line through the middles of the periods, broken where there is nothing. */
export function linePath(values: readonly (number | null)[], places: readonly number[], box: ChartBox, [low, high]: readonly [number, number]): string {
  let drawn = false, path = "";
  values.forEach((value, index) => {
    if (value === null) { drawn = false; return; }
    path += `${drawn ? "L" : "M"}${((places[index] + places[index + 1]) / 2).toFixed(1)},${(box.floor - (value - low) / (high - low || 1) * (box.floor - box.top)).toFixed(1)}`;
    drawn = true;
  });
  return path;
}
/** From zero, unless the values lie far from it (a mileage of 280,000 to 290,000 would be a flat line). */
export function lineRange(series: readonly (readonly (number | null)[])[]): [number, number] {
  let low = Infinity, high = -Infinity;
  for (const values of series) for (const value of values) if (value !== null) { if (value < low) low = value; if (value > high) high = value; }
  if (low === Infinity) return [0, 1];
  if (low > 0 && high - low > high * 0.5) low = 0;
  if (high < 0 && high - low > -low * 0.5) high = 0;
  return low === high ? [Math.min(0, low), Math.max(high, 0) || 1] : [low, high];
}

export const valueName = ({ value, others }: Pick<OcelValueSeries, "value" | "others">): string =>
  others !== undefined ? `${others.toLocaleString("en-US")} other ${others === 1 ? "value" : "values"}` : value ?? "no value yet";
export const amount = (value: number | null): string => value === null || !Number.isFinite(value) ? "—" : value.toLocaleString("en-US", { maximumFractionDigits: Math.abs(value) >= 100 ? 0 : Math.abs(value) >= 10 ? 1 : 2 });

const listed = (names: readonly string[]) => names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : names[0];
/** From when to when an object counts. */
export function countedFrom({ object_type, ended_by, objects, in_progress }: OcelValueHistory): string {
  if (!ended_by.length || in_progress === objects) return `Each ${object_type} counts from its first event on.`;
  return `A ${object_type} counts from its first event until its last ${listed(ended_by.slice(0, 3).map((step) => `“${step}”`))}${ended_by.length > 3 ? " or a rarer last step" : ""}.`;
}
