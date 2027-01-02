// Round LM-C381: what the app says of a log in the word for its cases, as its report does (case-noun.ts): "88% of the invoices finish by
// their Due date". The word is that of the log that is open; App sets it before its views are drawn, and without one it is "case".
import { caseNamer, guessedNoun, keptNoun, nounFrom } from "./case-noun";
import { withUnits } from "./unit-words";

let say: ((text: string) => string) | null = null, from = "";

/** The word for the cases of the open log: as typed for it, for an earlier export with this case column, or as the column's name says. `names`: what the log calls its steps, people and columns. */
export function speakOf(column: string | undefined, typed: string | undefined, names: () => Iterable<string>): void {
  const called = typed ?? keptNoun(column) ?? guessedNoun(column) ?? "", noun = nounFrom(called);
  if (!noun) { say = null; from = ""; return; }
  const own = [...names()], key = JSON.stringify([noun.one, own]);
  if (key !== from) { say = caseNamer(noun, own); from = key; }
}

/** A sentence of the app in that word, its units and names as withUnits writes them. */
export const spoken = (text: string): string => withUnits(say ? say(text) : text);
/** A few words of the app alone ("1,820 cases"). */
export const inCaseWords = (text: string): string => say ? say(text) : text;
