// Round LM-C208: a case that is over by what a step says, though something is still put down after it.
//
// Of the 13,087 loan applications of BPIC 2012 7,635 are declined and 2,807 cancelled. The call somebody was making then is
// closed a minute later, so more than half of these end with "W_Completeren aanvraag" or "W_Afhandelen leads", and the
// Event log had it that 10,281 cases leave off early, those declined first among them. Where a step's name says that it is
// over ("A_DECLINED", "Storniert") and hardly anything comes after it but what other cases do as well, the case ends there.
import type { CaseSteps } from "./late-entries";
import type { FlatCases } from "./flat-cases";
import { inChunks, sharedSlices, type Slices } from "./slices";

/** "Declined", "Order cancelled", "Antrag abgelehnt", in the languages exports come in. */
const OVER = new RegExp(String.raw`(?<!\p{L})(?:declined?|cancell?ed|cancellation|canceled|rejected|rejection|denied|refused|refusal|withdrawn|abandoned|aborted|abgelehnt|ablehnung|storniert|stornierung|abgebrochen|zurückgezogen|verworfen|widerrufen|refusée?|annulée?s?|annulation|rejetée?|abandonnée?|retirée?|rechazad[oa]|rechazo|cancelad[oa]|cancelación|anulad[oa]|denegad[oa]|desistid[oa]|rifiutat[oa]|annullat[oa]|respint[oa]|ritirat[oa]|rejeitad[oa]|recusad[oa]|cancelamento|indeferid[oa]|afgewezen|geannuleerd|ingetrokken|geweigerd|odrzucon[yae]|anulowan[yae]|wycofan[yae]|zamítnut[oaý]?|zrušen[oaý]?|avslagen|avslag|avbruten|annullerad|annulleret|afvist|avvist|kansellert|peruttu|hylätty)(?!\p{L})`, "iu");
/** Not over yet, or not the whole case. */
const NOT_YET = /(?<!\p{L})(?:not|un|request(?:ed)?|requests?|ask(?:ed)?|before|nicht|no|non|reopen\p{L}*|partially|partly|teilweise)(?!\p{L})/iu;
const spaced = (name: string) => name.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/_+/gu, " ");
export const saysOver = (name: string): boolean => OVER.test(spaced(name)) && !NOT_YET.test(spaced(name));

/** Cases a step needs; the part of them that must end right with it, and with no more than so many other steps after it. */
const FEWEST = 10, AT_ONCE = 0.15, SOON = 0.95, AFTER = 2;
/** Of the cases with a step that comes after it, the part that must have it without that; and how many may do something of its own then ("Refund paid"). */
const ELSEWHERE = 0.4, OF_ITS_OWN = 0.05;
/** The part of the other cases with a step that end with it from which it is an end itself, and how many may go on to one: an invoice rejected and then "Paid" was not over when it was rejected. */
const AN_END_ITSELF = 0.5, TO_ANOTHER = 0.15;

/** The step each case is over with by what it says, -1 for one that is not; null where there is none. */
export function* saidOverSlices({ cases, names, length, step }: CaseSteps): Slices<Int32Array | null> {
  const steps = names.length, slot = new Int32Array(steps).fill(-1), says = names.map((_, at) => at).filter((at) => saysOver(names[at]));
  if (!says.length) return null;
  says.forEach((at, place) => { slot[at] = place; });
  const width = says.length, came = new Uint32Array(width), atOnce = new Uint32Array(width), soon = new Uint32Array(width), withStep = new Uint32Array(steps), after = new Uint32Array(width * steps), lasts = new Uint32Array(steps), last = new Uint32Array(width * steps), seen = new Int32Array(steps).fill(-1);
  const later: number[] = [];
  /** Calls `visit` with each such step of a case, the last one first, as long as it wants the next; `later` holds the other steps after it. */
  const each = (index: number, visit: (place: number, own: number) => boolean): void => {
    later.length = 0;
    for (let at = length(index) - 1; at >= 0; at--) {
      const own = step(index, at);
      if (own < 0 || own >= steps || later.includes(own)) continue;
      if (slot[own] >= 0 && !visit(slot[own], own)) return;
      later.push(own);
    }
  };
  yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) {
    for (let at = length(index) - 1; at >= 0; at--) { const own = step(index, at); if (own >= 0 && own < steps && seen[own] !== index) { seen[own] = index; withStep[own]++; } }
    const end = length(index) ? step(index, length(index) - 1) : -1;
    if (end >= 0 && end < steps) lasts[end]++;
    each(index, (place) => {
      came[place]++;
      if (later.length && end >= 0 && end < steps) last[place * steps + end]++;
      if (!later.length) atOnce[place]++;
      if (later.length <= AFTER) soon[place]++;
      for (const one of later) after[place * steps + one]++;
      return true;
    });
  } });
  const alone = new Uint32Array(width), may = says.map((_, place) => came[place] >= FEWEST && atOnce[place] >= AT_ONCE * came[place] && soon[place] >= SOON * came[place]);
  if (!may.includes(true)) return null;
  const ofItsOwn = (place: number, one: number) => withStep[one] - after[place * steps + one] < ELSEWHERE * withStep[one];
  /** Whether the cases without step `place` mostly end with `one` where they come to it. */
  const isEnd = (place: number, one: number) => slot[one] < 0 && withStep[one] > after[place * steps + one] && lasts[one] - last[place * steps + one] >= AN_END_ITSELF * (withStep[one] - after[place * steps + one]);
  may.forEach((own, place) => { if (own && names.reduce((sum, _, one) => isEnd(place, one) ? sum + last[place * steps + one] : sum, 0) > TO_ANOTHER * came[place]) may[place] = false; });
  if (!may.includes(true)) return null;
  yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) each(index, (place) => { if (may[place] && later.some((one) => ofItsOwn(place, one))) alone[place]++; return true; }); });
  const ends = may.map((may, place) => may && alone[place] <= OF_ITS_OWN * came[place]);
  if (!ends.includes(true)) return null;
  const over = new Int32Array(cases).fill(-1);
  yield* inChunks(cases, (from, to) => { for (let index = from; index < to; index++) each(index, (place, own) => { if (ends[place]) over[index] = own; return !ends[place]; }); });
  return over;
}

const known = sharedSlices<Int32Array | null>();
/** The same of a table of cases, worked out once. */
export const saidOverOf = (table: Pick<FlatCases, "names" | "offsets" | "steps" | "ids">): Slices<Int32Array | null> => known(table.steps, [], () =>
  saidOverSlices({ cases: table.ids.length, names: table.names, length: (index) => table.offsets[index + 1] - table.offsets[index], step: (index, at) => table.steps[table.offsets[index] + at] }));
