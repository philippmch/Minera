// Round QX: more than two exports side by side by the cases that had the same chance in each.
//
// Whoever opened the exports of three quarters and asked for "Every log, side by side" was told "no group's cases take longer or shorter
// than the others": of each export a tenth and more of the cases still ran when it ended, so all three were left out of what is said, and
// none was held against another. Yet what became of those cases stands in the next export. Where the exports go on from one another each
// case counts in the one it began in and is read on to its end, so that only the last one's late starters are not over yet. Those are left
// out as they are for two exports (exports-beside.ts), and an export too short to tell of by itself is named and not held against the rest.
import type { SpanMeasure } from "./attribute-breakdown";
import { begunBesideSlices, startSteps, type BegunBeside } from "./begun-beside";
import { chosenAmount, type AmountPick } from "./case-amounts";
import type { CaseGroup } from "./case-groups";
import { ruleResultSlices, type CaseRule } from "./case-rules";
import type { DeadlineClock } from "./model-deadlines";
import { comparedRuleSlices } from "./model-rules";
import { laterCaseSlices, runningCaseSlices, RUNNING, targetResultSlices, type CaseTarget, type TargetResult } from "./case-target";
import type { CaseSides, Pair } from "./compare";
import { ALIKE, asFarSlices, begunEarlierSlices, exportSidesSlices, HAVING, KEPT, LEFT, type ExportsBeside } from "./exports-beside";
import { flatSpan, togetherSlices, type FlatCases, type LogsTogether } from "./flat-cases";
import { groupOverviewSlices, withWholeLogs, type GroupOverview, type OverviewRow } from "./group-overview";
import { lateStartSlices, neededTimeSlices, type AsFar, type StartSides, type WithinTime } from "./late-starts";
import type { LogClock } from "./log-clock";
import { inChunks, type Slices } from "./slices";
import { asItsFileSays, type StillOpen } from "./still-open";
import { inOrder } from "./sorted";
import { usualWait } from "./usual-waits";
import { valuesByLogSlices, type KindsByLog } from "./value-by-log";

/** An export goes on from the one before where so many of the cases it does not share with that one begin after its end, */
const AFTER = 0.75;
/** and tells what became of the open ones where it has so many of them. */
const GOES_ON = 0.8;
/** A log goes on from the one before, whatever its ids, where so many of its cases have their last step after that one's end; and so many of them may begin with a step that cases do not begin with. */
const ENDS_AFTER = 0.9, HALFWAY = 0.6;
/** Below this share of any export's cases, late starters change nothing. */
const FEW = 0.01;

/** Of an export too short for nearly all its cases to be over, those that had the most time are held beside the others': so large a part of them, so many at least, if they had so many times as long as half of all cases take. */
const MOST_TIME = 0.25, MOST_CASES = 60, LONG_ENOUGH = 1.25;

const count = (value: number) => value.toLocaleString("en-US");
const listed = (parts: readonly string[]) => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;

export interface EveryExport {
  /** The logs as they were read, the earliest first, and their names. */ logs: readonly FlatCases[]; names: readonly string[];
  /** Their cases one log after the other, those begun in an earlier one read on from there; where each log's end; when each ends (ms). */ read: BegunBeside; until: readonly number[]; ends: readonly number[];
  /** Round QY: where each begins, where they do not stand in the order of their time. */ from?: readonly number[];
  /** Which cases still ran when their log ended. */ running: Uint8Array;
  duration: (seconds: number) => string;
}
export interface EveryBeside {
  /** Each case's log, counted from 1; 0 for one that is not held beside the others. */ sides: CaseSides;
  /** Those cases, read no further than one of the shortest log could be, and which of them still run by then. */ asFar: AsFar;
  /** What a reader is to know of it. */ note: string;
  /** Logs too short to be told of, by their places. */ short: readonly number[];
  /** Cases count in the log they began in. */ moved: boolean;
  /** Up to when each case is known (ms). */ untilOf: (index: number) => number;
  /** Round QY: `sides` with those that started too late as well, where only the part of an export's cases that had the most time is held beside the others. */ all?: CaseSides;
}

/** Null where every log's cases are held as they are: nothing sets the logs apart in this; "short" where fewer than two are long enough to be held against another. */
export function* everyBesideSlices({ logs, names, read, until, ends, from: begins, running, duration }: EveryExport): Slices<EveryBeside | "short" | null> {
  const { table, same } = read, size = table.ids.length, sides = new Uint8Array(size), firstOf = (log: number) => begins ? begins[log] : log ? until[log - 1] : 0;
  logs.forEach((_, log) => sides.fill(log + 1, firstOf(log), until[log]));
  const begin = new Float64Array(size).fill(NaN);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let at = table.offsets[index]; at < table.offsets[index + 1]; at++) { const time = table.starts && table.starts[at] <= table.ends[at] ? table.starts[at] : table.ends[at]; if (!(begin[index] <= time) && !Number.isNaN(time)) begin[index] = time; } });
  const own = yield* goOnSlices(sides, begin, same, until, ends), moved = own !== null;
  // Which exports know the end of the cases open when they end: the next one has them.
  const known = ends.slice(), goneOn = new Uint8Array(size);
  if (own) {
    for (const index of same.values()) goneOn[index] = 1;
    for (let log = logs.length - 2; log >= 0; log--) {
      let open = 0, found = 0;
      for (let index = firstOf(log); index < until[log]; index++) if (running[index] === RUNNING) { open++; if (goneOn[index]) found++; }
      if (open && found >= GOES_ON * open) known[log] = Math.max(known[log], known[log + 1]);
    }
  }
  yield;
  const logAt = sides, held: CaseSides = (own ?? sides).slice(), all = logs.map(() => 0), begun = logs.map(() => 0);
  for (const side of held) if (side) all[side - 1]++;
  if (all.some((cases) => !cases)) return null;
  /** An open case the next export lacks is known up to the end of its own; one that is over would have been read on. */
  const untilOf = (index: number) => running[index] === RUNNING ? ends[logAt[index] - 1] : known[logAt[index] - 1];
  const early = new Uint8Array(size);
  for (let log = 0; log < logs.length; log++) for (const index of (yield* begunEarlierSlices(logs[log])) ?? []) early[index + firstOf(log)] = 1;
  if (!moved) { for (const index of read.on) early[index] = 1; yield* beforeItsTurnSlices(table, begin, logs.map((_, log) => firstOf(log)), until, ends, early); }
  for (let index = 0; index < size; index++) if (early[index] && held[index] === logAt[index]) begun[held[index] - 1]++;
  const spread = (parts: readonly number[], of: readonly number[]) => { const shares = parts.map((part, log) => part / Math.max(1, of[log])); return Math.max(...shares) - Math.min(...shares); };
  const apart = moved ? begun.some((cases, log) => cases >= FEW * all[log]) : spread(begun, all) >= ALIKE;
  if (apart) for (let index = 0; index < size; index++) if (early[index] && held[index] === logAt[index]) held[index] = 0;
  const needed = yield* neededTimeSlices(table, running, untilOf, (index) => !goneOn[index] || !moved);
  if (!needed) return null;
  const left = all.map((cases, log) => cases - (apart ? begun[log] : 0)), late = logs.map(() => 0), hadIn: number[][] = logs.map(() => []);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (held[index] && !Number.isNaN(needed.had[index])) { hadIn[held[index] - 1].push(needed.had[index]); if (needed.had[index] < needed.need) late[held[index] - 1]++; } });
  const lateApart = late.some((cases, log) => cases >= FEW * left[log]) && (moved || spread(late, left) >= ALIKE);
  if (!moved && !apart && !lateApart) return late.some((cases, log) => cases >= FEW * left[log]) ? { sides: held, asFar: { table, running }, note: "As many cases of each log started shortly before it ends, so all of them read a little shorter than they will be.", short: [], moved, untilOf } : null;
  yield;
  // A month's export of cases that take two weeks has few that had the six weeks the slowest need: all are then read as far as those of its cases that had the most time.
  const typical = needed.half, short: number[] = [], enough = lateApart ? Math.min(needed.need, ...logs.flatMap((_, log) => {
    if (left[log] - late[log] >= Math.max(LEFT, KEPT * left[log])) return [];
    const most = Math.max(MOST_CASES, Math.ceil(MOST_TIME * left[log])), had = inOrder(Float64Array.from(hadIn[log])), time = most > had.length ? 0 : had[had.length - most];
    if (time >= LONG_ENOUGH * typical) return [time];
    short.push(log);
    return [];
  })) : -Infinity;
  late.fill(0);
  for (let log = 0; log < logs.length; log++) {
    for (const had of hadIn[log]) if (had < enough) late[log]++;
    if (!short.includes(log) && left[log] - late[log] < LEFT) short.push(log);
  }
  if (logs.length - short.length < 2 || enough === Infinity) return "short";
  short.sort((one, two) => one - two);
  const out = new Set(short.map((log) => log + 1)), every = enough < needed.need ? held.slice() : undefined;
  for (let index = 0; index < size; index++) if (out.has(held[index]) || needed.had[index] < enough) held[index] = 0;
  const far = yield* asFarSlices(table, held, running, untilOf, needed.closed, logs.length), those = (cases: readonly number[]) => listed(cases.flatMap((many, log) => many && many >= FEW * left[log] && !out.has(log + 1) ? [`${count(many)} of ${names[log]}`] : []));
  const gone = [
    ...apart && those(begun) ? [`the cases that had begun before their log does (${those(begun)})`] : [],
    ...those(late) ? [`${apart && those(begun) ? "those" : "the cases"} started less than ${duration(enough / 1000)} before the logs end, as only the quick ones of them are ${needed.closed ? "there" : "over"} (${those(late)})`] : [],
  ];
  const notes = [
    ...moved ? [`Each case counts in the log it began in, and is read on to its end in the later one${logs.length > 2 ? "s" : ""}.`] : [],
    ...gone.length ? [`Left out are ${gone.join(", and ")}.`] : [],
    ...far ? [`No case is read further than one of ${names[far.than]} could be by now${enough < needed.need ? ", so the few that take far longer read short in all of them alike" : ""}.`] : [],
    ...short.length ? [`${listed(short.map((log) => names[log]))} ${short.length === 1 ? "covers" : "cover"} too little time to be held beside the others${typical < Infinity ? `: half of all cases take ${duration(typical / 1000)}` : ""}.`] : [],
  ];
  return { sides: far?.sides ?? held, asFar: far?.asFar ?? { table, running }, note: notes.join(" "), short, moved, untilOf, ...(every ? { all: every } : {}) };
}

/**
 * Of logs that follow each other without the same ids, or of closed cases only: marks in `early` those that had begun before a log's own time, which is from the end of the
 * one before on. The log by itself does not always tell: of a fortnight's list of closed cases that take two weeks hardly any began within it.
 */
function* beforeItsTurnSlices(table: FlatCases, begin: Float64Array, from: readonly number[], until: readonly number[], ends: readonly number[], early: Uint8Array): Slices<void> {
  const { offsets, steps } = table, firstOf = (log: number) => from[log], cases = (log: number) => until[log] - firstOf(log);
  const largest = until.reduce((most, _, log) => cases(log) > cases(most) ? log : most, 0), begins = startSteps(table, firstOf(largest), until[largest]);
  for (let log = 1; log < until.length; log++) {
    let after = 0, other = 0;
    yield* inChunks(cases(log), (from, to) => { for (let index = firstOf(log) + from; index < firstOf(log) + to; index++) {
      let last = -Infinity;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) if (table.ends[at] > last) last = table.ends[at];
      if (last >= ends[log - 1]) after++;
      if (!begins.has(steps[offsets[index]])) other++;
    } });
    if (after < ENDS_AFTER * cases(log)) continue;
    for (let index = firstOf(log); index < until[log]; index++) if (begin[index] < ends[log - 1] || other <= HALFWAY * cases(log) && !begins.has(steps[offsets[index]])) early[index] = 1;
  }
}

/** A step cases go on from, where so many of those that waited as long as it usually takes do, and so many are known. */
const GO_ON = 0.6, KNOWN_BY = 20;
/** Round QY: where hardly a case is left behind at a step, one that has waited up to so many times as long as usual there still does: since a step took three days more, "9% of those that are over end with “Checked”" was told of those that wait for it. */
const HARDLY_LEFT = 0.95, WAIT_ON = 2;
/**
 * Marks as running the cases that wait at a step where the logs together show that cases go on from it. An export of one week, of cases that take two, does not show it by
 * itself: most of its cases end with the step they came to that week.
 */
function* stillWaitingSlices({ offsets, steps, ends, names, ids }: FlatCases, same: ReadonlyMap<number, number>, until: readonly number[], logEnds: readonly number[], running: Uint8Array): Slices<void> {
  const waits: number[][] = names.map(() => []), stays: number[][] = names.map(() => []), again = new Set(same.values());
  let log = 0;
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    while (index >= until[log]) log++;
    if (again.has(index)) continue;
    for (let at = offsets[index] + 1; at < offsets[index + 1]; at++) if (ends[at] >= ends[at - 1]) waits[steps[at - 1]].push(ends[at] - ends[at - 1]);
    const last = offsets[index + 1] - 1;
    if (last >= offsets[index] && ends[last] <= logEnds[log]) stays[steps[last]].push(logEnds[log] - ends[last]);
  } });
  const within = new Float64Array(names.length).fill(NaN);
  for (let step = 0; step < names.length; step++) {
    if (waits[step].length < KNOWN_BY) continue;
    const usual = usualWait(waits[step]), middle = inOrder(Float64Array.from(waits[step]))[waits[step].length >> 1], stayed = stays[step].reduce((sum, time) => sum + Number(time > middle), 0);
    if (waits[step].length >= GO_ON * (waits[step].length + stayed)) within[step] = waits[step].length >= HARDLY_LEFT * (waits[step].length + stayed) ? WAIT_ON * usual : usual;
    yield;
  }
  log = 0;
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    while (index >= until[log]) log++;
    const last = offsets[index + 1] - 1;
    if (!running[index] && last >= offsets[index] && logEnds[log] - ends[last] <= within[steps[last]]) running[index] = RUNNING;
  } });
}

/**
 * Whether the logs go on from one another, and then the log each case began in, counted from 1: a case that several have is there
 * once, as the latest has it, at that one's place. Null for logs that stand beside each other: three sites, or one log cleaned in two ways.
 */
function* goOnSlices(sides: CaseSides, begin: Float64Array, same: ReadonlyMap<number, number>, until: readonly number[], ends: readonly number[]): Slices<CaseSides | null> {
  if (!same.size) return null;
  const size = sides.length, own = new Int32Array(until.length), after = new Int32Array(until.length);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const log = sides[index] - 1; if (!log || same.has(index) || Number.isNaN(begin[index])) continue; own[log]++; if (begin[index] >= ends[log - 1]) after[log]++; } });
  for (let log = 1; log < until.length; log++) if (own[log] < LEFT ? !(ends[log] > ends[log - 1]) : after[log] < AFTER * own[log]) return null;
  const out = sides.slice();
  // A log's cases come after those of the ones before it, so that where the earlier one of a case counts is known by then. Of two logs either may come first.
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const was = same.get(index); if (was !== undefined) { out[index] = out[was]; out[was] = 0; } } });
  return out;
}

/** Logs that overlap by less than this share of the earlier one's time follow each other: its last cases finish as the next begin. */
const OVERLAP = 0.25;
/** Whether logs that cover these times, the earliest first, do. */
const followEachOther = (spans: readonly (readonly [number, number] | null)[]): boolean => spans.every((span, place) => { const before = place ? spans[place - 1] : null; return place === 0 || Boolean(span && before && span[0] >= before[1] - OVERLAP * (before[1] - before[0])); });

/** Round QY: two exports of which the later goes on from the earlier, as they are told of beside each other. */
export interface PairBeside extends EveryBeside { /** In place of those read before: with the cases that go on from a step in the two together. */ running: Uint8Array; }
/**
 * Two exports held against each other as several are, where the later one goes on from the earlier: what became of the cases open when that ends stands in the later one. By itself it had
 * only what they had done by its end, and of an export of six weeks beside one of eight months all that could be told was how many are over within half the usual time. Null for
 * any other two, and where one of them is too short even so. `read`: of the two, `first`'s cases before `second`'s; `sides` are 1 for those of the first.
 */
export function* pairBesideSlices({ logs, names, read, running, duration }: Omit<EveryExport, "until" | "ends" | "from">): Slices<PairBeside | null> {
  const parts = logs[0].ids.length, until = [parts, read.table.ids.length], ends = [NaN, NaN], from = [0, parts];
  for (const log of [0, 1]) yield* inChunks(until[log] - from[log], (start, stop) => { for (let at = read.table.offsets[from[log] + start]; at < read.table.offsets[from[log] + stop]; at++) if (!(read.table.ends[at] <= ends[log]) && !Number.isNaN(read.table.ends[at])) ends[log] = read.table.ends[at]; });
  if (!ends.every(Number.isFinite) || !read.same.size) return null;
  const still = running.slice(), order = ends[1] < ends[0] ? [1, 0] : [0, 1], put = <T>(list: readonly T[]) => order.map((log) => list[log]);
  yield* stillWaitingSlices(read.table, read.same, until, ends, still);
  const beside = yield* everyBesideSlices({ logs: put(logs), names: put(names), read, until: put(until), ends: put(ends), from: put(from), running: still, duration });
  if (!beside || beside === "short" || !beside.moved || beside.short.length) return null;
  if (!order[0]) return { ...beside, running: still };
  const turned = (sides: CaseSides) => sides.map((side) => side && 3 - side);
  return { ...beside, running: still, sides: turned(beside.sides), ...(beside.all ? { all: turned(beside.all) } : {}) };
}

/** Of two logs held against each other: the kinds of cases that take longer or shorter than the others in one of them only, or since the later one. `moved`: the later one goes on from the earlier. */
export function* pairKindsSlices(table: FlatCases, sides: CaseSides, names: Pair<string>, logs: Pair<FlatCases>, moved: boolean, measure: SpanMeasure, running: Uint8Array): Slices<KindsByLog | null> {
  const spans = [flatSpan(logs[0]), flatSpan(logs[1])], turned = (spans[1]?.[1] ?? Infinity) < (spans[0]?.[1] ?? Infinity), follow = moved || followEachOther(turned ? [spans[1], spans[0]] : spans);
  const found = yield* valuesByLogSlices(table, turned ? sides.map((side) => side && 3 - side) : sides, 2, follow, measure, running);
  return found.length ? { found, logs: turned ? [names[1], names[0]] : names, follow } : null;
}

/** Two logs held against each other. `moved`: the later one goes on from the earlier, and each case counts in the one it began in; `targets`: how each case does by them where that asks it anew. */
export interface HeldPair extends StartSides { moved?: true; targets?: readonly TargetResult[]; kinds?: KindsByLog; /** Where few of an export's cases had the time all need: how many of all of them were over within the time those had. */ within?: WithinTime; }
export function* heldPairSlices({ table, sides, read, logs, names, running, targets, logEnds, measure, duration }: Omit<ExportsBeside, "on" | "running"> & {
  read: BegunBeside; running: Uint8Array; targets: readonly CaseTarget[]; /** Up to which place each of them goes, and when it ends (ms). */ logEnds: readonly { until: number; end: number }[]; measure: SpanMeasure;
}): Slices<HeldPair> {
  const beside = yield* pairBesideSlices({ logs, names, read, running, duration }), held: StartSides = beside ? { sides: beside.sides, note: beside.note, asFar: beside.asFar } : yield* exportSidesSlices({ table, sides, logs, on: read.on, running, names, duration });
  const asked = beside && targets.length ? yield* targetResultSlices(table, targets, measure, beside.running, logEnds, beside.untilOf) : null;
  // A month's export has a quarter of its cases to tell durations by: that fewer of all of them get as far as before within the time they had shows a change sooner.
  const within = beside?.all ? (yield* lateStartSlices(table, beside.all, beside.running, beside.untilOf, { kept: KEPT, having: HAVING })).tooSoon?.within : null;
  const kinds = held.soon ? null : yield* pairKindsSlices(held.asFar?.table ?? table, held.sides, names, logs, beside !== null, measure, held.asFar?.running ?? running);
  return { ...held, ...(beside ? { moved: true as const } : {}), ...(asked ? { targets: asked } : {}), ...(kinds ? { kinds } : {}), ...(within ? { within } : {}) };
}

export interface EveryLog { group: CaseGroup; log: { table: FlatCases; clock: LogClock; /** Round LM-C358: what its file says of its cases. */ stillOpen?: StillOpen | null }; span: readonly [number, number] | null; }
export interface EveryLogs {
  /** Null where no case has a time. */ value: GroupOverview | null;
  /** The logs, the earliest first, their cases in one table, and how many of each began in an earlier one. */ shown: readonly EveryLog[]; all: LogsTogether; begunBefore: readonly number[];
}
/** Round LM-C71: several logs side by side, the earliest first: by when they end, as the cases closed in May may have begun before those closed in April. `same`: steps that are one under two names. */
export function* everyLogSlices(logs: readonly Omit<EveryLog, "span">[], same: readonly (readonly [string, string])[] | undefined, { targets, rules, counted, measure, duration, amountPicks }: {
  targets: readonly CaseTarget[]; rules: readonly CaseRule[]; /** Round RL: how the times a drawing of one's own gives are counted; without it nothing is held against one. */ counted?: DeadlineClock; measure: SpanMeasure; duration: (seconds: number) => string; amountPicks?: readonly AmountPick[];
}): Slices<EveryLogs> {
  const shown = logs.map((item): EveryLog => ({ ...item, span: flatSpan(item.log.table) })).sort((a, b) => (a.span?.[1] ?? Infinity) - (b.span?.[1] ?? Infinity) || (a.span?.[0] ?? 0) - (b.span?.[0] ?? 0));
  const apart = yield* togetherSlices(shown.map(({ log }) => log), same), read = yield* begunBesideSlices(apart.table, apart.until), all: LogsTogether = { ...apart, table: read.table }, { until, ends } = all, size = all.table.ids.length, still = new Uint8Array(size), coming = new Float32Array(size), firstOf = (place: number) => place ? until[place - 1] : 0;
  for (const [place, { log }] of shown.entries()) { still.set(yield* asItsFileSays(log.stillOpen, () => runningCaseSlices(log.table)), firstOf(place)); coming.set(yield* asItsFileSays(log.stillOpen, () => laterCaseSlices(log.table)), firstOf(place)); }
  // Round LM-C358: lists of open cases hold whoever is open that day: none of them is to be read on, or left out as begun too early or too late.
  const lists = shown.every(({ log }) => log.stillOpen?.listed);
  yield* stillWaitingSlices(all.table, read.same, until, ends, still);
  // Logs that follow each other are told as periods are: a later one whose cases still run reads short.
  const inOrder = followEachOther(shown.map(({ span }) => span));
  const tried = !lists && ends.every(Number.isFinite) ? yield* everyBesideSlices({ logs: shown.map(({ log }) => log.table), names: shown.map(({ group }) => group.name.short), read, until, ends, running: still, duration }) : null, beside = tried === "short" ? null : tried;
  const held = targets.length ? yield* targetResultSlices(all.table, targets, measure, still, until.map((stop, place) => ({ until: stop, end: ends[place] })), beside?.untilOf ?? ((index) => ends[until.findIndex((stop) => index < stop)])) : [];
  const kept = [...rules.length ? yield* ruleResultSlices(null, all.table, still, rules) : [], ...counted ? yield* comparedRuleSlices({ table: all.table, running: still, end: NaN }, counted) : []], amount = chosenAmount(all.table.amounts, amountPicks);
  const groups = shown.map(({ group }, place): CaseGroup => ({ ...group, holds: (index) => index < until[place] && index >= firstOf(place) })), found = (value: GroupOverview | null): EveryLogs => ({ value, shown, all, begunBefore: read.cases });
  if (!beside) {
    const value = yield* groupOverviewSlices(all.table, groups, measure, inOrder, { running: still, later: coming, targets: held, rules: kept, amount, ...(tried ? { untold: true } : {}) }), every = new Uint8Array(size);
    // Not as periods are told, whose last ones read short; but this week's list still comes after last week's.
    if (lists && value) { const place = new Map(groups.map(({ id }, at) => [id, at])); (value.rows as OverviewRow[]).sort((one, two) => place.get(one.id)! - place.get(two.id)!); }
    if (!value || value.rows.some((row) => row.unfinished)) return found(value);
    groups.forEach((_, place) => every.fill(place + 1, firstOf(place), until[place]));
    const kinds = yield* valuesByLogSlices(all.table, every, logs.length, inOrder, measure, still);
    return found({ ...value, ...(kinds.length ? { kinds: { found: kinds, logs: shown.map(({ group }) => group.name.short) } } : {}) });
  }
  const { sides, short, asFar, moved, note } = beside, own = groups.flatMap((group, place) => short.includes(place) ? [] : [{ ...group, holds: (index: number) => sides[index] === place + 1 }]);
  const value = yield* groupOverviewSlices(asFar.table, own, measure, inOrder || moved, { running: asFar.running, targets: held, rules: kept, only: (index) => sides[index] > 0, fair: true });
  const kinds = value ? yield* valuesByLogSlices(asFar.table, sides, logs.length, inOrder || moved, measure, asFar.running) : [];
  return found(value && withWholeLogs({ ...value, ...(kinds.length ? { kinds: { found: kinds, logs: shown.map(({ group }) => group.name.short) } } : {}), ...(amount ? { amount: amount.label } : {}) }, new Map(groups.map((group) => [group.id, group.holds])), size, amount, note));
}
