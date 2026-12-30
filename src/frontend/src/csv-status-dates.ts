// Round OX: the day a row came to the status it has now.
//
//   ViolationID, InspectionDate, NOVIssuedDate, CurrentStatus,    CurrentStatusDate
//   10000000,    02/09/2025,     02/11/2025,    VIOLATION CLOSED, 06/20/2025
//
// Cities and authorities publish their permits, violations and complaints as a row each, with the dates of the first steps in columns
// of their own and the last one only as a status and its date. That date was left out as "when the row last changed": of 400,000
// violations nobody saw when one was closed. It is read as a step named by the status. Where the status only says again what one of
// the dates says ("complete" on the "Completed Date"), no second step comes of it.
import { changeTime } from "./csv-activity-join";
import { stepNames, type MilestoneDate } from "./csv-milestones";
import { nameWords } from "./csv-step-pairs";

const STATUS = /(?:^| )(?:status|state|zustand|statut|estado|stato)$/, WHEN = / (?:date|datum|dt|on|since|as of)$/;
/** Statuses a column can have for each to be a step, the part of the rows whose status says something no date does, and of a status's own rows that stand on another date's day for it to be said by that. */
const MOST = 20, NEWS = 0.05, SAID = 0.8;
const DAY = 86_400_000;

/** Reads the date of a status as a step, where it tells of one. Tells how many more dates that a fifth of the rows have are steps now. */
export function statusDates(names: readonly string[], rows: readonly (readonly string[])[], dates: readonly MilestoneDate[], dayFirst: boolean): number {
  const words = names.map((name) => nameWords(name).join(" ")), cell = (row: readonly string[], at: number) => (row[at] ?? "").trim();
  const day = (row: readonly string[], name: string) => Math.floor(changeTime(cell(row, names.indexOf(name)), dayFirst) / DAY);
  let more = 0;
  for (const date of dates) {
    if (date.why !== "last" || date.filled < rows.length * 0.5) continue;
    const own = words[names.indexOf(date.name)], of = own.replace(WHEN, ""), at = of !== own && STATUS.test(of) ? words.indexOf(of) : -1;
    if (at < 0) continue;
    const steps = dates.filter((other) => other.step && !other.notes && !other.day), values = new Map<string, { rows: number; said: number }>();
    for (const row of rows) {
      const value = cell(row, at), then = day(row, date.name);
      if (!value || Number.isNaN(then)) continue;
      const found = values.get(value) ?? { rows: 0, said: 0 };
      found.rows++;
      if (steps.some((step) => day(row, step.name) === then)) found.said++;
      values.set(value, found);
    }
    const told = [...values].filter(([, { rows: all, said }]) => said >= SAID * all).map(([value]) => value);
    const news = [...values].reduce((sum, [value, { rows: all }]) => told.includes(value) ? sum : sum + all, 0);
    if (values.size < 2 || values.size > MOST || news < Math.max(3, NEWS * rows.length) || ![...values.keys()].every((value) => /\p{L}{2}/u.test(value))) continue;
    date.step = true;
    delete date.why;
    date.status = names[at];
    // Round LM-C320: a status none of these rows has, called as a step is: the three permits of 800 still "filed" had a step "filed" beside "Filed".
    const unseen = stepNames(steps.map(({ name }) => name)).flatMap((name) => [name, name.toLowerCase(), name.toUpperCase()]).filter((name) => !values.has(name));
    if (told.length) { date.told = told; if (unseen.length) date.alike = unseen; }
    if (date.filled >= rows.length * 0.2) more++;
  }
  return more;
}
