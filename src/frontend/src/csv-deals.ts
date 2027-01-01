// Round LM-C363: the deals of a sales team, as HubSpot, Salesforce and others export them.
//
//   Record ID,  Deal Stage,            Close Date,       Create Date
//   9000000007, Closed Lost,           2026-02-07 08:31, 2025-12-28 02:19
//   9000000021, Presentation Scheduled, 2026-08-15 09:30, 2025-12-09 09:03
//
// One column has the day a deal was closed, and of those still open the day they are expected to be. Each was read as a step "Close Date": every deal took the
// same path, those that lay open ran on into next autumn, and nobody saw which were won. A deal that is over ends with how ("Closed Won"); of one that is not,
// the day is what it is to be closed by, kept in a column of its own.
import { changeTime } from "./csv-activity-join";
import type { MilestoneDate } from "./csv-milestones";
import { isStageDate, nameWords } from "./csv-step-pairs";
import { saysItIsOver } from "./verdict-words";

const plain = (name: string) => nameWords(name).join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
/** How far a deal has come: "Deal Stage", "Stage", "Opportunity stage", "Pipeline phase", "Verkaufsphase", "Status". */
const STAGE = /^(?:(?:deal|opportunity|sales|pipeline|lead|current|verkaufs?|vertriebs?|angebots?) ?)*(?:stage|phase|status|step|etapa|fase|etape|statut|estado|stato)(?: name)?(?: de (?:la |l )?\w+)?$/;
/** When it was closed or is to be: "Close Date", "Closing date", "Deal close date", "Abschlussdatum", "Date de clôture", "Fecha de cierre". */
const CLOSES = /^(?:(?:deal|opportunity) )?(?:clos(?:e|ing)(?: date)?|abschluss ?(?:datum|termin|tag)|schlie(?:ss|ß)ungs?datum|date de (?:cloture|fermeture)|fecha de cierre|data di chiusura|sluitingsdatum|sluitdatum)$/;
/** "Closed Won", "Won", "6 - Closed Lost", "Closed - Won", "Gewonnen", "Cerrada ganada". */
const WON_LOST = /^(?:\d+\s*[-.:)]\s*)?(?:(?:closed|geschlossen|ferm[ée]e?|cerrad[oa]|chius[oa]|gesloten|deal)\s*[-–:/(]*\s*)?(?:won|lost|gewonnen|verloren|gagn[ée]e?|perdue?|ganad[oa]|perdid[oa]|vint[oa]|pers[oa])\)?$/iu;
export const isStageOfDeal = (name: string): boolean => STAGE.test(plain(name));
export const closesDeal = (name: string): boolean => CLOSES.test(plain(name));
/** Whether a deal in this stage is won, lost or given up. */
export const dealOver = (stage: string): boolean => WON_LOST.test(stage.trim()) || saysItIsOver(stage);
/** Stages a pipeline has at most; rows of a list; the part of them with a day, and of the open ones' days that lie after the last deal came in. */
const MOST_STAGES = 30, FEWEST = 10, MOST_ROWS = 0.5, AHEAD = 0.5;
/** The column of the stage of each deal, where the values are some few and, unless `open`, some are won or lost. */
export function dealStage(names: readonly string[], rows: readonly (readonly string[])[], open = false): number {
  return names.findIndex((name, at) => {
    if (!isStageOfDeal(name)) return false;
    const stages = new Set(rows.map((row) => (row[at] ?? "").trim()).filter(Boolean));
    return stages.size > 1 && stages.size <= MOST_STAGES && (open ? /stage|phase|etapa|fase|etape/.test(plain(name)) && ![...stages].some(dealOver) : [...stages].some((stage) => WON_LOST.test(stage)) && [...stages].some((stage) => !dealOver(stage)));
  });
}

/** Whether this is the day the deals of a list of open ones are to be closed by. */
export const openDealsDay = (names: readonly string[], rows: readonly (readonly string[])[], name: string): boolean => closesDeal(name) && dealStage(names, rows, true) >= 0;

/** Names the step of a close date by the stage of the deals that are over, and makes none for the others; of a list of open ones alone it is a plan. Tells how many more steps there are. */
export function dealDates(names: readonly string[], rows: readonly (readonly string[])[], dates: readonly MilestoneDate[], dayFirst: boolean): number {
  const closing = dates.find((date) => date.step && !date.notes && !date.day && closesDeal(date.name)), others = dates.filter((date) => date.step && date !== closing);
  // Of a deal whose stages have a day each, those say more; of one with a day it was won on, that does.
  if (!closing || rows.length < FEWEST || closing.filled < MOST_ROWS * rows.length || others.some(({ name }) => isStageDate(name) || /(?:^| )(?:won|lost|gewonnen|verloren)(?: |$)/.test(plain(name)))) return 0;
  const called = (at: number) => { closing.status = names[at]; closing.told = [...new Set(rows.map((row) => (row[at] ?? "").trim()))].filter((stage) => stage && !dealOver(stage)); closing.deal = true; };
  const at = dealStage(names, rows), open = at < 0 ? dealStage(names, rows, true) : -1;
  if (at >= 0) { called(at); return 0; }
  if (open < 0 || !others.length) return 0;
  const times = (date: MilestoneDate) => rows.map((row) => changeTime((row[names.indexOf(date.name)] ?? "").trim(), dayFirst)).filter((time) => !Number.isNaN(time)), last = others.flatMap(times).reduce((most, time) => Math.max(most, time), -Infinity), due = times(closing);
  if (due.filter((time) => time > last).length < AHEAD * due.length) return 0;
  closing.step = false;
  closing.why = "plan";
  // Somebody who opens last week's list of all deals and then this one has it read by the same dates.
  called(open);
  return closing.filled >= rows.length * 0.2 ? -1 : 0;
}
/** The column the day is kept in by which an open deal is to be closed: "Expected Close Date". */
export const expectedColumn = (name: string): string => `Expected ${name}`;
/** Round LM-C364: whether a date is such a column's, which only the deals still open have: no case that is over can be held to it. */
export const onlyOfOpen = ({ label, at }: { label: string; at: ArrayLike<number> }): boolean => {
  if (!label.startsWith("Expected ") || !closesDeal(label.slice("Expected ".length))) return false;
  let held = 0;
  for (let index = 0; index < at.length; index++) if (!Number.isNaN(at[index])) held++;
  return held < at.length / 2;
};
