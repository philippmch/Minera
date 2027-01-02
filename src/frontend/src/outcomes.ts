// Round LM-C117: which values go with how the cases turn out.
//
// Referred candidates are hired four times as often as the others, orders from one plant are reworked twice as often: the
// Event log said which values go with longer cases and longer waits, and what comes of them only when two groups were
// picked on the Compare view. Each value of each column that tells the cases apart is held here against the cases with
// another value of that column, by the share of the cases that go through each step. Where cases end differs most in what
// they came to, so the steps they end with are told before the others.
//
// A column that says what came of a case ("Outcome", or any whose value alone decides the ending) explains nothing, and a
// value that merely stands in for one already told ("Recruiter Kim", who has the referrals) is left out.
// Round LM-C118: a case that has long been at a step most cases go on from is over too. Of a shop's returns 45% ended with
// the refund and the others with the parcel back on the shelf: only the latter were counted.
// Round LM-C119: of a column's values the odd one out is named ("App: 56% are assessed first, 100% of the others", where the
// line named "Telephone", as did e-mail and the desk), a further step a value's cases part at goes on its line, where
// the difference lies is said ("above all with Trade “Plumbing”"), and one that is of the months only is left out.
// Round LM-C145: where cases come to a step only after another one that not all of them take, those that took it are asked:
// of the yearly plans whose payment failed 60% are cancelled, 15% of the monthly ones. "13% of the yearly plans are
// cancelled, 4% of the others" hid at which step they part, and where few cases come to that step nothing was said at all.
import { bandWords } from "./number-bands";
import { givenAfter, givenAtTheEnd } from "./given-late";
import { SOME_TAKE, comesAfterSlices } from "./comes-after";
import { numbersOf } from "./number-list";
import { bothWays } from "./where-longer";
import { limitRow } from "./limit-sides";
import { forOneSide, limitText, movedWords, MOVING, partsFew, type StepLimit } from "./step-limits";
import { caseValues, itemColumns, requestTest, saysNothing, tellingColumns, type AttributeBreakdown, type AttributeValueRow } from "./attribute-breakdown";
import { bySizeAlone, countsPieces, rateOfPieces } from "./by-size";
import { cameOfCases } from "./case-columns";
import { paidForSteps } from "./paid-for";
import { columnGrouping } from "./case-groups";
import { RUNNING as OPEN } from "./case-target";
import { beyondLuck, errorsAmong, fewestOf } from "./chance";
import { sharesApart as apartByShare } from "./compare";
import { fewerGiven, missingValueSlices, type MissingValues } from "./missing-values";
import { SMALLEST } from "./log-parts";
import type { LogCases } from "./over-time";
import { shareOfCases, shareText } from "./share-words";
import { onlyOtherMonths, startPeriods } from "./same-months";
import { inChunks, type Slices } from "./slices";
import { comesTo, firstTwin, lastThere, twinWords } from "./step-twins";
import type { SheetTable } from "./sheet-export";
import { saysHowItEnded } from "./values-of-an-end";
import type { Trace } from "./types";

export interface OutcomeStandOut {
  key: string;
  level: "case" | "event";
  /** The value's row, as a Keep sends it. */
  row: AttributeValueRow;
  /** "Source “Employee referral”". */
  label: string;
  step: number;
  /** Round LM-C138: told is not that they go through `step` but that they do it before this one, of those that do both (turned-orders.ts). */
  before?: number;
  /** Round LM-C318: the step those cases go through as well, and hardly any others. */
  leads?: number;
  /** Round LM-C322: with `before`: which of the two steps comes far later (or sooner) there, and how long after the case's start it typically comes, with the value and with the others (seconds). */
  comes?: { step: number; own: number; others: number };
  /** Cases with the value that no longer run, and those of them that go through the step. */
  cases: number;
  held: number;
  /** The same of the cases with another value of the column. */
  others: number;
  othersHeld: number;
  /** The step before it that the same cases go through ("Return refused" for "Customer informed"). */
  twin?: number;
  /** Round LM-C182: every case that comes to the step ends with it. */
  last?: true;
  /** Round LM-C118: further values of the column whose cases go through the step more, or less, often too. */
  more?: readonly { row: AttributeValueRow; label: string; cases: number; held: number }[];
  /** Other columns whose value stands for the same cases ("Region North" for "Office Oslo"). */
  also?: string[];
  /** Round LM-C119: another step its cases go through more, or less, often. */
  further?: { step: number; twin?: number; last?: true; held: number; othersHeld: number };
  /** Round LM-C126: the step is for these cases only: from an amount on, or below it (step-limits.ts). */
  limit?: true;
  /** Round LM-C127: the limit moved: counted are the cases since then (`since`, in words), and `was` is the number before. */
  /** Round LM-C128: null where the step came with its limit. */
  moved?: { was: string | null; since: string };
  /** Round LM-C119: the value of another column with which nearly all of the difference lies, and what is left without it. */
  /** Round LM-C183: or with one person (`by`) who does a step before it. */
  within?: { label: string; there: OutcomeShares; elsewhere: OutcomeShares; by?: string };
  /** Round SJ: the value of another column with which there is no difference while there is one everywhere else. */
  except?: { label: string; there: OutcomeShares; elsewhere: OutcomeShares };
  /** Round LM-C145: the step the cases part after, as many of either side come to it: the same counted among those that come to it. */
  after?: OutcomeShares & { step: number };
}
/** A step cases come to, and one they had been at before it; `some`: not all of them had. */
interface Way { step: number; gate: number; some?: true }
/** What is said of the cases that come to a step, and the ranges on one side of a number it is said of together. */
interface After extends OutcomeShares { step: number; from?: { row: AttributeValueRow; label: string }; }
/** Cases with the value and those of them through the step, and the same of the others. */
export interface OutcomeShares { cases: number; held: number; others: number; othersHeld: number; }

/** Cases a value and a step need, and steps and columns read at most. */
const FEWEST = 30, HOLDERS = 20, MOST_STEPS = 200, MOST_COLUMNS = 60;
/** Round LM-C179: of the cases that come to a step, the share with one value from which on that value tells them no longer apart. */
const NEARLY_ALL = 0.9;
/** Round LM-C179: and how much sooner the way fewer take from there is told than the one most do: that quotes from 200 on are refused, not that those below are accepted. Round LM-C182: so is it of all cases: that leasehold sales fall through, not that freehold ones are completed. */
const RARER = 1.2;
/** Round LM-C183: the same, by less, of steps on the way: that 38% of those without a lawyer get a default judgment, not that 61% of them send in a defence. */
const RARER_STEP = 1.1;
/** Cases end with a step when this share of them does. */
const ENDS = 0.02;
/** A value whose cases (nearly) all go through a step the others (nearly) never do decides it: that is how the process is laid out. */
const ALWAYS = 0.98, NEVER = 0.02;
/** Round LM-C301: the part of a value's cases that must have one and the same value of another column to lie within it. */
const WITHIN = 0.98;
/** How much more often a value's cases may still run than the others': what comes of them is not known yet. */
const RUNNING = 0.1;
/** Round LM-C201: how far apart two shares must stay with all cases that still run on the other side. */
const SURELY = 0.3;
/** What must be left of a difference without the cases of those told before it. */
const LEFT = 0.5;
/** Round LM-C175: values of a column at most that says what kind a case is, cases with other amounts a kind needs to be held against, the part of a range's cases that must be of such kinds, and what is left of a difference that is theirs. */
const KINDS = 20, SAME_KIND = 5, BESIDE_KIND = 0.6, LEFT_KIND = 0.4;
/** Round LM-C203: what is left of the weight of a finding that larger cases come to a step more often, where each of their pieces does as often as any. */
const ONLY_MORE = 0.4;
/** Round LM-C267: columns looked at for cases that lack a value; the part of a value's cases that must have one; and what may be left of a difference among these for it to be the missing value's doing. */
const MOST_GAPS = 60, HAVE_ONE = 0.5, SAID_BY_IT = 0.3, NOTED_AFTER = 0.03;
/** Round LM-C176: how a column says no more than whether something was done. */
const YES_NO = /^\s*(yes|no|true|false|y|n|ja|nein|j|nee|oui|non|s[iíì]|sim|n[ãa]o|0|1|x)\s*$/i;
/** Round LM-C197: the one of the two that says it is not so. */
const NOT_SO = /^\s*(no|false|n|nein|nee|non|n[ãa]o|0)\s*$/i;
/** Round LM-C250: how many times as often as the others' something must come of a value's cases to be told before the steps they come to less often for it. */
const OFTEN = 3, AHEAD = 1.01;
/** Round LM-C288: how much the parts that go on from a step to an end may differ for the two sides to do so alike. */
const AS_OFTEN = 0.1;
/** Round LM-C288: so far apart, and so many times as often, it is told of those with "no", where those with "yes" are no small part: that 2% of the VIPs hang up is told of the VIPs. */
const NOT_SO_GAP = 0.12, NOT_FEW = 0.25;
/** Further values named on a line. */
const MORE = 3;
/** The other values are alike when their shares lie within this part of the way to the odd one's. */
const ALIKE = 0.25;
/** How far apart the shares of a further step are at least. */
const FURTHER = 0.1;
/** How much further apart the other side of a column must be to lead its line. */
const WIDER = 1.5;
/** Where a difference lies: the part of it left elsewhere, and how much wider it is there than all in all. */
const ELSEWHERE = 0.3, THERE = 1.25;
/** Round SJ: and where it does not hold: the part of it there is there at most, the part of the value's cases that may be there, and how many times as often as elsewhere (or by how much more) the others may do it there. */
const EXCEPT = 0.15, FEW = 0.5, ALIKE_THERE = 1.5, NEAR_THERE = 0.02;
/** Round SJ: the part of the difference elsewhere there must be with each other value of that column: complaints from the balcony at musicals alone are not "not so with “Opera”", as they are not so with comedies either. */
const EACH_ELSE = 0.5;

/** Findings of what comes after a step that nothing is said of otherwise, and by how many standard errors more they must be there: all cases say nothing of them. */
const MOST_AFTER = 2, SURER = 1;
/** Round SU: the part of the cases that come to a step at most for them to be few, and how much further apart all cases must lie than those. */
const FEW_COME = 0.1, FARTHER = 1.5;

/**
 * Round LM-C262: steps a step often follows on, at most: the part of its cases that do it right after them, or of theirs that go right on to it, the part of all cases that come to one at most, and
 * how many times as often as without it it must come where few go right on to it. How much further apart the shares after one must be to be told instead of those after the step it always follows; and how much of a difference there must be in what they end with there to be told in place of what they come to less often.
 */
const WAYS = 3, FOLLOWS = 0.15, SOME_COME = 0.85, SOONER = 1.25, NEARER = 1.2, MOST_WAYS = 100, OTHER_WAY = 0.6;

/** Cases that would have gone through a step before its first day, for it to have come during the log. */
const CAME = 20;

/**
 * Round PF: 5% of a mailing's readers unsubscribe, 1% of those of the others: less than five points, of 330,000 mails. From so many finished cases on a
 * share of one in a hundred is told too, where it is so many times that of the others, by so many cases at least.
 */
const MANY_FINISHED = 20_000, ONE_IN_HUNDRED = 0.01, RARE_CASES = 100;
export const rarelyApart = (share: number, beside: number, finished: number): boolean => finished >= MANY_FINISHED && share >= ONE_IN_HUNDRED && share >= OFTEN * beside;

/** Five points or more, and a quarter more or fewer of those that do it, or do not. */
const wideApart = (a: number, b: number) => { const gap = Math.abs(a - b); return gap >= 0.05 && gap >= 0.25 * Math.min(a, b, 1 - a, 1 - b); };

export function* outcomeStandOutSlices(traces: readonly Trace[], { table, running, later }: Pick<LogCases, "table" | "running" | "later">, breakdowns: readonly AttributeBreakdown[], limit = 5): Slices<OutcomeStandOut[]> {
  const { names, offsets, steps, ends: started } = table, size = traces.length, width = names.length;
  let finished = 0;
  const through = new Int32Array(width), last = new Int32Array(width), seen = new Int32Array(width);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] === OPEN || offsets[index] === offsets[index + 1]) continue;
    finished++;
    last[steps[offsets[index + 1] - 1]]++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; through[steps[at]]++; }
  } });
  // Round LM-C185: of a log of 90 loans those of the 24 that failed are worth telling, if it is no luck.
  const fewest = fewestOf(finished), holders = Math.ceil(fewest * HOLDERS / FEWEST);
  const wide = (share: number, beside: number) => wideApart(share, beside) || rarelyApart(share, beside, finished);
  const sharesApart = (held: number, cases: number, rest: number, others: number, errors = 3) => apartByShare(held, cases, rest, others, errors) && (Math.min(cases, others) >= FEWEST || beyondLuck(held, cases, rest, others, errors))
    || held >= RARE_CASES && others > 0 && rarelyApart(held / cases, rest / others, finished) && beyondLuck(held, cases, rest, others, errors + SURER);
  if (finished < SMALLEST) return [];
  const endings = names.map((_, step) => step).filter((step) => last[step] >= ENDS * finished), ends = new Set(endings.length > 1 ? endings : []);
  const asked = names.map((_, step) => step).filter((step) => through[step] >= holders && finished - through[step] >= holders).sort((a, b) => Number(ends.has(b)) - Number(ends.has(a)) || through[b] - through[a]).slice(0, MOST_STEPS);
  const columns = tellingColumns(breakdowns).filter((entry) => (entry.level === "case" || entry.perCase) && !entry.dates && !entry.list && entry.values.length > 0 && !cameOfCases(entry, size) && !paidForSteps(traces, entry)).slice(0, MOST_COLUMNS);
  // Round LM-C192: 28% of the tickets with the tag "refund" are reopened, 7% of the others, was said nowhere: a case has several tags, so
  // each of a list's items is a column of its own, whose others are all that do not hold it, also those with no tag at all.
  columns.push(...itemColumns(tellingColumns(breakdowns).filter((entry) => !cameOfCases(entry, size) && !paidForSteps(traces, entry)), size, fewest));
  if (!asked.length || !columns.length) return [];

  // Which of the asked steps each finished case goes through, one after another.
  const place = new Int32Array(width).fill(-1);
  asked.forEach((step, at) => { place[step] = at; });
  const from = new Int32Array(size + 1), did: number[] = [], over: number[] = [];
  seen.fill(0);
  yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
    if (running[index] !== OPEN && offsets[index] < offsets[index + 1]) over.push(index);
    if (running[index] !== OPEN) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (place[steps[at]] >= 0 && seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; did.push(place[steps[at]]); }
    from[index + 1] = did.length;
  } });

  // Round LM-C282: what the cases still running have done, and what finished ones went on to from the step each stands at: a load that is weighed and waits to be paid is not sent back at the gate any more.
  const openFrom = new Int32Array(size + 1), openDid: number[] = [], standAt = new Int32Array(width).fill(-1), standing: number[] = [];
  yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
    if (running[index] === OPEN && offsets[index] < offsets[index + 1]) {
      const own = steps[offsets[index + 1] - 1];
      if (standAt[own] < 0) { standAt[own] = standing.length; standing.push(own); }
      for (let at = offsets[index]; at < offsets[index + 1]; at++) if (place[steps[at]] >= 0 && seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; openDid.push(place[steps[at]]); }
    }
    openFrom[index + 1] = openDid.length;
  } });
  const wentOn = new Int32Array(standing.length * asked.length), stood = new Int32Array(standing.length), after = new Set<number>(), left = new Set<number>();
  if (standing.length) yield* inChunks(over.length, (start, to) => { for (let which = start; which < to; which++) {
    after.clear(); left.clear();
    for (let at = offsets[over[which] + 1] - 1; at >= offsets[over[which]]; at--) {
      const spot = standAt[steps[at]];
      if (spot >= 0 && !left.has(spot)) { left.add(spot); stood[spot]++; for (const step of after) wentOn[spot * asked.length + step]++; }
      if (place[steps[at]] >= 0) after.add(place[steps[at]]);
    }
  } });
  const mayStill = (at: number, step: number) => wentOn[at * asked.length + step] > NEVER * stood[at] || !stood[at];

  // Round LM-C145: the steps each asked one comes only after, the one the fewest cases take first. What a case did is in the
  // order it first came to it.
  const everyGate = yield* comesAfterSlices(from, did, over, asked.length, 1), gates = everyGate.map((own) => own.filter((gate) => through[asked[gate]] <= SOME_TAKE * over.length)), ways = yield* waysTo(), waysOf: number[][] = asked.map(() => []);
  ways.forEach(({ step }, way) => waysOf[step].push(way));
  // Round LM-C282: a step done before the other one and again after it was not counted: "88% of the cases with repository “mobile” that come to “changes_requested” go on to “synchronize”, 72%
  // of the others", where all do: the others' build had failed before.
  const doneAfter = (index: number, step: number, gate: number) => { let at = offsets[index]; const end = offsets[index + 1]; while (at < end && steps[at] !== gate) at++; while (++at < end) if (steps[at] === step) return true; return false; };
  // The ways each finished case went, one case after another.
  const wayFrom = new Int32Array(size + 1), went: number[] = [];
  yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
    for (let at = from[index]; at < from[index + 1]; at++) for (const way of waysOf[did[at]]) { let gate = from[index]; while (gate < from[index + 1] && did[gate] !== ways[way].gate) gate++; if (gate < at || gate < from[index + 1] && doneAfter(index, asked[did[at]], asked[ways[way].gate])) went.push(way); }
    wayFrom[index + 1] = went.length;
  } });

  interface Column { entry: AttributeBreakdown; /** Each finished case's row, the number of rows for a value that is not listed, -1 without a value. */ of: Int16Array; cases: Float64Array; held: Float64Array; all: number; allHeld: Float64Array; /** Round LM-C201: rows more, or fewer, of whose cases still run, each with the steps it goes through more or less often whatever becomes of these. */ unsure: Map<number, Set<number>>; /** Those that went each of the ways (`ways`), by row. */ then: Float64Array; allThen: Float64Array; }
  const read: Column[] = [], limited: OutcomeStandOut[] = [];
  const months = startPeriods(numbersOf(Float64Array, size, (_, index) => offsets[index] < offsets[index + 1] ? started[offsets[index]] : NaN));
  let looked = 0, alsoLooked = 0;
  for (const entry of columns) {
    const grouping = columnGrouping(traces, entry), rows = entry.values.filter((row) => row.cases < size);
    // Round TE: what is given as a case ends says how it ended, and is none of its kinds.
    if (!grouping?.placesOf || !rows.length || givenAtTheEnd(traces, entry)) { yield; continue; }
    if (entry.limits) limited.push(...yield* limitsOf(entry, entry.limits));
    const of = new Int16Array(size).fill(-1), cases = new Float64Array(rows.length), open = new Float64Array(rows.length), held = new Float64Array(rows.length * asked.length), allHeld = new Float64Array(asked.length), then = new Float64Array(rows.length * ways.length), allThen = new Float64Array(ways.length), told = rows.map((row) => !saysNothing(row.value));
    const openHeld = new Float64Array(rows.length * asked.length), allOpenHeld = new Float64Array(asked.length), openAt = new Float64Array(rows.length * standing.length), allOpenAt = new Float64Array(standing.length), mayGoOn = new Float64Array(rows.length);
    let all = 0, allOpen = 0, allMayGoOn = 0;
    yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
      // Of a column with many values only the most frequent are listed. The cases with the rest are "the others" too: 7% of
      // the cases with one product were held against 45% of 651 others, those with the products listed, not 37% of all 1,432.
      // Round LM-C266: nor one that does nothing here, where a step is asked about of those that come to it alone (done-again.ts).
      if (offsets[index] === offsets[index + 1]) continue;
      let row = rows.length, without = false;
      grouping.placesOf!(index, (at) => { if (at >= rows.length) without = !entry.list; else if (row === rows.length) row = at; });
      if (without || row < rows.length && !told[row]) continue;
      if (running[index] === OPEN) {
        if (row < rows.length) { open[row]++; openAt[row * standing.length + standAt[steps[offsets[index + 1] - 1]]]++; } allOpen++; allOpenAt[standAt[steps[offsets[index + 1] - 1]]]++;
        for (let at = openFrom[index]; at < openFrom[index + 1]; at++) { if (row < rows.length) openHeld[row * asked.length + openDid[at]]++; allOpenHeld[openDid[at]]++; }
        continue;
      }
      of[index] = row; all++;
      if (row < rows.length) cases[row]++;
      // Round LM-C124: one that may go on after all is known as little.
      if (later?.[index]) { if (row < rows.length) { open[row] += later[index]; mayGoOn[row] += later[index]; } allOpen += later[index]; allMayGoOn += later[index]; }
      for (let at = from[index]; at < from[index + 1]; at++) { if (row < rows.length) held[row * asked.length + did[at]]++; allHeld[did[at]]++; }
      for (let at = wayFrom[index]; at < wayFrom[index + 1]; at++) { if (row < rows.length) then[row * ways.length + went[at]]++; allThen[went[at]]++; }
    } });
    // More of a value's cases still run than of the others: the quick endings came first.
    const doubtful = rows.map((_, row) => { const own = open[row] / Math.max(1, open[row] + cases[row]), rest = (allOpen - open[row]) / Math.max(1, allOpen - open[row] + all - cases[row]); return Math.abs(own - rest) > RUNNING; });
    // Round LM-C201: but all 148 decided "Major" applications went to the committee, 17% of the others, and 52 were still open: nothing these come to
    // could make up for it. Left out, it read "16% with “Householder” go through “Committee decision”, 100% of the others; also with “Minor” (18%)".
    const unsure = new Map<number, Set<number>>();
    doubtful.forEach((skip, row) => {
      if (!skip) return;
      const known = cases[row], others = all - known, sure = known < fewest || others < fewest ? [] : asked.flatMap((_, step) => {
        const own = held[row * asked.length + step], beside = (allHeld[step] - own) / others, more = own / known > beside, at = (own + (more ? 0 : open[row])) / (known + open[row]);
        if (at > beside === more && Math.abs(at - beside) >= SURELY) return [step];
        // Round LM-C282: "98% with “Gewerbe” end with “Zahlung”, 81% of the others" stood in place of the 19% of the private loads sent back at the gate, 2% of the others: the invoices still
        // to be paid are none of these. Each side with all that its running cases may still do, and the other with none of it.
        let mine = mayGoOn[row], theirs = allMayGoOn - mine;
        for (let place = 0; place < standing.length; place++) if (mayStill(place, step)) { mine += openAt[row * standing.length + place]; theirs += allOpenAt[place] - openAt[row * standing.length + place]; }
        const did = openHeld[row * asked.length + step], ownShare = Math.min(1, (own + did + (more ? 0 : mine)) / (known + open[row])), besides = Math.min(1, (allHeld[step] - own + allOpenHeld[step] - did + (more ? theirs : 0)) / (others + allOpen - open[row]));
        return ownShare > besides === more && wide(ownShare, besides) ? [step] : [];
      });
      if (sure.length) unsure.set(row, new Set(sure)); else cases[row] = 0;
    });
    looked += [...cases].filter((count) => count >= fewest && all - count >= fewest).length * asked.length;
    for (const { gate, some } of ways) for (let row = 0; row < rows.length; row++) if (cases[row] && held[row * asked.length + gate] >= fewest && allHeld[gate] - held[row * asked.length + gate] >= fewest) { if (some) alsoLooked++; else looked++; }
    read.push({ entry: { ...entry, values: rows }, of, cases, held, all, allHeld, unsure, then, allThen });
  }

  const pairs = new Map<number, "same" | "either" | null>();
  let missing: MissingValues[] | null = null;
  interface Found { column: Column; row: number; step: number; held: number; cases: number; weight: number; }
  // A step taken from an amount on is taken more often where the amounts are higher: that follows from it.
  const byNumber = new Set(limited.length ? read.flatMap(({ entry }) => entry.limits?.map(({ step }) => step) ?? []) : []);
  /**
   * Round LM-C141: whether the cases with a range of a number come to a step as often as the others on their side of the
   * column's limit. Tools older than 24 months are not repaired but rejected, which the limit says; that those of 33
   * months or more are repaired less often, and new ones received more often, only says it again.
   */
  const goesWithLimit = ({ entry, cases, held }: Column, row: number, step: number, share: number) => (entry.limits ?? []).some(({ from }) => {
    const band = entry.values[row].band;
    if (!band) return false;
    let beside = 0, through = 0;
    entry.values.forEach((other, at) => { if (at !== row && other.band && other.band.min >= from === band.min >= from) { beside += cases[at]; through += held[at * asked.length + step]; } });
    return beside >= fewest && !wide(share, through / beside);
  });
  // Round LM-C266: which of the treatments need the laboratory is laid out too, though only of the plans that are accepted: "85% of the cases with Estimate of 1,000 or
  // more that come to “Plan accepted” go on to “Impression taken”, 15% of the others" stood in place of the two in five of these that are declined.
  const laidBy = new Map<Column, Set<number>>(), laid = new Set<number>();
  for (const column of read) {
    // From which number on a step is taken is worth knowing: "amount of 5,000 or more: 83% go through “Second approval”, none of the others".
    if (column.entry.list || column.cases.length < 3 || column.entry.values.some(({ band }) => band)) continue;
    const own = new Set<number>();
    everyGate.forEach((before, step) => {
      if (ends.has(asked[step])) return;
      if (before.some((gate) => {
        const shares = Array.from(column.cases, (_, row) => [column.held[row * asked.length + gate], column.held[row * asked.length + step]]).filter(([came]) => came >= fewest), came = shares.reduce((sum, [cases]) => sum + cases, 0), each = shares.map(([cases, held]) => held / cases);
        return shares.length >= 3 && came >= ALWAYS * column.allHeld[gate] && each.every((share) => share >= ALWAYS || share <= NEVER) && Math.max(...each) >= ALWAYS && Math.min(...each) <= NEVER;
      })) own.add(step);
    });
    for (const step of [...own]) asked.forEach((_, other) => { if (!own.has(other) && !ends.has(asked[other]) && together(step, other) === "same") own.add(other); });
    if (own.size) laidBy.set(column, own);
    for (const step of own) laid.add(step);
  }
  const found: Found[] = [], errors = errorsAmong(Math.max(1, looked)), someErrors = errorsAmong(Math.max(1, looked + alsoLooked)), decides = new Map<Column, Set<number>>();
  for (const column of read) {
    yield;
    const own: Found[] = [], decided = new Set<number>(), late = givenAfter(traces, column.entry);
    for (let row = 0; row < column.cases.length; row++) for (let step = 0; step < asked.length; step++) {
      // Round LM-C199: nor is a reason that came as the deal was lost why it had come as far as the offer.
      if (late?.(asked[step]) || column.unsure.get(row)?.has(step) === false) continue;
      const cases = column.cases[row], others = column.all - cases, held = column.held[row * asked.length + step], rest = column.allHeld[step] - held;
      if (cases < fewest || others < fewest || byNumber.has(asked[step])) continue;
      const share = held / cases, beside = rest / others;
      if (Math.max(share, beside) >= ALWAYS && Math.min(share, beside) <= NEVER) decided.add(step);
      if (!wide(share, beside) || !sharesApart(held, cases, rest, others, errorsAmong(looked)) || goesWithLimit(column, row, step, share)) continue;
      // How far beyond chance it is; what cases end with, and what they do more often, is told first.
      const beyond = Math.abs(Math.asin(Math.sqrt(share)) - Math.asin(Math.sqrt(beside))) * 2 * Math.sqrt(cases * others / (cases + others));
      own.push({ column, row, step, held, cases, weight: beyond * (ends.has(asked[step]) ? 2 : 1) * (share > beside ? 1.5 : 1) * (2 * column.allHeld[step] <= column.all ? ends.has(asked[step]) ? RARER : RARER_STEP : 1) * (Math.min(share, beside) <= NEVER || Math.max(share, beside) >= ALWAYS ? 0.5 : 1) });
    }
    // Round LM-C289: "69% of the cases with Hazardous “Y” go through “Loaded” and “Unloaded”, 98% of the others" was that 29% of them are refused: of the many with "N" that they are loaded weighs
    // most, and it is told of the few with "Y" in the end (byTheYes). So these are asked in the first place, where something comes of them that (nearly) never does of the others.
    const [few] = column.cases.length === 2 ? column.entry.values.flatMap(({ value }, row) => YES_NO.test(value) && !NOT_SO.test(value) && NOT_SO.test(column.entry.values[1 - row].value) && column.cases[row] < NOT_FEW * column.all ? [row] : []) : [];
    if (few !== undefined && own.some(({ row, step, held, cases }) => row === few && held > cases * NEVER && column.allHeld[step] - held <= NEVER * (column.all - cases))) own.splice(0, own.length, ...own.filter(({ row }) => row === few));
    // Round LM-C223: so is it where several values share a step: that all stories on politics and on business go through “Legal review”, and no others,
    // stood in place of what is different about politics, half of which go back to the author. Where there is nothing else to tell of the column it stays.
    const large = Array.from(column.cases, (_, row) => row).filter((row) => column.cases[row] >= fewest && !column.unsure.has(row));
    const shared = large.length < 3 || large.reduce((sum, row) => sum + column.cases[row], 0) < ALWAYS * column.all ? [] : asked.flatMap((name, step) => {
      const shares = large.map((row) => column.held[row * asked.length + step] / column.cases[row]);
      return !ends.has(name) && shares.every((share) => share >= ALWAYS || share <= NEVER) && Math.max(...shares) >= ALWAYS && Math.min(...shares) <= NEVER ? [step] : [];
    });
    shared.push(...laidBy.get(column) ?? []);
    if (!laidBy.has(column)) for (const step of laid) decided.add(step);
    if (own.some(({ step }) => !decided.has(step) && !shared.includes(step))) for (const step of shared) decided.add(step);
    // A column that decides how cases end mostly says how they ended ("Decision"). Round LM-C182: but what is eaten at a table is
    // paid last, and all else handed over: that one app's orders are cooked again six times as often as the others handed over still tells something.
    const decidedEnds = [...decided].filter((step) => ends.has(asked[step]));
    if (!decidedEnds.length) decides.set(column, decided);
    found.push(...own.filter((item) => !decidedEnds.length || amongSameEnds(item, decidedEnds)).filter(({ step, row }) => !decided.has(step) && row === (oddOne(column, step, own) ?? row)));
  }
  for (const item of found.filter((item) => item.column.entry.list && besideItsList(item))) found.splice(found.indexOf(item), 1);
  // Round LM-C203: what only more pieces bring is told after what is different about them.
  const sized = yield* sizesOf();
  for (const item of found) if (sized.has(item.step) && sized.get(item.step)!.column === item.column) item.weight *= ONLY_MORE;
  // Round LM-C250: "86% of the cases with carrier “GLX” go through “Goods inspected”, 92% of the others" was that it loses 7% of the parcels, the others 1%:
  // what comes of them so many times as often is told, not that they are missing further on.
  for (const item of found) {
    if (side(item) > 0) continue;
    const lead = found.filter((other) => other.column === item.column && other.row === item.row && side(other) > 0 && other.weight < item.weight && OFTEN * (item.column.allHeld[other.step] - other.held) * item.cases <= other.held * (item.column.all - item.cases) && onlyWithout(other, item)).sort((a, b) => b.weight - a.weight)[0];
    // Of two steps the same cases take the later one, which says what became of them ("Search started" and "Parcel lost").
    const last = lead && found.find((other) => other.column === lead.column && other.row === lead.row && other.step !== lead.step && together(other.step, lead.step) === "same" && firstTwin(table, asked[other.step]) === asked[lead.step]);
    if (lead) { const first = last ?? lead; first.weight = Math.max(first.weight, item.weight * AHEAD); }
  }
  // Round LM-C263: "76% of the orders for pickup end with “Picked up”, none of the others; and 97% go through “Ready for pickup”" is how the process is laid out;
  // that a fifth of them are never collected was said nowhere. Of what only these cases come to, what becomes of the fewer of them is told first.
  for (const item of found) {
    const { column, row, step, held, cases } = item, never = ({ step, held, cases }: Found) => column.allHeld[step] - held <= NEVER * (column.all - cases);
    if (!never(item) || 2 * held < cases || !ends.has(asked[step])) continue;
    const other = found.filter((one) => one.column === column && one.row === row && one !== item && never(one) && 2 * one.held < one.cases && one.held >= FURTHER * one.cases && one.weight < item.weight && instead(one, item)).sort((a, b) => b.weight - a.weight)[0];
    if (other) other.weight = item.weight * AHEAD;
  }
  found.sort((a, b) => b.weight - a.weight);
  const further = new Map<Found, Found>(), told: Found[] = [], also = new Map<Found, string[]>(), more = new Map<Found, Found[]>();
  for (const item of found) {
    // A further value of a column with the same to say goes on the line there is ("Enterprise" beside "Mid-Market").
    // That those with the values left do it less often is said with it.
    const line = told.find((other) => other.column === item.column && other.row !== item.row && (other.step === item.step || together(other.step, item.step) === "same"));
    // The side further from the others leads: "in 1,900 – 30,800: 84%, 97% of the others", not "over 257,600: 100%, 94% of the others".
    if (line && side(line) !== side(item) && apart(item) >= WIDER * apart(line) && !byMonth(item) && stands(item, line)) { told[told.indexOf(line)] = item; more.delete(line); further.delete(line); also.delete(line); withAlike(item); continue; }
    if (line) { const list = more.get(line) ?? []; if (list.length < MORE && !list.some(({ row }) => row === item.row) && line.step === item.step && side(line) === side(item)) more.set(line, [...list, item]); continue; }
    // Round LM-C119: the app's requests are assessed less often, and withdrawn more often.
    const own = told.find((other) => other.column === item.column && other.row === item.row);
    if (own && !further.has(own) && apart(item) >= FURTHER && !together(own.step, item.step) && !byMonth(item) && standsWithout(item, own) && !byItsSize(item)) { further.set(own, item); continue; }
    if (told.length === limit) continue;
    // What is said of a value once, on a line of its own or on another's, is enough.
    if (told.some((other) => [other, ...more.get(other) ?? []].some(({ column, row }) => column === item.column && row === item.row))) continue;
    const twin = told.find((other) => sameCases(other, item));
    if (twin) { const list = also.get(twin) ?? []; if (list.length < 3 && !list.includes(labelOf(item))) also.set(twin, [...list, labelOf(item)]); continue; }
    if (!byMonth(item) && stands(item) && !byItsKind(item) && !withinAWider(item) && !byItsSize(item) && !(yield* byWhatIsMissing(item))) {
      told.push(item); withAlike(item);
      // That those of level 3 are discharged more often is that those of 4 and 5 leave, told after it.
      for (const other of told.filter((other) => other !== item && other.column === item.column)) if (standsWithout(other, other) === false) { told.splice(told.indexOf(other), 1); more.delete(other); further.delete(other); also.delete(other); }
    }
    yield;
  }
  // What cases end with leads the line.
  told.forEach((item, at) => {
    const other = further.get(item);
    if (!other || more.has(item) || ends.has(asked[item.step]) || !ends.has(asked[other.step])) return;
    told[at] = other; further.set(other, item);
    if (also.has(item)) also.set(other, also.get(item)!);
  });
  // Round LM-C288: "48% of the cases with under 20 lessons end with “Retest booked”, 29% of the others; and 64% go through “Failed”, 39%" is that they fail: as many of either
  // who failed book again. Of an end that comes after a step only, and as often after it, the step is told, and the end is left out.
  told.forEach((item, at) => {
    const other = further.get(item);
    if (!other || !ends.has(asked[item.step]) || !everyGate[item.step].includes(other.step) || side(other) !== side(item)) return;
    const { column } = item, own = item.held / other.held, beside = (column.allHeld[item.step] - item.held) / (column.allHeld[other.step] - other.held);
    // None of the others comes to the step at all: which part of them goes on from there nobody can say.
    if (!(Math.abs(own - beside) <= AS_OFTEN * Math.max(own, beside))) return;
    told[at] = other; further.delete(item);
    if (also.has(item)) also.set(other, also.get(item)!);
  });
  // Round LM-C177: "74% with Fach “Medizin” go through “Abgelehnt”, 29% of the others; and 19% go through “Eingeschrieben”, 50%" is one thing: whoever is turned down does not enrol.
  for (const [item, other] of further) if (ends.has(asked[item.step]) && onlyWithout(item, other)) further.delete(item);
  const parts = yield* whereTheyPart(), { out: within, not: except } = yield* whereItLies();
  // Round LM-C129: of a step nobody took before April the cases since April say how often: "42% of the cases with Category
  // “Electronics” go through “Quality inspection”" was all of them since then and none before.
  const came = new Map<Found, { cases: number; held: number; others: number; othersHeld: number; moved: NonNullable<OutcomeStandOut["moved"]> }>();
  for (const item of told) {
    if (more.has(item) || further.has(item) || within.has(item)) continue;
    const step = asked[item.step], { of } = item.column;
    let first = Infinity;
    yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step && started[at] < first) first = started[at]; });
    const cases = [0, 0], held = [0, 0];
    let ownHeld = 0;
    const own: { at: number; held: boolean }[] = [];
    yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
      if (of[index] < 0 || !(started[offsets[index]] >= first)) continue;
      const side = Number(of[index] === item.row);
      cases[side]++;
      for (let at = from[index]; at < from[index + 1]; at++) if (did[at] === item.step) { held[side]++; break; }
      if (side) own.push({ at: started[offsets[index]], held: held[1] > ownHeld });
      ownHeld = held[1];
    } });
    const before = item.cases - cases[1], share = Math.max(...[0, 1].map((side) => held[side] / Math.max(1, cases[side])));
    // Round NO: the cases that began before its first day and went through it all the same: only a few that were still running where it came during
    // the log, as many as ever where the log's first cases had just not come to it yet ("since January 2022 …; before that no case did" of a log that begins in January 2022).
    const all = item.column.all - cases[0] - cases[1], earlier = item.column.allHeld[item.step] - held[0] - held[1], always = earlier * 2 > all * (held[0] + held[1]) / (cases[0] + cases[1]);
    // So many would have gone through it before, had it been there, that none did is no luck.
    if (!always && Math.min(before, ...cases) >= fewest && share * Math.min(before, all) >= CAME && wide(held[1] / cases[1], held[0] / cases[0]) && fromTheStart(own)) came.set(item, { cases: cases[1], held: held[1], others: cases[0], othersHeld: held[0], moved: { was: null, since: movedWords(first) } });
  }
  const twins = new Map<number, number | undefined>();
  for (const { step } of [...told, ...further.values()]) if (!twins.has(asked[step])) { twins.set(asked[step], firstTwin(table, asked[step])); yield; }
  return [...limited.filter((item, at) => !byItsKindAlone(item) && limited.findIndex((other) => other.step === item.step || other.key === item.key && other.level === item.level && other.row.value === item.row.value) === at), ...told.filter((item) => !follows(item)).map((item): OutcomeStandOut => allFrom(item) ?? ({
    key: item.column.entry.key, level: item.column.entry.level, row: parts.get(item)?.from?.row ?? item.column.entry.values[item.row], label: parts.get(item)?.from?.label ?? labelOf(item), step: asked[item.step], cases: item.cases, held: item.held,
    ...othersOf(item), ...(twins.get(asked[item.step]) === undefined ? {} : { twin: twins.get(asked[item.step]) }), ...lastThere(table, asked[item.step]), ...(more.has(item) ? { more: more.get(item)!.map((other) => ({ row: other.column.entry.values[other.row], label: valueOf(other), cases: other.cases, held: other.held })) } : {}), ...(also.has(item) ? { also: also.get(item) } : {}),
    ...(further.has(item) && !more.has(item) ? { further: furtherOf(further.get(item)!) } : {}), ...(within.has(item) && !parts.has(item) ? { within: within.get(item) } : {}), ...(except.has(item) && !within.has(item) && !parts.has(item) && !more.has(item) && !further.has(item) && !came.has(item) ? { except: except.get(item) } : {}), ...(came.has(item) ? came.get(item) : parts.has(item) ? { after: afterOf(parts.get(item)!) } : {}),
  })).map(byTheYes)];

  /**
   * Round LM-C197: "8% of the calls with VIP “No” are abandoned, 2% of the others" is about the few with "Yes": where these are
   * fewer than the others, they are who it is told of. Where "No" is the exception ("Meter reading “no”") it stays.
   */
  function byTheYes(item: OutcomeStandOut): OutcomeStandOut {
    const rows = read.find(({ entry }) => entry.key === item.key && entry.level === item.level)?.entry.values ?? [], yes = rows.length === 2 ? rows.find(({ value }) => value !== item.row.value) : undefined;
    if (!yes || !NOT_SO.test(item.row.value) || !YES_NO.test(yes.value) || NOT_SO.test(yes.value) || item.others >= item.cases || item.more || item.also || item.within || item.except || item.moved || forSomeOnly(item) || alwaysThere(item)) return item;
    // Round LM-C288: who has no savings plan for the funeral is reminded to pay in 23%, the others in 5%: that is what comes of "nein", and "5% of the cases with “ja”, 23% of the others" was taken for no news.
    const { cases, held, others, othersHeld } = item.after ?? item;
    if (others >= NOT_FEW * (cases + others) && held / cases - othersHeld / others >= NOT_SO_GAP && held * others >= OFTEN * othersHeld * cases) return item;
    const turned = <T extends OutcomeShares>(shares: T): T => ({ ...shares, cases: shares.others, held: shares.othersHeld, others: shares.cases, othersHeld: shares.held });
    return { ...turned(item), row: yes, label: `${item.key} “${yes.label}”`, ...(item.after ? { after: turned(item.after) } : {}), ...(item.further ? { further: { ...item.further, held: item.further.othersHeld, othersHeld: item.further.held } } : {}) };
  }

  /**
   * Round LM-C262: the ways cases come to a step: the step it comes only after, the rarest; and steps it often follows on without being bound to them. Subscriptions are
   * cancelled after a failed payment, a new price or by themselves: that 45% of the failed payments by card end so, 10% of the others, was said nowhere, as "cancelled" comes only after "subscribed".
   */
  function* waysTo(): Slices<Way[]> {
    const strict = gates.flatMap(([gate], step): Way[] => gate === undefined ? [] : [{ step, gate }]), most = asked.length;
    if (most > MOST_WAYS) return strict;
    // Of each step's cases how many had been at another before it, and how many at that one right before.
    const before = new Int32Array(most * most), right = new Int32Array(most * most), all = new Int32Array(most);
    yield* inChunks(over.length, (start, to) => { for (let which = start; which < to; which++) {
      const index = over[which];
      for (let at = from[index]; at < from[index + 1]; at++) { all[did[at]]++; for (let earlier = from[index]; earlier < at; earlier++) before[did[at] * most + did[earlier]]++; }
      const met = new Set<number>();
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        const step = place[steps[at]], last = at === offsets[index] ? -1 : place[steps[at - 1]];
        if (step < 0 || met.has(step)) continue;
        met.add(step);
        if (last >= 0) right[step * most + last]++;
      }
    } });
    const loose = asked.flatMap((_, step) => asked.flatMap((__, gate): (Way & { right: number })[] => {
      const after = before[step * most + gate], own = right[step * most + gate];
      if (gate === step || gates[step].includes(gate) || own < Math.max(fewest, FOLLOWS * Math.min(all[step], all[gate])) || all[gate] > SOME_COME * finished) return [];
      return own >= FOLLOWS * all[gate] || after / all[gate] >= SOONER * (all[step] - after) / (finished - all[gate]) ? [{ step, gate, some: true, right: own }] : [];
    }).sort((a, b) => b.right - a.right).slice(0, WAYS));
    return [...strict, ...loose.map(({ step, gate }): Way => ({ step, gate, some: true }))];
  }

  /**
   * Round SU: one carrier loses seven times as many parcels as the others. "68% of the cases with Carrier “PostNL” that come to “Customer asked” go on to “Parcel searched”, 20% of
   * the others" was told of it, as a parcel is only searched once its sender asks. Few ever ask: what sets its cases apart is how many of all of them are lost.
   */
  function fartherOfAll({ column, step, held, cases }: Found, gate: number, { cases: came, held: then, others, othersHeld }: OutcomeShares): boolean {
    const beside = (column.allHeld[step] - held) / (column.all - cases);
    return column.allHeld[gate] < FEW_COME * column.all && held / cases > beside && wide(held / cases, beside) && held / cases / beside >= FARTHER * (then / came) / (othersHeld / others);
  }

  function afterOf({ from: _, ...after }: After): NonNullable<OutcomeStandOut["after"]> { return after; }

  /** Round LM-C145: the cases with another value of the column than those on its line: "91% with “DSL 100” ask for a router, 31% of the others; also with “DSL 50” (91%)" had these among the others, of whom none does. */
  function othersOf(item: Found): { others: number; othersHeld: number } {
    const { column, step } = item, own = [item, ...more.get(item) ?? []], left = (of: readonly Found[]) => ({ others: column.all - of.reduce((sum, { cases }) => sum + cases, 0), othersHeld: column.allHeld[step] - of.reduce((sum, { held }) => sum + held, 0) }), without = left(own);
    return without.others >= fewest ? without : left([item]);
  }

  /** Round LM-C145: whether a finding follows from another of its column: of those who are sent no router none sends one back. */
  function follows({ column, row, step, held, cases }: Found): boolean {
    return held <= NEVER * cases && told.some((other) => other.column === column && gates[step].includes(other.step) && column.held[row * asked.length + other.step] <= NEVER * cases);
  }

  /** Whether of the cases that come to a step so many more, or fewer, go on to another that it is no chance, and as many come to it. */
  function partsThere(column: Column, rows: readonly number[], { gate, some }: Pick<Way, "gate" | "some">, { cases, held, others, othersHeld }: OutcomeShares): boolean {
    if (Math.min(cases, others) < fewest) return false;
    const share = held / cases, beside = othersHeld / others, own = rows.reduce((sum, row) => sum + column.cases[row], 0), came = rows.reduce((sum, row) => sum + column.held[row * asked.length + gate], 0);
    return wide(share, beside) && sharesApart(held, cases, othersHeld, others, some ? someErrors : errors) && !(some ? Math.max(share, beside) >= ALWAYS || Math.min(share, beside) <= NEVER : Math.max(share, beside) >= ALWAYS && Math.min(share, beside) <= NEVER)
      && (some || !wide(came / own, (column.allHeld[gate] - came) / (column.all - own)));
  }

  /** Round LM-C145: after which step the cases of what is told part, and what only shows among those that come to one. */
  function* whereTheyPart(): Slices<Map<Found, After>> {
    const out = new Map<Found, After>();
    for (const first of [...told]) for (const item of [first, ...otherWay(first)]) {
      const range = rangeOf(item);
      // The ranges beside it that say the same are said with it, other values are named on its line.
      if (more.get(first)?.some(({ row }) => !range?.rows.includes(row))) break;
      // Round LM-C262: a step no other always comes before is asked of those it often follows on.
      if (!gates[item.step].length) {
        yield;
        const plain = { cases: item.cases, held: item.held, others: item.column.all - item.cases, othersHeld: item.column.allHeld[item.step] - item.held }, after = range || more.has(first) ? undefined : nearest(item, plain);
        if (after && !told.some((other) => other !== first && other.column === item.column && out.has(other)) && Math.abs(gapOf(leftOf(plain, after.shares))) <= ELSEWHERE * Math.abs(gapOf(after.shares))) { out.set(item, { step: asked[after.gate], ...after.shares }); further.delete(first); }
      }
      for (const gate of gates[item.step]) {
        yield;
        const strict = among(item, gate, range?.rows);
        if (!range && fartherOfAll(item, gate, strict)) continue;
        if (!partsThere(item.column, range?.rows ?? [item.row], { gate }, strict) || Math.sign(strict.held * strict.others - strict.othersHeld * strict.cases) !== side(item)) continue;
        // Round LM-C262: "48% of the students who subscribe go on to cancel, 27% of the others" was of those told of a new price: 46% and 20%.
        const nearer = nearest(item, strict, range?.rows);
        const { gate: after, shares } = nearer ?? { gate, shares: strict };
        // That those under 30 are not cancelled is what was said of those of 30 or more.
        const known = told.some((other) => other !== first && other.column === item.column && other.step === item.step && out.has(other));
        told.splice(told.indexOf(first), 1, ...(known ? [] : [item]));
        // Round LM-C262: that fewer failed payments by card are recovered is that more of them end with a cancellation: what they come to more often, and end with, is told.
        const end = known || ends.has(asked[item.step]) || side(item) > 0 || range ? undefined : asked.map((_, step) => ({ ...item, step, held: item.column.held[item.row * asked.length + step] }))
          .filter(({ step }) => step !== item.step && ends.has(asked[step]) && !byNumber.has(asked[step]) && !item.column.unsure.has(item.row) && ways.some((way) => way.step === step && way.gate === after))
          .map((other) => ({ other, shares: among(other, after) })).filter((way) => partsThere(item.column, [item.row], { gate: after, some: true }, way.shares) && gapOf(way.shares) >= OTHER_WAY * Math.abs(gapOf(shares))).sort((a, b) => gapOf(b.shares) - gapOf(a.shares))[0];
        const say = end?.other ?? item;
        if (end) told[told.indexOf(item)] = say;
        if (!known) out.set(say, { step: asked[after], ...(end?.shares ?? shares), ...(range ? { from: range } : {}) });
        if (!known && also.has(first)) also.set(say, also.get(first)!);
        // What else they do more or less often is mostly the other way out of that step.
        further.delete(first); more.delete(first);
        break;
      }
      if (!told.includes(first) || out.has(first)) break;
    }
    // One line for a column and a step they part after: who is dropped more often is mended less often, and the others the other way round.
    const saidOf = ({ column, row, step }: Pick<Found, "column" | "row" | "step">, gate: number) => told.some((other) => other.column === column && (other.row === row || other.step === step || out.get(other)?.step === asked[gate]));
    const left: { item: Found; gate: number; some?: true; shares: OutcomeShares; range?: ReturnType<typeof rangeOf> }[] = [];
    // Round LM-C179: 43% of the quotes of 200 or more are refused, 14% of the others: each of the two ranges from there on lay beside
    // the other one, too little apart from the rest to be told. All from the number on are asked as well.
    const ranged = (column: Column, row: number) => [column.entry.jump, column.entry.jumpAfter].flatMap((jump) => { const range = jump === undefined ? null : rangeOf({ column, row }, jump); return range?.rows[0] === row ? [range] : []; });
    for (const column of read) for (let row = 0; row < column.cases.length; row++) if (!column.unsure.has(row)) for (const range of [null, ...ranged(column, row)]) for (const [way, { step, gate, some }] of ways.entries()) {
      const rows = range?.rows ?? [row], summed = (list: ArrayLike<number>, at = 0, of = 1) => rows.reduce((sum, own) => sum + list[own * of + at], 0);
      if (summed(column.cases) < fewest || byNumber.has(asked[step]) || some && decides.get(column)?.has(step) || saidOf({ column, row, step }, gate)) continue;
      const at = row * asked.length, cases = summed(column.held, gate, asked.length), held = summed(column.then, way, ways.length), shares = { cases, held, others: column.allHeld[gate] - cases, othersHeld: column.allThen[way] - held };
      if (!partsThere(column, rows, { gate, some }, shares) || !sharesApart(held, cases, shares.othersHeld, shares.others, (some ? someErrors : errors) + SURER)) continue;
      const beyond = Math.abs(Math.asin(Math.sqrt(held / cases)) - Math.asin(Math.sqrt(shares.othersHeld / shares.others))) * 2 * Math.sqrt(cases * shares.others / (cases + shares.others));
      left.push({ item: { column, row, step, held: column.held[at + step], cases: column.cases[row], weight: beyond * (ends.has(asked[step]) ? 2 : 1) * (held / cases > shares.othersHeld / shares.others ? 1.5 : 1) * (2 * column.allThen[way] <= column.allHeld[gate] ? RARER : 1) }, gate, ...(some ? { some } : {}), shares, ...(range ? { range } : {}) });
    }
    let added = 0;
    for (const { item, gate, shares, range: whole } of left.sort((a, b) => b.item.weight - a.item.weight)) {
      if (added === MOST_AFTER) break;
      if (saidOf(item, gate) || told.some((other) => sameCases(other, item)) || !whole && fartherOfAll(item, gate, shares)) continue;
      yield;
      // The same months, and none of the values told before it.
      const does = goThrough(item.step), there = goThrough(gate), of = item.column.of;
      if (onlyOtherMonths(does, of.map((own, index) => own < 0 || !there[index] ? -1 : Number(whole ? whole.rows.includes(own) : own === item.row)), months)) continue;
      // Round LM-C179: what (nearly) all that come there have parts none of them: only repairs out of warranty are quoted at all.
      const partly = told.filter((other) => { let own = 0, all = 0; for (let index = 0; index < size; index++) if (there[index]) { all++; if (other.column.of[index] === other.row) own++; } return own < NEARLY_ALL * all; });
      const rest = among(item, gate, whole?.rows, (index) => !partly.some((other) => other.column.of[index] === other.row)), gap = shares.held / shares.cases - shares.othersHeld / shares.others;
      if (Math.min(rest.cases, rest.others) < fewest || (rest.held / rest.cases - rest.othersHeld / rest.others) * Math.sign(gap) < LEFT * Math.abs(gap)) continue;
      const range = whole ?? rangeOf(item), all = range && among(item, gate, range.rows), wider = all && Math.min(all.cases, all.others) >= fewest && Math.abs(all.held / all.cases - all.othersHeld / all.others) >= Math.abs(gap);
      told.push(item); out.set(item, { step: asked[gate], ...(wider ? { ...all, from: range! } : shares) }); added++;
    }
    return out;
  }

  /** Round LM-C262: of the steps one often follows on that after which the cases part notably further than by `shares`. */
  function nearest(item: Found, shares: OutcomeShares, rows: readonly number[] = [item.row]): { gate: number; shares: OutcomeShares } | undefined {
    return waysOf[item.step].filter((way) => ways[way].some).map((way) => ({ gate: ways[way].gate, shares: among(item, ways[way].gate, rows) }))
      .filter((way) => partsThere(item.column, rows, { gate: way.gate, some: true }, way.shares) && gapOf(way.shares) * side(item) >= NEARER * Math.abs(gapOf(shares)))
      .sort((a, b) => Math.abs(gapOf(b.shares)) - Math.abs(gapOf(a.shares)))[0];
  }

  /** The same of the step the cases take otherwise, where that one comes only after another: fewer of the yearly plans are renewed, as more are cancelled after a payment that failed. */
  function otherWay({ column, row, step }: Found): Found[] {
    return gates[step].length || column.unsure.has(row) ? [] : asked.flatMap((_, other) => gates[other].length && !byNumber.has(asked[other]) && together(step, other) === "either" ? [{ column, row, step: other, held: column.held[row * asked.length + other], cases: column.cases[row], weight: 0 }] : []);
  }

  /** Of a range all on its side of the number at which the share jumps, where there are more ("35 or more" of 26 or more). */
  function rangeOf({ column: { entry }, row }: Pick<Found, "column" | "row">, jump = entry.jump): { rows: number[]; row: AttributeValueRow; label: string } | null {
    const { band } = entry.values[row];
    if (jump === undefined || !band) return null;
    const above = band.min >= jump, rows = entry.values.flatMap((other, at) => other.band && other.band.min >= jump === above ? [at] : []), all = limitRow(entry, jump, above);
    return rows.length > 1 && all ? { rows, row: all, label: `${entry.key} ${bandWords(all.label)}` } : null;
  }

  /** The shares of a finding among the cases that come to a step first, all of them or those asked for. */
  function among({ column, row, step }: Found, gate: number, rows: readonly number[] = [row], which?: (index: number) => boolean): OutcomeShares {
    const cases = [0, 0], held = [0, 0];
    for (let index = 0; index < size; index++) {
      if (column.of[index] < 0 || which && !which(index)) continue;
      const own = Number(rows.includes(column.of[index]));
      for (let at = from[index], came = false; at < from[index + 1]; at++) if (did[at] === gate) { came = true; cases[own]++; } else if (came && did[at] === step) { held[own]++; break; }
    }
    return { cases: cases[1], held: held[1], others: cases[0], othersHeld: held[0] };
  }

  /** The limits of a column, with the cases that are over on each side. */
  function* limitsOf(entry: AttributeBreakdown, limits: readonly StepLimit[]): Slices<OutcomeStandOut[]> {
    const { key, level } = entry, out: OutcomeStandOut[] = [];
    for (const { step, from, above, was, since, first } of limits) {
      const row = limitRow(entry, from, above), test = row && requestTest({ key, level, row }), any = requestTest({ key, level, row: limitRow(entry, -Infinity, true)! });
      const cases = [0, 0], held = [0, 0];
      if (!test) continue;
      yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
        if (running[index] === OPEN || since !== undefined && !(started[offsets[index]] >= since) || !any(traces[index])) continue;
        const side = Number(test(traces[index]));
        cases[side]++;
        for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) { held[side]++; break; }
      } });
      const twin = firstTwin(table, step);
      if (forOneSide(held[1], cases[1], held[0], cases[0], since === undefined ? undefined : MOVING) || since === undefined && partsFew(held[1], cases[1], held[0], cases[0])) out.push({ key, level, row, label: `${key} ${bandWords(row.label)}`, step, cases: cases[1], held: held[1], others: cases[0], othersHeld: held[0], ...(twin === undefined ? {} : { twin }), ...lastThere(table, step), limit: true, ...(since === undefined ? {} : { moved: { was: was === undefined ? null : `${limitText(was)}${first ? ` from ${movedWords(first.since)} on and ${limitText(first.was)} until then` : ""}`, since: movedWords(since) } }) });
    }
    return out;
  }

  /**
   * Round LM-C143: every range from the number on at which the share jumps, where that says at least as much: "29% of the
   * cases with Copies in 10,000 – 20,000 are rejected, 11% of the others" was said of an inspection that rejects 28% from
   * 5,000 on and 5% below.
   */
  function allFrom(item: Found): OutcomeStandOut | null {
    const { column, step } = item, { entry } = column, band = entry.values[item.row].band, from = entry.jump;
    if (from === undefined || !band || within.has(item) || came.has(item) || parts.has(item)) return null;
    const above = band.min >= from, rows = entry.values.flatMap((row, at) => row.band && row.band.min >= from === above ? [at] : []), row = limitRow(entry, from, above);
    if (rows.length < 2 || !row) return null;
    const of = (asking: number): OutcomeShares => { const held = rows.reduce((sum, at) => sum + column.held[at * asked.length + asking], 0), cases = rows.reduce((sum, at) => sum + column.cases[at], 0); return { cases, held, others: column.all - cases, othersHeld: column.allHeld[asking] - held }; };
    const gap = ({ cases, held, others, othersHeld }: OutcomeShares) => held / cases - othersHeld / others, all = of(step), twin = twins.get(asked[step]);
    if (all.others < fewest || gap(all) * Math.sign(item.held / item.cases - (column.allHeld[step] - item.held) / (column.all - item.cases)) < apart(item)) return null;
    const next = further.get(item), also = next && of(next.step), nextTwin = next && twins.get(asked[next.step]);
    return { key: entry.key, level: entry.level, row, label: `${entry.key} ${bandWords(row.label)}`, step: asked[step], ...all, ...(twin === undefined ? {} : { twin }), ...lastThere(table, asked[step]),
      ...(next && also && !more.has(item) && Math.abs(gap(also)) >= FURTHER ? { further: { step: asked[next.step], ...(nextTwin === undefined ? {} : { twin: nextTwin }), ...lastThere(table, asked[next.step]), held: also.held, othersHeld: also.othersHeld } } : {}) };
  }

  /** Round LM-C263: whether hardly any case with the value that comes to the one step comes to the other too. */
  function instead({ column, row, step }: Found, { step: other }: Found): boolean {
    let own = 0, both = 0;
    for (let index = 0; index < size; index++) {
      if (column.of[index] !== row) continue;
      let one = false, two = false;
      for (let at = from[index]; at < from[index + 1]; at++) if (did[at] === step) one = true; else if (did[at] === other) two = true;
      if (one) { own++; if (two) both++; }
    }
    return both <= NEVER * own;
  }

  /** Whether the cases with a value come to a step more, or less, often only because they end otherwise: of those of either side that do not come to that end about as many do. */
  function onlyWithout({ column, row, step: end }: Found, { step, held, cases }: Found): boolean {
    const kept = [0, 0], through = [0, 0];
    for (let index = 0; index < size; index++) {
      if (column.of[index] < 0) continue;
      let ended = false, does = false;
      for (let at = from[index]; at < from[index + 1]; at++) if (did[at] === end) ended = true; else if (did[at] === step) does = true;
      if (ended) continue;
      const side = column.of[index] === row ? 0 : 1;
      kept[side]++;
      if (does) through[side]++;
    }
    if (Math.min(...kept) < fewest) return false;
    const gap = held / cases - (column.allHeld[step] - held) / (column.all - cases), left = through[0] / kept[0] - through[1] / kept[1];
    return left * Math.sign(gap) < LEFT * Math.abs(gap) || !sharesApart(through[0], kept[0], through[1], kept[1]);
  }

  /** 1 where the cases do it more often than the others, -1 where less often. */
  function side(item: Found): number { return Math.sign(item.held * (item.column.all - item.cases) - (item.column.allHeld[item.step] - item.held) * item.cases); }
  /** How far its share is from the others'. */
  function apart({ column, step, held, cases }: Found): number { return Math.abs(held / cases - (column.allHeld[step] - held) / (column.all - cases)); }

  function furtherOf({ column, step, held }: Found): OutcomeStandOut["further"] { const twin = twins.get(asked[step]); return { step: asked[step], ...(twin === undefined ? {} : { twin }), ...lastThere(table, asked[step]), held, othersHeld: column.allHeld[step] - held }; }

  /**
   * Round LM-C173: a value that does it about as often stood among the others: "10% of the cases with Triage level 4 leave
   * without being seen, 2% of the others", where of level 5 just as many leave, and of levels 1 to 3 nobody does.
   */
  function withAlike(item: Found): void { const list = alike(item); if (list.length) more.set(item, list); }

  /** The other values of a finding's column, no ranges, that go through its step at least half as far from the rest as it does, and further than chance has it once the values on its line are not among the rest. */
  function alike(item: Found): Found[] {
    const { column, step } = item, own = [item], added: Found[] = [];
    if (column.entry.values[item.row].band) return added;
    const free = Array.from(column.cases, (cases, row): Found => ({ column, row, step, cases, held: column.held[row * asked.length + step], weight: 0 })).filter(({ row, cases }) => cases >= fewest && !column.unsure.has(row) && !told.some((other) => other.column === column && other.row === row) && !own.some((other) => other.row === row));
    free.sort((a, b) => side(item) * (b.held / b.cases - a.held / a.cases));
    for (const other of free) {
      const line = [...own, ...added, other], rest = column.all - line.reduce((sum, { cases }) => sum + cases, 0), restHeld = column.allHeld[step] - line.reduce((sum, { held }) => sum + held, 0), share = other.held / other.cases, beside = restHeld / rest, gap = item.held / item.cases - beside;
      if (line.length > MORE + 1 || rest < fewest || (share - beside) * Math.sign(gap) < LEFT * Math.abs(gap) || !wide(share, beside) || !sharesApart(other.held, other.cases, restHeld, rest, errors)) break;
      added.push(other);
    }
    return added;
  }

  /** Round LM-C182: whether a value's cases go through a step more often than those with the other values whose cases end as its do, by the steps the column decides. */
  function amongSameEnds({ column, row, step, held, cases }: Found, decided: readonly number[]): boolean {
    const wholly = (at: number) => decided.map((end) => { const share = column.held[at * asked.length + end] / column.cases[at]; return share >= ALWAYS ? "all" : share <= NEVER ? "none" : "some"; }).join();
    const own = wholly(row), alike = Array.from(column.cases, (_, at) => at).filter((at) => at !== row && column.cases[at] >= fewest && wholly(at) === own);
    const others = alike.reduce((sum, at) => sum + column.cases[at], 0), othersHeld = alike.reduce((sum, at) => sum + column.held[at * asked.length + step], 0);
    return others >= fewest && held * others > othersHeld * cases && wide(held / cases, othersHeld / others) && sharesApart(held, cases, othersHeld, others, errors);
  }

  /** The one value of three or more that goes through a step more, or less, often than all the others, which are alike. */
  function oddOne(column: Column, step: number, own: readonly Found[]): number | null {
    const shares = Array.from(column.cases, (cases, row) => ({ row, share: column.held[row * asked.length + step] / cases, cases })).filter(({ cases }) => cases >= fewest).sort((a, b) => a.share - b.share), last = shares.length - 1;
    if (last < 2) return null;
    const least = shares[1].share - shares[0].share, most = shares[last].share - shares[last - 1].share;
    const odd = shares[last].share - shares[1].share <= ALIKE * least ? shares[0].row : shares[last - 1].share - shares[0].share <= ALIKE * most ? shares[last].row : null;
    return odd !== null && own.some((item) => item.row === odd && item.step === step) ? odd : null;
  }

  /** Whether nearly the same finished cases go through both steps, or nearly each through one of the two; null for neither. */
  function together(a: number, b: number): "same" | "either" | null {
    const key = Math.min(a, b) * asked.length + Math.max(a, b);
    let known = pairs.get(key);
    if (known !== undefined) return known;
    let both = 0, one = 0, cases = 0;
    for (let index = 0; index < size; index++) {
      if (running[index] === OPEN || offsets[index] === offsets[index + 1]) continue;
      let does = 0;
      for (let at = from[index]; at < from[index + 1]; at++) does |= (did[at] === a ? 1 : 0) | (did[at] === b ? 2 : 0);
      cases++;
      if (does === 3) both++; else if (does) one++;
    }
    pairs.set(key, known = both >= 0.95 * (both + one) ? "same" : one >= 0.85 * cases ? "either" : null);
    return known;
  }

  /** Whether each finished case goes through a step. */
  function goThrough(step: number): Uint8Array {
    const does = new Uint8Array(size);
    for (let index = 0; index < size; index++) for (let at = from[index]; at < from[index + 1]; at++) if (did[at] === step) does[index] = 1;
    return does;
  }

  /**
   * Round LM-C193: whether an item of a list goes with a step only as it is held more, or less, often together with another one: laptops are
   * ordered, so requests with "printer" go through "Hardware ordered" less often, as they hold "laptop" less often. Asked of the item whose
   * cases go through the step most differently, among the cases without it.
   */
  function besideItsList({ column, step, held, cases }: Found): boolean {
    const gapOf = (one: Column) => one.held[step] / one.cases[0] - (one.allHeld[step] - one.held[step]) / (one.all - one.cases[0]);
    const lead = read.filter(({ entry, cases: own, all }) => entry.list && entry.key === column.entry.key && entry.level === column.entry.level && own[0] >= fewest && all - own[0] >= fewest).reduce((most, one) => Math.abs(gapOf(one)) > Math.abs(gapOf(most)) ? one : most, column);
    if (lead === column) return false;
    const does = goThrough(step), left = [0, 0], through = [0, 0], gap = held / cases - (column.allHeld[step] - held) / (column.all - cases);
    for (let index = 0; index < size; index++) if (column.of[index] >= 0 && lead.of[index] !== 0) { const side = Number(column.of[index] !== 0); left[side]++; through[side] += does[index]; }
    return Math.min(...left) >= holders && (through[0] / left[0] - through[1] / left[1]) * Math.sign(gap) < LEFT * Math.abs(gap);
  }

  function byMonth({ column, row, step }: Found): boolean { return onlyOtherMonths(goThrough(step), column.of.map((own) => own < 0 ? -1 : Number(own === row)), months); }

  /**
   * Where the difference of each finding lies: with one value of another column, and hardly elsewhere. Round SJ: `not`: or the value with which there is
   * none: "21% of the cases with payment_method “Bank transfer” go through “Payment failed”, 4% of the others", but for the Dutch, whose transfers hardly ever fail.
   */
  function* whereItLies(): Slices<{ out: Map<Found, NonNullable<OutcomeStandOut["within"]>>; not: Map<Found, NonNullable<OutcomeStandOut["except"]>> }> {
    interface Place { item: Found; column: Column; row: number; there: OutcomeShares; elsewhere: OutcomeShares; sure: number; }
    const places: Place[] = [], spared: Place[] = [], out = new Map<Found, NonNullable<OutcomeStandOut["within"]>>(), not = new Map<Found, NonNullable<OutcomeStandOut["except"]>>();
    let tried = 0;
    // Round SW: "Above all with Reason “Too slow”: 5%": who cancels gets less far, and says why as they do.
    const ended = told.length ? yield* saysHowItEnded(table, traces) : () => false;
    for (const item of told) {
      const does = goThrough(item.step), rest = item.column.allHeld[item.step] - item.held, gap = item.held / item.cases - rest / (item.column.all - item.cases);
      for (const column of read) {
        if (column === item.column) continue;
        yield;
        const rows = column.cases.length, counts = new Float64Array(4 * (rows + 2));
        for (let index = 0; index < size; index++) if (item.column.of[index] >= 0) counts[4 * (column.of[index] + 1) + (item.column.of[index] === item.row ? 0 : 2) + does[index]]++;
        const shares = (at: number): OutcomeShares => ({ cases: counts[at] + counts[at + 1], held: counts[at + 1], others: counts[at + 2] + counts[at + 3], othersHeld: counts[at + 3] });
        const every = [0, 0, 0, 0].map((_, at) => { let sum = 0; for (let row = 0; row <= rows + 1; row++) sum += counts[4 * row + at]; return sum; });
        const apart = Array.from({ length: rows }, (_, row) => { const own = shares(4 * (row + 1)); return Math.min(own.cases, own.others) < fewest ? null : gapOf(own); });
        for (let row = 0; row < rows; row++) {
          const there = shares(4 * (row + 1)), elsewhere: OutcomeShares = { cases: every[0] + every[1] - there.cases, held: every[1] - there.held, others: every[2] + every[3] - there.others, othersHeld: every[3] - there.othersHeld };
          if (saysNothing(column.entry.values[row].value) || column.entry.level === "event" && ended(column.entry.values[row].value, column.entry.key) || Math.min(there.cases, there.others, elsewhere.cases, elsewhere.others) < fewest) continue;
          tried++;
          const wideThere = there.held / there.cases - there.othersHeld / there.others, left = elsewhere.held / elsewhere.cases - elsewhere.othersHeld / elsewhere.others;
          const besides = [there, elsewhere].map(({ others, othersHeld }) => othersHeld / others).sort((a, b) => a - b);
          const exempt = left * gap > 0 && Math.abs(left) >= Math.abs(gap) && Math.abs(wideThere) <= EXCEPT * Math.abs(left) && there.cases <= FEW * item.cases && besides[1] <= Math.max(ALIKE_THERE * besides[0], besides[0] + NEAR_THERE) && apart.every((own, other) => other === row || own === null || own * Math.sign(left) >= EACH_ELSE * Math.abs(left));
          if (!exempt && (wideThere / gap < THERE || Math.abs(left) > ELSEWHERE * Math.abs(wideThere))) continue;
          (exempt ? spared : places).push({ item, column, row, there, elsewhere, sure: Math.abs(wideThere - left) / Math.sqrt(errorOf(there) + errorOf(elsewhere)) });
        }
      }
    }
    const bar = errorsAmong(Math.max(1, tried));
    for (const place of places.filter(({ sure }) => sure >= bar).sort((a, b) => b.sure - a.sure)) if (!out.has(place.item)) out.set(place.item, { label: labelOf(place), there: place.there, elsewhere: place.elsewhere });
    for (const { item, column, row, there, elsewhere } of spared.filter(({ sure }) => sure >= bar).sort((a, b) => b.sure - a.sure)) if (!not.has(item)) not.set(item, { label: labelOf({ column, row }), there, elsewhere });
    yield* whoseItIs(out);
    return { out, not };
  }

  /**
   * Round LM-C183: or whose it is. "18% of the cases with Target language “ES” go through “Sent back to translator”, 5% of the
   * others" said nothing of the two who translate into Spanish: it is one's texts, 34%, and the other's are like everyone's.
   */
  function* whoseItIs(out: Map<Found, NonNullable<OutcomeStandOut["within"]>>): Slices<void> {
    const { people } = table, items = told.filter((item) => !out.has(item) && side(item) > 0 && 2 * item.column.allHeld[item.step] <= item.column.all);
    if (!people || !items.length) return;
    interface One { item: Found; who: number; step: number; there: OutcomeShares; elsewhere: OutcomeShares; sure: number; }
    const ones: One[] = [], first = new Int32Array(size).fill(-1);
    let tried = 0;
    for (let step = 0; step < width; step++) {
      if (through[step] < 2 * fewest) continue;
      yield;
      first.fill(-1);
      for (const index of over) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) { first[index] = at; break; }
      for (const item of items) {
        const sought = asked[item.step], { of } = item.column, by = new Map<number, [number, number]>();
        if (sought === step) continue;
        let cases = 0, held = 0, others = 0, othersHeld = 0, all = 0, late = 0;
        for (const index of over) {
          if (of[index] < 0) continue;
          let place = offsets[index];
          while (place < offsets[index + 1] && steps[place] !== sought) place++;
          const does = place < offsets[index + 1];
          if (of[index] !== item.row) { others++; if (does) othersHeld++; continue; }
          const who = first[index] < 0 ? -1 : people.of[first[index]];
          if (does) all++;
          if (does && (who < 0 || first[index] > place)) late++;
          // Held against each other are those who do the step: who never comes to it says nothing of them.
          if (who < 0) continue;
          cases++; if (does) held++;
          const own = by.get(who) ?? by.set(who, [0, 0]).get(who)!;
          own[0]++; if (does) own[1]++;
        }
        // Whoever it is had the case before that came of it.
        if (late > 0.05 * all || by.size < 2) continue;
        for (const [who, [own, does]] of by) {
          if (own < holders || cases - own < fewest) continue;
          tried++;
          const there = does / own, rest = (held - does) / (cases - own), usual = othersHeld / others;
          if (there - usual < THERE * (held / cases - usual) || Math.abs(rest - usual) > ELSEWHERE * (there - usual)) continue;
          const shares = { there: { cases: own, held: does, others, othersHeld }, elsewhere: { cases: cases - own, held: held - does, others, othersHeld } };
          ones.push({ item, who, step, ...shares, sure: (there - rest) / Math.sqrt(errorOf({ cases: own, held: does, others: cases - own, othersHeld: held - does })) });
        }
      }
    }
    const bar = errorsAmong(Math.max(1, tried));
    // Of steps the same person does the first one.
    for (const { item, who, step, there, elsewhere } of ones.filter(({ sure }) => sure >= bar).sort((a, b) => b.sure - a.sure)) if (!out.has(item)) out.set(item, { by: people.names[who], label: `where ${(people.spelled ?? people.names)[who]} does “${names[step]}”`, there, elsewhere });
  }

  function sameCases(a: Found, b: Found): boolean {
    if (a.column === b.column || Math.abs(a.cases - b.cases) > 0.05 * Math.max(a.cases, b.cases)) return false;
    let both = 0;
    for (let index = 0; index < size; index++) if (a.column.of[index] === a.row && b.column.of[index] === b.row) both++;
    return both >= 0.95 * Math.max(a.cases, b.cases);
  }

  /** Whether the difference is still there among the cases that have none of the values told before it (but for its own line). */
  function stands(item: Found, line?: Found): boolean { return standsWithout(item, line) === true || side(item) > 0 && 2 * item.column.allHeld[item.step] <= item.column.all && standsBeside(item, line); }
  /**
   * Round LM-C182: the same where the values told before it leave few cases without one: that changes of a low risk need
   * no board, and urgent ones neither, hid that those of 8 or more systems are rolled back three times as often. Held
   * against the others with the same of those values then, and told of those that do it more often,
   * of what fewer than half of the cases come to: that repairs under 200 are more often done is that quotes from there on are refused.
   */
  function standsBeside({ column, row, step, held, cases }: Found, line?: Found): boolean {
    const others = told.flatMap((other) => other === line ? [] : [other, ...more.get(other) ?? []]), alike = new Map<string, [number, number, number, number]>();
    for (let index = 0; index < size; index++) {
      if (column.of[index] < 0) continue;
      const key = others.map((other) => Number(other.column.of[index] === other.row)).join(""), side = column.of[index] === row ? 0 : 1;
      let cell = alike.get(key);
      if (!cell) alike.set(key, cell = [0, 0, 0, 0]);
      cell[side]++;
      for (let at = from[index]; at < from[index + 1]; at++) if (did[at] === step) { cell[2 + side]++; break; }
    }
    let weight = 0, apart = 0, spread = 0;
    for (const [own, rest, does, theirs] of alike.values()) {
      if (!own || !rest) continue;
      const each = own * rest / (own + rest), share = (does + theirs) / (own + rest);
      weight += each; apart += each * (does / own - theirs / rest); spread += each * share * (1 - share);
    }
    const gap = held / cases - (column.allHeld[step] - held) / (column.all - cases), left = apart / weight;
    return weight >= fewest / 2 && left * Math.sign(gap) >= LEFT * Math.abs(gap) && Math.abs(apart) >= errors * Math.sqrt(spread);
  }
  /**
   * Round LM-C175: whether a range of a number comes to a step more or less often only for the kind of cases it holds: that 73%
   * of the jobs with an invoice of 500 to 1,300 are repairs, 14% of the others, is that repairs cost more than inspections.
   * Among the cases of one kind, by a column that parts them at the step itself, there is then little left of it.
   * Round LM-C176: also where the kind decides the step wholly, as every inspection is serviced and nothing else is. A column
   * of "yes" and "no" is no kind: it may only say that the step was taken.
   */
  function byItsKind({ column, row, step, held, cases }: Found): boolean {
    if (!column.entry.values[row].band || sized.get(step)?.column === column) return false;
    const gap = held / cases - (column.allHeld[step] - held) / (column.all - cases);
    return read.some((kind) => {
      if (kind === column || kind.entry.values.some(({ band }) => band) || kind.entry.values.length > KINDS || !(found.some((other) => other.column === kind && other.step === step) || decides.get(kind)?.has(step) && isKind(kind))) return false;
      const cells = Array.from({ length: kind.cases.length + 1 }, () => [0, 0, 0, 0]);
      for (let index = 0; index < size; index++) {
        if (column.of[index] < 0 || kind.of[index] < 0) continue;
        const cell = cells[kind.of[index]], side = Number(column.of[index] === row);
        cell[side]++;
        for (let at = from[index]; at < from[index + 1]; at++) if (did[at] === step) { cell[2 + side]++; break; }
      }
      const both = cells.filter(([others, own]) => others >= SAME_KIND && own > 0), weighed = both.reduce((sum, [others, own]) => sum + own * others / (own + others), 0);
      // Where all of a kind go through the step, or none, an amount has nothing to add, though all of the inspections lie in the range.
      if (isKind(kind) && decides.get(kind)?.has(step) && cells.reduce((sum, [others, own, theirs, ours]) => { const share = (theirs + ours) / (others + own); return share <= NEVER || share >= ALWAYS ? sum + own : sum; }, 0) >= BESIDE_KIND * cases) return true;
      if (both.reduce((sum, [, own]) => sum + own, 0) < BESIDE_KIND * cases) return false;
      return both.reduce((sum, [others, own, theirs, ours]) => sum + (ours / own - theirs / others) * own * others / (own + others), 0) / weighed * Math.sign(gap) < LEFT_KIND * Math.abs(gap);
    });
  }
  /**
   * Round LM-C301: whether a value only lies within a wider one of another column whose other cases do it as often: "100% of the cases with Contract name “MSA - Halcyon”
   * do “Sent to counterparty” more than once, 12% of the others" is that all of the MSAs do, whoever they are with.
   */
  function withinAWider({ column, row, step, held, cases }: Found): boolean {
    if (column.entry.values[row].band || column.entry.list) return false;
    const gap = held / cases - (column.allHeld[step] - held) / (column.all - cases);
    return read.some((kind) => {
      if (kind === column || kind.entry.list || kind.entry.values.some(({ band }) => band) || kind.entry.distinct >= column.entry.distinct || kind.cases.length < 2) return false;
      const inside = new Int32Array(kind.cases.length);
      let known = 0;
      for (let index = 0; index < size; index++) if (column.of[index] === row && kind.of[index] >= 0) { inside[kind.of[index]]++; known++; }
      const wide = inside.indexOf(Math.max(...inside)), others = kind.cases[wide] - inside[wide];
      if (known < WITHIN * cases || inside[wide] < WITHIN * known || others < fewest) return false;
      let own = 0;
      for (let index = 0; index < size; index++) if (column.of[index] === row && kind.of[index] === wide) for (let at = from[index]; at < from[index + 1]; at++) if (did[at] === step) { own++; break; }
      return ((kind.held[wide * asked.length + step] - own) / others - (column.allHeld[step] - held) / (column.all - cases)) * Math.sign(gap) >= (1 - LEFT_KIND) * Math.abs(gap);
    });
  }
  /**
   * Round LM-C267: a third of the calls to a town hall are noted without an address, and it is these that are asked back: "19% of the cases with Canal “Téléphone”
   * go through “Demande de précisions”, 6% of the others" stood below that, and of the calls with an address it is 6% as well.
   */
  function* byWhatIsMissing({ column, row, step, held, cases }: Found): Slices<boolean> {
    missing ??= yield* missingValueSlices(traces, tellingColumns(breakdowns).filter((entry) => (entry.level === "case" || entry.perCase) && !entry.list && !cameOfCases(entry, size) && !paidForSteps(traces, entry)).slice(0, MOST_GAPS));
    const gap = held / cases - (column.allHeld[step] - held) / (column.all - cases);
    for (const item of missing) {
      if (item.key === column.entry.key) continue;
      // Whether they lack a value, or, where few have one, that they have one.
      const { lacks } = item, few = fewerGiven(item) ? 0 : 1, left = [0, 0], does = [0, 0];
      yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
        if (column.of[index] < 0 || lacks[index] === few) continue;
        const side = Number(column.of[index] === row);
        left[side]++;
        for (let at = from[index]; at < from[index + 1]; at++) if (did[at] === step) { does[side]++; break; }
      } });
      // A hospital is noted of those taken to one: what hardly any or nearly all of the rest come to is why the value is there, not what comes of it.
      const come = (does[0] + does[1]) / (left[0] + left[1]);
      if (come < NOTED_AFTER || come > 1 - NOTED_AFTER) continue;
      if (Math.min(...left) >= Math.max(fewest, HAVE_ONE * cases) && (does[1] / left[1] - does[0] / left[0]) * Math.sign(gap) < SAID_BY_IT * Math.abs(gap)) return true;
    }
    return false;
  }
  /** Round LM-C203: the steps found that cases come to the more often the more pieces they have, each piece as often as any other, with the column that counts them. */
  function* sizesOf(): Slices<Map<number, { column: Column; numbers: Float64Array; does: Uint8Array }>> {
    const out = new Map<number, { column: Column; numbers: Float64Array; /** Whether each case comes to it, or, where the larger ones do so less often, does not. */ does: Uint8Array }>(), counting: { column: Column; numbers: Float64Array }[] = [];
    if (!found.length) return out;
    for (const column of read) {
      if (!column.entry.numeric) continue;
      const valueOf = caseValues(traces, column.entry), numbers = numbersOf(Float64Array, size, (_, index) => { const value = column.of[index] < 0 ? null : valueOf(index); return value ? Number(value) : NaN; });
      if (countsPieces(column.entry.key, numbers)) counting.push({ column, numbers });
      yield;
    }
    if (counting.length) for (const step of new Set(found.map((item) => item.step))) {
      const does = goThrough(step);
      for (const counted of [does, does.map((one) => 1 - one)]) {
        const own = counting.find(({ column, numbers }) => rateOfPieces(numbers, counted, (index) => column.of[index] >= 0) !== null);
        if (own) { out.set(step, { ...own, does: counted }); break; }
      }
      yield;
    }
    return out;
  }
  /** Round LM-C203: whether a value's cases come to a step more, or less, often only as they have more pieces, or fewer: a hospital's deliveries are the large ones. */
  function byItsSize(item: Found): boolean {
    const { column, row, step } = item, by = sized.get(step);
    if (!by || by.column === column) return false;
    // Of another number that goes up with the pieces (what they cost) no range is told where one is only that.
    if (column.entry.values[row].band && found.some((other) => other !== item && other.column === column && other.step === step && onlyItsSize(other))) return true;
    return onlyItsSize(item);
  }
  function onlyItsSize({ column, row, step, cases }: Found): boolean {
    const by = sized.get(step)!;
    const rate = rateOfPieces(by.numbers, by.does, (index) => column.of[index] >= 0 && column.of[index] !== row);
    if (rate === null) return false;
    const alone = bySizeAlone(rate, by.numbers, (index) => column.of[index] === row), counted = [0, 0];
    by.does.forEach((one, index) => { if (one && column.of[index] >= 0) counted[Number(column.of[index] === row)]++; });
    const gap = counted[1] / cases - counted[0] / (column.all - cases);
    return alone.cases >= 0.9 * cases && (counted[1] / cases - alone.expected / alone.cases) * Math.sign(gap) < LEFT_KIND * Math.abs(gap);
  }
  /** Round LM-C176: whether a limit that is not kept by all ("92% of the jobs under 600 are inspected") stands for a kind of case that decides the step for every case. */
  function byItsKindAlone({ key, step, cases, held, others, othersHeld }: OutcomeStandOut): boolean {
    const place = asked.indexOf(step), wholly = (does: number, of: number) => does <= NEVER * of || does >= ALWAYS * of;
    if (place < 0 || wholly(held, cases) && wholly(othersHeld, others)) return false;
    return read.some((kind) => kind.entry.key !== key && isKind(kind) && [true, false].every((all) => kind.cases.some((own, row) => own >= fewest && kind.held[row * asked.length + place] >= ALWAYS * own === all)) && kind.cases.every((own, row) => own < SAME_KIND || wholly(kind.held[row * asked.length + place], own)) && kind.cases.reduce((sum, own) => sum + own, 0) >= 0.95 * kind.all);
  }
  /** Whether a column's values are kinds of cases: few, no numbers, and more than "yes" and "no". */
  function isKind({ entry }: Column): boolean { return !entry.values.some(({ band }) => band) && entry.values.length <= KINDS && !entry.values.every(({ value }) => YES_NO.test(value)); }
  /** The same; null where too few cases are left to say. */
  function standsWithout({ column, row, step, held, cases }: Found, line?: Found): boolean | null {
    const others = told.flatMap((other) => other === line ? [] : [other, ...more.get(other) ?? []]);
    if (!others.length) return true;
    const kept = [0, 0], through = [0, 0];
    for (let index = 0; index < size; index++) {
      if (column.of[index] < 0 || others.some((other) => other.column.of[index] === other.row)) continue;
      const side = column.of[index] === row ? 0 : 1;
      kept[side]++;
      for (let at = from[index]; at < from[index + 1]; at++) if (did[at] === step) { through[side]++; break; }
    }
    if (kept[0] < fewest || kept[1] < fewest) return null;
    const gap = held / cases - (column.allHeld[step] - held) / (column.all - cases), left = through[0] / kept[0] - through[1] / kept[1];
    return left * Math.sign(gap) >= LEFT * Math.abs(gap) && sharesApart(through[0], kept[0], through[1], kept[1]);
  }
}

const valueOf = ({ column, row }: { column: { entry: AttributeBreakdown }; row: number }) => { const value = column.entry.values[row]; return value.band ? bandWords(value.label) : value.period ? `in ${value.label}` : value.item ? `holding “${value.label}”` : `“${value.label}”`; };
export const labelOf = (item: { column: { entry: AttributeBreakdown }; row: number }) => `${item.column.entry.key} ${valueOf(item)}`;

/** "; also with “Enterprise” (66%) and “Public” (61%)", or nothing. */
export const furtherValues = ({ more = [] }: { more?: readonly { label: string; cases: number; held: number }[] }): string => more.map(({ label, held, cases }, at) => `${at === 0 ? `; also ${label.startsWith("in ") ? "" : "with "}` : at === more.length - 1 ? " and " : ", "}${label.replace(/^of /, "")} (${shareText(held, cases)})`).join("");

/** The cases of either side that are not among `part`. */
const leftOf = (all: OutcomeShares, part: OutcomeShares): OutcomeShares => ({ cases: Math.max(1, all.cases - part.cases), held: all.held - part.held, others: Math.max(1, all.others - part.others), othersHeld: all.othersHeld - part.othersHeld });
const gapOf = ({ cases, held, others, othersHeld }: OutcomeShares): number => held / cases - othersHeld / others;
/** The error of a difference of two shares, squared; a share of none or all is as unsure as one case would make it. */
const errorOf = ({ cases, held, others, othersHeld }: OutcomeShares): number => [[held, cases], [othersHeld, others]].reduce((sum, [does, of]) => { const share = (does + 0.5) / (of + 1); return sum + share * (1 - share) / of; }, 0);

/** "; and 17% go through “Withdrawn”, 6% of the others", or nothing. */
export const furtherStep = ({ further, cases, others }: OutcomeStandOut, activities: readonly string[]): string => further ? `; and ${shareOfCases(further.held, cases)} ${comesTo(activities, further)}, ${shareOfCases(further.othersHeld, others)} of the others` : "";
/** "Above all with Trade “Plumbing”: 34%, the others there 9%. Elsewhere 10% and 9%.", "Not so with country “NL”: there 4% either way; elsewhere 24% and 4%.", or nothing. */
export const whereWords = ({ within, except }: Pick<OutcomeStandOut, "within" | "except">): string => except ? `Not so with ${except.label}: there ${bothWays(shareText(except.there.held, except.there.cases), shareText(except.there.othersHeld, except.there.others))}; elsewhere ${bothWays(shareText(except.elsewhere.held, except.elsewhere.cases), shareText(except.elsewhere.othersHeld, except.elsewhere.others))}.` : within ? within.by !== undefined ? `Above all ${within.label}: ${shareText(within.there.held, within.there.cases)}; elsewhere ${shareText(within.elsewhere.held, within.elsewhere.cases)}.` : `Above all with ${within.label}: ${shareText(within.there.held, within.there.cases)}, the others there ${shareText(within.there.othersHeld, within.there.others)}; elsewhere ${bothWays(shareText(within.elsewhere.held, within.elsewhere.cases), shareText(within.elsewhere.othersHeld, within.elsewhere.others))}.` : "";

/** Round LM-C213: "100% of the cases with Zahlart “Lastschrift” do “Zahlung eingegangen” before “1. Mahnung”" was of the 12% that are reminded at all: where many have not both steps it says of which it is told. */
const MOST_HAVE_BOTH = 0.8;
const someHaveBoth = ({ before, cases, row }: OutcomeStandOut): boolean => before !== undefined && cases < MOST_HAVE_BOTH * row.cases;

/** "“Hired”", with the step that decided it where there is one. */
export const outcomeSteps = (item: OutcomeStandOut, activities: readonly string[]) => twinWords(activities, item.step, item.twin);
/** "go through “Hired”"; "do “Order sent” before “Approved”". */
export const outcomeDeed = (item: OutcomeStandOut, activities: readonly string[]) => someHaveBoth(item) ? `do “${activities[item.step]}” first` : item.after ? `go on to ${outcomeSteps(item, activities)}` : item.before === undefined ? comesTo(activities, item) : `do “${activities[item.step]}” before “${activities[item.before]}”${item.leads === undefined ? "" : ` and go through “${activities[item.leads]}”`}`;
/**
 * Round LM-C322: why two steps are the other way round there: "; “Mortgage offer” typically comes 36 days after the start there, 17 days with the others".
 * That a lender's cases have their enquiries answered before its offer reads as if they did it on purpose, where the lender takes twice as long.
 */
export const comesWords = ({ comes }: Pick<OutcomeStandOut, "comes">, activities: readonly string[], duration: (seconds: number) => string): string =>
  comes ? `; “${activities[comes.step]}” typically comes ${duration(comes.own)} after the start there, ${duration(comes.others)} with the others` : "";
/** "24% go through “Hired”", and "6%" of the others. */
export const outcomeShares = (item: OutcomeShares & Pick<OutcomeStandOut, "after">, starts = false): readonly [string, string] => { const { held, cases, othersHeld, others } = outcomeCounts(item); return [shareOfCases(held, cases, starts), shareOfCases(othersHeld, others)]; };
/** Round LM-C145: the cases it is told of: those that come to the step they part after, or all. */
export const outcomeCounts = (item: OutcomeShares & Pick<OutcomeStandOut, "after">): OutcomeShares => item.after ?? item;
/** " that come to “payment_failed”" behind "60% of the 268 cases", or nothing. */
export const outcomeAmong = (item: OutcomeStandOut, activities: readonly string[]): string => someHaveBoth(item) ? ` that go through both “${activities[item.step]}” and “${activities[item.before!]}”` : item.after ? ` that come to “${activities[item.after.step]}”` : "";
const beforeLimit = ({ was }: NonNullable<OutcomeStandOut["moved"]>) => was === null ? "no case did" : `the limit was ${was}`;
/** "since June 2025 " before the share of a limit that moved, and "; before that the limit was 1,000" behind it; nothing of any other. */
export const movedLimit = ({ moved }: OutcomeStandOut): readonly [string, string] => moved ? [`since ${moved.since} `, `; before that ${beforeLimit(moved)}`] : ["", ""];
export const moreOften = (item: OutcomeStandOut) => { const { held, cases, othersHeld, others } = outcomeCounts(item); return held * others > othersHeld * cases; };

export function outcomeStandOutTable(items: readonly OutcomeStandOut[], activities: readonly string[]): SheetTable {
  return {
    name: "What cases come to",
    columns: [{ header: "Value" }, { header: "Step" }, { header: "Cases with it, not running", kind: "count" }, { header: "Of them through the step", kind: "count" }, { header: "Share", kind: "percent" },
      { header: "Other cases, not running", kind: "count" }, { header: "Of them through the step", kind: "count" }, { header: "Share", kind: "percent" }, { header: "More or less often" }, { header: "Where" }],
    rows: items.flatMap((item) => [item, ...(item.more ?? []).map((other): OutcomeStandOut => ({ ...item, also: undefined, within: undefined, except: undefined, after: undefined, row: other.row, label: `${item.key} ${other.label}`, cases: other.cases, held: other.held })),
      ...(item.further ? [{ ...item, step: item.further.step, twin: item.further.twin, held: item.further.held, othersHeld: item.further.othersHeld, within: undefined, except: undefined, after: undefined }] : [])]).map((item) => ({ item, ...outcomeCounts(item) })).map(({ item, cases, held, others, othersHeld }) => [`${item.label}${item.also ? ` (also ${item.also.join(", ")})` : ""}`, (item.before === undefined ? outcomeSteps(item, activities) : `${activities[item.step]} before ${activities[item.before]}`).replace(/^“|”$/g, "").replace("” and “", ", "), cases, held, held / cases, others, othersHeld, othersHeld / others, moreOften(item) ? "more" : "less", item.after ? `Counted are the cases${outcomeAmong(item, activities)}` : item.moved ? `Since ${item.moved.since}; before that ${beforeLimit(item.moved)}` : whereWords(item)]),
  };
}

/** Round LM-C145: whether a step is one that only some cases ever take ("Router sent" of the lines, not the mobiles): how the process is laid out, no news. */
export const forSomeOnly = (item: OutcomeStandOut): boolean => { const { held, cases, othersHeld, others } = outcomeCounts(item); return held <= NEVER * cases || othersHeld <= NEVER * others; };

/** Round LM-C167: and so is one that all cases with a value take: every VPN ticket waits for the network team, 12% of the others do; that stood first of what a help desk's log had to say. */
export const alwaysThere = (item: OutcomeStandOut): boolean => { const { held, cases } = outcomeCounts(item); return moreOften(item) && held >= ALWAYS * cases; };

/** Round LM-C168: what all, none or only some cases with a value ever do is how the process is laid out: listed after what is news ("Second assessment" from 25,000 on stood before the branch that loses every third applicant). */
export const newsFirst = (items: readonly OutcomeStandOut[]): OutcomeStandOut[] => { const laidOut = (item: OutcomeStandOut) => !item.moved && (item.limit === true || alwaysThere(item) || forSomeOnly(item)); return [...items.filter((item) => !laidOut(item)), ...items.filter(laidOut)]; };

/**
 * Round LM-C253: whether the cases since a step first came took it from then on. Where a few did in March and most only from June,
 * "since March 2025 …; before that no case did" gave March beside the line that says "since June", so no month is said there.
 */
function fromTheStart(cases: { at: number; held: boolean }[]): boolean {
  const sorted = cases.sort((left, right) => left.at - right.at), third = Math.floor(sorted.length / 3);
  const rate = (part: typeof sorted) => part.filter(({ held }) => held).length / Math.max(1, part.length);
  return rate(sorted.slice(0, third)) * 2 >= rate(sorted.slice(third));
}
