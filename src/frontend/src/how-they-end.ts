// Round LM-C123: what comes of the cases, all in all: how many end how, since when more of them do, and which ones.
//
// Compare told applications that are approved, refused or withdrawn apart by where an average case's time goes: "returned
// ones spend 12 days less between “Consultation started” and “Highways response”", which they never came to. What is asked
// of ends is another thing: how large each is, whether it was as large in spring, and with which values of the columns
// cases end so more often. Cases that still run have no end yet and count nowhere here.
import type { SpanMeasure } from "./attribute-breakdown";
import { saysOutcome } from "./case-columns";
import { everyGroup, type CaseGroup, type Grouping } from "./case-groups";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import { sharesApart, type ComparisonText } from "./compare";
import { endStepSlices } from "./end-steps";
import type { FlatCases } from "./flat-cases";
import type { GroupOverview } from "./group-overview";
import type { LogClock } from "./log-clock";
import { joinedShares } from "./joined-parts";
import { casePeriodSlices, FEWEST, logPartSlices, TO_COME, UNFINISHED } from "./log-parts";
import { onlyOtherMonths } from "./same-months";
import { endShiftSlices, shareChangeSentence, type ShareChange } from "./share-changes";
import type { SheetTable } from "./sheet-export";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";

/** Cases that are over, and how many of them end each way. */
export interface EndRow { name: string; over: number; cases: readonly number[]; }
export interface EndPeriod extends EndRow { id: string; running: number; /** So many of its cases still run, or (round LM-C124) may go on after all, that the quick ends are too large a part. */ unfinished: boolean; }
/** The cases with a value of a column, each way to end beside the cases with another value of it: 1 more often, -1 less often, 0 no further apart than chance has it. */
export interface EndValue extends EndRow { by: string; column: string; id: string; /** "cases with Product “Fibre”". */ words: string; apart: readonly number[]; others: Omit<EndRow, "name">; /** Round LM-C124: a step on the way ("step"), beside the cases that came as far and went on without it, or did it once ("again"). */ way?: "step" | "again"; }
export interface EndBoard {
  /** The ways to end, the most common first; `step` null for the few cases that end elsewhere. */
  ends: readonly { id: string; name: string; step: number | null }[];
  all: EndRow;
  running: number;
  /** By when the cases started; empty for a log of one period. */
  periods: readonly EndPeriod[];
  /** Which ends have become more or less common, and since when. */
  changes: readonly ShareChange[];
  /** The values with an end more or less often, the clearest first. */
  values: readonly EndValue[];
  /** Those told in a sentence, as places in `values` and `ends`. */
  told: readonly (readonly [value: number, end: number])[];
}

/** Values in the table, sentences about them, and about one end, at most. */
const VALUES = 12, TOLD = 4, TOLD_EACH = 2;
/** Round LM-C124: steps in the table, and sentences about them. */
const WAYS = 6, WAYS_TOLD = 2;
/** A value whose cases (nearly) all end one way, where the others (nearly) never do, is another word for the end. */
const ALWAYS = 0.98, NEVER = 0.02;
/** A column whose values this share of the cases have several of tells steps apart, not cases. */
const SEVERAL = 0.02;
/** How much more often a value's cases may still run than the others'. */
const STILL = 0.1;
/** Five points or more, and a quarter more or fewer of those that end so, or do not. */
const wide = (a: number, b: number) => { const gap = Math.abs(a - b); return gap >= 0.05 && gap >= 0.25 * Math.min(a, b, 1 - a, 1 - b); };

/** The board of a log whose cases end as `grouping` (endGrouping) says; `groupings`: everything they can be told apart by. */
export function* endBoardSlices(table: FlatCases, running: Uint8Array, grouping: Grouping, groupings: readonly Grouping[], clock: LogClock, measure: SpanMeasure, later: ArrayLike<number> | null = null): Slices<EndBoard> {
  const size = table.ids.length, groups = grouping.groups.filter(({ id }) => id !== "\u0000running"), width = groups.length, of = new Int16Array(size).fill(-1), all = new Array<number>(width).fill(0);
  let still = 0, over = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] === RUNNING) { still++; continue; }
    grouping.placesOf!(index, (place) => { of[index] = place; });
    if (of[index] >= 0) { all[of[index]]++; over++; }
  } });
  // How the cases of each group of another grouping end.
  const crossed = function* (item: Grouping): Slices<{ over: Float64Array; open: Float64Array; coming: Float64Array; cases: Float64Array; group: Int16Array; several: number }> {
    const count = item.groups.length, found = { over: new Float64Array(count), open: new Float64Array(count), coming: new Float64Array(count), cases: new Float64Array(count * width), group: new Int16Array(size).fill(-1), several: 0 };
    const place = (index: number, at: number) => { if (found.group[index] >= 0) found.several++; else found.group[index] = at; if (of[index] >= 0) { found.over[at]++; found.cases[at * width + of[index]]++; found.coming[at] += later?.[index] ?? 0; } else found.open[at]++; };
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (item.placesOf) item.placesOf(index, (at) => place(index, at)); else for (let at = 0; at < count; at++) if (item.groups[at].holds(index)) { place(index, at); break; } });
    return found;
  };
  const rowOf = (cases: Float64Array, at: number) => Array.from(cases.subarray(at * width, (at + 1) * width));

  const started = groupings.find(({ id }) => id === "start"), byStart = started && { ...started, groups: everyGroup(started) };
  const periods: EndPeriod[] = [];
  if (byStart && byStart.groups.length > 1) {
    const { over: ended, open, coming, cases } = yield* crossed(byStart);
    byStart.groups.forEach((group, at) => periods.push({ id: group.id, name: group.name.short, over: ended[at], cases: rowOf(cases, at), running: open[at], unfinished: open[at] > 0 && open[at] >= UNFINISHED * (open[at] + ended[at]) || coming[at] > 0 && coming[at] >= TO_COME * ended[at] }));
  }
  const when = yield* casePeriodSlices(table, clock, measure, later);

  interface Found extends EndValue { weights: number[]; /** 1: of a case with this value; 0: with another; -1: without any, or still running. */ side: (index: number) => number; months: (end: number) => boolean; }
  const read: { item: Grouping; crossing: { over: Float64Array; open: Float64Array; cases: Float64Array; group: Int16Array } }[] = [];
  const weightsOf = (ways: readonly number[], cases: number, rest: readonly number[], others: number, apart: readonly number[]) => ways.map((count, end) => apart[end] ? Math.abs(Math.asin(Math.sqrt(count / cases)) - Math.asin(Math.sqrt(rest[end] / others))) * Math.sqrt(cases * others / (cases + others)) * (apart[end] > 0 ? 1.5 : 1) : 0);
  const monthsOf = (side: (index: number) => number) => (end: number) => Boolean(when) && onlyOtherMonths(Float64Array.from(of, (way) => way === end ? 1 : 0), Int8Array.from(of, (_, index) => side(index)), when!.of);
  let looked = 0;
  for (const item of groupings) {
    if (!item.column || saysOutcome(item.label)) continue;
    const crossing = yield* crossed(item);
    if (crossing.several > SEVERAL * size) continue;
    read.push({ item, crossing });
    looked += crossing.over.filter((cases) => cases >= FEWEST && over - cases >= FEWEST).length * width;
  }
  // The refusals that doubled were householders': as elsewhere, a part that changed by itself is what is told.
  const parts = when ? yield* logPartSlices(read.map(({ item }) => item), size) : [], changes = when ? joinedShares(yield* endShiftSlices({ table, running }, parts, when), parts) : [];
  const errors = errorsAmong(Math.max(1, looked)), found: Found[] = [];
  for (const { item, crossing } of read) {
    yield;
    // Held against the cases with another value: a missing one says something of the records.
    const known = item.groups.map((group, at) => ({ group: group as CaseGroup, at })).filter(({ group }) => group.id !== "\u0000none"), sum = (values: Float64Array, step = 1, at = 0) => known.reduce((total, own) => total + values[own.at * step + at], 0);
    const total = sum(crossing.over), open = sum(crossing.open), totals = groups.map((_, end) => sum(crossing.cases, width, end)), own: Found[] = [];
    let decides = false;
    for (const { group, at } of known) {
      const side = (index: number) => of[index] < 0 || crossing.group[index] < 0 || item.groups[crossing.group[index]].id === "\u0000none" ? -1 : Number(crossing.group[index] === at);
      const cases = crossing.over[at], others = total - cases, ways = rowOf(crossing.cases, at), rest = ways.map((count, end) => totals[end] - count);
      if (cases < FEWEST || others < FEWEST) continue;
      if (ways.some((count, end) => { const [a, b] = [count / cases, rest[end] / others]; return Math.max(a, b) >= ALWAYS && Math.min(a, b) <= NEVER; })) decides = true;
      // More of its cases still run than of the others: the quick ends came first.
      const unsure = Math.abs(crossing.open[at] / (crossing.open[at] + cases) - (open - crossing.open[at]) / (open - crossing.open[at] + others)) > STILL;
      const apart = ways.map((count, end) => !unsure && groups[end].given !== undefined && wide(count / cases, rest[end] / others) && sharesApart(count, cases, rest[end], others, errors) ? Math.sign(count / cases - rest[end] / others) : 0);
      if (!apart.some(Boolean)) continue;
      own.push({ by: item.id, column: item.label, id: group.id, name: group.name.short, words: group.name.words, over: cases, cases: ways, others: { over: others, cases: rest }, apart, side,
        weights: weightsOf(ways, cases, rest, others, apart), months: monthsOf(side) });
    }
    if (!decides) found.push(...own);
  }
  // Round LM-C124: and by the steps on the way.
  const steps = groupings.some(({ id }) => id === "step") ? yield* endStepSlices(table, of, width, FEWEST) : [], stepErrors = errorsAmong(Math.max(1, steps.length * width));
  for (const { step, again, cases: [rest, ways], open: [without, withIt], side } of steps) {
    yield;
    const cases = ways.reduce((sum, own) => sum + own, 0), others = rest.reduce((sum, own) => sum + own, 0), name = table.names[step];
    if (cases < FEWEST || others < FEWEST || Math.abs(withIt / (withIt + cases) - without / (without + others)) > STILL) continue;
    // Those that go on without it come to an end that is closed to the others: they are cases of another kind, not the same without the step.
    if (rest.some((count, end) => count / others >= 0.05 && ways[end] / cases <= NEVER)) continue;
    // An end (nearly) all or none of one side come to lies behind the step, or is reached around it only: that is the way there.
    const apart = ways.map((count, end) => groups[end].given !== undefined && Math.min(count / cases, rest[end] / others) > NEVER && Math.max(count / cases, rest[end] / others) < ALWAYS && wide(count / cases, rest[end] / others) && sharesApart(count, cases, rest[end], others, stepErrors) ? Math.sign(count / cases - rest[end] / others) : 0);
    if (!apart.some(Boolean)) continue;
    found.push({ by: "step", column: again ? "Done more than once" : "Step on the way", id: `${again ? "again" : "through"}:${name}`, name, words: again ? `cases doing “${name}” more than once` : `cases going through “${name}”`, way: again ? "again" : "step",
      over: cases, cases: ways, others: { over: others, cases: rest }, apart, side, weights: weightsOf(ways, cases, rest, others, apart), months: monthsOf(side) });
  }
  const strongest = ({ weights }: Found) => Math.max(...weights);
  found.sort((a, b) => strongest(b) - strongest(a));
  let values = 0, ways = 0, toldWays = 0;
  const kept = found.filter(({ way }) => way ? ways++ < WAYS : values++ < VALUES), told: [number, number][] = [], each = new Array<number>(width).fill(0);
  for (const [value, end] of kept.flatMap(({ weights }, value) => weights.map((weight, end) => ({ value, end, weight }))).filter(({ weight }) => weight > 0).sort((a, b) => b.weight - a.weight).map(({ value, end }) => [value, end] as const)) {
    if (kept[value].way ? toldWays === WAYS_TOLD : told.length - toldWays === TOLD) continue;
    // Once a value, and once a column and end: that the others end so less often follows from it. Beside those of its column,
    // or of this end, that are told another must stand out among the rest: whoever is not moving house is kept as a customer
    // more often, and whoever pays little less often, as all that is cheap is ADSL.
    if (!kept[value].way && each[end] === TOLD_EACH || told.some(([other, way]) => other === value || way === end && kept[other].by === kept[value].by) || kept[value].months(end)) continue;
    const { by, side } = kept[value], beside = told.filter(([other, way]) => way === end || kept[other].by === by).map(([other]) => kept[other]);
    if (beside.length) {
      const cases = [0, 0], held = [0, 0];
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const one = side(index); if (one < 0 || beside.some((other) => other.side(index) === 1)) continue; cases[one]++; if (of[index] === end) held[one]++; } });
      const [others, own] = held.map((count, one) => count / cases[one]);
      if (Math.min(...cases) < FEWEST || Math.sign(own - others) !== kept[value].apart[end] || !wide(own, others) || !sharesApart(held[1], cases[1], held[0], cases[0], errors)) continue;
    }
    told.push([value, end]); if (kept[value].way) toldWays++; else each[end]++;
    yield;
  }
  return {
    ends: groups.map(({ id, name, given }) => ({ id, name: name.short, step: given ?? null })), all: { name: "All cases", over, cases: all }, running: still, periods, changes,
    values: kept.map(({ weights: _, months: __, side: ___, ...value }) => value), told,
  };
}

/** The overview with its board, the commonest end first. */
export function withBoard(overview: GroupOverview, board: EndBoard): GroupOverview {
  const place = new Map(board.ends.map(({ id }, at) => [id, at])), at = ({ id }: { id: string }) => place.get(id) ?? board.ends.length;
  return { ...overview, board, rows: [...overview.rows].sort((a, b) => at(a) - at(b)) };
}

const quoted = (name: string) => `“${name}”`, share = (cases: number, over: number) => shareText(cases, over);

/** What the board says: how large each end is, which have changed since when, and with which values cases end so more or less often. */
export function endBoardSentences({ ends, all, running, changes, values, told }: EndBoard, names: readonly string[]): ComparisonText[][] {
  const named = ends.map((end, at) => ({ ...end, cases: all.cases[at] })).filter(({ step }) => step !== null).slice(0, 4), out: ComparisonText[][] = [];
  if (named.length) out.push([`${running ? "Of the cases that are over, " : ""}`, ...named.flatMap(({ name, cases }, at): ComparisonText[] => [at === 0 ? "" : at === named.length - 1 && named.length === ends.length ? " and " : ", ", { b: share(cases, all.over) }, at === 0 ? ` ${running ? "" : "of the cases "}end with ${quoted(name)}` : ` with ${quoted(name)}`]), "."]);
  for (const change of changes) out.push(shareChangeSentence(change, names));
  for (const [value, end] of told) {
    const { words, over, cases, others, way } = values[value];
    out.push([{ b: `${share(cases[end], over)} of the ${words}` }, ` end with ${quoted(ends[end].name)}, ${share(others.cases[end], others.over)} of ${way ? besideValue(values[value]) : "the others"}.`]);
  }
  return out.map((line) => line.filter((run) => run !== ""));
}

/** What the cases of a value or a step are held against. */
export const besideValue = ({ way }: Pick<EndValue, "way">): string => way === "again" ? "those that do it once" : way ? "those that go on without it" : "those with another value";

/** The share of the cases that are over which end so, or "–" for those that still run. */
export function endShare({ ends, all }: EndBoard, id: string): string {
  const place = ends.findIndex((end) => end.id === id);
  return place < 0 ? "–" : shareText(all.cases[place], all.over);
}

/** The board's figures as sheets: every period and every value with every end. */
export function endBoardTables({ ends, all, periods, values }: EndBoard): SheetTable[] {
  const shares = ends.flatMap(({ name }) => [{ header: name, kind: "count" as const }, { header: `${name}, share`, kind: "percent" as const }]), cells = ({ over, cases }: Omit<EndRow, "name">) => cases.flatMap((own) => [own, over ? own / over : null]);
  return [
    ...(periods.length ? [{ name: "Ends by start", columns: [{ header: "Cases started in" }, { header: "Over", kind: "count" as const }, { header: "Still running", kind: "count" as const }, ...shares],
      rows: [...periods.map((period) => [period.name, period.over, period.running, ...cells(period)]), ["All cases", all.over, periods.reduce((sum, { running }) => sum + running, 0), ...cells(all)]] }] : []),
    ...(values.length ? [{ name: "Which cases end how", columns: [{ header: "Column" }, { header: "Value" }, { header: "Over", kind: "count" as const }, ...shares, { header: "Beyond chance" }],
      rows: values.map((value) => [value.column, value.name, value.over, ...cells(value), ends.flatMap(({ name }, end) => value.apart[end] ? [`${name}: ${value.apart[end] > 0 ? "more" : "less"} often than ${besideValue(value)}`] : []).join("; ")]) }] : []),
  ];
}
