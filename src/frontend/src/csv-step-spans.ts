// Round LM-C186: a step's start and end, whatever the two columns are called.
//
// Tables of stays and of work done keep two times a row: "Aufnahme" and
// "Entlassung" of a ward, "Entrada" and "Salida" of a gate, "Loaded" and
// "Unloaded" of a truck. Only "Start", "Beginn", "From" and a few more were
// known, so of most such tables the first time became the step's own and the
// second one an attribute: how long anybody was on a ward was not in the log,
// and the time there read as a wait for the next one. The names are known in
// more languages now (step-durations.ts), and where they say nothing the times
// do: the second is never before the first, both change from row to row of a
// case, and a row begins when the one before it is over.
import { caseLevelDate, plannedColumnName } from "./csv-column-guess";
import { dayFirstColumn, parseStartTime } from "./step-durations";

/** Of so many rows that follow another one of their case the times are to be believed. */
const FOLLOWING = 8;
/** Of the rows, how many have the two times in order, and how many begin when the one before is over. */
const IN_ORDER = 0.98, ONE_BY_ONE = 0.9;
/** The steps of a table written at work: a year on one step is a table of something else. */
const LONGEST = 366 * 86_400_000;

const fold = (name: string) => name.replace(/([a-z\u00e0-\u00ff])([A-Z])/g, "$1 $2").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** When a row was written or sent, and the times of another row: no start or end of the row's own step. */
const OF_THE_RECORD = /record|regist|logged|(?:^|[^a-z])log(?:[^a-z]|$)|ingest|insert|upload|import|export|sync|extract|updat|modif|chang|edit|creat|enter(?:ed)? (?:by|on|at)|posted|booked|written|erfass|gebucht|buchung|geandert|angelegt|erstellt|enregistr|saisi|guardad|registr|inserit|modificat|aangemaakt|gewijzigd|skapad|andrad|oprettet|zapis|utworz/;
const OF_ANOTHER = /(?:^|[^a-z])(?:next|last|prev|previous|prior|following|nachst\w*|letzt\w*|vorig\w*|vorherig\w*|folge\w*|prochain\w*|dernier\w*|precedent\w*|siguiente|anterior|ultim\w*|successiv\w*|precedente|volgende|vorige|nasta|forra|naeste|forrige|nastepn\w*|poprzedni\w*)(?:[^a-z]|$)/;

/** Whether a column by its name may be the start or the end of its row's step. */
const ofItsStep = (name: string) => !plannedColumnName(name) && !OF_THE_RECORD.test(fold(name)) && !OF_ANOTHER.test(fold(name));

const read = (rows: readonly string[][], at: number) => {
  const cells = rows.map((row) => (row[at] ?? "").trim()), dayFirst = dayFirstColumn(cells);
  return cells.map((cell) => cell ? parseStartTime(cell, dayFirst) : NaN);
};

/**
 * Whether column `start` holds when the step of each row began and `end` when it was over, told by the times alone: the
 * rows of each case come one after the other. False where the sampled rows say too little of that.
 */
export function followOneAnother(names: readonly string[], rows: readonly string[][], start: string, end: string, caseColumn: string | undefined): boolean {
  const from = names.indexOf(start), to = names.indexOf(end), of = caseColumn === undefined ? -1 : names.indexOf(caseColumn);
  if (from < 0 || to < 0 || of < 0 || from === to || from === of || to === of || !ofItsStep(start) || !ofItsStep(end)) return false;
  if (caseLevelDate(rows, of, from) || caseLevelDate(rows, of, to)) return false;
  const begun = read(rows, from), over = read(rows, to), cases = new Map<string, number[]>();
  let filled = 0, both = 0, ordered = 0, took = 0;
  rows.forEach((row, at) => {
    if ((row[from] ?? "").trim()) filled++;
    if (!Number.isFinite(begun[at]) || !Number.isFinite(over[at])) return;
    both++;
    if (begun[at] <= over[at] && over[at] - begun[at] < LONGEST) ordered++;
    if (begun[at] < over[at]) took++;
    const id = (row[of] ?? "").trim(), own = cases.get(id);
    if (!id) return;
    if (own) own.push(at); else cases.set(id, [at]);
  });
  // The last row of a case may still be going on, so its end is empty.
  if (both < filled * 0.5 || both < rows.length * 0.5 || ordered < both * IN_ORDER || took < both * 0.5) return false;
  let following = 0, after = 0;
  for (const own of cases.values()) {
    own.sort((a, b) => begun[a] - begun[b] || over[a] - over[b]);
    for (let at = 1; at < own.length; at++) { following++; if (begun[own[at]] >= over[own[at - 1]]) after++; }
  }
  return following >= FOLLOWING && after >= following * ONE_BY_ONE;
}

/** A name for the start column that says so, where its own does not: the opened log finds a step's start by its name. */
export function startTitle(name: string, names: readonly string[]): string {
  let title = `${name.trim()} (start)`;
  for (let count = 2; names.includes(title); count++) title = `${name.trim()} (start ${count})`;
  return title;
}
