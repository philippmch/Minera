// Round LM-C227: columns that say again what another one, or the case's own steps, say.
//
// A database gives a ticket's group twice, as "GroupID" 103 and as "GroupName" Desktop, and once lists of codes had joined
// (code-lists.ts) most logs did so: of the two the findings named the first, "cases with GroupID “103” take longer". The one
// with words is named now. And the exports of process mining tools bring their own "Variant" and "Variant index", of which
// "none of the cases with Variant “Variant 2” end with “Pay claim”" says no more than that a variant is a variant.
import { amountKind, shareNamed } from "./case-amounts";
import { personNamed } from "./csv-column-guess";
import { cellAt } from "./lean-cases";
import { measureNamed } from "./measures";
import type { Trace } from "./types";

const SAMPLE = 2000, FEWEST = 20;
/** A code: a number, or a few letters and a number ("103", "P1", "GRP-07"); Round LM-C315: or several such parts in capitals ("GB-GOR-1"). */
const CODE = /^(?:(?:[\p{Lu}\d]{1,6}[-_./]){1,3}|\p{L}{0,4}[-_ .]?)\d+(?:\.0)?$/u, WORD = /\p{L}{3}|^\p{L}+$/u;
const VARIANT = /^(?:case|trace|@@|\s|[_:()-])*(?:variant[es]?|variante)(?:[ _-]*(?:index|idx|id|no\.?|nr\.?|num(?:ber)?|name))?\)?$/iu;

const valueOf = ({ attributes, events }: Trace, level: "case" | "event", key: string, at: number): string | undefined =>
  (level === "case" ? attributes?.[key] : cellAt(events[at], key))?.trim() || undefined;

/** Whether a column holds the variant each case follows, as the tool the log comes from numbered them: one for each order of steps. */
export function namesVariants(traces: readonly Trace[], level: "case" | "event", key: string): boolean {
  if (!VARIANT.test(key)) return false;
  const every = Math.max(1, Math.floor(traces.length / SAMPLE)), paths = new Map<string, string>(), names = new Map<string, string>();
  let read = 0;
  for (let index = 0; index < traces.length; index += every) {
    const { events } = traces[index], name = events.length ? valueOf(traces[index], level, key, 0) : undefined;
    if (!name) continue;
    const path = events.map(({ activity }) => activity).join("\u0000");
    if ((paths.get(name) ?? path) !== path || (names.get(path) ?? name) !== name) return false;
    paths.set(name, path); names.set(path, name);
    read++;
  }
  return read >= FEWEST && paths.size > 1;
}

/** Whether a column of these values holds codes, and no amounts. */
export const holdsCodes = (key: string, values: readonly string[]): boolean =>
  values.length > 1 && !(amountKind(key) ?? 0) && !measureNamed(key) && !shareNamed(key) && values.every((value) => CODE.test(value.trim()));
/** Whether most of a column's values are words, as those of a code are. */
export const holdsWords = (values: readonly string[]): boolean => values.filter((value) => WORD.test(value) && !CODE.test(value.trim())).length > values.length / 2;

/** Whether each value of the one column goes with one of the other wherever either stands, read on some 2,000 cases. */
export function sayTheSame(traces: readonly Trace[], level: "case" | "event", code: string, word: string): boolean {
  const every = Math.max(1, Math.floor(traces.length / SAMPLE)), words = new Map<string, string>(), codes = new Map<string, string>();
  let read = 0;
  for (let index = 0; index < traces.length; index += every) {
    const { length } = traces[index].events;
    for (let at = 0; at < (level === "case" ? 1 : length); at++) {
      const a = valueOf(traces[index], level, code, at), b = valueOf(traces[index], level, word, at);
      if (a === undefined && b === undefined) continue;
      if (a === undefined || b === undefined || (words.get(a) ?? b) !== b || (codes.get(b) ?? a) !== a) return false;
      words.set(a, b); codes.set(b, a);
      read++;
    }
  }
  return read >= FEWEST && words.size > 1;
}

/** Round LM-C315: "buyer.id", "Department code": the number of a body whose name the events have ("GB-GOR-1" is the Ministry of Health). */
const NUMBERED_BODY = /(?:^|[^a-z])(?:buyer|supplier|vendor|agency|authority|department|dept|team|group|office|branch|org(?:ani[sz]ation)?|company|provider|carrier|bank|committee)[ ._-]?(?:id|identifier|code|no|nr|number|key)$/i;

/**
 * Round LM-C305: whether an event's column holds the number of whoever did the step, whose name the events have: of a
 * database's "Changed By ID" 1 and "Changed By" Halden Services the findings named the first. Machine "M1" is no person,
 * though only Ana works on it.
 */
export function numbersPeople(traces: readonly Trace[], code: string): boolean {
  if (!personNamed(code) && !NUMBERED_BODY.test(code)) return false;
  const every = Math.max(1, Math.floor(traces.length / SAMPLE)), people = new Map<string, string>(), codes = new Map<string, string>();
  let read = 0;
  for (let index = 0; index < traces.length; index += every) for (const event of traces[index].events) {
    const a = cellAt(event, code)?.trim() || undefined, b = event.resource?.trim() || undefined;
    if (a === undefined && b === undefined) continue;
    if (a === undefined || b === undefined || (people.get(a) ?? b) !== b || (codes.get(b) ?? a) !== a) return false;
    people.set(a, b); codes.set(b, a);
    read++;
  }
  return read >= FEWEST && people.size > 1 && holdsWords([...codes.keys()]);
}
