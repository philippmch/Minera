// Round LM-C291: cases that were turned down at their last step.
//
//   Request ID, Role,         Decision, Decided By, Decision Date
//   PR-70001,   Line Manager, Rejected, Cara Lim,   01/08/2025 09:12 AM
//
// Approvals are logged by who decided, with what was decided beside it. Most requests go on from the line manager, so "181 cases stop at
// a step most cases go on from, long before the log ends": they were all the ones a manager had said no to, and they are over.
import { DID_NOT_COME } from "./not-come";
import { cellIn, columnsOf, eventsIn, stepsIn } from "./lean-cases";
import { inChunks, sharedSlices, type Slices } from "./slices";
import type { Trace } from "./types";

/** What says of a step that the case was turned down there, or taken back. Round LM-C299: or that the patient never came: 139 orders of a radiology with “NO SHOW” stopped "early". */
const TURNED_DOWN = /(^|[^\p{L}])(reject(ed|ion)?|refus(ed|al)|declined|denied|disapproved|not (approved|accepted|granted)|withdrawn|cancell?ed|abgelehnt|zurückgezogen|storniert|nicht genehmigt|refusée?|rejetée?|annulée?|rechazad[oa]|denegad[oa]|desestimad[oa]|anulad[oa]|rifiutat[oa]|respint[oa]|annullat[oa]|recusad[oa]|rejeitad[oa]|indeferid[oa]|afgewezen|geweigerd|ingetrokken|avslag(en|et)?|avslått|afslag|afvist|odrzucon[aey]|hylätty|reddedildi)([^\p{L}]|$)/iu;
/** Round LM-C307: a tender, a project or a deal that was called off, by that word alone: 105 of the "130 overdue" tenders had Status "aufgehoben". */
const CALLED_OFF = /^(?:called off|abandoned|not awarded|aborted|aufgehoben|abgebrochen|abgesagt|entfallen|eingestellt|(?:classée? |déclarée? )?sans suite|infructueu(?:x|se)|abandonnée?|desiert[oa]|cancelad[oa]|abbandonat[oa]|andat[oa] desert[oa]|geannuleerd|afgeblazen|aflyst|avlyst|inställ[dt]|unieważnion[eay]|odwołan[eay])$/iu;
/** Cases whose last event is looked at for the columns that say so, those that must, and the longest text that does. */
const LOOKED_AT = 3000, FOUND = 3, SHORT = 40;
/** Cases turned down at a step, at least, and the part of those told so there for whom it was the last step. */
const FEWEST = 10, LAST = 0.9;

const turned = sharedSlices<Uint8Array | null>();
/** 1 for each case that was turned down at its last step, where (nearly) all that were turned down there ended; null without any. Worked out once for a log. */
export const turnedDownSlices = (traces: readonly Trace[]): Slices<Uint8Array | null> => turned(traces, [], () => readTurnedDown(traces));

function* readTurnedDown(traces: readonly Trace[]): Slices<Uint8Array | null> {
  const told = new Map<string, { step: number; key: string; value: string; cases: number }>(), every = Math.max(1, Math.floor(traces.length / LOOKED_AT)), says = new Map<string, boolean>();
  for (let index = 0; index < traces.length; index += every) {
    const { events } = traces[index], event = events[events.length - 1];
    if (!event) continue;
    for (const [key, value] of Object.entries(columnsOf(event) ?? {})) {
      if (typeof value !== "string" || value.length > SHORT) continue;
      let down = says.get(value);
      if (down === undefined) says.set(value, down = TURNED_DOWN.test(value) || CALLED_OFF.test(value.trim()) || DID_NOT_COME.test(value));
      if (!down) continue;
      const id = `${event.activity}\n${key}\n${value}`, found = told.get(id) ?? { step: event.activity, key, value, cases: 0 };
      found.cases++;
      told.set(id, found);
    }
  }
  yield;
  let over: Uint8Array | null = null;
  for (const { step, key, value, cases } of told.values()) {
    if (cases < FOUND) continue;
    let all = 0;
    const last: number[] = [];
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
      const own = stepsIn(traces[index]), end = eventsIn(traces[index]) - 1;
      for (let at = 0; at <= end; at++) if (own[at] === step && cellIn(traces[index], at, key) === value) { all++; if (at === end) last.push(index); }
    } });
    if (last.length < FEWEST || last.length < LAST * all) continue;
    over ??= new Uint8Array(traces.length);
    for (const index of last) over[index] = 1;
  }
  return over;
}
