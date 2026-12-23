// Round LM-C103: everything that changed since some day in a log, for Timing and the report: the cases as a whole take
// longer (over-time.ts), a part of them does (part-changes.ts), they do a step or keep a target more or less often
// (share-changes.ts), and round LM-C104: they wait longer somewhere, or are worth more (value-changes.ts).
import type { AttributeBreakdown, SpanMeasure } from "./attribute-breakdown";
import { handsText, withHandsSlices, type NewHands } from "./change-hands";
import { withOriginsSlices } from "./change-origins";
import { amountCell, amountKey, furtherAmounts, type ChosenAmount } from "./case-amounts";
import { partGroupingSlices } from "./case-groups";
import type { TargetResult } from "./case-target";
import type { ComparisonText } from "./compare";
import { changeSentence, timeOf, type GroupOverview } from "./group-overview";
import { joinedParts, joinedShares } from "./joined-parts";
import { limitChangeSlices, ofLimit, withSpared } from "./limit-changes";
import type { LogClock } from "./log-clock";
import { casePeriodSlices, logPartSlices, plainText } from "./log-parts";
import type { LogCases } from "./over-time";
import { partChangeSentence, partChangeSlices, partReasonSlices, type PartChange } from "./part-changes";
import { endChangeSlices, kindChangeSlices, orderChangeSlices, originTimes, replacedSteps, shareChangeSentence, shareTakesSlices, stepChangeSlices, targetChangeSlices, type ChangeOrigin, type ShareChange } from "./share-changes";
import { hours, type SheetTable } from "./sheet-export";
import { sharedSlices, type Slices } from "./slices";
import { slowSpellSentence, slowSpellSlices, type SlowSpell } from "./slow-spells";
import type { Trace } from "./types";
import { amountChangeSlices, timeChangeSlices, valueChangeSentence, type CaseTime, type ValueChange } from "./value-changes";

export interface LogChanges { parts: readonly PartChange[]; steps: readonly ShareChange[]; targets: readonly ShareChange[]; times: readonly ValueChange[]; amounts: readonly ValueChange[];
  /** Round LM-C105: which cases there are more or fewer of, and what the longer or shorter cases of the whole log come from. */
  kinds: readonly ShareChange[]; whole: readonly ChangeOrigin[];
  /** Round LM-C114: who took over the step that most of the whole log's difference goes by before. */
  wholeHands?: NewHands;
  /** Round LM-C129: months in which cases took longer than before and after (slow-spells.ts). */
  spells?: readonly SlowSpell[];
  /** Round LM-C129: the part of the log that all of it lies in: the other cases take as long as before. */
  only?: PartChange;
  /** Round LM-C115: since when more or fewer cases go through without staff (system-work.ts). */
  alone?: ShareChange;
  /** Round LM-C115: two steps that changed places. */
  order?: readonly ShareChange[];
  /** Round LM-C123: the steps more or fewer cases go no further than. */
  ends?: readonly ShareChange[]; }

const NONE: LogChanges = { parts: [], steps: [], targets: [], times: [], amounts: [], kinds: [], whole: [] };

export const logChangeSlices = (traces: readonly Trace[], cases: LogCases, breakdowns: readonly AttributeBreakdown[], clock: LogClock, measure: SpanMeasure, results: readonly TargetResult[] = [], cutAtStart: readonly string[] = [], amount: ChosenAmount | null = null, periods: GroupOverview | null = null, alone: ShareChange | null = null): Slices<LogChanges> =>
  // Round NA: worked out once for Timing and the report.
  changesOf(cases.table, [traces, cases.running, cases.later, clock, measure, cutAtStart.length ? cutAtStart : 0, periods, alone, ...amountKey(amount), breakdowns.length, ...breakdowns, ...results],
    () => findLogChanges(traces, cases, breakdowns, clock, measure, results, cutAtStart, amount, periods, alone));
const changesOf = sharedSlices<LogChanges>();

function* findLogChanges(traces: readonly Trace[], cases: LogCases, breakdowns: readonly AttributeBreakdown[], clock: LogClock, measure: SpanMeasure, results: readonly TargetResult[], cutAtStart: readonly string[], amount: ChosenAmount | null, periods: GroupOverview | null, alone: ShareChange | null): Slices<LogChanges> {
  const when = yield* casePeriodSlices(cases.table, clock, measure, cases.later);
  if (!when) return NONE;
  const parts = yield* logPartSlices(yield* partGroupingSlices(traces, cases.table, breakdowns), traces.length);
  // Of what a case does its columns are asked: a step or a person stands for what is done there itself.
  const columns = parts.filter((part) => part.column);
  // Round LM-C106: every column that is an amount by its name, the one picked first; `ofAmount`: the parts that are ranges of one.
  const amounts = amount ? [...(amount.difference ? [] : [amount]), ...furtherAmounts(cases.table.amounts, amount)] : [], ofAmount = ({ by }: { by: string }) => amounts.some(({ id }) => id.includes(by)) || Boolean(amount?.id.includes(by));
  // Round LM-C115: where a step moved, whatever is timed from or to it, or to the one it passed, is timed otherwise since then: only its own new wait is news, once, of all of them.
  const order = yield* orderChangeSlices(cases, when), follows = ({ from, to }: CaseTime, since: number, part: boolean) => order.some(({ deed, at, moved }) => { const has = (step: number) => from === step || to === step; return deed.kind === "order" && Math.abs(at - since) <= 1 && (has(deed.step) || has(deed.then)) && (part || !has(moved!)); });
  const slower: PartChange[] = [], steps: ShareChange[] = [];
  const told = joinedParts((yield* partChangeSlices(cases, parts, when)).map((change) => ({ change, part: parts.find((part) => part.group === change.group)! })), parts);
  for (const { change, part } of told) {
    const own = yield* partReasonSlices(cases, part, change, when, measure), reasons = own.reasons?.filter((time, at) => !at || !order.some(({ deed }) => deed.kind === "order" && [time.from, time.to].some((step) => step === deed.step || step === deed.then)));
    slower.push(reasons ? { ...own, reasons } : own);
  }
  // Round LM-C128: a limit that moved is told as one, not as what follows for the cases it spares.
  const limits = yield* limitChangeSlices(traces, cases, breakdowns, when);
  steps.push(...limits);
  for (const change of replacedSteps(joinedShares(yield* stepChangeSlices(cases, columns, when, new Set(cutAtStart)), columns))) if (!ofLimit(change, limits)) steps.push(yield* shareTakesSlices(change, cases, when));
  const ends = joinedShares(yield* endChangeSlices(cases, columns, when, steps), columns), kinds: ShareChange[] = [];
  // Larger orders are told as what an order is worth; a column that says which step a case took ("approved by: system") is told as that step.
  for (const change of yield* kindChangeSlices(cases, columns.filter((part) => !ofAmount(part)), when)) if (!steps.some((step) => !step.group && sameCases(step.behind, change.behind))) kinds.push(yield* shareTakesSlices(change, cases, when));
  const found: LogChanges = yield* withHandsSlices(yield* withOriginsSlices({
    parts: slower, steps, kinds, ...(ends.length ? { ends } : {}), ...(order.length ? { order } : {}), ...(alone ? { alone: yield* shareTakesSlices(alone, cases, when) } : {}), targets: yield* targetChangeSlices(results, columns, when),
    // Where a person or team is slower is told of them; a step's own cases are what the step's change says.
    times: yield* timeChangeSlices(cases, parts.filter((part) => part.by !== "step"), when, measure, order.length ? follows : undefined),
    // Larger orders are no news of the cases with a large order, nor of those with much freight.
    amounts: yield* amountChangeSlices(cases, amounts, columns.filter((part) => !ofAmount(part)), when),
  }, cases, when, periods, results, { amounts, measure, ranges: new Set([...columns, ...told.map(({ part }) => part)].filter(ofAmount).map(({ group }) => group)) }), traces, cases, when, periods);
  const { parts: held, only } = onlyPart(found, periods, when.periods.map(({ from }) => from), new Set(parts.filter((part) => part.by === "step").map((part) => part.group)));
  found.parts = held;
  // A step comes to be taken by a case, a person to work on it: what it is of is a column's to say.
  const spells = yield* slowSpellSlices(cases, columns, when, measure);
  if (spells.length) found.spells = spells;
  if (only) found.only = only;
  // Which system does the step now is said of all cases already.
  return withSpared(found.alone?.systems && found.alone.systems.step === found.wholeHands?.step ? { ...found, alone: { ...found.alone, systems: undefined } } : found);
}

/** How much of the whole change lies in the part told of it alone, how little the other cases may have changed, and how many of all cases a step's are for a change of them to be the log's. */
const ALONE = 0.65, STILL = 0.25, NEARLY_ALL = 0.6;
/**
 * Round LM-C129: "Since Aug 2025 cases take 1 day longer" over "Since Aug 2025 cases with Category “Travel” take 2.6 days longer, the others 5.7 days as before": the first
 * is the second. And of the nine in ten cases that come to an offer it was said once more what was said of all.
 */
function onlyPart({ parts, whole }: LogChanges, periods: GroupOverview | null, days: readonly (string | undefined)[], steps: ReadonlySet<PartChange["group"]>): Pick<LogChanges, "parts" | "only"> {
  const change = periods?.change;
  if (!change) return { parts };
  const start = days.indexOf(change.from), gap = change.mean[1] - change.mean[0], near = ({ at }: PartChange) => Math.abs(at - start) <= 1;
  const kept = parts.filter((part) => !(steps.has(part.group) && near(part) && Math.sign(part.mean[1] - part.mean[0]) === Math.sign(gap) && part.cases[1] >= NEARLY_ALL * change.cases[1] && (whole.length ? part.origins?.[0]?.deed === whole[0].deed : !part.origins?.length)));
  const only = kept.find((part) => near(part) && part.cases[1] < NEARLY_ALL * change.cases[1] && (part.mean[1] - part.mean[0]) * part.cases[1] / change.cases[1] / gap >= ALONE && Math.abs(part.others[1] - part.others[0]) <= STILL * Math.abs(gap));
  return only ? { parts: [only, ...kept.filter((part) => part !== only)], only } : { parts: kept };
}

/** Whether two lists of cases, in order, are nearly the same. */
function sameCases(a: Int32Array, b: Int32Array): boolean {
  let both = 0;
  for (let at = 0, other = 0; at < a.length && other < b.length;) if (a[at] === b[other]) { both++; at++; other++; } else if (a[at] < b[other]) at++; else other++;
  return both > 0 && both >= 0.8 * (a.length + b.length - both);
}

/** Round LM-C105: since when all cases take longer or shorter, with what that comes from; null without a change. */
export function wholeChangeSentence(periods: GroupOverview | null | undefined, changes: LogChanges | null | undefined, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] | null {
  // Where its time goes and what it comes from is said of the part it lies in.
  const only = changes?.only, alone = only && periods?.change?.reasons.every(({ time }) => { const of = timeOf(periods, time); return only.reasons?.some(({ from, to }) => from === of.from && to === of.to); });
  const line = periods ? changeSentence(alone ? { ...periods, change: { ...periods.change!, reasons: [] } } : periods, duration) : null;
  if (line && only) return [...line, " That comes from ", { b: `${only.group.name.words} alone` }, "."];
  const from = line && originTimes(changes?.whole, periods!.change!.mean[1] - periods!.change!.mean[0], names, duration), hands = handsText(changes?.wholeHands, names, false);
  return line && (from || hands ? [...line, `${from || ""}${hands}`] : line);
}

/** Round LM-C128: the limits that moved, told first: somebody decided them, and the cases they spare are quicker for it. */
export const limitMoves = ({ steps }: LogChanges): readonly ShareChange[] => steps.filter(({ limit }) => limit);

/** The other findings told as a share of the cases, in the order they are told: which cases come, what they keep and what they do. */
export const shareChanges = ({ kinds, targets, steps, alone, order, ends }: LogChanges): readonly ShareChange[] => [...kinds, ...targets, ...(alone ? [alone] : []), ...order ?? [], ...ends ?? [], ...steps.filter(({ limit }) => !limit)];

/** Round LM-C104: the changed times that the cases' own longer or shorter durations do not name already. */
export function furtherTimes(periods: GroupOverview | null | undefined, { parts, times }: LogChanges): readonly ValueChange[] {
  return times.flatMap((change) => {
    const { value, group, also } = change, named = group ? parts.find((part) => part.group === group || part.group.id === group.id || part.joined?.includes(group))?.reasons : periods?.change?.reasons.map(({ time }) => timeOf(periods, time));
    const known = (time: CaseTime) => named?.some(({ from, to }) => from === time.from && to === time.to) ?? false;
    return value.kind === "time" && known(value) ? [] : also.some(known) ? [{ ...change, also: also.filter((time) => !known(time)) }] : [change];
  });
}

export const anyChange = (periods: GroupOverview | null | undefined, changes: LogChanges | null | undefined): boolean =>
  Boolean(periods?.change || changes && changes.parts.length + (changes.spells?.length ?? 0) + (changes.alone ? 1 : 0) + (changes.order?.length ?? 0) + (changes.ends?.length ?? 0) + changes.steps.length + changes.targets.length + changes.times.length + changes.amounts.length + changes.kinds.length);

/** One finding in the workbook: its figures before and since, and by period. */
interface FindingRow { text: string; from: string | null; cases: readonly [number, number]; figure: "average" | "typical" | "share" | "amount"; values: readonly [number, number]; periods: readonly { name: string; cases: number; value: number; counted: boolean }[]; }

/** What changed and since when, a row a finding, and the periods behind each. */
export function changeTables(periods: GroupOverview | null | undefined, changes: LogChanges, names: readonly string[], duration: (seconds: number) => string, working = false): SheetTable[] {
  if (!anyChange(periods, changes)) return [];
  const unit = working ? "working hours" : "hours", found: FindingRow[] = [], whole = wholeChangeSentence(periods, changes, names, duration);
  if (periods?.change && whole) {
    const { change, rows } = periods;
    found.push({ text: plainText(whole), from: rows[change.row].from ?? null, cases: change.cases, figure: "average", values: change.mean, periods: rows.map((row) => ({ name: row.name.short, cases: row.timed, value: row.mean, counted: !row.unfinished })) });
  }
  found.push(...limitMoves(changes).map(shareRow));
  for (const part of changes.parts) found.push({ text: plainText(partChangeSentence(part, duration, names)), from: part.from, cases: part.cases, figure: "average", values: part.mean, periods: part.periods.map((row) => ({ name: row.name, cases: row.cases, value: row.mean, counted: row.usable })) });
  for (const spell of changes.spells ?? []) found.push({ text: plainText(slowSpellSentence(spell, names, duration)), from: spell.from, cases: spell.cases, figure: "average", values: spell.mean, periods: spell.periods.map((row) => ({ name: row.name, cases: row.cases, value: row.mean, counted: row.usable })) });
  for (const item of furtherTimes(periods, changes)) found.push(valueRow(item, "typical"));
  found.push(...shareChanges(changes).map(shareRow));
  for (const item of changes.amounts) found.push(valueRow(item, "amount"));
  // Columns nothing is told in are left out, but for those every log's workbook has.
  const label = changes.amounts.length === 1 && changes.amounts[0].value.kind === "amount" ? changes.amounts[0].value.label : "Amount";
  const figures = [
    { figure: "average", before: `Average before (${unit})`, since: `Average since (${unit})`, period: `Average duration (${unit})`, kind: "hours" }, { figure: "typical", before: `Typical before (${unit})`, since: `Typical since (${unit})`, period: `Typical time (${unit})`, kind: "hours" },
    { figure: "share", before: "Share before", since: "Share since", period: "Share", kind: "percent" }, { figure: "amount", before: `${label} before`, since: `${label} since`, period: `${label}, typical case`, kind: "number" },
  ] as const, shown = figures.filter(({ figure }) => figure === "average" || figure === "share" || found.some((row) => row.figure === figure));
  const cell = (row: FindingRow, figure: FindingRow["figure"], value: number) => row.figure !== figure || Number.isNaN(value) ? null : figure === "share" ? value : figure === "amount" ? amountCell(value) : hours(value);
  return [
    { name: "What changed", columns: [{ header: "No.", kind: "count" }, { header: "Finding" }, { header: "Since" }, { header: "Cases before", kind: "count" }, { header: "Cases since", kind: "count" }, ...shown.flatMap(({ before, since, kind }) => [{ header: before, kind }, { header: since, kind }])],
      rows: found.map((row, at) => [at + 1, row.text, row.from, ...row.cases, ...shown.flatMap(({ figure }) => row.values.map((value) => cell(row, figure, value)))]) },
    { name: "Changes by period", columns: [{ header: "No.", kind: "count" }, { header: "Cases started in" }, { header: "Cases", kind: "count" }, ...shown.map(({ period, kind }) => ({ header: period, kind })), { header: "Counted" }],
      rows: found.flatMap((row, at) => row.periods.map((period) => [at + 1, period.name, period.cases, ...shown.map(({ figure }) => cell(row, figure, period.value)), period.counted ? "yes" : "no, too recent"])) },
  ];

  function shareRow(item: ShareChange): FindingRow {
    return { text: plainText(shareChangeSentence(item, names, duration)), from: item.from, cases: item.cases, figure: "share", values: [item.held[0] / item.cases[0], item.held[1] / item.cases[1]], periods: item.periods.map((row) => ({ name: row.name, cases: row.cases, value: row.cases ? row.held / row.cases : NaN, counted: row.usable })) };
  }

  function valueRow(item: ValueChange, figure: "typical" | "amount"): FindingRow {
    return { text: plainText(valueChangeSentence(item, names, duration)), from: item.from, cases: item.cases, figure, values: item.median, periods: item.periods.map((row) => ({ name: row.name, cases: row.cases, value: row.median, counted: row.usable })) };
  }
}
