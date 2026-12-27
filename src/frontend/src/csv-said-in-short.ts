// Round LM-C236: a history that says each step twice, in a word and in a sentence.
//
// DocuSign's history has "Action" ("Sent Invitations") beside "Activity" ("Eva Lind sent an invitation to m.kurz@firm.de").
// The sentence was the step by its column's name, and read without the values in it there was one step for every colleague.
import { mergedBy, stepOf, varyingSteps } from "./program-log";

const IN_SHORT = /^(?:action|event|event[ _-]?(?:name|type)|action[ _-]?(?:name|type)|activity[ _-]?type)$/i;
/** How many different words tell the steps, and how many kinds of sentence there are to each: more tell something the word does not. */
const FEWEST = 5, MOST = 60, KINDS_EACH = 3.5;

/** The column that says in a word what the sentences of the column at `index` say, or null where none does. */
export function shortBeside(names: readonly string[], rows: ReadonlyArray<readonly string[]>, index: number): string | null {
  if (rows.length < 20 || !names.some((name, at) => at !== index && IN_SHORT.test(name.trim()))) return null;
  const cell = (row: readonly string[], at: number) => (row[at] ?? "").trim(), texts = new Set(rows.map((row) => cell(row, index)).filter(Boolean));
  if (texts.size < rows.length * 0.2 || [...texts].filter((text) => /\p{L}{2,}\s+\S/u.test(text)).length < texts.size * 0.9) return null;
  const merged = mergedBy(varyingSteps(new Set([...texts].map(stepOf)))), kindOf = new Map([...texts].map((text) => [text, merged(stepOf(text)).step]));
  return names.find((name, at) => {
    if (at === index || !IN_SHORT.test(name.trim())) return false;
    const under = new Map<string, string>(), counts = new Map<string, number>();
    for (const row of rows) {
      const short = cell(row, at), kind = kindOf.get(cell(row, index));
      if (!short || short.length > 40 || kind !== undefined && (under.get(kind) ?? short) !== short) return false;
      counts.set(short, (counts.get(short) ?? 0) + 1);
      if (kind !== undefined) under.set(kind, short);
    }
    return counts.size >= FEWEST && counts.size <= MOST && under.size <= counts.size * KINDS_EACH && Math.max(...counts.values()) <= rows.length * 0.5;
  }) ?? null;
}
