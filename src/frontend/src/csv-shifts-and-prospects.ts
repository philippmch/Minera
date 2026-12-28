// Round LM-C240: two kinds of lists whose rows are somebody's, though no column is named as their case.
import { splitDateTimeColumns } from "./csv-date-time";

const folded = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().replace(/[\s_-]+/g, " ").trim();
const cells = (rows: readonly string[][], index: number) => rows.map((row) => (row[index] ?? "").trim());

/** Round LM-C241: whoever is logged in, where a payroll number or a job code beside it says that their hours are counted. */
const CLOCKED_IN = /^(?:user ?name|user|login)$/, PAYROLL = /^(?:payroll|employee) ?(?:id|no|number)$|^(?:job|cost) ?code(?: ?\d)?$/;
const EMPLOYEE = /^(?:employee|staff(?: member)?|team member|worker|mitarbeiter(?:in)?|arbeitnehmer|medewerker|employe|empleado|dipendente)(?: name)?$/;
const BREAK_OR_HOURS = /(?:^|[^a-z])(?:break|breaks|pause|pausen|pauze)(?:[^a-z]|$)|^(?:(?:total|paid|worked|net) )?hours$|^(?:total|paid|worked|net) time$|^(?:arbeitszeit|gesamtstunden|sollstunden|iststunden)$/;
/** A day and a time of day in one cell. */
const WHOLE_TIME = /\d[-./]\d{1,2}[-./]\d.*\d:\d\d/;
/** When a shift starts and ends. */
const SHIFT_TIME = /(?:^| )(?:start|in|clock in|end|stop|out|clock out)(?: time)?$/;
/** The day of a shift, where its times say only the hour. */
const SHIFT_DAY = /(?:^| )(?:date|day|datum|tag)$/;
/** What somebody worked at or as in a shift, the surest first. */
const WORKED_AS: readonly RegExp[] = [/^(?:area|bereich|arbeitsbereich|afdeling)$/, /^(?:position|role|job|job title|rolle|funktion|tatigkeit)$/, /^(?:service item|task|job ?code(?: ?2)?|cost ?code)$/, /^job ?code ?1$/, /^(?:department|team|abteilung)$/, /^(?:location|site|standort|filiale)$/];

/**
 * A timesheet (Deputy, Planday, Homebase): a row for each shift with its start, its end and its break. The way to follow is each
 * employee's from shift to shift. It opened with the shops for cases and "Approved" for their steps. Round LM-C241: QuickBooks Time
 * ("username", "jobcode_1") writes start and end whole; its cases were the days of the week.
 */
export function shiftColumns(names: readonly string[], rows: readonly string[][]): { employee: string; worked: string } | null {
  if (rows.length < 10 || !names.some((name) => BREAK_OR_HOURS.test(folded(name)))) return null;
  const named = names.findIndex((name) => EMPLOYEE.test(folded(name))), at = named >= 0 ? named : names.some((name) => PAYROLL.test(folded(name))) ? names.findIndex((name) => CLOCKED_IN.test(folded(name))) : -1;
  const whole = (words: RegExp) => names.some((name, index) => words.test(folded(name)) && cells(rows, index).filter((value) => WHOLE_TIME.test(value)).length >= 0.9 * rows.length);
  if (at < 0 || !splitDateTimeColumns(names, rows)?.start && !(whole(/(?:^| )(?:start|in|clock in)(?: time)?$/) && whole(/(?:^| )(?:end|stop|out|clock out)(?: time)?$/))) return null;
  const people = cells(rows, at), known = new Set(people);
  if (known.size < 2 || known.size * 2 > rows.length) return null;
  // Round LM-C248: what became of each timesheet ("Submitted", "Approved") says the shift's start and end again on every row: the timesheets are followed there.
  const columns = (words: RegExp) => names.flatMap((name, index) => words.test(folded(name)) ? [cells(rows, index)] : []), hours = columns(SHIFT_TIME);
  const times = hours.length > 1 && !hours.every((own) => own.some((cell) => WHOLE_TIME.test(cell))) ? [...hours, ...columns(SHIFT_DAY)] : hours;
  if (times.length > 1 && new Set(people.map((who, row) => JSON.stringify([who, ...times.map((own) => own[row])]))).size < 0.6 * rows.length) return null;
  for (const words of WORKED_AS) {
    const worked = names.findIndex((name, index) => index !== at && words.test(folded(name))), told = worked < 0 ? [] : cells(rows, worked);
    if (told.filter(Boolean).length >= 0.9 * rows.length && new Set(told).size > 1 && new Set(told).size <= 40) return { employee: names[at], worked: names[worked] };
  }
  return null;
}

const COMPANY = /^(?:(?:prospect|lead|contact) )?(?:account|company|organi[sz]ation|firma|unternehmen)(?: name)?$/;
/** Whom sales wrote to or called, an address before a name, which two may share. */
const PROSPECT: readonly RegExp[] = [/^(?:prospect|lead|contact|person|recipient)(?: ?id| email(?: address)?| e mail)$/, /^(?:prospect|lead|contact)(?: name)?$/];

/**
 * What sales did (Outreach, Salesloft): "Prospect Email" beside "Account". Each prospect is written to in a sequence of their own, and
 * several of one company at once: the companies were the cases.
 */
export function prospectBeside(names: readonly string[], rows: readonly string[][], caseColumn: string | undefined): string | undefined {
  const at = caseColumn === undefined ? -1 : names.indexOf(caseColumn);
  if (at < 0 || rows.length < 10 || !COMPANY.test(folded(caseColumn!))) return undefined;
  const companies = new Set(cells(rows, at)).size;
  for (const words of PROSPECT) {
    const found = names.find((name, index) => {
      if (index === at || !words.test(folded(name))) return false;
      const told = cells(rows, index), people = new Set(told).size;
      return told.every(Boolean) && people >= companies && people * 1.5 <= rows.length;
    });
    if (found) return found;
  }
  return undefined;
}

const HOLDER = /^(?:project|board|workspace|space|folder|bucket)(?: ?(?:name|title))?$/, ITEM = /^(?:(?:task|to ?do|card|item|issue|document)(?: ?(?:name|title))?|title)$/, ITS_PAGE = /^(?:(?:task|card|item|app) )?(?:url|link|permalink)$/;
/**
 * Round LM-C242: what was done in a project (Basecamp's activity: "Action", "Title", "Project", "URL"): each to-do has its way, and a project
 * of forty of them was one case. By its page where two of one title are different ones.
 */
export function itemBeside(names: readonly string[], rows: readonly string[][], caseColumn: string | undefined, activityColumn: string | undefined): string | undefined {
  const at = caseColumn === undefined ? -1 : names.indexOf(caseColumn);
  if (at < 0 || rows.length < 10 || !HOLDER.test(folded(caseColumn!)) || activityColumn === undefined) return undefined;
  const holders = new Set(cells(rows, at)).size;
  const items = (words: RegExp) => names.flatMap((name, index) => {
    if (index === at || name === activityColumn || !words.test(folded(name))) return [];
    const told = cells(rows, index), known = new Set(told).size;
    return told.every(Boolean) && known >= 2 * holders && known * 1.3 <= rows.length ? [{ name, told, known }] : [];
  });
  const [item] = items(ITEM), [page] = items(ITS_PAGE);
  if (!item) return undefined;
  if (page && page.known > item.known && new Set(page.told.map((value, row) => `${value}\u0000${item.told[row]}`)).size === page.known) return page.name;
  // One title in two projects is two to-dos, which nothing here tells apart.
  return new Set(item.told.map((value, row) => `${value}\u0000${rows[row][at]}`)).size <= item.known * 1.05 ? item.name : undefined;
}
