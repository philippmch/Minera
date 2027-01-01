import { useMemo } from "react";
import { alikeSidesSlices, stillThere } from "../as-many-steps";
import { amountKey, chosenAmount } from "../case-amounts";
import { tellingColumns } from "../attribute-breakdown";
import { dayWords, everyGroup, FILTER_NAMES, filterSides, groupNames, groupSides, EVERY, logGroups, LOGS, manyGroups, pickGroups, startingChoice, type CaseGroup, type CompareChoice, type Grouping } from "../case-groups";
import { ruleResultSlices, inTables, type RuleResult } from "../case-rules";
import { runningCaseSlices, targetResultSlices, type TargetResult, type TargetSetting } from "../case-target";
import { everyLogSlices, heldPairSlices, type HeldPair } from "../every-beside";
import { startSidesSlices } from "../late-starts";
import { errorsAmong } from "../chance";
import { compareSlices, QUESTIONS, tooSoonToTell, withEvery, type Comparison, type GroupName, type Pair } from "../compare";
import { besideCell, CELL, useCell } from "../compared-cell";
import { begunBesideSlices, type BegunBeside } from "../begun-beside";
import { flatSpan, joinLogSlices, otherLogs, smallBeside, wholeFlatCases, type FlatCases, type JoinedLogs } from "../flat-cases";
import type { HandsNext } from "../hands-next";
import type { Given } from "../given-steps";
import { ownStepsSlices, type OwnSteps } from "../own-steps";
import { resourceWaitSlices } from "../resource-waits";
import { plainName } from "../system-work";
import { phasesBesideSlices } from "../phase-beside";
import { usePhases } from "../phases";
import { endBoardSlices, withBoard } from "../how-they-end";
import { groupOverviewSlices, type GroupOverview } from "../group-overview";
import { OVERVIEW_GROUPS, smallerGroup } from "../smaller-groups";
import { clockDay, type LogClock } from "../log-clock";
import { casePeriodSlices } from "../log-parts";
import { comparedRuleSlices } from "../model-rules";
import { missingInTable, missingValueSlices, type MissingValues } from "../missing-values";
import { caseEndingSlices } from "../open-cases";
import { stepChangeSlices, type ShareChange } from "../share-changes";
import { renamedMidwaySlices } from "../renamed-midway";
import { sinceExportSlices, sinceHead, sinceRows, type SinceRow } from "../since-export";
import { ownersSlices } from "../same-owners";
import { sideCaseIds, type SideCases } from "../side-cases";
import { known, sharedSlices, SLICED_EVENTS, wholly, type Slices } from "../slices";
import type { MineraExport, Trace } from "../types";
import type { WorkingSchedule } from "../working-hours";
import { slowBesideSlices } from "../slow-where";
import { useGroupings } from "./useGroupings";
import { useSliced } from "./useSliced";

export interface ComparisonState {
  clock: LogClock;
  schedule: WorkingSchedule | null;
  duration: (seconds: number) => string;
  /** Round LM-C68: the targets cases are held to, as typed, and their setter. */
  targetSettings: readonly TargetSetting[];
  setTargets: (next: readonly TargetSetting[]) => void;
  /** Round LM-C110: a rule of the log cannot be told of the cases compared: their table does not hold what it goes by. */
  rulesLeft: boolean;
  /** What the cases can be told apart by; null while it is worked out (or not asked for). */
  groupings: readonly Grouping[] | null;
  /** The filtered cases can be compared with those left out. */
  canFilter: boolean;
  /** The filtered cases are what is compared. */
  byFilter: boolean;
  picked: { grouping: Grouping; a: CaseGroup; b: CaseGroup | null; every: boolean } | null;
  /** Round LM-C67: every group of the picked grouping side by side (then `result` is null). */
  overview: { value: GroupOverview; label: string } | null;
  /** Round LM-C103: of the periods cases started in: the steps they go through more or less often since one of them. */
  stepChanges: readonly ShareChange[] | null;
  /** Round LM-C67: this log and those opened before it, when there are any. */
  logs: Grouping | null;
  /** Two logs are what is compared: what is to be known about reading them as one. */
  joined: (Pick<JoinedLogs, "shared" | "startsLeftOut" | "only"> & { spans: Pair<string | null>; /** Round QV: so many cases of each began in the other and are read on from there. */ begunBefore: Pair<number>; /** Round QY: each case counts in the log it began in only. */ moved: boolean }) | null;
  /** Round LM-C71: more than two logs side by side: the days each covers and the steps only it has. */
  together: readonly { name: string; span: string | null; only: readonly string[]; lacks: readonly string[]; begunBefore: number }[] | null;
  /** Round LM-C152: what became of the cases since the earlier of two exports, where the later one holds its cases again; of more than two, the latest two. */
  since: SinceState | null;
  /** Round LM-C152: steps of the logs compared that seem to be one under an old and a new name. */
  renamed: readonly (readonly [from: string, to: string])[];
  /** The cases shown as arrays, once read. */
  flat: FlatCases | null;
  /** The two groups compared, null while they are read (or when one is empty). */
  result: { compared: Comparison; names: Pair<GroupName>; ids: () => string[]; /** Round RA: the ids of the cases a sentence is about. */ those: (cases: SideCases) => string[]; both: number; given: Given; byDuration: boolean; byEnd: boolean; /** Round QC: which cases are left out as they had begun before the log does (begun-before.ts). */ begunBefore?: string } | null;
  /** Still working it out. */
  pending: boolean;
}

/** The step (or steps) a group was picked by. */
const givenOf = (group: CaseGroup): number | readonly number[] | null => group.givens ?? group.given ?? null;

function* renamedIn(table: FlatCases): Slices<[string, string][]> { return (yield* renamedMidwaySlices(table)).map(({ from, to }): [string, string] => [table.names[from], table.names[to]]); }

/** What happened since the export `names[0]`, which ends on `day`; `names[1]` is the later one, and `shown` when it is the log open. */
export interface SinceState { rows: readonly SinceRow[]; head: string; names: Pair<string>; day: string; shown: boolean; table: FlatCases; }

/**
 * Round NA: what was found of a log's cases, for the next visit and for the report beside Compare: every group of a
 * grouping side by side, and two groups compared.
 */
/** The columns some cases have no value in, whichever groups are picked. */
const missingIn = sharedSlices<MissingValues[]>();
const overviewsOf = sharedSlices<{ value: { value: GroupOverview; label: string } | null }>(), comparisonsOf = sharedSlices<Comparison | null>();

/** Round QV: the cases that began in the one log and go on in the other, read on from there; `begunBefore`: how many of each log's. */
function* readOn(joined: JoinedLogs): Slices<JoinedLogs & { begunBefore: Pair<number>; read: BegunBeside }> {
  const read = yield* begunBesideSlices(joined.table, [joined.sides.indexOf(2) < 0 ? joined.sides.length : joined.sides.indexOf(2), joined.sides.length]);
  return { ...joined, table: read.table, read, begunBefore: [read.cases[0], read.cases[1]] };
}

/** "1 Jan 2024 to 31 Dec 2024": the days a log covers, on its own clock. */
function spanOf({ table, clock }: { table: FlatCases; clock: LogClock }): string | null {
  const span = flatSpan(table);
  return span && `${dayWords(clockDay(clock, span[0]))} to ${dayWords(clockDay(clock, span[1]))}`;
}

/**
 * The comparison `choice` stands for: the filtered cases against the rest when nothing was picked and the log is
 * filtered. `lazy` (the report) works out nothing but how the cases end (round LM-C125) unless one of the two applies.
 */
export function useComparison({ data, traces, ready, filtered, wholeId, choice: given, lazy = false }: {
  data: MineraExport; traces: readonly Trace[]; ready: boolean; filtered: boolean; wholeId?: string; choice: CompareChoice; lazy?: boolean;
}): ComparisonState {
  const whole = filtered && ready ? wholeFlatCases(wholeId) : null;
  const rest = useMemo(() => whole ? filterSides(whole, traces) : null, [whole, traces]);
  // Round RA: whoever kept the cases of a sentence sees them beside those left out, and after an Undo what they had before.
  const asked = given.by === "filter" && rest === null && given.before ? given.before : given;
  const byFilter = rest !== null && (asked.by === "filter" || asked.by === null);
  // Round LM-C231: a cell of a table is of one log alone: asked for where there is none, nothing is.
  const cellAsked = asked.by === CELL;
  const found = otherLogs(wholeId), others = useMemo(() => found, [found.map((log) => `${log.id}\u0000${log.filtered}`).join("\n")]); // eslint-disable-line react-hooks/exhaustive-deps
  const byLog = asked.by === LOGS && others.length > 0;
  const needed = ready && (lazy ? !byFilter && asked.by !== "filter" && (asked.by !== LOGS || byLog) : true);
  const { clock, end, schedule, measure, duration, small, activities, flat, breakdowns, amountPicks, name, targetSettings, setTargets, targets, running, later, results, rules, ruled, ruleResults, counted, modelChanges, groupings: read, resources, systems, outsiders } =
    useGroupings({ data, traces, ready, filtered, wholeId, needed, listed: !(lazy && byLog), since: asked.since });
  const phases = usePhases(name);
  const groupings = useCell(name, flat, read), choice = useMemo(() => cellAsked && groupings && !groupings.some(({ id }) => id === CELL) ? { ...asked, by: null, a: null } : asked, [asked, cellAsked, groupings]);
  const aside = byFilter || byLog;
  const logs = useMemo(() => flat && others.length ? logGroups({ name, table: flat, filtered, clock }, others) : null, [flat, others, name, filtered, clock]);
  const picked = useMemo(() => {
    if (byFilter) return null;
    // Round LM-C125: the report tells how the cases end where nothing was picked, all ends side by side, and nothing where they all end one way.
    if (lazy && choice.by === null) { const start = groupings && startingChoice(groupings, choice, true), ends = start?.by === "end" ? groupings!.find(({ id }) => id === "end") : undefined; return ends ? { grouping: ends, a: ends.groups[0], b: null, every: true } : null; }
    if (!byLog) return groupings ? pickGroups(groupings, choice, traces.length) : null;
    if (!logs) return null;
    const a = logs.groups.find((group) => group.id === choice.a) ?? logs.groups[0];
    return { grouping: logs, a, b: logs.groups.find((group) => group.id === choice.b && group !== a) ?? logs.groups.find((group) => group !== a)!, every: choice.a === EVERY && manyGroups(logs) };
  }, [byFilter, byLog, logs, groupings, choice, lazy, traces.length]);
  const logOf = (group: CaseGroup) => group.id === "this" ? { table: flat!, clock } : others[Number(group.id.slice(6))];
  // Both logs, or the whole one beside its filtered cases, are to be small for it to be done at once.
  const soon = small && (byLog ? others.every((log) => log.table.steps.length < SLICED_EVENTS) : !byFilter || smallBeside(whole));
  const joined = useSliced(function* () { return byLog && picked && !picked.every ? yield* readOn(yield* joinLogSlices(logOf(picked.a), logOf(picked.b!), choice.same)) : null; }, [byLog, picked, choice.same], soon);
  // Round LM-C71: all of them, the earliest first.
  const together = useSliced(function* () {
    if (!byLog || !picked?.every) return null;
    const { value, shown, all, begunBefore } = yield* everyLogSlices(picked.grouping.groups.map((group) => ({ group, log: logOf(group) })), choice.same, { targets, rules: ruled ? rules : [], counted, measure, duration, amountPicks });
    return { value, renamed: yield* renamedIn(all.table), logs: shown.map(({ group, log }, place) => ({ name: group.name.short, span: spanOf(log), only: all.only[place], lacks: all.lacks[place], begunBefore: begunBefore[place] })) };
  }, [byLog, picked, choice.same, targets, rules, measure, amountPicks, duration, counted, modelChanges], soon);
  // Of both logs, or of the whole one beside its filtered cases, each against its own end.
  const resultsBeside = useSliced(function* (): Slices<{ targets: TargetResult[]; rules: RuleResult[]; running: Uint8Array | null; /** Of two logs: up to which place each goes in the joined table, and when it ends (ms). */ logEnds?: readonly { until: number; end: number }[] } | null> {
    if (byFilter && whole) {
      const still = yield* runningCaseSlices(whole);
      return { running: still, targets: targets.length ? yield* targetResultSlices(whole, targets, measure, still) : [], rules: [...ruled ? yield* ruleResultSlices(null, whole, still, rules) : [], ...yield* comparedRuleSlices({ table: whole, running: still, end: flatSpan(whole)?.[1] ?? NaN }, counted)] };
    }
    if (!byLog || !picked || !joined) return null;
    // In the joined table, which knows the second log's steps by the first one's names and its times on the first one's clock.
    const first = logOf(picked.a).table, one = yield* runningCaseSlices(first), two = yield* runningCaseSlices(logOf(picked.b!).table), size = joined.table.ids.length;
    const both = new Uint8Array(size);
    both.set(one); both.set(two, one.length);
    let last = NaN;
    for (let at = joined.table.offsets[one.length]; at < joined.table.ends.length; at++) if (!(joined.table.ends[at] <= last)) last = Number.isNaN(joined.table.ends[at]) ? last : joined.table.ends[at];
    const end = flatSpan(first)?.[1] ?? NaN, logEnds = [{ until: one.length, end }, { until: size, end: last }];
    return { running: both, logEnds, targets: targets.length ? yield* targetResultSlices(joined.table, targets, measure, both, logEnds, (index) => index < one.length ? end : last) : [], rules: [...ruled ? yield* ruleResultSlices(null, joined.table, both, rules) : [], ...yield* comparedRuleSlices({ table: joined.table, running: both, end: NaN }, counted)] };
  }, [targets, rules, measure, byFilter, whole, byLog, picked, joined, counted, modelChanges], soon);
  // Round LM-C152: exports that follow each other hold the open cases of the one before again.
  const since = useSliced(function* (): Slices<{ value: SinceState | null } | null> {
    if (!byLog || !picked || !logs || !picked.every && !joined) return null;
    const lastTime = (group: CaseGroup) => flatSpan(logOf(group).table)?.[1] ?? -Infinity;
    const [a, b] = picked.every ? [...logs.groups].sort((one, two) => lastTime(one) - lastTime(two)).slice(-2) : [picked.a, picked.b!];
    const both = picked.every ? yield* joinLogSlices(logOf(a), logOf(b), choice.same) : joined!, still = new Uint8Array(both.table.ids.length), first = logOf(a).table;
    if (!both.shared) return { value: null };
    still.set(yield* runningCaseSlices(first)); still.set(yield* runningCaseSlices(logOf(b).table), first.ids.length);
    const found = yield* sinceExportSlices(both, still, measure);
    if (!found) return { value: null };
    const inOrder = found.earlier === 0 ? [a, b] : [b, a], day = dayWords(clockDay(logOf(a).clock, found.at)), partOf = (group: CaseGroup) => group.id === "this" ? filtered : others[Number(group.id.slice(6))].filtered;
    return { value: { rows: sinceRows(found, both.table.names, { day, duration, filtered: [partOf(a), partOf(b)] }), head: sinceHead(found), names: [inOrder[0].name.short, inOrder[1].name.short], day, shown: inOrder[1].id === "this", table: both.table } };
  }, [byLog, picked, logs, joined, choice.same, measure, duration, filtered], soon);
  const renamedBetween = useSliced(() => joined ? renamedIn(joined.table) : known(null), [joined], soon);
  const table = byFilter ? whole : byLog ? joined?.table ?? null : flat;
  const grouped = useMemo(() => byFilter ? { sides: rest!, both: 0 } : byLog ? joined && { sides: joined.sides, both: 0 } : picked && !picked.every && flat ? groupSides(flat.ids.length, picked.a, picked.b) : null, [byFilter, rest, byLog, joined, picked, flat]);
  // Round QC: by when they started, the cases of which the log has the last steps only stand all on one side; round QD: and those not over yet on the other.
  const byDay = !aside && picked?.every === false && picked.grouping.id === "start", begun = useSliced(function* (): Slices<HeldPair | null> {
    // Round QW: of two exports those that had the same chance.
    if (byLog && joined && picked && !picked.every) return resultsBeside?.running && resultsBeside.logEnds ? yield* heldPairSlices({ table: joined.table, sides: joined.sides, read: joined.read, logs: [logOf(picked.a).table, logOf(picked.b!).table], names: [picked.a.name.short, picked.b!.name.short],
      running: resultsBeside.running, targets: resultsBeside.targets.map(({ target }) => target), logEnds: resultsBeside.logEnds, measure, duration }) : null;
    return byDay && flat && grouped ? running && (yield* startSidesSlices(flat, grouped.sides, [picked.a.name.words, groupNames(picked.a, picked.b)[1].words], running, end, clock)) : null; }, [byDay, flat, grouped, picked, running, end, clock, byLog, joined, resultsBeside, duration], byLog ? soon : small);
  const held = byDay || byLog, sides = useMemo(() => !held || !grouped ? grouped : begun && { ...grouped, sides: begun.sides }, [held, grouped, begun]);
  const overview = useSliced(function* () {
    if (byLog && picked?.every) return together && { value: together.value && { value: together.value, label: "Log" } };
    if (!picked?.every || !flat || !results || !ruleResults || !later) return null;
    const { grouping } = picked, smaller = smallerGroup(grouping, flat.ids.length), amount = chosenAmount(flat.amounts, amountPicks);
    return yield* overviewsOf(flat, [grouping, groupings, clock, measure, schedule, running, later, ...amountKey(amount), results.length, ...results, ...ruleResults], function* () {
    const value = yield* groupOverviewSlices(flat, smaller ? [...everyGroup(grouping), smaller] : everyGroup(grouping), measure, grouping.id === "start", { ...(traces ? { traces } : {}), running, later, targets: results, rules: ruleResults, amount, byEnd: grouping.id === "end", doings: true });
    // Round LM-C123: of ends it is asked how many there are, since when, and of which cases, not where the time of those goes that never came to a step.
    const board = value && running && grouping.id === "end" ? yield* endBoardSlices(flat, running, grouping, groupings!, clock, measure, later, schedule?.dayHours ?? null, breakdowns && traces?.length === flat.ids.length ? yield* ownersSlices(traces, breakdowns) : null) : null;
    // Round SL: of 400 vendors 360 are left out, not the 60 among the hundred listed.
    const counted = value && grouping.rest && !smaller ? { ...value, more: value.more + grouping.rest.size } : value;
    return { value: counted && { value: board ? withBoard(counted, board) : counted, label: grouping.label } };
    });
  }, [byLog, together, picked, groupings, clock, flat, measure, running, later, results, ruleResults, amountPicks], small);
  const byStart = !byLog && picked?.every === true && picked.grouping.id === "start";
  const stepChanges = useSliced(function* () {
    if (!byStart || !flat || !running || !later || lazy) return null;
    const when = yield* casePeriodSlices(flat, clock, measure, later);
    return when && (yield* stepChangeSlices({ table: flat, running }, [], when, new Set((yield* caseEndingSlices(traces, activities, null)).open?.start?.ids)));
  }, [byStart, flat, running, later, lazy, clock, measure, traces, activities], small);
  const compared = useSliced(function* () { 
    const asked = aside ? resultsBeside : results && ruleResults && { targets: results, rules: ruleResults, running };
    if (!table || !sides || !asked) return null;
    const amount = chosenAmount(table.amounts, amountPicks), asFar = held ? begun?.asFar : undefined, compare = function* () {
      const lacks = aside ? yield* missingInTable(table) : !breakdowns ? [] : yield* missingIn(traces, [breakdowns], () => missingValueSlices(traces, tellingColumns(breakdowns).filter((entry) => entry.level === "case" || entry.perCase)));
      const own = !aside && picked!.grouping.id === CELL ? besideCell(table, lacks) : { table: asFar?.table ?? table, missing: lacks, by: aside ? null : picked!.grouping.id };
      const running = asFar?.running ?? asked.running, found = yield* compareSlices(own.table, sides.sides, measure, held && begun?.targets || asked.targets, amount, own.by, asked.rules, running, own.missing), beside = found && (yield* phasesBesideSlices(own.table, sides.sides, running, phases, measure)), told = found && { ...found, ...(byLog && begun?.kinds ? { byLog: begun.kinds } : {}), ...(byLog && begun?.within ? { within: begun.within } : {}), ...(beside ? { phases: beside } : {}), ...(yield* atOwnSteps()), ...(yield* afterTheirs()) }, whole = told && byLog ? withEvery(told, sides.sides, grouped!.sides, amount) : told;
      if (!whole) return null;
      if (held && begun?.soon) return tooSoonToTell(whole, begun.soon);
      // Round QD: whoever came by a machine at any step is a case of many steps: only what is there among cases alike in that is told.
      const alike = aside ? null : yield* alikeSidesSlices(traces, table.names.length, sides.sides, picked!.a, picked!.b);
      if (!alike) {
        // Round QR: picked by how long they take, one group has all the slow cases.
        const slow = asked.running && (aside || picked!.grouping.id !== "duration") ? yield* slowBesideSlices({ table: own.table, running: asked.running }, sides.sides, measure, aside ? null : givenOf(picked!.a)) : null;
        return slow ? { ...whole, slow } : whole;
      }
      const again = yield* compareSlices(own.table, alike, measure, [], amount, own.by, asked.rules, asked.running, own.missing), phased = again && (yield* phasesBesideSlices(own.table, alike, asked.running, phases, measure));
      return stillThere(whole, phased ? { ...again, phases: phased } : again);
    };
    // Round QE: and what it takes at the machine's own steps.
    function* atOwnSteps(): Slices<{ ownSteps?: OwnSteps }> {
      if (aside || !picked!.a.inEvent) return {};
      const { a, b, grouping } = picked!, groups = b ? [a, b] : [a, ...grouping.groups.filter((group) => group.inEvent && !(a.parts ?? [a]).includes(group)).slice(0, OVERVIEW_GROUPS)];
      const [told] = (yield* ownStepsSlices(table!, traces, measure, groups, { errors: errorsAmong(QUESTIONS * groups.length), asked: { group: 0, errors: errorsAmong(QUESTIONS) } }, b !== null)) ?? [];
      return told ? { ownSteps: told.found } : {};
    }
    // Round RA: and what comes after somebody's work more often than after the others', as Resources has it.
    function* afterTheirs(): Slices<{ after?: readonly HandsNext[] }> {
      if (aside || picked!.grouping.id !== "resource" || picked!.b || !asked!.running) return {};
      const plain = systems.map(plainName), waits = yield* resourceWaitSlices({ table: table!, running: asked!.running }, measure, [...plain, ...outsiders.map(plainName)], plain), own = plainName(picked!.a.id);
      const asWritten = (name: string) => resources.find((one) => plainName(one) === name) ?? name;
      const after = waits?.next.filter(({ people }) => people.some(({ name }) => name === own)).map((next) => ({ ...next, people: next.people.map((one) => ({ ...one, name: asWritten(one.name) })), others: next.others.name === undefined ? next.others : { ...next.others, name: asWritten(next.others.name) } })) ?? [];
      return after.length ? { after } : {};
    }
    return { value: aside ? yield* compare() : yield* comparisonsOf(table, [picked!.grouping, picked!.a.id, picked!.b?.id, systems.join("\n"), outsiders.join("\n"), end, measure, asked.running, JSON.stringify(phases), ...amountKey(amount), asked.targets.length, ...asked.targets, ...asked.rules], compare) };
  }, [table, sides, measure, aside, resultsBeside, results, ruleResults, amountPicks, picked?.grouping.id, traces, breakdowns, phases, held, begun, systems, outsiders], soon);
  const result = useMemo(() => compared?.value && table && sides ? {
    compared: compared.value, names: byFilter ? FILTER_NAMES : groupNames(picked!.a, picked!.b), both: sides.both,
    ids: () => table.ids.filter((_, index) => grouped!.sides[index] === 1),
    those: (cases: SideCases) => {
      const asFar = held ? begun?.asFar : undefined, asked = aside ? resultsBeside : { rules: ruleResults ?? [], running };
      return sideCaseIds(cases, { table: asFar?.table ?? table, sides: sides.sides, running: asFar?.running ?? asked?.running ?? null, rules: asked?.rules ?? [],
        missing: () => aside ? wholly(missingInTable(table)) : breakdowns ? wholly(missingValueSlices(traces, tellingColumns(breakdowns).filter((entry) => entry.level === "case" || entry.perCase))) : [] });
    },
    given: byFilter ? null : givenOf(picked!.a), byDuration: picked?.grouping.id === "duration", byEnd: picked?.grouping.id === "end" && givenOf(picked.a) !== null, ...(held && begun?.note ? { begunBefore: begun.note } : {}),
  } : null, [compared, table, sides, grouped, byFilter, picked, held, begun, aside, resultsBeside, ruleResults, running, breakdowns, traces]);
  return {
    clock, schedule, duration, targetSettings, setTargets, groupings, rulesLeft: aside && rules.some((rule) => !inTables(rule)), canFilter: rest !== null, byFilter, picked, result, logs, flat,
    overview: overview?.value ?? null, stepChanges,
    together: byLog && picked?.every ? together?.logs ?? null : null,
    joined: byLog && joined && picked ? { ...joined, moved: begun?.moved === true, spans: [spanOf(logOf(picked.a)), spanOf(logOf(picked.b!))] } : null,
    renamed: byLog ? (picked?.every ? together?.renamed : renamedBetween) ?? [] : [],
    since: byLog ? since?.value ?? null : null,
    pending: byFilter ? compared === null : needed && (picked ? picked.every ? overview === null : compared === null : byLog ? logs === null : groupings === null),
  };
}
