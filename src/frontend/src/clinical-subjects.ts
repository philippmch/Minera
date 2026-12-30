// Round LM-C312: a clinical study's list of its patients (CDISC: ADSL of the analysis data, DM of the collected), a row for each.
//
//   USUBJID      SITEID  ETHNIC                  RFICDTC     RANDDT      TRTSDT      TRTEDT      EOSSTT        EOSDT       DTHDT
//   01-701-1015  701     HISPANIC OR LATINO      2013-12-20  2014-01-02  2014-01-02  2014-07-02  COMPLETED     2014-07-02
//
// The names are the same in every study and no words, so none of them was known: the site was the case and what the patients called
// themselves its steps. A patient is the case; consent, the draw, the first and the last treatment and how it ended are the steps. The same
// day stands in several columns there ("RFXSTDTC", "TRTSDT", "TRTSDTM"): the first of them that is filled is taken.
import type { MilestoneDate } from "./csv-milestones";

/** The steps in the order they come in on one day, with the columns that hold their day, the likeliest first. */
const STEPS: readonly (readonly [step: string, columns: readonly string[]])[] = [
  ["Informed consent", ["rficdt", "rficdtc", "icdt", "icdtc", "icfdt"]],
  ["Screen failure", ["scrfdt", "scrffdt", "scrnfldt"]],
  ["Randomized", ["randdt", "randdtc", "randdtm"]],
  ["First treatment", ["trtsdt", "rfxstdtc", "trtsdtm", "rfstdtc"]],
  ["Last treatment", ["trtedt", "rfxendtc", "trtedtm", "rfendtc"]],
  ["End of study", ["eosdt", "eosdtc", "rfpendtc"]],
  ["Final retrieval visit", ["frvdt", "frvdtc"]],
  ["Died", ["dthdt", "dthdtc", "dthdtm"]],
];
const COLUMN = new Map(STEPS.flatMap(([step, columns]) => columns.map((column) => [column, step] as const)));
const ENDED = "eosstt", SUBJECT = "usubjid", BORN = /^b(?:i)?rthdtc?$/;
const known = (name: string) => name.trim().toLowerCase();

/** What a study calls a column's day, in words; undefined for any other column. Written in capitals, as it always is there. */
export const clinicalDay = (name: string): string | undefined => /^[A-Z]+$/.test(name.trim()) ? COLUMN.get(known(name)) : undefined;

/** The dates of a list of patients, those that are steps in the order they come, and the patient's column; null for any other table. */
export function patientDates(names: readonly string[], rows: readonly (readonly string[])[], dates: readonly MilestoneDate[]): { caseColumn: string; dates: MilestoneDate[] } | null {
  const at = names.findIndex((name) => known(name) === SUBJECT);
  const ids = at < 0 ? [] : rows.map((row) => (row[at] ?? "").trim()).filter(Boolean);
  if (ids.length < rows.length * 0.95 || new Set(ids).size < ids.length) return null;
  const steps: MilestoneDate[] = [], end = names.find((name) => known(name) === ENDED);
  const says = end === undefined ? 0 : new Set(rows.map((row) => (row[names.indexOf(end)] ?? "").trim()).filter(Boolean)).size;
  for (const [step, columns] of STEPS) {
    const day = columns.flatMap((column) => dates.filter((date) => known(date.name) === column && date.filled > 0))[0];
    if (!day) continue;
    const { why: _, as: __, ...date } = day;
    // How it ended stands beside when: "COMPLETED" or "DISCONTINUED".
    steps.push({ ...date, step: true, ...(step === "End of study" && end !== undefined && says > 1 ? { status: end, told: [] } : {}) });
  }
  if (steps.length < 2) return null;
  const others = dates.filter((date) => !steps.some(({ name }) => name === date.name));
  return { caseColumn: names[at], dates: [...steps, ...others.map((date) => ({ ...date, step: false, why: date.why ?? (BORN.test(known(date.name)) ? "birth" as const : COLUMN.has(known(date.name)) ? "same" as const : /^lst/.test(known(date.name)) ? "last" as const : "system" as const), ...(date.why || !COLUMN.has(known(date.name)) ? {} : { as: steps.find(({ name }) => COLUMN.get(known(name)) === COLUMN.get(known(date.name)))?.name }) }))] };
}
