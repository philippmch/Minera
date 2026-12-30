// Round LM-C299: when a record was made, and when its work was to begin and to end.
//
// A list of IT changes (ServiceNow's change_request) has "sys_created_on", "approval_set", "start_date", "end_date", "work_start", "work_end". The first
// is a date the system keeps of the record, and stands beside "opened_at" in other lists, a second later. Here nothing else says when a change was
// asked for: the cases began with their approval, and that a risky one waits eight days for it could not be seen. "start_date" is when the work was
// to begin, which nothing in its name says; "work_start", beside it, is when it did.
import { changeTime } from "./csv-activity-join";
import type { MilestoneDate } from "./csv-milestones";
import { DATE_WORD, nameWords } from "./csv-step-pairs";

const MADE = /^(?:created?|creation|opened)$/, SYSTEM = /^(?:sys|system|record|row)$/;
/** The rows that must have the date, those of them it comes first in, and how long before the next one it typically comes for the two to be two things. */
const NEARLY_ALL = 0.95, HOUR = 3_600_000;

const wordsOf = (name: string) => nameWords(name).filter((word) => !DATE_WORD.test(word));

/** A system's date of when a record was made is the first step where no other date says so; tells how many more steps there are. */
export function madeFirst(names: readonly string[], rows: readonly (readonly string[])[], dates: MilestoneDate[], dayFirst: boolean): number {
  const made = dates.find((date) => date.why === "system" && date.filled >= NEARLY_ALL * rows.length && wordsOf(date.name).filter((word) => !SYSTEM.test(word)).join(" ").match(MADE));
  const steps = dates.filter((date) => date.step && !date.notes && !date.day);
  if (!made || !steps.length) return 0;
  const timesOf = ({ name }: MilestoneDate) => { const at = names.indexOf(name); return rows.map((row) => changeTime((row[at] ?? "").trim(), dayFirst)); };
  const first = timesOf(made), others = steps.map(timesOf);
  const waits = first.flatMap((time, row) => { const next = Math.min(...others.map((times) => times[row]).filter(Number.isFinite)); return Number.isFinite(time) && Number.isFinite(next) ? [next - time] : []; }).sort((a, b) => a - b);
  if (waits.length < 3 || waits.filter((wait) => wait >= 0).length < NEARLY_ALL * waits.length || waits[waits.length >> 1] < HOUR) return 0;
  made.step = true;
  delete made.why;
  return 1;
}

const BEGINS = /^(?:start|begin|beginn|started)$/, ENDS = /^(?:end|ende|finish|ended)$/, DONE = /^(?:work|actual|real|ist|tatsachlich|effective)$/;
/**
 * Round LM-C319: of what is hired out, "Starts at" and "Stops at" are what was agreed where the row has "Picked up at" and "Returned at" too: every order
 * went "Starts → Picked up → Returned → Stops", and that two in five scaffolds come back late could only be read from the order of these steps.
 */
const AGREED_FROM = /^(?:starts?|begins?|from|(?:start|begin) of (?:hire|rental)|(?:hire|rental|booking|loan) (?:starts?|begins?|from))$/, AGREED_TO = /^(?:stops?|ends?|until|to|due|(?:end) of (?:hire|rental)|(?:hire|rental|booking|loan) (?:stops?|ends?|until|to))$/;
const FETCHED = /^(?:(?:actual )?(?:picked up|pick up|pickup|collected|collection|checked out|handed over|handed out|delivered|dispatched))$/, BROUGHT_BACK = /^(?:(?:actual )?(?:returned|return|brought back|checked in|dropped off|collected back))$/;
/** "Start date" and "End date" are the plan where the row has "Work start" or "Actual start" as well; tells how many dates that many rows have are no steps for it. */
export function plannedBesideDone(rows: readonly (readonly string[])[], dates: MilestoneDate[]): number {
  const none = [BEGINS, ENDS].flatMap((word) => {
    const named = dates.filter((date) => date.step && !date.notes).map((date) => ({ date, words: wordsOf(date.name) }));
    const own = named.find(({ words }) => words.length === 1 && word.test(words[0])), done = named.some(({ words }) => words.length === 2 && words.some((one) => DONE.test(one)) && words.some((one) => word.test(one)));
    return own && done ? [own.date] : [];
  });
  const said = dates.filter((date) => date.step && !date.notes).map((date) => ({ date, words: wordsOf(date.name).join(" ") })), like = (words: RegExp) => said.find((item) => words.test(item.words))?.date;
  const [from, to] = [AGREED_FROM, AGREED_TO].map(like);
  if (from && to && like(FETCHED) && like(BROUGHT_BACK)) none.push(...[from, to].filter((date) => !none.includes(date)));
  for (const date of none) { date.step = false; date.why = "plan"; }
  return none.filter((date) => date.filled >= rows.length * 0.2).length;
}
