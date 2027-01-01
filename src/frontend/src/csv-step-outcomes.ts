// Round LM-C313: what a dated step came to.
//
//   Manuscript ID, Date Submitted, Date of Decision, Decision
//   JCP-2024-0001, 02-Jan-2024,    18-Mar-2024,      Major Revision
//
// A row a case keeps when something was decided in one column and what was decided in the next. Read by the date alone every case
// ended with "Decision", and neither the process map nor a filter by the last step told those accepted from those turned down. The
// step is named by both: "Decision: Major Revision". Only a column that says by its name that it is what came of it ("Decision",
// "Test Result") and holds a few texts again and again is taken: a payment's kind, a visit's doctor or a number is none.
import { isVerdict, saysHowItEnded } from "./case-columns";
import { closingDate } from "./csv-closed-as";
import type { MilestoneDate } from "./csv-milestones";
import { DATE_WORD, nameWords } from "./csv-step-pairs";
import { endedOtherwise } from "./verdict-words";

/** What stands for no value. */
const STAND_IN = /^(?:n\/?a|null|none|nan|nat|nil|-+|\?)$/i;
const JOINS = /^(of|the|der|des|die|das|de|la|le|van|made|taken)$/, SAYS_IT = /^(result|results|outcome|decision|verdict|conclusion|resolution|ergebnis|resultat|resultado|esito|uitkomst|besluit)$/;
/** Texts such a column has at most, how long they are, the part of the dated rows that must have one, and how often each comes on average. */
const MOST = 8, LONGEST = 40, SAID = 0.8, AGAIN = 3;

const stem = (name: string) => nameWords(name).filter((word) => !DATE_WORD.test(word) && !JOINS.test(word)).join(" ");

/** Finds for each step the column that says what came of it, and keeps its name with the step's date. */
export function stepOutcomes(names: readonly string[], rows: readonly (readonly string[])[], dates: readonly MilestoneDate[], dayFirst = false): void {
  const dated = new Set(dates.map((date) => date.name)), says = names.flatMap((name, at) => dated.has(name) || !saysHowItEnded(name) ? [] : [{ name, at, words: stem(name) }]);
  // Round LM-C365: of "Resolved" and "Closed" the last one says how.
  const closing = closingDate(names, rows, dates, dayFirst);
  for (const date of dates) {
    if (!date.step || date.notes || date.day || date.status !== undefined) continue;
    const step = stem(date.name), own = names.indexOf(date.name);
    if (!step) continue;
    const over = date === closing ? closedAs(names, rows, own, dated) : undefined;
    if (over) { date.outcome = over; continue; }
    const found = says.find(({ words }) => words === step || words.startsWith(`${step} `) && SAYS_IT.test(words.slice(step.length + 1)) || step.startsWith(`${words} `) && SAYS_IT.test(words) && step.slice(words.length + 1) === "made");
    if (!found) { const status = DECIDED.test(step) ? statusSaysIt(names, rows, own, dated) : statusOfStep(names, rows, own, step, dated); if (status) date.outcome = status; continue; }
    const texts = new Set<string>();
    let on = 0, said = 0;
    for (const row of rows) {
      if (!(row[own] ?? "").trim()) continue;
      on++;
      const text = (row[found.at] ?? "").trim();
      if (!text || STAND_IN.test(text)) continue;
      said++;
      texts.add(text);
    }
    if (texts.size < 2 || texts.size > MOST || said < SAID * on || said < AGAIN * texts.size) continue;
    if ([...texts].every((text) => text.length <= LONGEST && /\p{L}{2}/u.test(text))) date.outcome = found.name;
  }
}

const CLOSED_AS = /^(?:(?:case|ticket|report|issue|request|incident|claim) )?(?:sub ?state|sub ?status|resolution|disposition|reason|(?:state|status) reason|(?:close|closed|closing|closure|resolution)(?: (?:code|reason|type|status))|resolved as|closed as|abschlussgrund|schliessgrund|losungsart)$/;
/** The most cases that may be closed as one thing: where nearly all are "Done" the step says as much. Round LM-C365: 95% where the others are said to be closed otherwise ("Won't Do"); and texts such a column has at most. */
const NEARLY_ALL_AS = 0.8, ALL_BUT = 0.95, MOST_AS = 12;
/**
 * Round LM-C323: a report is closed as "resolved", "duplicate" or "informative", which HackerOne keeps in a column called "substate", others in "Resolution" or
 * "Close reason": every case ended with "closed_at", and that four in ten on one website are duplicates was said nowhere. Not where a case still open has one of these texts too.
 */
function closedAs(names: readonly string[], rows: readonly (readonly string[])[], own: number, dated: ReadonlySet<string>): string | undefined {
  const isClosed = (row: readonly string[]) => Boolean((row[own] ?? "").trim());
  return names.find((name, at) => {
    if (dated.has(name) || !CLOSED_AS.test(nameWords(name).join(" "))) return false;
    const counts = new Map<string, number>(), still = new Set<string>();
    let closed = 0, said = 0;
    for (const row of rows) {
      const text = (row[at] ?? "").trim(), none = !text || STAND_IN.test(text);
      if (!isClosed(row)) { if (!none) still.add(text); continue; }
      closed++;
      if (none) continue;
      said++;
      counts.set(text, (counts.get(text) ?? 0) + 1);
    }
    return counts.size > 1 && counts.size <= MOST_AS && said >= SAID * closed && said >= AGAIN * counts.size && Math.max(...counts.values()) <= ([...counts.keys()].some(endedOtherwise) ? ALL_BUT : NEARLY_ALL_AS) * said
      && [...counts.keys()].every((text) => !still.has(text) && text.length <= LONGEST && /\p{L}{2}/u.test(text));
  });
}

const DECIDED = /^(?:(?:final )?(?:decision|decided|determination)(?: (?:letter|notice))?(?: (?:sent|made|issued|communicated|notified|given|announced|taken))?|entscheidung|entschieden|besluit|beslissing|decidido|decisione)$/, OUTCOME = /^(?:(?:final|overall|application|review) )?(?:outcome|result|decision|ergebnis|resultado|resultat|esito|uitkomst)$/, STATUS = /^(?:(?:request|application|approval|leave|current) )?(?:status|state)$/;
/**
 * Round LM-C319: "Approved" and "Refused" of a "Status" are what was decided on the "Decision Date", where every row that has one says so.
 * Round LM-C325: and the "Outcome" ("Awarded", "Ineligible") what was in the letter of the day a "Decision Sent" has: that column says by its name what came of it.
 */
function statusSaysIt(names: readonly string[], rows: readonly (readonly string[])[], own: number, dated: ReadonlySet<string>): string | undefined {
  const decided = rows.filter((row) => (row[own] ?? "").trim());
  return names.find((name, at) => {
    const said = nameWords(name).join(" "), outcome = OUTCOME.test(said);
    if (dated.has(name) || !outcome && !STATUS.test(said)) return false;
    const texts = decided.map((row) => (row[at] ?? "").trim()), all = new Set(texts);
    return all.size > 1 && all.size <= MOST && texts.length >= AGAIN * all.size && [...all].every((text) => text.length <= LONGEST && (outcome ? /\p{L}{2}/u.test(text) && !STAND_IN.test(text) : isVerdict(text)));
  });
}

/** Rows with neither the step's date nor its status, at least, and the part of the others that must have both. */
const NEITHER = 5, BOTH = 0.95, STATE_WORDS = ["status", "state"];
/**
 * Round LM-C324: "ballot_rtn_status" ("ACCEPTED", "WITNESS INFO INCOMPLETE") is what came of "ballot_rtn_dt", where it is filled in once that has its date
 * and never before. A status that says how the row stands without one ("Pending" beside "Shipping status") is none.
 */
function statusOfStep(names: readonly string[], rows: readonly (readonly string[])[], own: number, step: string, dated: ReadonlySet<string>): string | undefined {
  return names.find((name, at) => {
    if (dated.has(name) || !STATE_WORDS.some((word) => stem(name) === `${step} ${word}`)) return false;
    const texts = new Map<string, number>();
    let both = 0, one = 0, neither = 0;
    for (const row of rows) {
      const text = (row[at] ?? "").trim(), says = text !== "" && !STAND_IN.test(text), on = (row[own] ?? "").trim() !== "";
      if (says && on) { both++; texts.set(text, (texts.get(text) ?? 0) + 1); } else if (says || on) one++; else neither++;
    }
    return texts.size > 1 && texts.size <= MOST && neither >= NEITHER && both >= BOTH * (both + one) && both >= AGAIN * texts.size && [...texts.keys()].every((text) => text.length <= LONGEST && /\p{L}{2}/u.test(text));
  });
}

/** The step's name in a row: with what came of it, where the row says so. */
export const outcomeName = (step: string, value: string): string => { const text = value.trim(); return !text || STAND_IN.test(text) || text.length > LONGEST ? step : `${step}: ${text}`; };
