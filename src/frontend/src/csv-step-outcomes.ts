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
import type { MilestoneDate } from "./csv-milestones";
import { DATE_WORD, nameWords } from "./csv-step-pairs";

/** What stands for no value. */
const STAND_IN = /^(?:n\/?a|null|none|nan|nat|nil|-+|\?)$/i;
const JOINS = /^(of|the|der|des|die|das|de|la|le|van|made|taken)$/, SAYS_IT = /^(result|results|outcome|decision|verdict|conclusion|resolution|ergebnis|resultat|resultado|esito|uitkomst|besluit)$/;
/** Texts such a column has at most, how long they are, the part of the dated rows that must have one, and how often each comes on average. */
const MOST = 8, LONGEST = 40, SAID = 0.8, AGAIN = 3;

const stem = (name: string) => nameWords(name).filter((word) => !DATE_WORD.test(word) && !JOINS.test(word)).join(" ");

/** Finds for each step the column that says what came of it, and keeps its name with the step's date. */
export function stepOutcomes(names: readonly string[], rows: readonly (readonly string[])[], dates: readonly MilestoneDate[]): void {
  const dated = new Set(dates.map((date) => date.name)), says = names.flatMap((name, at) => dated.has(name) || !saysHowItEnded(name) ? [] : [{ name, at, words: stem(name) }]);
  for (const date of dates) {
    if (!date.step || date.notes || date.day || date.status !== undefined) continue;
    const step = stem(date.name), own = names.indexOf(date.name);
    if (!step) continue;
    const found = says.find(({ words }) => words === step || words.startsWith(`${step} `) && SAYS_IT.test(words.slice(step.length + 1)) || step.startsWith(`${words} `) && SAYS_IT.test(words) && step.slice(words.length + 1) === "made");
    if (!found) { const status = DECIDED.test(step) ? statusSaysIt(names, rows, own, dated) : undefined; if (status) date.outcome = status; continue; }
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

const DECIDED = /^(?:decision|decided|entscheidung|entschieden|besluit|beslissing|decidido|decisione)$/, STATUS = /^(?:(?:request|application|approval|leave|current) )?(?:status|state)$/;
/** Round LM-C319: "Approved" and "Refused" of a "Status" are what was decided on the "Decision Date", where every row that has one says so. */
function statusSaysIt(names: readonly string[], rows: readonly (readonly string[])[], own: number, dated: ReadonlySet<string>): string | undefined {
  const decided = rows.filter((row) => (row[own] ?? "").trim());
  return names.find((name, at) => {
    if (dated.has(name) || !STATUS.test(nameWords(name).join(" "))) return false;
    const texts = decided.map((row) => (row[at] ?? "").trim()), all = new Set(texts);
    return all.size > 1 && all.size <= MOST && texts.length >= AGAIN * all.size && [...all].every((text) => text.length <= LONGEST && isVerdict(text));
  });
}

/** The step's name in a row: with what came of it, where the row says so. */
export const outcomeName = (step: string, value: string): string => { const text = value.trim(); return !text || STAND_IN.test(text) || text.length > LONGEST ? step : `${step}: ${text}`; };
