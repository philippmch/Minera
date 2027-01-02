// Round LM-C365: how a ticket, a task or an order was closed.
//
//   Issue key, Status,      Created,          Resolved
//   APP-101,   Done,        02/Mar/26 9:04,   05/Mar/26 14:10
//   APP-102,   Won't Do,    02/Mar/26 11:31,  03/Mar/26 8:55
//   APP-103,   In Progress, 04/Mar/26 10:12,
//
// The list has the day each was closed, and how only in its "Status", or in a column beside it ("Resolution", "Close code"). Every case ended with "Resolved":
// those nothing was done for counted as done, on the process map, in how the cases end and in what was closed since last week's list. Where a state holds more
// than one way to be closed, the step is called by it: "Done", "Won't Do". Lists that say "Closed" and "Resolved" alone keep the name of the date.
import { changeTime } from "./csv-activity-join";
import type { MilestoneDate } from "./csv-milestones";
import { isStageDate, nameWords } from "./csv-step-pairs";
import { endedOtherwise, saysItIsOpen } from "./verdict-words";

const plain = (name: string) => nameWords(name).join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const DATE_WORDS = /(?:^| )(?:date|datum|data|fecha|time|datetime|zeit|at|on|am|de|du|di)(?= |$)/g;
const OF_IT = "(?:(?:case|ticket|report|issue|request|incident|claim|task|order|work order|job|item|actual) )?";
const CLOSED = new RegExp(`^${OF_IT}(?:closed|closure|resolved|resolution|closing|completed|completion|finished|done|geschlossen|abgeschlossen|abschluss|erledigt|fertiggestellt|cerrado|cierre|resuelto|completado|ferme|cloture|termine|resolu|chiuso|chiusura|completato|risolto|gesloten|afgesloten|afgerond|voltooid|opgelost)$`);
/** Whether a date is when a case was closed: "Resolved", "Closed time", "Completion Date", "Erledigt am". */
export const closesCase = (name: string): boolean => CLOSED.test(plain(name).replace(DATE_WORDS, " ").replace(/ +/g, " ").trim());
const STATE = /^(?:(?:case|ticket|report|issue|request|incident|claim|task|order|work order|wo|job|item|current) )?(?:status|state|zustand|statut|estado|stato|progress)$/;

/** States a column may have, the part of a state's rows that must have the date for it to be an end, and to lack it for it to be none; the part of the closed rows the states must tell of. */
const MOST = 20, ENDS = 0.9, OPEN = 0.1, TOLD = 0.95;

/** The one date of a table on which its cases are closed: of "Resolved" and "Closed" the one that comes last. */
export function closingDate(names: readonly string[], rows: readonly (readonly string[])[], dates: readonly MilestoneDate[], dayFirst: boolean): MilestoneDate | undefined {
  const timeOf = ({ name }: MilestoneDate) => { const at = names.indexOf(name); return (row: readonly string[]) => changeTime((row[at] ?? "").trim(), dayFirst); };
  return dates.filter((date) => date.step && !date.notes && !date.day && !isStageDate(date.name) && closesCase(date.name)).reduce<MilestoneDate | undefined>((last, date) => {
    if (!last) return date;
    const [before, after] = [timeOf(last), timeOf(date)];
    return rows.reduce((sum, row) => { const gap = after(row) - before(row); return sum + (gap > 0 ? 1 : gap < 0 ? -1 : 0); }, 0) >= 0 ? date : last;
  }, undefined);
}

/** Names the step a case is closed with by its state, where that says more than that it is closed. */
export function closedByStatus(names: readonly string[], rows: readonly (readonly string[])[], dates: readonly MilestoneDate[], dayFirst: boolean): void {
  const closing = closingDate(names, rows, dates, dayFirst);
  if (!closing || closing.outcome !== undefined || dates.some(({ status }) => status !== undefined)) return;
  const own = names.indexOf(closing.name), dated = new Set(dates.map(({ name }) => name));
  for (const [at, name] of names.entries()) {
    if (dated.has(name) || !STATE.test(plain(name))) continue;
    const states = new Map<string, { rows: number; closed: number }>();
    let closed = 0;
    for (const row of rows) {
      const state = (row[at] ?? "").trim(), over = (row[own] ?? "").trim() !== "";
      if (over) closed++;
      if (!state) continue;
      const found = states.get(state) ?? { rows: 0, closed: 0 };
      found.rows++;
      if (over) found.closed++;
      states.set(state, found);
    }
    if (states.size < 2 || states.size > MOST || ![...states.keys()].every((state) => /\p{L}{2}/u.test(state))) continue;
    // A word like "Done" on a ticket without its date is an end too; one like "In Progress" is none though some that were opened again have kept theirs.
    const ends = [...states].filter(([state, { rows: all, closed: over }]) => over >= ENDS * all || over > OPEN * all && !saysItIsOpen(state)), otherwise = ends.filter(([state]) => endedOtherwise(state)), count = (of: typeof ends) => of.reduce((sum, [, { closed: over }]) => sum + over, 0);
    if (!otherwise.length || otherwise.length === ends.length || count(ends) < TOLD * closed) continue;
    closing.status = name;
    closing.closes = true;
    closing.endsAs = ends.sort(([, a], [, b]) => b.closed - a.closed).map(([state]) => state);
    closing.told = [...states.keys()].filter((state) => !ends.some(([end]) => end === state));
    return;
  }
}
