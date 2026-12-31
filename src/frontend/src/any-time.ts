// Round RO: steps that may come at any time.
//
// "Customer calls", "Reassigned" and "Application withdrawn" have no place in the order of a process, and whoever drew one left them
// out or put them somewhere. Then every case with a call "does a step the model does not have". A remark "At any time: …" in a
// drawing, or a line of a written process, says which steps these are: they count nowhere, and one with "(end)" may end a case.
import { sameStep } from "./model-steps";

export const ANY_TIME_LINE = "At any time:";
const WORDS = String.raw`(?:at )?any ?(?:time|point|stage|moment)|anytime|at all times|(?:after|at) (?:every|any|each) step|nach jedem schritt|jederzeit|zu jede[rm] (?:zeit(?:punkt)?)|à tout moment|en cualquier momento|in qualsiasi momento|op elk moment`;
const FIRST = new RegExp(String.raw`^(?:(?:may|can) (?:come|happen|be done) )?(?:${WORDS})(?:\s+(?:in|during|of) (?:the|a) (?:process|case))?(?:\s+(?:possible|möglich))?\s*(?:[:,–—-]\s*|$)(.*)$`, "iu"), LAST = new RegExp(String.raw`^(.+?)[\s,]*\(?(?:${WORDS})(?:\s+(?:in|during) the (?:process|case))?(?:\s+(?:possible|möglich|zulässig|erlaubt))?\)?\s*\.?$`, "iu"), INSIDE = new RegExp(String.raw`^(.+?)\s+(?:kann|können)\s+(?:${WORDS})\s+(.+?)\.?$`, "iu");
const MODAL = /(?<!\p{L})(?:(?:may|can|might)(?: also)?(?: come| happen| occur| be done| take place)?|is possible|are possible|kann|können|darf|dürfen|ist|sind)(?!\p{L})/giu;

/** What a line says may come at any time; "" where it stands below it; null where it says nothing of the kind. */
export function anyTimeIn(text: string): string | null {
  const own = text.trim(), first = FIRST.exec(own);
  if (first) return first[1].trim();
  const inside = INSIDE.exec(own);
  if (inside) return `${inside[1]} ${inside[2]}`;
  const last = LAST.exec(own);
  return last ? last[1].replace(MODAL, " ").replace(/\s+/g, " ").trim() : null;
}

/** Whether a remark is such a line. */
export const saysAnyTime = (text: string): boolean => text.split("\n").some((line) => FIRST.test(line.trim()));

/** The log's steps a drawing's remarks let come at any time; `over`: those that may end a case wherever it stands. */
export function anyTimeSteps(notes: readonly string[], names: readonly string[]): { any: Set<string>; over: Set<string> } {
  const any = new Set<string>(), over = new Set<string>();
  for (const note of notes) for (const line of note.split("\n")) {
    const said = FIRST.exec(line.trim());
    if (!said) continue;
    // A name of the log may have a comma in it.
    let rest = said[1];
    const named = names.filter((name) => /[,;]/.test(name) && rest.includes(name)).sort((a, b) => b.length - a.length).filter((name) => { if (!rest.includes(name)) return false; rest = rest.replace(name, () => ""); return true; });
    for (const part of [...rest.split(/\s*[,;]\s*/), ...named]) {
      const ends = /\s*\((?:then )?(?:end|ends|ende|endet)\)\s*$/iu.exec(part), words = (ends ? part.slice(0, ends.index) : part).trim();
      if (!words) continue;
      const best = names.map((name) => ({ name, like: name === words ? 2 : sameStep(words, name) })).sort((a, b) => b.like - a.like)[0];
      if (!best || best.like < 0.6) continue;
      any.add(best.name);
      if (ends) over.add(best.name);
    }
  }
  return { any, over };
}
