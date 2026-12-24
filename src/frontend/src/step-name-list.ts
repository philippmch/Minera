// Round LM-C134: what the steps' codes mean, from a list the person has.
//
// A warehouse's movements are "100" and "500", a carrier's scans "5" and "13", an office's states "10" to "90": the map
// of such a log says nothing to anyone but its administrator. What the codes mean stands in a sheet, a manual or a wiki,
// and naming fifteen steps one at a time in the Filters is a chore. Here the list is pasted as it is: two columns copied
// from a sheet, or a line each ("10 = Received", "10: Received", "10 Received"), with more columns and codes in it than
// the log has.
import { STEP_CODE } from "./csv-column-guess";
import type { LookalikeSteps, StepRenames } from "./step-names";

export interface NameList {
  /** Each step found in the list with its name, in the steps' order. */
  named: [string, string][];
  /** Steps the list says nothing of. */
  missing: string[];
}

/** A line's cells by a separator, quotes read as a sheet writes them. */
function cellsOf(line: string, by: string): string[] {
  const cells: string[] = [];
  let cell = "", quoted = false;
  for (let at = 0; at < line.length; at++) {
    const char = line[at];
    if (char === '"' && (quoted || !cell.trim())) { if (quoted && line[at + 1] === '"') { cell += '"'; at++; } else quoted = !quoted; }
    else if (char === by && !quoted) { cells.push(cell.trim()); cell = ""; }
    else cell += char;
  }
  return [...cells, cell.trim()];
}

/** How a code is looked for where it is not written alike: Excel makes "010" a 10. */
const loosely = (code: string) => code.trim().toLowerCase().replace(/^0+(?=\d)/, "");

/** The names a pasted list gives the steps; null where it names none of them. */
export function namesFromList(text: string, steps: readonly string[]): NameList | null {
  const lines = text.replace(/^\ufeff/, "").split(/\r\n|\r|\n/).filter((line) => line.trim());
  const exact = new Set(steps), loose = new Map<string, string | null>();
  // Two steps that differ by their zeros alone ("01" and "1") are found as they are written only.
  for (const step of steps) { const key = loosely(step); loose.set(key, loose.has(key) ? null : step); }
  const stepOf = (cell: string) => exact.has(cell) ? cell : loose.get(loosely(cell)) ?? undefined;
  let best: Map<string, string> | null = null;
  const take = (found: Map<string, string>) => { if (found.size && found.size > (best?.size ?? 0)) best = found; };
  for (const by of ["\t", ";", ",", "|"]) {
    const rows = lines.map((line) => cellsOf(line.replace(by === "|" ? /^\s*\||\|\s*$/g : /$^/, ""), by)), width = Math.max(...rows.map((row) => row.length));
    if (width < 2) continue;
    for (let code = 0; code < width; code++) {
      const held = rows.filter((row) => stepOf(row[code] ?? "") !== undefined);
      if (!held.length) continue;
      // The names: of the other columns the one that is filled, tells the codes apart and is no code itself; the nearest after them first.
      const others = Array.from({ length: width }, (_, at) => at).filter((at) => at !== code).map((at) => {
        const cells = held.map((row) => row[at] ?? "").filter(Boolean), words = cells.filter((cell) => /\p{L}{2}/u.test(cell) && !(STEP_CODE.test(cell) && cell !== cell.toLowerCase())).length;
        return { at, score: (words + new Set(cells).size) / held.length - (at < code ? 0.2 : 0) - 0.01 * Math.abs(at - code), cells: cells.length };
      }).filter(({ cells }) => cells).sort((a, b) => b.score - a.score);
      if (!others.length) continue;
      const found = new Map<string, string>();
      for (const row of held) { const step = stepOf(row[code])!, name = (row[others[0].at] ?? "").replace(/\s+/g, " ").trim(); if (name && !found.has(step)) found.set(step, name); }
      take(found);
    }
  }
  // "10 = Received", "10: Received", "10 - Received", "10 → Received", "10 Received".
  const said = new Map<string, string>();
  for (const line of lines) {
    const parts = /^\s*(?:[•*]\s+)?["“'(]?(.+?)["”')]?\s*(?:=>?|:|→|->|\s[-–—]\s|\.\s)\s*(.+?)\s*[;,]?$/u.exec(line), plain = /^\s*(\S+)\s+(.+?)\s*[;,]?$/.exec(line);
    for (const found of [parts, plain]) {
      const step = found ? stepOf(found[1]) : undefined;
      if (step === undefined) continue;
      if (!said.has(step)) said.set(step, found![2].replace(/^["“'](.*)["”']$/, "$1").trim());
      break;
    }
  }
  take(said);
  if (!best) return null;
  const names = best as Map<string, string>;
  return { named: steps.flatMap((step): [string, string][] => { const name = names.get(step); return name && name !== step ? [[step, name]] : []; }), missing: steps.filter((step) => !names.has(step)) };
}

/** Whether the steps are written as codes ("10", "E", "A04"): most of them, and three at least. */
export function stepsAreCodes(steps: readonly string[]): boolean {
  return steps.length >= 3 && steps.filter((step) => STEP_CODE.test(step.trim())).length >= 0.8 * steps.length;
}

/** The names of a list added to the renames there are: a step the list names takes that name. */
export const withListedNames = (renames: StepRenames, named: readonly (readonly [string, string])[]): [string, string][] => {
  const listed = new Set(named.map(([step]) => step));
  return [...renames.filter(([step]) => !listed.has(step)).map(([from, to]): [string, string] => [from, to]), ...named.map(([from, to]): [string, string] => [from, to])];
};

/** The names of a list as the notices above the Event log hand them on. */
export const listedGroups = (named: readonly (readonly [string, string])[]): LookalikeSteps[] => named.map(([step, name]) => ({ names: [step], target: name, others: 0 }));
