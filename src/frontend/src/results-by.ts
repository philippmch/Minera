// Round LM-C315: with whom or what a log's results are bad, where each row is the result of one try.
//
// A queue of robots, a CI server and a test bench write "Successful", "Failed" and "Retried" as the only steps there are, and what is
// asked of them is where it fails. One robot of three failed a third of its items, the others one in 25, and the report spoke of the time
// between "Retried" and "Successful": an item is tried again by whichever robot is free, so that no kind of case stands out.
import type { ComparisonText } from "./compare";
import { beyondLuck, errorsAmong } from "./chance";
import { cellAt, columnsOf } from "./lean-cases";
import { OWNER_KEY, ownersUnnamed } from "./owner-key";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";
import { isRefusal } from "./verdict-words";

/** Results that are none a try is made for, those that are, and what says nothing of either. Round LM-C317: also of an approval (Business Central's "Approval Entries": Approved, Rejected). */
const BAD = /^(?:fail(?:ed|ure)?|nok|not ok|error(?:ed)?|faulted|retried|abandoned|rejected|denied|refused|declined|invalid|timed?[ _-]?out|aborted|crashed|upstream[ _-]?failed|unstable|broken|abgelehnt|zurückgewiesen|fehlgeschlagen|fehlerhaft|durchgefallen|n\.? ?i\.? ?o\.?|refusée?|rechazad[oa]|respint[oa]|afgewezen)$/iu,
  GOOD = /^(?:success(?:ful)?|succeeded|passed|pass|ok|okay|valid|granted|allowed|done|completed|finished|approved|auto-?approved|accepted|authori[sz]ed|genehmigt|freigegeben|angenommen|erfolgreich|bestanden|i\.? ?o\.?|approuvée?|acceptée?|aprobad[oa]|approvat[oa]|goedgekeurd)$/iu,
  NEITHER = /^(?:skipped|cancell?ed|removed|deleted|deferred|running|queued|scheduled|new|in ?progress|pending|started|up[ _-]for[ _-](?:retry|reschedule)|restarting|not[ _-]built|neutral|created|open|opened|delegated|forwarded|reassigned|escalated|withdrawn|expired|erstellt|offen|storniert|weitergeleitet|zurückgezogen)$/iu;

/**
 * Round LM-C328: the same of calls: a survey's or a sales team's list has a row a call, and what came of it is its only step ("Complete", "Refusal", "No answer").
 * One interviewer of five was refused three times as often as the others, and nothing said so. A call nobody answered says nothing of who made it.
 */
const TURNED_AWAY = /^(?:(?:soft|hard|final|respondent|household)?[ -]?refusal|refused.*|hung[ -]?up|hang[ -]?up|break[ -]?off|not interested|no interest|do not call|dnc|kein interesse|verweiger(?:t|ung)|aufgelegt|refus|pas intéressée?|rechazo|no interesad[oa]|rifiuto|non interessat[oa]|recusa|geen interesse|weigering)$/iu,
  TALKED = /^(?:complete[ds]?(?: interview| survey)?|interview(?:ed| completed?)?|partial(?: complete| interview)?|sale|sold|converted|interested|appointment(?: made| set| booked)?|meeting (?:set|booked|scheduled)|call ?back(?: requested| scheduled| later)?|promise to pay|ptp|payment (?:made|taken)|answered|connected|reached|termin(?: vereinbart)?|interessiert|verkauft|rückruf(?: vereinbart)?|entretien réalisé|rendez-vous(?: pris)?|vente|venta|cita|vendita|appuntamento)$/iu,
  NOBODY = /^(?:no answer|not answered|unanswered|missed(?: call)?|busy(?: signal)?|line busy|(?:left |reached )?(?:answering machine|voice ?mail|message)|left (?:a )?(?:message|voice ?mail)|wrong number|(?:number )?(?:disconnected|not in service|invalid)|invalid number|business number|fax(?:\/data)?(?: line)?|no contact|not (?:at )?home|unreachable|not reached|language barrier|deceased|no eligible respondent|nicht erreicht|keine antwort|besetzt|anrufbeantworter|mailbox|falsche nummer|pas de réponse|occupé|répondeur|faux numéro|no contesta|ocupado|buzón(?: de voz)?|non risponde|occupato|segreteria|geen gehoor|in gesprek)$/iu;

/** What a log's steps are if they are nothing but results: which are bad and which good; null for any other log. */
function resultsAmong(names: readonly string[]): { bad: boolean[]; good: boolean[]; calls: boolean } | null {
  const steps = names.map((name) => name.trim());
  if (steps.length < 2 || steps.length >= MOST_RESULTS) return null;
  for (const [bads, goods, rest] of [[[BAD], [GOOD], [NEITHER]], [[TURNED_AWAY], [TALKED], [NOBODY]]]) {
    const is = (words: readonly RegExp[]) => steps.map((name) => words.some((word) => word.test(name))), bad = is(bads), good = is(goods), neither = is(rest), calls = rest[0] === NOBODY;
    if (bad.includes(true) && good.includes(true) && (!calls || neither.includes(true)) && steps.every((_, at) => bad[at] || good[at] || neither[at])) return { bad, good, calls };
  }
  return null;
}

export interface ResultsBy {
  /** "Robot “RPA-VM04”". */
  label: string;
  /** Round LM-C328: `label` is only who made them ("“1417”"), for want of a word for them. */
  by?: true;
  /** The bad results among them, the most frequent first. */
  names: readonly string[];
  /** Results with the value, the bad ones of them, and the same of the others. */
  held: number; bad: number; others: number; othersBad: number;
  /** The cases (places) with a bad result there. */
  cases: readonly number[];
  /** Round LM-C328: calls that somebody answered. */
  calls?: true;
}

/** Values of a column looked at, tries with a value at least, the part of the good ones that say something in it, and how far apart the shares are at least. */
const MOST_RESULTS = 12, MOST = 60, FEWEST = 20, SAID = 0.9, TIMES = 1.75, APART = 0.08, TOLD = 3;
const NUMBER = /^[\d.,:%\s-]+$/;

/** Whether a log's steps are nothing but results: some bad and some good ones. */
export const stepsAreResults = (names: readonly string[]): boolean => resultsAmong(names) !== null;

interface Held { all: number; bad: number; /** Cases with the value, those with a bad result there, and the last one counted. */ of: number; cases: number[]; last: number; }

export function* resultsBySlices(traces: readonly Trace[], names: readonly string[]): Slices<ResultsBy[]> {
  const results = resultsAmong(names);
  if (!results) return [];
  const { bad, good, calls } = results, often = names.map(() => 0);
  const columns = new Map<string, { values: Map<string, Held> | null; good: number }>();
  let all = 0, allBad = 0;
  const put = (key: string, value: string | null | undefined, step: number, index: number) => {
    let column = columns.get(key);
    if (!column) columns.set(key, column = { values: new Map(), good: 0 });
    if (!column.values || !value) return;
    if (good[step]) column.good++;
    let held = column.values.get(value);
    if (!held) { if (column.values.size >= MOST) { column.values = null; return; } column.values.set(value, held = { all: 0, bad: 0, of: 0, cases: [], last: -1 }); }
    if (held.last !== index) { held.of++; held.last = index; }
    held.all++;
    if (bad[step]) { held.bad++; if (held.cases.at(-1) !== index) held.cases.push(index); }
  };
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) for (const event of traces[index].events) {
    const step = event.activity;
    if (!bad[step] && !good[step]) continue;
    all++; often[step]++;
    if (bad[step]) allBad++;
    if (event.resource) put(OWNER_KEY, event.resource, step, index);
    for (const key in columnsOf(event)) if (key !== OWNER_KEY) put(key, cellAt(event, key), step, index);
  } });
  const found: (ResultsBy & { far: number })[] = [], kinds = [...columns].filter(([key, { values, good: said }]) => values && values.size > 1 && said >= SAID * (all - allBad) && (key === OWNER_KEY || ![...values.keys()].every((value) => NUMBER.test(value))));
  const errors = errorsAmong(kinds.reduce((sum, [, { values }]) => sum + values!.size, 0)), badNames = names.map((name, step) => ({ name, step })).filter(({ step }) => bad[step] && often[step]).sort((a, b) => often[b.step] - often[a.step]).map(({ name }) => name);
  for (const [key, { values }] of kinds) {
    const by = key === OWNER_KEY && ownersUnnamed();
    let best: (ResultsBy & { far: number }) | null = null;
    // A case is told once with a value: its tries are not independent of each other.
    const cases = [...values!.values()].reduce((sum, held) => sum + held.of, 0), casesBad = [...values!.values()].reduce((sum, held) => sum + held.cases.length, 0);
    for (const [value, held] of values!) {
      const others = all - held.all, othersBad = allBad - held.bad, share = held.bad / held.all, rest = othersBad / others;
      if (held.of < FEWEST || cases - held.of < FEWEST || share < rest + APART || share < TIMES * rest || !beyondLuck(held.cases.length, held.of, casesBad - held.cases.length, cases - held.of, errors)) continue;
      const far = (share - rest) * Math.sqrt(held.all);
      if (!best || far > best.far) best = { label: by ? `“${value}”` : `${key} “${value}”`, ...(by ? { by } : {}), names: badNames, held: held.all, bad: held.bad, others, othersBad, cases: held.cases, ...(calls ? { calls } : {}), far };
    }
    if (best) found.push(best);
  }
  // The same tries under another name (the robot and the machine it runs on) are told once.
  const told: ResultsBy[] = [];
  for (const { far: _, ...item } of found.sort((a, b) => b.far - a.far)) if (told.length < TOLD && !told.some((other) => { const own = new Set(other.cases); return item.cases.filter((place) => own.has(place)).length > 0.8 * Math.min(item.cases.length, other.cases.length); })) told.push(item);
  return told;
}

const either = (names: readonly string[]) => names.map((name) => `“${name}”`).join(" or ");
/** "33% of the 274 results with Robot “RPA-VM04” are “Retried” or “Failed”, 4% of the 533 others." */
export const resultsSentence = ({ label, names, held, bad, others, othersBad, calls, by }: ResultsBy): ComparisonText[] =>
  [{ b: `${shareText(bad, held)} of the ${held.toLocaleString("en-US")} ${calls ? "answered calls" : names.every(isRefusal) ? "decisions" : "results"} ${by ? "by" : "with"} ${label}` }, ` are ${either(names)}, ${othersBad ? shareText(othersBad, others) : "none"} of the ${others.toLocaleString("en-US")} others.`];
export const resultsWords = ({ label, names, by }: ResultsBy): string => `cases with ${either(names)} ${by ? "by" : "where it is"} ${label}`;
