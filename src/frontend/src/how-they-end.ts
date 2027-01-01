// Round LM-C123: what comes of the cases, all in all: how many end how, since when more of them do, and which ones.
//
// Compare told applications that are approved, refused or withdrawn apart by where an average case's time goes: "returned
// ones spend 12 days less between “Consultation started” and “Highways response”", which they never came to. What is asked
// of ends is another thing: how large each is, whether it was as large in spring, and with which values of the columns
// cases end so more often. Cases that still run have no end yet and count nowhere here.
import { withArticle, type SpanMeasure } from "./attribute-breakdown";
import { saysOutcome } from "./case-columns";
import { everyGroup, type CaseGroup, type Grouping } from "./case-groups";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import { withoutClosingSlices } from "./closing-step";
import { sharesApart, type ComparisonText } from "./compare";
import { decidedSlices } from "./decided-cases";
import { endsAfterSlices } from "./ends-after";
import { lastedSlices } from "./how-long-open";
import { endStepSlices, type EndStep } from "./end-steps";
import { endsTogetherSlices, endTogetherSentence, saysAlone, type EndTogether, type Factor } from "./ends-together";
import type { FlatCases } from "./flat-cases";
import type { GroupOverview } from "./group-overview";
import { leavingSlices, type Leaving } from "./lasting";
import type { LogClock } from "./log-clock";
import { joinedGroup, joinedShares } from "./joined-parts";
import { casePeriodSlices, FEWEST, logPartSlices, TO_COME, UNFINISHED } from "./log-parts";
import { bandWords } from "./number-bands";
import { numbersOf } from "./number-list";
import { openTooLongSentence, openTooLongSlices, type OpenTooLong } from "./open-too-long";
import { onlyOtherMonths } from "./same-months";
import { endShiftSlices, shareChangeSentence, type ShareChange } from "./share-changes";
import type { SheetTable } from "./sheet-export";
import { shareOfCases, shareText } from "./share-words";
import { leaverSlices } from "./how-far";
import { BY_ITSELF } from "./owners-luck";
import { beyondKind, eachOfOneSlices, KINDS } from "./own-kind";
import { beyondOwners, beyondOwnersSlices, type Owners } from "./same-owners";
import { inChunks, type Slices } from "./slices";
import { waitBehindWords, type WaitsBehind } from "./waits-behind";
import { firstTwin } from "./step-twins";
import { tellsWhenStarted } from "./when-started";

/** Round SE: of the cases that are over, the part at most that ends so for it to be told what brought them there. */
const SELDOM_END = 0.1;
/** Cases that are over, and how many of them end each way. */
export interface EndRow { name: string; over: number; cases: readonly number[]; }
export interface EndPeriod extends EndRow { id: string; running: number; /** So many of its cases still run, or (round LM-C124) may go on after all, that the quick ends are too large a part. */ unfinished: boolean; }
/** The cases with a value of a column, each way to end beside the cases with another value of it: 1 more often, -1 less often, 0 no further apart than chance has it. */
export interface EndValue extends EndRow { by: string; column: string; id: string; /** "cases with Product “Fibre”". */ words: string; apart: readonly number[]; others: Omit<EndRow, "name">; /** Round LM-C124: a step on the way ("step"), beside the cases that came as far and went on without it, or did it once ("again"). */ way?: "step" | "again"; /** Round LM-C125: and were still open when the step comes. */ waited?: true; }
export type ToldEnd = readonly [value: number, end: number, also?: readonly number[]];
export interface EndBoard {
  /** The ways to end, the most common first; `step` null for the few cases that end elsewhere. */
  ends: readonly { id: string; name: string; step: number | null; /** Round LM-C209: the step that brought them there, where the others come to that end's step as well (ends-after.ts). */ after?: number; /** The steps done in either order there (same-ends.ts). */ alike?: readonly number[]; /** Round SE: the first step that the same cases go through on the way there (step-twins.ts). */ through?: number }[];
  all: EndRow;
  running: number;
  /** By when the cases started; empty for a log of one period. */
  periods: readonly EndPeriod[];
  /** Which ends have become more or less common, and since when. */
  changes: readonly ShareChange[];
  /** The values with an end more or less often, the clearest first. */
  values: readonly EndValue[];
  /** Those told in a sentence, as places in `values` and `ends`; round LM-C173: and the other values of the column that end so about as often. */
  told: readonly ToldEnd[];
  /** Round LM-C125: what leads to an end only together, and the time after which hardly any case still comes to the commonest one. */
  together: readonly EndTogether[];
  tooLong: OpenTooLong | null;
  /** Round LM-C168: the step at the end of the way, in a log that cases leave off in all along it: whoever ends before it left off. */
  goal?: number;
  /** Round LM-C199: the step that closes the cases after what they end with here. */
  closing?: string;
  /** Round LM-C278: how many are over by when, in a log whose cases last until something ends them (lasting.ts); those that still go on are one of the `ends` there. */
  lasting?: readonly Leaving[];
  /** Round SC: the values whose cases end so more often only as they wait longer (waits-behind.ts). */
  waits?: WaitsBehind;
}

/** Round LM-C138: the one case that stopped somewhere is no way to end worth a word, but for the first two. */
const FEW_ENDS = 0.01;
/** Round LM-C199: so many times as often is about as often, and far more often. */
const ABOUT_AS_OFTEN = 1.5, FAR_MORE_OFTEN = 2;
/** Values in the table, sentences about them, and about one end, at most. */
const VALUES = 12, TOLD = 4, TOLD_EACH = 2;
/** Round LM-C173: other values named with one, at most. */
const ALSO = 2;
/** Round LM-C124: steps in the table, and sentences about them. */
const WAYS = 6, WAYS_TOLD = 2;
/** A value whose cases (nearly) all end one way, where the others (nearly) never do, is another word for the end. */
const ALWAYS = 0.98, NEVER = 0.02;
/** A column whose values this share of the cases have several of tells steps apart, not cases. */
const SEVERAL = 0.02;
/** How much more often a value's cases may still run than the others'. */
const STILL = 0.1;
/** Round LM-C125: how much of a step's difference must be left beside the cases that were still open when it came. */
const LEFT = 0.6;
/** Round LM-C278: the part of the cases with a step that go through another one, for it to belong to that. */
const BELONGS = 0.95;
/** And how much of it among cases of the same kind, column by column: only a "Normal" change goes to the board, and only those are rejected. So many of a kind without the step are needed to say, and so many of its cases must have such beside them. */
const SAME_KIND = 5, BESIDE = 0.5;
/** Five points or more, and a quarter more or fewer of those that end so, or do not. */
const wide = (a: number, b: number) => { const gap = Math.abs(a - b); return gap >= 0.05 && gap >= 0.25 * Math.min(a, b, 1 - a, 1 - b); };

/** Round LM-C155: of the cases that come to a step, the share that must end there for it to be an end, and not a place where some stop. */
const AN_END = 0.5;

/** The cases of a group (of `places` in its grouping): how many are over, still run, and end each way. */
interface Row { group: CaseGroup; places: readonly number[]; over: number; open: number; ways: readonly number[] }
const CASES_WITH = "cases with ";
const anyNumber = ({ short, words }: CaseGroup["name"]): CaseGroup["name"] => { const key = words.slice(CASES_WITH.length, words.length - bandWords(short).length).trim(); return { short: "any", words: `${CASES_WITH}${withArticle(key)}` }; };
/** Ranges beside each other whose cases end each way within so much of each other are one. */
const ALIKE = 0.1;
/**
 * Round LM-C141: claims on tools older than two years are refused, and the board had it of "25 – 32" months and of "33 or
 * more" apart, each held against others the half of which were refused for the same reason.
 */
function alikeRanges(rows: readonly Row[]): readonly Row[] {
  if (!rows.some(({ group }) => group.band)) return rows;
  const out: Row[] = [], sum = (a: readonly number[], b: readonly number[]) => a.map((own, end) => own + b[end]);
  for (const row of rows.filter(({ group }) => group.band).sort((a, b) => a.group.band!.min - b.group.band!.min)) {
    const last = out.at(-1);
    if (!last || !last.over || !row.over || last.ways.some((count, end) => Math.abs(count / last.over - row.ways[end] / row.over) > ALIKE)) out.push(row);
    else out[out.length - 1] = { group: joinedGroup(last.group, row.group), places: [...last.places, ...row.places], over: last.over + row.over, open: last.open + row.open, ways: sum(last.ways, row.ways) };
  }
  // Round LM-C209: a 0 that stands for none given is no range, and whoever has any of them "has a CreditScore".
  const [all] = out;
  if (out.length === 1 && rows.length > 2 && rows.some(({ group }) => !group.band)) out[0] = { ...all, group: { ...all.group, name: anyNumber(rows.find(({ group }) => group.band)!.group.name) } };
  return [...out, ...rows.filter(({ group }) => !group.band)];
}

interface Settled { of: Int16Array; width: number; given: readonly number[]; decided: Float64Array; steps: readonly EndStep[] | null; }
const settledBefore = new WeakMap<FlatCases, Settled>();
/**
 * Round OC: when each case was decided (decidedSlices), and `wanted` the steps on the way that go with an end (endStepSlices):
 * kept as long as the cases end the same way. A target or a rule set on 3 million events had them found again, in 1.3 s.
 */
function* settledSlices(table: FlatCases, of: Int16Array, width: number, given: readonly number[], wanted: boolean): Slices<Settled> {
  const before = settledBefore.get(table), same = before && before.width === width && before.given.join() === given.join() && before.of.every((end, index) => end === of[index]);
  if (same && (before.steps || !wanted)) return before;
  const decided = same ? before.decided : yield* decidedSlices(table, of, width);
  const found: Settled = { of, width, given, decided, steps: wanted ? yield* endStepSlices(table, of, width, FEWEST, decided, given) : null };
  settledBefore.set(table, found);
  return found;
}

/** The board of a log whose cases end as `grouping` (endGrouping) says; `groupings`: everything they can be told apart by. */
export function* endBoardSlices(log: FlatCases, running: Uint8Array, grouping: Grouping, groupings: readonly Grouping[], clock: LogClock, measure: SpanMeasure, later: ArrayLike<number> | null = null, dayHours: number | null = null, /** Round RZ: whose cases they are (same-owners.ts). */ owners: Owners | null = null): Slices<EndBoard> {
  // Round LM-C199: a step that only closes the cases is none on the way to how they end.
  const { closing, lasting = false } = grouping, table = closing === undefined ? log : yield* withoutClosingSlices(log, closing);
  const size = table.ids.length, groups = lasting ? grouping.groups : grouping.groups.filter(({ id }) => id !== "\u0000running"), width = groups.length, of = new Int16Array(size).fill(-1), all = new Array<number>(width).fill(0);
  let still = 0, over = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] === RUNNING && !lasting) { still++; continue; }
    grouping.placesOf!(index, (place) => { of[index] = place; });
    if (of[index] >= 0) { all[of[index]]++; over++; }
  } });
  // Round LM-C155: the ends that are only where some cases stop, on a step most go on from.
  const came = new Float64Array(table.names.length), met = new Int32Array(table.names.length);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (of[index] >= 0) for (let at = table.offsets[index]; at < table.offsets[index + 1]; at++) if (met[table.steps[at]] !== index + 1) { met[table.steps[at]] = index + 1; came[table.steps[at]]++; } });
  const stops = groups.map(({ given }, end) => given === undefined || all[end] < AN_END * came[given]);
  // Applicants with a brother at the school need no visit, so those of them that come to nothing stop at the papers and the
  // others' at the visit: "21% of them end with “Documents complete”, none of the others" says where, not that more of them
  // do. Told only where at least half of it is left with all the places taken together.
  const onlyElsewhere = ({ cases, over, others }: Pick<EndValue, "cases" | "over" | "others">, end: number) => {
    const gap = (at: number) => cases[at] / over - others.cases[at] / others.over;
    return stops[end] && Math.sign(gap(end)) * stops.reduce((sum, stop, at) => stop ? sum + gap(at) : sum, 0) < 0.5 * Math.abs(gap(end));
  };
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
  const monthsOf = (side: (index: number) => number) => (end: number) => Boolean(when) && onlyOtherMonths(numbersOf(Float64Array, of, (way) => way === end ? 1 : 0), numbersOf(Int8Array, of, (_, index) => side(index)), when!.of);
  let looked = 0;
  for (const item of groupings) {
    // Round OS: "48% of the cases with product id 7707 end with a purchase, 24% of the others" is so of each of 9,000 products: more is looked at before one buys.
    if (!item.column || item.lacking || item.fewOfMany || saysOutcome(item.label)) continue;
    const crossing = yield* crossed(item);
    if (crossing.several > SEVERAL * size) continue;
    if (periods.length && item.groups.some(({ period }) => period) && tellsWhenStarted(size, (index) => crossing.group[index], (index) => table.offsets[index] < table.offsets[index + 1] ? table.ends[table.offsets[index]] : NaN)) continue;
    read.push({ item, crossing });
    looked += crossing.over.filter((cases) => cases >= FEWEST && over - cases >= FEWEST).length * width;
  }
  // The refusals that doubled were householders': as elsewhere, a part that changed by itself is what is told.
  const parts = when ? yield* logPartSlices(read.map(({ item }) => item), size) : [], shifts = when && !lasting ? joinedShares(yield* endShiftSlices({ table, running }, parts, when), parts) : [],
    changes = owners && when && shifts.length ? (yield* beyondOwnersSlices({ parts: [], times: [], kinds: [], targets: [], amounts: [], whole: [], steps: shifts }, owners, { table }, when, when.seconds, measure, looked)).steps : shifts;
  const endedWith = (end: number) => numbersOf(Float64Array, of, (way) => way < 0 ? NaN : way === end ? 1 : 0), values = owners ? read.reduce((sum, { item }) => sum + (owners.names.has(item.label) ? 0 : item.groups.length), 0) : 0;
  const errors = errorsAmong(Math.max(1, looked)), found: Found[] = [];
  for (const { item, crossing } of read) {
    yield;
    // Held against the cases with another value: a missing one says something of the records.
    const known = item.groups.map((group, at) => ({ group: group as CaseGroup, at })).filter(({ group }) => group.id !== "\u0000none"), sum = (values: Float64Array, step = 1, at = 0) => known.reduce((total, own) => total + values[own.at * step + at], 0);
    // Of a column with many values only the most frequent are listed: the cases with the rest are among the others too. The 38
    // of one customer were held against 1,938 with another, those of the customers listed, and not against all 4,533.
    const rest = { over: 0, open: 0, cases: new Float64Array(width) };
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (crossing.group[index] < 0) { if (of[index] >= 0) { rest.over++; rest.cases[of[index]]++; } else rest.open++; } });
    const total = sum(crossing.over) + rest.over, open = sum(crossing.open) + rest.open, totals = groups.map((_, end) => sum(crossing.cases, width, end) + rest.cases[end]);
    const rows = known.map(({ group, at }): Row => ({ group, places: [at], over: crossing.over[at], open: crossing.open[at], ways: rowOf(crossing.cases, at) })), without = ({ ways }: Row) => ways.map((count, end) => totals[end] - count);
    const decides = rows.some((row) => row.over >= FEWEST && total - row.over >= FEWEST && without(row).some((count, end) => { const [a, b] = [row.ways[end] / row.over, count / (total - row.over)]; return Math.max(a, b) >= ALWAYS && Math.min(a, b) <= NEVER; }));
    if (decides) continue;
    // Round SB: a lift that is looked after on demand is billed as all of these are (own-kind.ts).
    const listed = total + open - rest.over - rest.open, many = Math.round((total + open) * known.length / Math.max(1, listed));
    let kinds: ArrayLike<number>[] | null = null;
    const ofItsKind = function* (side: Int8Array, value: ArrayLike<number>): Slices<boolean> {
      if (!item.column || many <= KINDS) return false;
      if (!kinds) { kinds = []; for (const other of read) if (other.item !== item && other.item.column && other.item.groups.length > 1 && other.item.groups.length <= KINDS && (yield* eachOfOneSlices(crossing.group, item.groups.length, other.crossing.group, other.item.groups.length))) kinds.push(other.crossing.group); }
      return kinds.some((kind) => !beyondKind(kind, side, value, true, many));
    };
    for (const row of alikeRanges(rows)) {
      const { group, places, over: cases, open: left, ways } = row, others = total - cases, rest = without(row);
      const side = (index: number) => of[index] < 0 || crossing.group[index] >= 0 && item.groups[crossing.group[index]].id === "\u0000none" ? -1 : Number(places.includes(crossing.group[index]));
      if (cases < FEWEST || others < FEWEST) continue;
      // More of its cases still run than of the others: the quick ends came first.
      const unsure = Math.abs(left / (left + cases) - (open - left) / (open - left + others)) > STILL;
      const apart = ways.map((count, end) => !unsure && groups[end].given !== undefined && wide(count / cases, rest[end] / others) && sharesApart(count, cases, rest[end], others, errorsAmong(looked)) ? Math.sign(count / cases - rest[end] / others) : 0);
      // Round RZ: "86% of the cases with account team “Team 5” end with “Paid”, 92% of the others", that of the customers it has one returns all it orders.
      if (owners && !owners.names.has(item.label) && apart.some(Boolean)) { const sides = numbersOf(Int8Array, of, (_, index) => side(index)); apart.forEach((own, end) => { if (own && !beyondOwners(owners, sides, endedWith(end), BY_ITSELF)) apart[end] = 0; }); }
      if (many > KINDS && apart.some(Boolean)) { const sides = numbersOf(Int8Array, of, (_, index) => side(index)); for (let end = 0; end < width; end++) if (apart[end] && (yield* ofItsKind(sides, endedWith(end)))) apart[end] = 0; }
      if (!apart.some(Boolean)) continue;
      found.push({ by: item.id, column: item.label, id: group.id, name: group.name.short, words: group.name.words, over: cases, cases: ways, others: { over: others, cases: rest }, apart, side,
        weights: weightsOf(ways, cases, rest, others, apart), months: monthsOf(side) });
    }
  }
  // Round LM-C124: and by the steps on the way.
  // Round LM-C309: of two steps none is on the way: "26% of the cases going through “Lafayette Park” end with “Newport PATH”, 57% of those that go on without it" is where bike trips go.
  // Those that go on without a step come to an end that is closed to the others: they are cases of another kind, not the same without the step.
  const closedBehind = (rest: readonly number[], ways: readonly number[]) => { const [others, cases] = [rest, ways].map((counts) => counts.reduce((sum, own) => sum + own, 0)); return rest.some((count, end) => count / others >= 0.05 && ways[end] / cases <= NEVER); };
  const onTheWayThere = table.offsets.some((offset, index) => index > 0 && offset - table.offsets[index - 1] > 2);
  const { decided, steps: onTheWay } = yield* settledSlices(table, of, width, groups.flatMap(({ given }) => given === undefined ? [] : [given]), onTheWayThere && groupings.some(({ id }) => id === "step"));
  const steps = onTheWay ?? [], stepErrors = errorsAmong(Math.max(1, steps.length * width));
  for (const { step, again, cases: [asLong, ways], open: [without, withIt], side, waited, matched, everyone } of steps) {
    yield;
    const sum = (counts: readonly number[]) => counts.reduce((total, own) => total + own, 0), cases = sum(ways), longer = sum(asLong), all = sum(everyone), name = table.names[step];
    if (cases < FEWEST || longer < FEWEST || Math.abs(withIt / (withIt + cases) - without / (without + longer)) > STILL) continue;
    // Round LM-C199: a complaint is refused within a day, and a technical report takes three: 40% of those with one are refused, and none of the others that were open
    // as long, as these were refused before. An end that comes so soon is held against all cases without the step, more of which had the time for it: 8% of them.
    const soon = waited !== null && ways.some((count, end) => asLong[end] <= NEVER * longer && everyone[end] > NEVER * all && count / cases > everyone[end] / all), rest = soon ? everyone : asLong, others = soon ? all : longer;
    if (closedBehind(rest, ways)) continue;
    // Round LM-C125: where a step opens an end the others never come to (the board that rejects), the rest must differ among those that come to neither.
    const both = (counts: readonly number[]) => counts.reduce((total, own, end) => total + (Math.min(ways[end] / cases, rest[end] / others) > NEVER ? own : 0), 0), elsewhere = [both(ways), both(rest)];
    // Round LM-C198: a complaint to the maker takes a week, and refusing a return is quicker than paying it: of the returns "that were open as long without it" 3% were
    // refused, but 8% of all without it, and 10% of those with it. So they must end otherwise than all of the others, too (or the other way: who is reminded).
    const byWaiting = (count: number, end: number) => waited !== null && !sharesApart(count, cases, everyone[end], all) || soon && !(count / cases > rest[end] / others && wide(count / cases, asLong[end] / longer) && count / cases > asLong[end] / longer);
    // An end (nearly) all or none of one side come to lies behind the step, or is reached around it only: that is the way there.
    const apart = ways.map((count, end) => groups[end].given !== undefined && Math.min(count / cases, rest[end] / others) > NEVER && Math.max(count / cases, rest[end] / others) < ALWAYS && wide(count / cases, rest[end] / others) && wide(count / elsewhere[0], rest[end] / elsewhere[1]) && sharesApart(count, cases, rest[end], others, stepErrors) && (!matched || (count / cases - matched[end]) / (count / cases - rest[end] / others) >= LEFT) && !byWaiting(count, end) ? Math.sign(count / cases - rest[end] / others) : 0);
    for (let end = 0; end < width; end++) if (apart[end] && !(yield* onSameKinds(side, end, ways[end] / cases - rest[end] / others))) apart[end] = 0;
    if (!again && apart.some(Boolean)) yield* withoutBelonging(step, side, apart, (end) => ways[end] / cases - rest[end] / others);
    // Round LM-C276: whoever breaks off a course of treatments had fewer of them to miss.
    if (apart.some(Boolean)) { const lasted = yield* lastedSlices(table, step, again, (index) => of[index] < 0 ? -1 : side(index)); if (lasted) apart.forEach((own, end) => { if (own && lasted(of, end, ways[end] / cases - rest[end] / others) < LEFT) apart[end] = 0; }); }
    if (!apart.some(Boolean)) continue;
    found.push({ by: "step", column: again ? "Done more than once" : "Step on the way", id: `${again ? "again" : "through"}:${name}`, name, words: again ? `cases doing “${name}” more than once` : `cases going through “${name}”`, way: again ? "again" : "step", ...(waited === null || soon ? {} : { waited: true as const }),
      over: cases, cases: ways, others: { over: others, cases: rest }, apart, side, weights: weightsOf(ways, cases, rest, others, apart), months: monthsOf(side) });
  }
  /**
   * Round LM-C278: "44% of the cases going through “Pre-op blood test” end with “Recheck done”, 4% of those that go on without it": the test is made before
   * operations alone, and with or without one it is after these that a recheck is due. Where (nearly) all cases with a step go through another one, the others
   * that do so must end otherwise too (`apart`, set to 0 where they do not).
   */
  function* withoutBelonging(step: number, side: (index: number) => number, apart: number[], gap: (end: number) => number): Slices<void> {
    const { offsets, steps, names } = table, through = new Int32Array(names.length), seen = new Int32Array(names.length).fill(-1);
    let own = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (of[index] >= 0 && side(index) === 1) { own++; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; through[steps[at]]++; } } });
    for (const [other, count] of through.entries()) {
      if (other === step || count < BELONGS * own) continue;
      const among = [0, 0], held = [new Float64Array(width), new Float64Array(width)];
      let without = 0;
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
        const one = of[index] >= 0 ? side(index) : -1;
        if (one < 0) continue;
        if (steps.subarray(offsets[index], offsets[index + 1]).includes(other)) { among[one]++; held[one][of[index]]++; } else without++;
      } });
      if (among[0] < FEWEST || without < FEWEST) continue;
      apart.forEach((is, end) => { if (is && (held[1][end] / among[1] - held[0][end] / among[0]) / gap(end) < LEFT) apart[end] = 0; });
    }
  }
  /** Whether the cases with a step end so more or less often than those without it of the same kind, whatever tells these apart. */
  function* onSameKinds(side: (index: number) => number, end: number, gap: number): Slices<boolean> {
    const sides = numbersOf(Int8Array, of, (way, index) => way < 0 ? -1 : side(index));
    for (const { item, crossing } of read) {
      const cells = item.groups.map(() => [0, 0, 0, 0]);
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const kind = crossing.group[index]; if (sides[index] < 0 || kind < 0) continue; cells[kind][sides[index]]++; if (of[index] === end) cells[kind][2 + sides[index]]++; } });
      const all = cells.reduce((sum, [, own]) => sum + own, 0), held = cells.filter(([others]) => others >= SAME_KIND), beside = held.reduce((sum, [, own]) => sum + own, 0);
      if (all < FEWEST) continue;
      if (beside < BESIDE * all || held.reduce((sum, [others, own, theirs, ours]) => sum + ours - own * theirs / others, 0) / beside / gap < LEFT) return false;
    }
    return true;
  }
  // Round LM-C158: with two ways to end, what more of the one means is told once a column: "39% of triage 2 are admitted" and "58% of triage 1 are discharged" are one thing.
  const twoWays = [...all].sort((a, b) => b - a).slice(0, 2).reduce((sum, cases) => sum + cases, 0) >= (1 - FEW_ENDS) * over;
  const strongest = ({ weights }: Found) => Math.max(...weights);
  found.sort((a, b) => strongest(b) - strongest(a));
  let valued = 0, ways = 0, toldWays = 0;
  const kept = found.filter(({ way }) => way ? ways++ < WAYS : valued++ < VALUES), told: [number, number, number[]?][] = [], each = new Array<number>(width).fill(0);
  // Round LM-C175: "All of the cases with system “Salesforce” end with “Access granted”, 82% of the others; also with “VPN”" is
  // about those with SAP, 18% of which are rejected: where some end the other way, they are told, not those of whom nothing is to tell.
  const candidates = kept.flatMap(({ weights }, value) => weights.map((weight, end) => ({ value, end, weight }))).filter(({ weight }) => weight > 0).sort((a, b) => b.weight - a.weight);
  const nothingElse = ({ value, end }: { value: number; end: number }) => twoWays && !kept[value].way &&
    (kept[value].cases[end] === kept[value].over && candidates.some((other) => other.end !== end && kept[other.value].by === kept[value].by) || !kept[value].cases[end] && candidates.some((other) => other.end === end && kept[other.value].by === kept[value].by && kept[other.value].apart[end] > 0));
  // Round LM-C199: that 94% of the deals from a paid search are lost, 79% of the others, is that 6% are won, 21% of the others: of two ways to end the one is told that parts them more.
  const times = ({ cases, over: own, others }: EndValue, end: number) => { const [less, more] = [cases[end] / own, others.cases[end] / others.over].sort((a, b) => a - b); return less > 0 ? more / less : Infinity; };
  const saidByOther = ({ value, end }: { value: number; end: number }) => twoWays && !kept[value].way && times(kept[value], end) < ABOUT_AS_OFTEN && candidates.some((other) => other.value === value && other.end !== end && times(kept[value], other.end) >= FAR_MORE_OFTEN);
  for (const { value, end } of candidates.filter((item) => !nothingElse(item) && !saidByOther(item))) {
    if (kept[value].way ? toldWays === WAYS_TOLD : told.length - toldWays === TOLD) continue;
    // Once a value, and once a column and end: that the others end so less often follows from it. Beside those of its column,
    // or of this end, that are told another must stand out among the rest: whoever is not moving house is kept as a customer
    // more often, and whoever pays little less often, as all that is cheap is ADSL.
    if (!kept[value].way && each[end] === TOLD_EACH || told.some(([other, way, also]) => other === value || also?.includes(value) || (way === end || twoWays && !kept[value].way) && kept[other].by === kept[value].by) || onlyElsewhere(kept[value], end) || kept[value].months(end)) continue;
    const { by, side } = kept[value], beside = told.filter(([other, way]) => way === end || kept[other].by === by).flatMap(([other, , also = []]) => [other, ...also].map((at) => kept[at]));
    if (beside.length) {
      const cases = [0, 0], held = [0, 0];
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const one = side(index); if (one < 0 || beside.some((other) => other.side(index) === 1)) continue; cases[one]++; if (of[index] === end) held[one]++; } });
      const [others, own] = held.map((count, one) => count / cases[one]);
      if (Math.min(...cases) < FEWEST || Math.sign(own - others) !== kept[value].apart[end] || !wide(own, others) || !sharesApart(held[1], cases[1], held[0], cases[0], errors)) continue;
    }
    if (yield* partOfTold(value, end)) continue;
    const also = kept[value].way ? [] : alike(value, end);
    told.push(also.length ? [value, end, also] : [value, end]); if (kept[value].way) toldWays++; else each[end]++;
    yield;
  }
  /**
   * Round LM-C323: "41% with “api.shop.example” are closed as duplicates, 15% of the others" and "3% with the title “IDOR on api.shop.example” are closed
   * as informative, 40% of the others": the reports of the title are some of the first, fewer of which are closed so, too.
   */
  function* partOfTold(value: number, end: number): Slices<boolean> {
    const { by, side, way, apart } = kept[value];
    if (way) return false;
    for (const other of told.map(([at]) => kept[at]).filter((other) => !other.way && other.by !== by && other.apart[end] === apart[end])) {
      let own = 0, within = 0;
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (of[index] >= 0 && side(index) === 1) { own++; if (other.side(index) === 1) within++; } });
      if (within >= PART_OF * own) return true;
    }
    return false;
  }
  /**
   * Round LM-C173: the other values of the column that end so about as often, held against the values left: loans rated 5
   * and those rated 6 are both refused, and the board had "58% with 5 are refused" and "33% with 6 are paid out" as two things.
   */
  function alike(value: number, end: number): number[] {
    const line = [value], { by, apart } = kept[value], sign = apart[end];
    const left = (of: readonly number[]) => ({ over: kept[value].over + kept[value].others.over - of.reduce((sum, at) => sum + kept[at].over, 0), cases: kept[value].cases[end] + kept[value].others.cases[end] - of.reduce((sum, at) => sum + kept[at].cases[end], 0) });
    const own = kept.map((other, at) => ({ at, share: other.cases[end] / other.over })).filter(({ at }) => at !== value && kept[at].by === by && !kept[at].way && !told.some(([other]) => other === at)).sort((a, b) => sign * (b.share - a.share));
    for (const { at, share } of own) {
      const { over, cases } = left([...line, at]), gap = kept[value].cases[end] / kept[value].over - cases / over;
      if (line.length > ALSO || over < FEWEST || (share - cases / over) * sign < LEFT * Math.abs(gap) || !wide(share, cases / over) || !sharesApart(kept[at].cases[end], kept[at].over, cases, over, errors)) break;
      line.push(at);
    }
    return line.slice(1);
  }
  // Round LM-C125: a value and a step, or two values, that lead there only together.
  const factors: Factor[] = [
    ...read.map(({ item, crossing }): Factor => ({ by: item.id, of: crossing.group, groups: item.groups.map(({ id, name }) => ({ words: name.words, among: name.words.replace(/^cases /, ""), left: id === "\u0000none" })) })),
    // Round LM-C174: "95% of those going through “Documents requested” are paid out" only said that the refused never came to it.
    ...steps.filter(({ again, cases }) => !again && !closedBehind(...cases) && !cases.some((ways) => { const all = ways.reduce((sum, own) => sum + own, 0); return all < FEWEST || ways.some((count) => count >= ALWAYS * all); })).map(({ step, side, waited }): Factor => ({ by: `through:${table.names[step]}`, of: numbersOf(Int8Array, of, (_, index) => side(index)), step: { without: besideValue({ way: "step", ...(waited === null ? {} : { waited: true }) }) },
      groups: [{ words: "", among: "", left: true }, { words: `cases going through “${table.names[step]}”`, among: `going through “${table.names[step]}”` }] })),
  ];
  const ownerLabels = new Set(read.filter(({ item }) => owners?.names.has(item.label)).map(({ item }) => item.id));
  const asked = groups.map(({ given }) => given !== undefined), together = yield* endsTogetherSlices(factors, of, width, asked, owners && ((value, at, other, beside, end) => ownerLabels.has(value.by) || ownerLabels.has(other.by) ||
    beyondOwners(owners, numbersOf(Int8Array, of, (_, index) => value.of[index] === at && other.of[index] >= 0 ? Number(other.of[index] === beside) : -1), endedWith(end), values * (values - 1) / 2)));
  // Of the cases that came last only the quick ones are over.
  const settled = when && periods.some(({ unfinished }) => unfinished) ? yield* finishedSlices() : of;
  const tooLong = yield* openTooLongSlices(table, settled, groups.map(({ given }) => given ?? null), decided, measure, dayHours, errorsAmong(100));
  function* finishedSlices(): Slices<Int16Array> {
    const late = new Set(periods.filter(({ unfinished }) => unfinished).map(({ id }) => id)), left = when!.periods.map(({ id }) => late.has(id)), kept = of.slice();
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (when!.of[index] >= 0 && left[when!.of[index]]) kept[index] = -1; });
    return kept;
  }
  const way = yield* leaverSlices(table, running), after = yield* endsAfterSlices(table, of, groups.map(({ given }) => given));
  // Round LM-C278: of cases that last it is asked how many are over by when.
  const leaving = lasting ? yield* leavingSlices(table, (index) => of[index] >= 0 && !stops[of[index]], (index) => running[index] === RUNNING) : null;
  // Round SE: "22% of the cases with connection min under 50 end with “Delivered to address”" did not say that these bags were left behind, which is what went wrong. Of an end that many come to, it is the way there: “Discharged” after “Discharge letter”.
  const through = new Map<number, number>();
  for (const end of new Set(told.map(([, end]) => end))) {
    if (all[end] > SELDOM_END * over) continue;
    const { given, alike } = groups[end], first = given === undefined || alike || after[end] !== undefined ? undefined : firstTwin(table, given);
    if (first !== undefined) through.set(end, first);
    yield;
  }
  return {
    ...(leaving && { lasting: leaving }), together, tooLong, ...(closing === undefined ? {} : { closing: table.names[closing] }), ...(way && { goal: way.steps[way.steps.length - 1] }),
    ends: groups.map(({ id, name, given, alike }, at) => ({ id, name: name.short, step: given ?? null, ...(alike && { alike }), ...(after[at] === undefined ? {} : { after: after[at] }), ...(through.has(at) && { through: through.get(at)! }) })), all: { name: "All cases", over, cases: all }, running: still, periods, changes,
    values: kept.map(({ weights: _, months: __, side: ___, ...value }) => value),
    told: told.filter(([value, end]) => { const { by, id, way, words, cases, over: own, others } = kept[value]; return !together.some((item) => saysAlone(item, way ? id : by, cases[end] / own - others.cases[end] / others.over)
      // Round LM-C168: that one manager wins more in one region left out that another one wins far less.
      && (Boolean(way) || [item.words, `cases ${item.among}`].includes(words) || (read.find((column) => column.item.id === by)?.item.groups.filter((group) => group.id !== "\u0000none").length ?? 0) <= 2)); }),
  };
}

/** The overview with its board, the commonest end first. */
export function withBoard(overview: GroupOverview, board: EndBoard): GroupOverview {
  const place = new Map(board.ends.map(({ id }, at) => [id, at])), at = ({ id }: { id: string }) => place.get(id) ?? board.ends.length;
  return { ...overview, board, rows: [...overview.rows].sort((a, b) => at(a) - at(b)) };
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1), quoted = (name: string) => `“${name}”`, share = (cases: number, over: number) => shareText(cases, over);
/** An end as it stands within quotation marks: “make delivery” and “confirm payment” where both are done, in either order. */
const endName = ({ name, alike }: { name: string; alike?: readonly number[] }, names: readonly string[]) => alike?.map((step) => names[step]).join("” and “") ?? name, endNamed = (end: { name: string; alike?: readonly number[] }, names: readonly string[]) => quoted(endName(end, names));

/**
 * What the board says: how large each end is, which have changed since when, and with which values cases end so more or less often.
 * Round LM-C167: `goal` is the step at the end of the way in a log that cases leave off in all along it; to end anywhere before it is to leave off.
 */
export function endBoardSentences({ ends, all, running, changes, values, told, together, tooLong, goal: last, closing, lasting, waits }: EndBoard, names: readonly string[], goal: number | undefined = last): ComparisonText[][] {
  const waited = new Set<number | null>(), named = ends.map((end, at) => ({ ...end, cases: all.cases[at] })).filter(({ step }) => step !== null).filter(({ cases }, at) => at < 2 || cases >= FEW_ENDS * all.over).slice(0, 4), out: ComparisonText[][] = [];
  // Round LM-C150: 87.5% and 12.5% are "88% and 12%", not "88% and 13%".
  if (named.length === 2 && named[0].cases + named[1].cases === all.over) named[1].cases -= 1e-6;
  const verb = (step: number | null) => goal === undefined || step === null || step === goal ? "end with" : "leave off after";
  // Round LM-C211: with those that still run beside it, one end of all the others is nothing to tell.
  if (lasting) out.push(lastingSentence({ ends, all, lasting }, named, names));
  // Round LM-C299: "95% of the cases end with “Approval set” and “Work”, 5% with “Created”, before “Closed”" was read twice.
  else if (closing !== undefined && named.some(({ alike }) => alike) && named.every(({ after }) => after === undefined) && named.some(({ cases }) => cases < all.over)) out.push([running ? "Of the cases that are over, " : "", ...named.flatMap(({ name, alike, cases }, at): ComparisonText[] => [at ? at === named.length - 1 ? ", and " : ", " : "", { b: share(cases, all.over) }, ` ${at ? "" : `${running ? "" : "of the cases "}come to “${closing}” `}from ${endNamed({ name, alike }, names)}`]), "."]);
  else if (named.some(({ cases }) => cases < all.over)) out.push([`${running ? "Of the cases that are over, " : ""}`, ...named.flatMap(({ name, alike, cases, step, after }, at): ComparisonText[] => [at === 0 ? "" : at === named.length - 1 && !named.some((end) => end.alike) && all.over - named.reduce((sum, own) => sum + own.cases, 0) < 2 * FEW_ENDS * all.over ? " and " : ", ", { b: share(cases, all.over) }, at === 0 ? ` ${running ? "" : "of the cases "}${verb(step)} ${endNamed({ name, alike }, names)}` : ` ${verb(step) === verb(named[at - 1].step) ? verb(step).split(" ").at(-1) : verb(step)} ${endNamed({ name, alike }, names)}`, after === undefined ? "" : ` after ${quoted(names[after])}`]), closing === undefined ? "." : `, before “${closing}”.`]);
  for (const change of changes) out.push(shareChangeSentence(change, names));
  for (const [value, end, also = []] of told) {
    const { words, over, cases, way } = values[value], others = withoutAlso(values, value, end, also), behind = waitBehindWords(waits, words.replace(/^cases with /, ""), ends[end].step, names, waited.has(ends[end].step));
    if (behind) waited.add(ends[end].step);
    out.push([{ b: `${shareOfCases(cases[end], over, true)} of the ${words}` }, ` ${verb(ends[end].step)} ${endNamed(ends[end], names)}${ends[end].after === undefined ? ends[end].through === undefined || words.includes(quoted(names[ends[end].through!])) ? "" : ` after ${quoted(names[ends[end].through!])}` : ` after ${quoted(names[ends[end].after!])}`}, ${shareOfCases(others.held, others.over)} of ${way ? besideValue(values[value]) : "the others"}${also.length ? `; also with ${also.map((at) => `${quoted(values[at].name)} (${shareText(values[at].cases[end], values[at].over)})`).join(" and ")}` : ""}.${behind}`]);
  }
  for (const item of together) out.push(endTogetherSentence(item, endName(ends[item.end], names), verb(ends[item.end].step)));
  if (tooLong) out.push(openTooLongSentence(tooLong, endName(ends[tooLong.end], names), names));
  // "Over 99% of the cases".
  return out.map((line) => line.filter((run) => run !== "").map((run, at) => at ? run : typeof run === "string" ? upper(run) : { ...run, b: upper(run.b) }));
}

/** Round LM-C278: "79% of the cases still go on when the log ends, and 21% have ended with “Anulada”: 8% within 3 months of their start, 15% within 6 months and 27% within a year." */
function lastingSentence({ ends, all, lasting }: Pick<EndBoard, "ends" | "all"> & { lasting: readonly Leaving[] }, named: readonly { name: string; alike?: readonly number[]; cases: number }[], names: readonly string[]): ComparisonText[] {
  const going = ends.findIndex(({ id }) => id === "\u0000running"), over = named.filter(({ cases }) => cases >= FEW_ENDS * all.over);
  return [{ b: `${shareOfCases(all.cases[going], all.over, true)} of the cases still go on` }, " when the log ends", ...over.map(({ name, alike, cases }, at) => `${at < over.length - 1 ? "," : at ? " and" : ", and"} ${share(cases, all.over)}${at ? "" : " have ended"} with ${endNamed({ name, alike }, names)}`),
    lasting.length ? `. Of cases as long in it ${lasting.map(({ within, share: part }, at) => `${at === 0 ? "" : at === lasting.length - 1 ? " and " : ", "}${shareText(part, 1)}${at ? "" : " are over"} within ${within}`).join("")} of their start.` : "."];
}

/** The cases a told value is held against: with another value, but those named beside it. */
function withoutAlso(values: readonly EndValue[], value: number, end: number, also: readonly number[]): { held: number; over: number } {
  const { others } = values[value];
  return { held: others.cases[end] - also.reduce((sum, at) => sum + values[at].cases[end], 0), over: others.over - also.reduce((sum, at) => sum + values[at].over, 0) };
}

/** Sentences of the report's first part. */
const IN_SHORT = 4;
/** Round LM-C125: the board in short: how large each end is and what goes with it (since when it changed is told among the changes). */
export const endsInShort = (board: EndBoard, names: readonly string[], goal?: number): ComparisonText[][] => endBoardSentences({ ...board, changes: [], told: board.told.slice(0, 2) }, names, goal).slice(0, IN_SHORT);
/**
 * Round LM-C197: which of those sentences tell of little: that 77% of one courier's deliveries end with a proof, 69% of the
 * others, stood among a log's first lines, and that 30% of another's fail, 5% of the others, was not told there.
 */
export const slightInShort = (board: EndBoard): boolean[] => [false, ...board.told.slice(0, 2).map(([value, end, also = []]) => {
  const { cases, over } = board.values[value], others = withoutAlso(board.values, value, end, also), [less, more] = [cases[end] / over, others.held / others.over].sort((a, b) => a - b);
  // Round LM-C251: "69% of the applicants going through “Phone screen” end with “Rejected”, 89% of those that were open as long without it": whoever gets that far is turned down less often.
  const further = Boolean(board.values[value].way && board.values[value].way !== "again" && board.values[value].waited) && less > 0.5 && cases[end] / over === less;
  return further || more - less < SLIGHT && more < 2 * less;
})];
const SLIGHT = 0.1;
/** Round LM-C323: so large a part of a value's cases with another value, too: they are some of these. */
const PART_OF = 0.9;

/** Round LM-C273: and which of much: that 47% of the warranty claims from 100,000 km on are refused, 7% of the others, was left to the report.
 * Round LM-C280: nor that 38% of the children from one district are withdrawn from a waiting list, 12% of the others. */
export const strongInShort = (board: EndBoard): boolean[] => [false, ...board.told.slice(0, 2).map(([value, end, also = []]) => {
  const { cases, over } = board.values[value], others = withoutAlso(board.values, value, end, also), share = cases[end] / over, beside = others.held / others.over;
  return share - beside >= FAR_APART && share >= FAR_TIMES * beside || share - beside >= VERY_FAR;
})];
/** Round LM-C322: and however often the others do: 73% of one kind of alerts are false ones, 25% of the others. */
const FAR_APART = 0.2, FAR_TIMES = 3, VERY_FAR = 0.4;
/**
 * Whether that tells of the cases with a value ("Customer type “New customer”"). Round LM-C167: that 39% of the loans "of
 * 35,000 or more" end with “Decline” says of those "of 50,000 or more" that they go through it: a number's ranges are one matter.
 */
export const toldOfEnds = ({ ends, values, told, together }: EndBoard, { label, key, step, row }: { label: string; key: string; step: number; row: { band?: unknown } }): boolean =>
  Boolean(row.band) && told.slice(0, 2).some(([value, end]) => values[value].column === key && ends[end].step === step) || [...told.slice(0, 2).flatMap(([value, , also = []]) => [value, ...also].map((at) => values[at])), ...together].some(({ words }) => words === `cases with ${label}`);

/** Round LM-C187: whether it tells that only cases with other values of the column end so ("51% with “Stroke” end with “Rehabilitation”, none of the others"). */
export const onlyTheseEndSo = ({ ends, values, told }: EndBoard, { key, step }: { key: string; step: number }): boolean =>
  told.slice(0, 2).some(([value, end, also = []]) => values[value].column === key && ends[end].step === step && withoutAlso(values, value, end, also).held === 0);

/** What the cases of a value or a step are held against. */
export const besideValue = ({ way, waited }: Pick<EndValue, "way" | "waited">): string => way === "again" ? "those that do it once" : waited ? "those that were open as long without it" : way ? "those that go on without it" : "those with another value";

/** The share of the cases that are over which end so, or "–" for those that still run. */
export function endShare({ ends, all }: EndBoard, id: string): string {
  const place = ends.findIndex((end) => end.id === id);
  return place < 0 ? "–" : shareText(all.cases[place], all.over);
}

/** The board's figures as sheets: every period and every value with every end. */
export function endBoardTables({ ends, all, periods, values, together }: EndBoard): SheetTable[] {
  const shares = ends.flatMap(({ name }) => [{ header: name, kind: "count" as const }, { header: `${name}, share`, kind: "percent" as const }]), cells = ({ over, cases }: Omit<EndRow, "name">) => cases.flatMap((own) => [own, over ? own / over : null]);
  return [
    ...(periods.length ? [{ name: "Ends by start", columns: [{ header: "Cases started in" }, { header: "Over", kind: "count" as const }, { header: "Still running", kind: "count" as const }, ...shares],
      rows: [...periods.map((period) => [period.name, period.over, period.running, ...cells(period)]), ["All cases", all.over, periods.reduce((sum, { running }) => sum + running, 0), ...cells(all)]] }] : []),
    ...(values.length ? [{ name: "Which cases end how", columns: [{ header: "Column" }, { header: "Value" }, { header: "Over", kind: "count" as const }, ...shares, { header: "Beyond chance" }],
      rows: values.map((value) => [value.column, value.name, value.over, ...cells(value), ends.flatMap(({ name }, end) => value.apart[end] ? [`${name}: ${value.apart[end] > 0 ? "more" : "less"} often than ${besideValue(value)}`] : []).join("; ")]) }] : []),
    ...(together.length ? [{ name: "Only together", columns: [{ header: "Of" }, { header: "Those" }, { header: "End with" }, ...["Such cases", "Without the second", "Without the first", "Without either"].flatMap((header) => [{ header, kind: "count" as const }, { header: `${header}, end so`, kind: "percent" as const }])],
      rows: together.map(({ words, among, end, inside, outside }) => [words, among, ends[end].name, ...[inside.withIt, inside.others, outside.withIt, outside.others].flatMap(({ cases, held }) => [cases, held / cases])]) }] : []),
  ];
}
