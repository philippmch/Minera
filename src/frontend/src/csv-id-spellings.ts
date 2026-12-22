// Round LM-C79: one case under several spellings of its id.
//
// Ids typed by hand or brought together from two systems differ in small
// things: "ORD-1000" and "ord-1000 ", SAP's "0000004711" and the shop's
// "4711". Each spelling opened as a case of its own, so cases began in the
// middle, ended early and looked short. They are offered to be read as one.
import { fileWithReadableTimes } from "./csv-date-time";
import { keepStepsTogether } from "./csv-step-marks";

/** What spellings of one id have in common: no blanks around, one space within, capitals, no zeros in front of a number. */
export const idAlike = (id: string): string => {
  const plain = id.trim().replace(/\s+/g, " ").toUpperCase();
  return /^0+\d+$/.test(plain) ? plain.replace(/^0+(?=\d)/, "") : plain;
};

export interface IdSpellings {
  /** Each spelling that gives way, and the one it is read as: the one most cases or, of as many, the first use. */
  as: Map<string, string>;
  /** Cases written in more than one way. */
  cases: number;
  example: [string, string];
}

/** The part of the cases that must be written in several ways before it is said. */
const ENOUGH = 0.01;

/** The cases of a log whose ids differ in spelling only (`events`: how many events each has); null where they are few. */
export function idSpellings(ids: readonly string[], events: readonly number[]): IdSpellings | null {
  const groups = new Map<string, number[]>();
  ids.forEach((id, index) => { const key = idAlike(id), group = groups.get(key); if (group) group.push(index); else groups.set(key, [index]); });
  const as = new Map<string, string>();
  let cases = 0, example: [string, string] | null = null;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const kept = ids[[...group].sort((a, b) => Number(ids[a] !== ids[a].trim()) - Number(ids[b] !== ids[b].trim()) || events[b] - events[a] || a - b)[0]];
    cases++;
    for (const index of group) if (ids[index] !== kept) {
      as.set(ids[index], kept);
      // One that shows a difference the eye can see, if there is one.
      if (!example || example[1].trim() === example[0] && ids[index].trim() !== kept) example = [kept, ids[index]];
    }
  }
  return example && cases >= groups.size * ENOUGH ? { as, cases, example } : null;
}

/** The table with every case under one spelling of its id; `apart` is the file as picked, to go back to. */
export async function fileWithIdsAlike(file: File, delimiter: string, column: string, spellings: IdSpellings, apart: File): Promise<File> {
  const written = await fileWithReadableTimes(file, delimiter, column, (value) => spellings.as.get(value) ?? spellings.as.get(value.trim()) ?? null);
  const [kept, other] = spellings.example;
  keepStepsTogether(written, { apart, text: `${spellings.cases.toLocaleString("en-US")} ${spellings.cases === 1 ? "case is" : "cases are"} read under one spelling of ${spellings.cases === 1 ? "its id" : "their ids"} (“${other}” as “${kept}”).`, back: "Keep them apart" });
  return written;
}
