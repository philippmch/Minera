// Round RF: a text about a log without the names of people. What a language model is told goes to another company; "Only m.keller
// approves refunds" says as much with "Person 3". Every name in the text gets a number, in the order they come, and the answer
// can be read with the names back in it.
//
// The log may hold a million different names, the text a few dozen: the text is cut into all runs of up to MOST_WORDS words, and
// the log is gone through once for those that are a name in it.
import { aliasWord, treatmentsOf, type CopyColumn, type CopyProfile } from "./share-copy";
import { inChunks, type Slices } from "./slices";
import { doerOf, ONE_PERSON, type SystemMarks } from "./system-work";
import type { Trace } from "./types";

export interface NameKey { name: string; alias: string }

const MOST_WORDS = 6;
/** Letters and digits; a number with its separators is one word ("4,711"). */
const WORD = /\d+(?:[.,]\d+)+|[\p{L}\p{M}\p{N}]+/gu;
const words = (text: string) => [...text.matchAll(WORD)].map((found) => ({ from: found.index, to: found.index + found[0].length }));
/** A name without what stands around it: "Meyer, K." ends with its last letter in the text and here. */
const bare = (name: string) => { const own = words(name); return own.length ? name.slice(own[0].from, own.at(-1)!.to) : ""; };

/** Round RF: columns whose values name somebody: who did a step, whom a case is for, how to reach them. */
const naming = (column: CopyColumn): boolean => (column.kind === "people" || column.kind === "many" || column.kind === "contact" || column.kind === "case") && treatmentsOf(column).includes("names");
/** "Case 4711", "case-4601" and "INV-20391" name a case, not a person; "Weber, Anna" as the case of a hospital does. */
const namesSomebody = (value: string, column: CopyColumn): boolean => /\p{L}{2}/u.test(value) && !((column.kind === "case" || column.kind === "many") && /\d/.test(value));

/**
 * The names of the log that `texts` say, each with what is said instead of it. Systems and outsiders ("SAP", "Customer") and
 * whatever is also a step or a value of a plain column ("Finance" as the department) keep theirs.
 */
export const namesSaid = (texts: readonly string[], traces: readonly Trace[], activityNames: readonly string[], profile: CopyProfile, marks: SystemMarks): Slices<NameKey[]> => namesSaidIn(texts, [{ traces, names: activityNames, profile }], marks);
export interface NamedLog { traces: readonly Trace[]; names: readonly string[]; profile: CopyProfile }
/** Round RG: the same for several logs one text speaks of, the types of an object-centric one: who packs the parcels and picks the items has one number. */
export function* namesSaidIn(texts: readonly string[], logs: readonly NamedLog[], marks: SystemMarks): Slices<NameKey[]> {
  const said = new Map<string, number>();
  let at = 0;
  for (const text of texts) {
    const own = words(text);
    for (let from = 0; from < own.length; from++) for (let length = 1; length <= MOST_WORDS && from + length <= own.length; length++) {
      const run = text.slice(own[from].from, own[from + length - 1].to);
      if (!said.has(run)) said.set(run, at++);
    }
    yield;
  }
  const plain = new Set(logs.flatMap(({ names }) => names.map(bare)));
  for (const { profile } of logs) for (const column of profile.columns) if (column.kind === "group" || column.kind === "number" || column.kind === "date") {
    plain.add(bare(column.name));
    for (const value of profile.casesWith.get(column.id)?.keys() ?? []) plain.add(bare(value));
  }
  const found = new Map<string, CopyColumn>(), looked = new Map<CopyColumn, Set<string>>();
  const look = (value: string | null | undefined, column: CopyColumn) => {
    if (!value) return;
    let own = looked.get(column);
    if (!own) looked.set(column, own = new Set());
    if (own.has(value)) return;
    if (own.size < 200_000) own.add(value);
    // Round RG: "Kessler; Tamm" are two suppliers, each with the number they have where they stand alone.
    for (const one of value.includes("; ") ? value.split("; ") : [value]) {
      const name = bare(one), before = found.get(name);
      if (!name || !said.has(name) || plain.has(name) || !namesSomebody(one, column)) continue;
      if (column.kind === "people" && doerOf(one, marks) !== "person") continue;
      // "Supplier 1", not "Items supplier 1", where both columns name them.
      if (!before || before.kind === column.kind && before.role !== "resource" && column.name.length < before.name.length) found.set(name, column);
    }
  };
  for (const { traces, profile } of logs) {
    const columns = profile.columns.filter(naming), byRole = (role: CopyColumn["role"]) => columns.filter((column) => column.role === role);
    const resource = byRole("resource")[0], ofCase = byRole("of case"), ofEvent = byRole("event"), cases = byRole("case")[0];
    yield* inChunks(traces.length, (from, to) => { for (let c = from; c < to; c++) {
      const trace = traces[c];
      if (cases) look(trace.case_id, cases);
      for (const column of ofCase) look(trace.attributes?.[column.key], column);
      if (resource || ofEvent.length) for (const event of trace.events) {
        if (resource) look(event.resource, resource);
        if (event.attributes) for (const column of ofEvent) look(event.attributes[column.key], column);
      }
    } });
  }
  const numbers = new Map<string, number>();
  // "GLX" hands parcels over and is the case's carrier too: "Carrier 1" says more than "Person 3".
  const wordOf = (name: string, column: CopyColumn) => {
    const other = column.role === "resource" && !ONE_PERSON.test(name) ? logs.flatMap(({ profile }) => profile.columns.filter((own) => (own.role === "of case" || own.role === "event") && profile.casesWith.get(own.id)?.has(name)))[0] : undefined;
    return other ? aliasWord({ ...other, kind: "many" }) : aliasWord(column);
  };
  return [...found].sort(([a], [b]) => said.get(a)! - said.get(b)!).map(([name, column]) => {
    const word = wordOf(name, column), number = (numbers.get(word) ?? 0) + 1;
    numbers.set(word, number);
    return { name, alias: `${word} ${number}` };
  });
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const EDGE = "[\\p{L}\\p{M}\\p{N}]";
function replaced(text: string, pairs: readonly (readonly [from: string, to: string])[]): string {
  if (!pairs.length) return text;
  const to = new Map(pairs);
  // The longest first: "Anna Weber-Koch" is not "Anna Weber" with something behind it.
  const any = new RegExp(`(?<!${EDGE})(?:${[...to.keys()].sort((a, b) => b.length - a.length).map(escaped).join("|")})(?!${EDGE})`, "gu");
  return text.replace(any, (own) => to.get(own)!);
}
export const withoutNames = (text: string, key: readonly NameKey[]): string => replaced(text, key.map(({ name, alias }) => [name, alias] as const));
export const withNames = (text: string, key: readonly NameKey[]): string => replaced(text, key.map(({ name, alias }) => [alias, name] as const));
