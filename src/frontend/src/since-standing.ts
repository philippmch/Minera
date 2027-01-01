// Round LM-C358: where the open cases of two exports stand, and which of those open then have not been touched since.
//
// Whoever exports the open purchase orders every Wednesday sees 722 of them one week and 741 the next, and asks where they pile up and which have not
// moved. Compare said how many had a step since, and at which steps the others stand, but not that 230 wait for their goods now where 205 did, nor that
// none of the 55 of one supplier had theirs in that week, where half of the others' came.
import { kindColumns, NO_VALUE } from "./case-columns";
import { saysNothing } from "./attribute-breakdown";
import { beyondLuck, errorsAmong } from "./chance";
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";

/** A step open cases stand at in either export. */
export interface StandingAt {
  step: number;
  /** The open cases at it when the earlier export ends, and when the later one does. */
  then: number; now: number;
  /** Of those there now, the ones that came to it since (again, or for the first time); of those there then, the ones that left it since. */
  came: number; left: number;
}
/** Cases of one kind that went on from a step far more or less seldom than the others that stood there. */
export interface LeftBehind {
  step: number; column: string; value: string;
  /** Those that stood there then, and how many of them went on since; the others alike. */
  cases: number; went: number; others: number; othersWent: number;
  /** Those without a step since, by their places in the later export's part of the table. */
  still: readonly number[];
}

/** Cases of a kind, and others, at one step at least; how much more seldom they must have gone on; lines told at most, and values of a column looked at. */
const FEWEST = 10, SELDOM = 0.25, TOLD = 3, MOST_VALUES = 60;

/** One case that was open when the earlier export ends: the step it stood at, whether it has gone on since (or was closed), and its place in the table. */
export interface OpenThen { step: number; went: boolean; place: number; }

/** Whose cases have not gone on, by where they stood: a supplier's that all wait for the same goods, among others whose goods came. */
export function* leftBehindSlices(table: Pick<FlatCases, "columns">, open: readonly OpenThen[], steps: number): Slices<LeftBehind[]> {
  const columns = kindColumns(table.columns, []).filter(({ tells, late, values }) => tells && !late && values.length > 1 && values.length <= MOST_VALUES), looked: { step: number; column: number; value: number; own: [number, number]; rest: [number, number] }[] = [];
  for (const [place, { values, of }] of columns.entries()) {
    const own = new Uint32Array(2 * steps * values.length), all = new Uint32Array(2 * steps);
    yield* inChunks(open.length, (from, to) => { for (let at = from; at < to; at++) {
      const { step, went, place: index } = open[at], value = of[index];
      if (step < 0 || value === NO_VALUE) continue;
      own[2 * (value * steps + step)]++; all[2 * step]++;
      if (went) { own[2 * (value * steps + step) + 1]++; all[2 * step + 1]++; }
    } });
    for (let value = 0; value < values.length; value++) if (!saysNothing(values[value])) for (let step = 0; step < steps; step++) {
      const cases = own[2 * (value * steps + step)], went = own[2 * (value * steps + step) + 1], others = all[2 * step] - cases;
      if (cases >= FEWEST && others >= FEWEST) looked.push({ step, column: place, value, own: [cases, went], rest: [others, all[2 * step + 1] - went] });
    }
  }
  const errors = errorsAmong(looked.length), gap = ({ own, rest }: (typeof looked)[number]) => rest[1] / rest[0] - own[1] / own[0];
  const clear = looked.filter((item) => gap(item) >= SELDOM && beyondLuck(item.own[1], item.own[0], item.rest[1], item.rest[0], errors)).sort((a, b) => gap(b) * b.own[0] - gap(a) * a.own[0]);
  const told: LeftBehind[] = [], held: Set<number>[] = [];
  for (const { step, column, value, own, rest } of clear) {
    if (told.length === TOLD) break;
    const { label, values, of } = columns[column], still = open.filter((one) => one.step === step && !one.went && of[one.place] === value).map(({ place }) => place);
    // One supplier, its country and its currency hold the same cases: the plainest of them was put first.
    if (held.some((other) => 2 * still.filter((place) => other.has(place)).length > still.length)) continue;
    held.push(new Set(still));
    told.push({ step, column: label, value: values[value], cases: own[0], went: own[1], others: rest[0], othersWent: rest[1], still });
    yield;
  }
  return told;
}

const count = (value: number) => value.toLocaleString("en-US");
const share = (part: number, whole: number) => { const percent = 100 * part / whole; return part && percent < 1 ? "under 1%" : part < whole && percent > 99 ? "over 99%" : `${Math.round(percent)}%`; };

/** "None of the 55 cases with Supplier “Nordlicht AG” that stood at “Send order to supplier” has gone on since; 45% of the 175 others there have." */
export function leftBehindText({ step, column, value, cases, went, others, othersWent }: LeftBehind, names: readonly string[]): string {
  return `${went ? `Only ${count(went)} of the ${count(cases)}` : `None of the ${count(cases)}`} cases with ${column} “${value}” that stood at “${names[step]}” ${went > 1 ? "have" : "has"} gone on since; ${othersWent === others ? `all ${count(others)}` : `${share(othersWent, others)} of the ${count(others)}`} others there have.`;
}

/** What is told of both above the table: where clearly more or fewer stand, and whose cases were left behind. `days`: the days both end on. */
export function standingLines(standing: readonly StandingAt[], behind: readonly LeftBehind[], names: readonly string[]): { text: string; still?: readonly number[]; keep?: string }[] {
  const more = grewMost(standing, true), fewer = grewMost(standing, false), cameTo = ({ came }: StandingAt) => `${came ? count(came) : "none"} came to it since`, leftIt = ({ left }: StandingAt) => `${count(left)} went on`;
  return [
    ...(more ? [{ text: `More cases stand at “${names[more.step]}” than then: ${count(more.now)}, ${count(more.then)} before; ${cameTo(more)} and ${leftIt(more)}.` }] : []),
    ...(fewer ? [{ text: `Fewer cases stand at “${names[fewer.step]}” than then: ${count(fewer.now)}, ${count(fewer.then)} before; ${leftIt(fewer)} and ${cameTo(fewer)}.` }] : []),
    ...behind.map((item) => ({ text: leftBehindText(item, names), still: item.still, keep: `with ${item.column} “${item.value}” still at “${names[item.step]}”` })),
  ];
}

/** Steps listed in the report and on the page. */
export const STANDING_ROWS = 12;
export const STANDING_PART = "Where the open cases stand";
export const standingHeads = (days: readonly string[], by = "Step"): string[] => [by, ...days, "Change", "Came since", "Went on since"];
export const changeText = ({ then, now }: Pick<StandingAt, "then" | "now">): string => now === then ? "0" : `${now > then ? "+" : "−"}${count(Math.abs(now - then))}`;

/** The step at which clearly more, or fewer, open cases stand now: by more than comes and goes there by itself. */
export function grewMost(standing: readonly StandingAt[], more: boolean): StandingAt | null {
  const errors = errorsAmong(standing.length), by = ({ then, now }: StandingAt) => more ? now - then : then - now;
  const clear = standing.filter((item) => by(item) > 0 && by(item) >= errors * Math.sqrt(item.came + item.left)).sort((a, b) => by(b) - by(a));
  return clear[0] ?? null;
}
