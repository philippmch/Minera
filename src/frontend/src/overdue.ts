// Round LM-C273: the cases that are overdue as the log ends.
//
// "“Returned” comes after “Loan end” in 23% of the cases" counts the paintings that came back late. Those that are out still, weeks after
// their day, were in no figure and on no list, though they are the ones somebody can call about today; and of the grants "275 are late" did
// not say that 48 of them have no answer yet. Told are how many, by how much, and whose they mostly are, with the cases to keep and to
// work through.
import { broughtBack, stepBeforeDate, stepOfDate } from "./case-dates";
import { caseTargets, countTarget, MET, MISSED, MOST_TARGETS, NO_TARGET, OPEN, targetLateness, withDueTarget, type CaseTarget, type TargetCount, type TargetResult, type TargetSetting } from "./case-target";
import { caseValues, type AttributeBreakdown, type SpanMeasure } from "./attribute-breakdown";
import { saysHowItEnded } from "./case-columns";
import type { ComparisonText } from "./compare";
import type { OnPlan } from "./on-plan";
import { targetsOfLogSlices, type LogCases } from "./over-time";
import { overdueTaskSlices, overdueTasksWords, type OverdueTasks } from "./overdue-tasks";
import { inChunks, type Slices } from "./slices";
import { ascending } from "./sorted";
import { mostOftenSlices, oftenWords, type LateWhy } from "./target-late";
import { longDuration } from "./timing-overview";
import type { Trace } from "./types";

export interface Overdue {
  /** The date's name, and the step that has not come; null where the case is to be over by then. */
  label: string;
  step: string | null;
  /** The places of the cases, those overdue longest first, and how long half of them are at most (seconds of the calendar). */
  ids: Int32Array;
  typical: number;
  /** The value whose cases are overdue most often, of all whose day has come. */
  often: LateWhy["often"];
  /** Round LM-C297: steps with a planned time of their own that nobody has done yet, in these cases. */
  own?: OverdueTasks;
}

/** Cases that have the date and are over for it to be told, the part of all they must be, and of them that must keep it: a date hardly any case keeps is no deadline of theirs. */
const DATED = 20, OF_ALL = 0.3, ANY_KEPT = 0.05;
/** So many are told of; and where more of those whose day has come never got there, the step is not always recorded. */
const FEWEST = 5, AT_MOST = 0.25;

export interface OwnDate { target: CaseTarget; kept: TargetCount; lateness: number; set: readonly TargetSetting[]; result: TargetResult; /** Round LM-C286: the value whose cases are late most often, or least. */ often: LateWhy["often"] }
/** Round LM-C136: the log names a deadline of each case ("Decide by") and no target is set by it: how many keep it, and the targets with it. */
export function* ownDateSlices(cases: LogCases, settings: readonly TargetSetting[], measure: SpanMeasure): Slices<OwnDate | null> {
  // Round LM-C319: or the time a hire "Stops at"; of a day alone on-plan.ts tells how late things come back.
  const dates = [...cases.table.dates ?? []], first = dates.find(([, { named }]) => named) ?? dates.find(([, { label, days }]) => !days && broughtBack(label, cases.table.names) !== null);
  if (!first || settings.some(({ due }) => due) || settings.length >= MOST_TARGETS) return null;
  const named = stepOfDate(first[1], cases.table), heldTo = function* (step: string | null) {
    const set = withDueTarget(settings.length ? settings : [NO_TARGET], first[0], step), [result] = yield* targetsOfLogSlices(cases, caseTargets(set.slice(-1), null), measure);
    return result && { set, result, kept: countTarget(result) };
  };
  let held = yield* heldTo(named);
  // Round LM-C287: a date most cases end after may be that of a step before the end.
  const nearer = held && named === null && held.kept.missed > held.kept.met ? stepBeforeDate(first[1], cases.table) : null;
  if (nearer !== null) held = yield* heldTo(nearer);
  if (!held) return null;
  const { set, result, kept } = held, of = kept.met + kept.missed;
  return of >= DATED && of >= OF_ALL * cases.table.ids.length && kept.met >= ANY_KEPT * of ? { target: result.target, kept, lateness: targetLateness(result), set, result, often: kept.missed ? yield* mostOftenSlices(result, cases.table, true) : null } : null;
}

/** Values that say a case is not gone on with. */
const OFF = /(?:^|[^\p{L}])(?:cancell?ed|cancellation|fallen through|fell through|withdrawn|abandon(?:ed)?|called off|aborted|lost|rejected|refused|declined|dropped|terminated|void(?:ed)?|storniert|abgebrochen|abgelehnt|zurückgezogen|geplatzt|annulée?|refusée?|cancelad[oa]|rechazad[oa]|annullat[oa]|geannuleerd|afgewezen|ingetrokken)(?:[^\p{L}]|$)/iu, HOW_IT_STANDS = /(?:^|[^\p{L}])(?:status|state|stage)(?:[^\p{L}]|$)/iu;
/** Round LM-C314: the cases a column says nobody goes on with (a house sale with Outcome "Fallen through"): what was planned of them is not overdue. */
export function* calledOffSlices(traces: readonly Trace[], breakdowns: readonly AttributeBreakdown[]): Slices<Uint8Array | null> {
  let off: Uint8Array | null = null;
  for (const entry of breakdowns) {
    if (entry.level !== "case" && !entry.perCase || !(saysHowItEnded(entry.key) || HOW_IT_STANDS.test(entry.key)) || !entry.values.some(({ value }) => OFF.test(value))) continue;
    const valueOf = caseValues(traces, entry), own = off ??= new Uint8Array(traces.length);
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) if (OFF.test(valueOf(index) ?? "")) own[index] = 1; });
  }
  return off;
}

/** The cases whose day has passed without what is due, for the targets by a date (`results`) and the steps held against a planned one (`plans`); `off`: those nobody goes on with. */
export function* overdueSlices(cases: LogCases, results: readonly TargetResult[], plans: readonly OnPlan[], off: Uint8Array | null = null): Slices<Overdue[]> {
  const { table, running, end } = cases, found: Overdue[] = [], size = table.ids.length;
  const add = function* (label: string, step: string | null, state: (index: number) => number, at: Float64Array): Slices<void> {
    const met = Int8Array.from(running, (_, index) => off?.[index] ? OPEN : state(index)), late: number[] = [];
    let due = 0;
    met.forEach((own, index) => { if (own !== OPEN) due++; if (own === MISSED) late.push(index); });
    if (late.length < FEWEST || late.length > AT_MOST * due || found.some((item) => item.label === label && item.step === step)) return;
    late.sort((a, b) => at[a] - at[b]);
    const times = ascending(late.map((index) => (end - at[index]) / 1000));
    found.push({ label, step, ids: Int32Array.from(late), typical: times[Math.ceil(0.5 * times.length) - 1], often: yield* mostOftenSlices({ met }, table) });
  };
  for (const { target, met, waits } of results) {
    const at = target.due && table.dates?.get(target.due.id)?.at;
    if (!at) continue;
    yield* add(target.due!.label, target.due!.step, (index) => !(at[index] < end) ? OPEN : waits[index] && met[index] === MISSED ? MISSED : met[index] === MET || met[index] === MISSED ? MET : OPEN, at);
    yield;
  }
  for (const { label, step, own, leeway } of plans) {
    const at = own ? undefined : [...table.dates?.values() ?? []].find((date) => date.label === label)?.at;
    if (!at) continue;
    const came = new Uint8Array(size);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let event = table.offsets[index]; event < table.offsets[index + 1]; event++) if (table.steps[event] === step) { came[index] = 1; break; } });
    yield* add(label, table.names[step], (index) => !(at[index] + 1000 * leeway < end) ? OPEN : came[index] ? MET : running[index] ? MISSED : OPEN, at);
  }
  for (const own of yield* overdueTaskSlices(cases)) found.push({ label: own.label, step: null, ids: own.ids, typical: own.typical, often: own.often, own });
  return found;
}

/** "41 cases are overdue as the log ends: “Loan end” has passed without “Returned”, typically 12 days ago. 18 of them are cases with Borrower “Tate”." */
export function overdueSentence({ label, step, ids, typical, often, own }: Overdue): ComparisonText[] {
  return [...own ? overdueTasksWords(own, longDuration) : [{ b: `${ids.length.toLocaleString("en-US")} cases` }, " are ", { b: "overdue" }, ` as the log ends: “${label}” has passed ${step === null ? "and they are not over" : `without “${step}”`}, typically ${longDuration(typical)} ago.`],
    ...(often ? [` ${often.late === ids.length ? "All" : often.late.toLocaleString("en-US")} of ${own ? "these cases" : "them"} ${often.late === 1 ? "is a case" : "are cases"} with `, { b: oftenWords(often) }, "."] : [])];
}
export const overdueCases = ({ label, step, own }: Overdue): string => own ? `cases with a step that is not done though its “${label}” has passed` : `cases whose “${label}” has passed ${step === null ? "and that are not over" : `without “${step}”`}`;
