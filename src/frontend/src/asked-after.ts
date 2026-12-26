// Round LM-C211: what the customer is asked once a case is done.
//
// An order is delivered, and half of the customers rate it an hour later; a ticket is solved, and six in ten answer the
// survey. "4,154 cases (46%) end with “delivered”, though most cases go on from there" had those whose customers said
// nothing as unfinished, and "Cases ending with “customer_rated” take longer" was the hour until somebody found the time.
// Such a case is over with the step before, whether an answer comes or not, and what is worked out of it goes by that.
import type { FlatCases } from "./flat-cases";
import type { CaseSteps } from "./late-entries";
import { inChunks, sharedSlices, type Slices } from "./slices";

/** "customer_rated", "Survey answered", "Bewertung abgegeben", in the languages exports come in. */
const ASKED = new RegExp(String.raw`(?<!\p{L})(?:(?:customer|guest|user|buyer|tenant)?rated|ratings?|feedback|surveys?|surveyed|csat|nps|satisfaction|testimonials?|reviews? (?:left|posted|written|given|submitted|received|published|requested|sent)|(?:customer|guest|buyer|product|client) reviews?|reviewed by (?:the )?(?:customer|guest|buyer|tenant|client|patient)|(?:kunden)?bewertung(?:en)?|bewertet|(?:kunden)?umfrage|(?:kunden)?befragung|kundenzufriedenheit|avis (?:du )?(?:client|déposé|laissé|reçu)|enquête|satisfaction client|encuesta|reseña|valoración|valorad[oa]|recensione|sondaggio|gradimento|satisfação|beoordeling|beoordeeld|klanttevredenheid|ankieta|omdöme|kundundersökning)(?!\p{L})`, "iu");
/** The rating of a borrower, the survey of a plot and the feedback of an examiner are work on the case. */
const OF_THE_CASE = /(?<!\p{L})(?:credit|risk|bond|energy|site|land|plot|field|marine|building|property|damage|internal|examiners?|supervisors?|interview(?:ers?)?|bonität\p{L}*|risiko\p{L}*)(?!\p{L})/iu;
const spaced = (name: string) => name.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/[_-]+/gu, " ");
export const asksCustomer = (name: string): boolean => ASKED.test(spaced(name)) && !OF_THE_CASE.test(spaced(name));

/** Cases needed; the part of a step's cases after which nothing else may come; the part of those asked that must come from a step for it to be the end; and that must have ended otherwise. */
const FEWEST = 10, NOTHING_AFTER = 0.8, FROM = 0.03, OTHERWISE = 0.02;

/** `asked`: the steps that only ask; `done`: those that cases are over with before; `cases`: how many were asked; `endsAt`: the step each case is over with, -1 where that is its last one anyway. */
export interface AskedAfter { asked: readonly number[]; done: readonly number[]; cases: number; endsAt: Int32Array; }

/** Null where no such step comes after the cases, or all cases end with the same one. */
export function* askedAfterSlices({ cases, names, length, step }: CaseSteps): Slices<AskedAfter | null> {
  const steps = names.length, asks = Uint8Array.from(names, (name) => Number(asksCustomer(name)));
  if (!asks.includes(1)) return null;
  const withStep = new Uint32Array(steps), goneOn = new Uint32Array(steps), seen = new Int32Array(steps).fill(-1);
  /** Where the steps that only ask begin at the end of a case. */
  const before = (index: number) => { let at = length(index); while (at > 0 && asks[step(index, at - 1)]) at--; return at; };
  yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) {
    const until = before(index);
    for (let at = 0; at < length(index); at++) { const own = step(index, at); if (asks[own] && seen[own] !== index) { seen[own] = index; withStep[own]++; if (at < until) goneOn[own]++; } }
  } });
  for (let own = 0; own < steps; own++) if (asks[own] && (withStep[own] < FEWEST || goneOn[own] > (1 - NOTHING_AFTER) * withStep[own])) asks[own] = 0;
  if (!asks.includes(1)) return null;
  const came = new Uint32Array(steps), endings = new Map<number, Uint32Array>();
  let asked = 0;
  yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) {
    const until = before(index);
    if (!until) continue;
    const own = step(index, until - 1), end = step(index, length(index) - 1);
    let counts = endings.get(own);
    if (!counts) endings.set(own, counts = new Uint32Array(steps));
    counts[end]++;
    if (until < length(index)) { came[own]++; asked++; }
  } });
  const done = names.map((_, own) => own).filter((own) => {
    const counts = endings.get(own);
    if (came[own] < FEWEST || came[own] < FROM * asked) return false;
    const all = counts!.reduce((sum, count) => sum + count, 0);
    return all - Math.max(...counts!) >= Math.max(FEWEST, OTHERWISE * all);
  });
  if (!done.length) return null;
  const endsAt = new Int32Array(cases).fill(-1), told = new Uint8Array(steps);
  let over = 0;
  yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) {
    const until = before(index);
    if (!until || until === length(index) || !done.includes(step(index, until - 1))) continue;
    endsAt[index] = step(index, until - 1); over++;
    for (let at = until; at < length(index); at++) told[step(index, at)] = 1;
  } });
  return { asked: names.map((_, own) => own).filter((own) => told[own]), done: done.sort((a, b) => came[b] - came[a]), cases: over, endsAt };
}

/**
 * Round LM-C212: the waits between steps without those for an answer, the first `limit` of them, each with its share of
 * what is left. "Where cases wait longest" of 9,000 food orders began with the hour until somebody rated one.
 */
export function ownWaits<T extends { to: string; total: number; share: number }>(waits: readonly T[], asked: readonly string[] | undefined, limit = Infinity): { waits: T[]; answers: T[] } {
  const answers = asked?.length ? waits.filter(({ to }) => asked.includes(to)) : [];
  if (!answers.length || answers.length === waits.length) return { waits: waits.slice(0, limit), answers: [] };
  const own = waits.filter((wait) => !answers.includes(wait)), all = own.reduce((sum, { total }) => sum + total, 0);
  return { waits: own.slice(0, limit).map((wait) => ({ ...wait, share: all > 0 ? wait.total / all : 0 })), answers };
}

/** Every wait for a download: those for an answer at the end, without a share of the waiting. */
export function answersLast<T extends { to: string; total: number; share: number }>(waits: readonly T[], asked: readonly string[] | undefined): T[] {
  const { waits: own, answers } = ownWaits(waits, asked);
  return [...own, ...answers.map((wait) => ({ ...wait, share: NaN }))];
}

/** "The wait for “customer_rated” (typically 1 hour) is up to the customer and left out here." */
export function answersNote(answers: readonly { to: string; count: number; median: number }[], duration: (seconds: number) => string): string | null {
  if (!answers.length) return null;
  const most = answers.reduce((first, wait) => wait.count > first.count ? wait : first), names = [...new Set([most.to, ...answers.map(({ to }) => to)])];
  return `The wait for ${names.map((name) => `“${name}”`).join(" and ")} (typically ${duration(most.median)}) is up to the customer and left out here.`;
}

const known = sharedSlices<AskedAfter | null>();
/** The same of a table of cases, worked out once. */
export const askedAfterOf = (table: Pick<FlatCases, "names" | "offsets" | "steps" | "ids">): Slices<AskedAfter | null> => known(table.steps, [], () =>
  askedAfterSlices({ cases: table.ids.length, names: table.names, length: (index) => table.offsets[index + 1] - table.offsets[index], step: (index, at) => table.steps[table.offsets[index] + at] }));
