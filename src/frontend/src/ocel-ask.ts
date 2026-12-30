// Round RG: what a language model is told of an object-centric log beside a question. Its page sent a list of events, cut off after
// 10,000 characters, or counts: asked why some orders take so long, no model could say. What Minera found stands in "In short"
// and in the report; it goes along with how the objects of each kind move from step to step, what is known of them, and every step
// of the objects a question names, with those they share steps with: an order is late because of a parcel.
import { casesNamed, caseText, columnsText, followsText, promptText, type Asked } from "./ask-log";
import { namesSaidIn, withoutNames, type NameKey } from "./names-apart";
import type { OcelChangingValue } from "./types";
import { changingValueRows, type OcelOverview } from "./ocel-overview";
import { countedLog, severalOf, type FlatLog, type OcelInShort } from "./ocel-in-short";
import { ocelReport } from "./ocel-report";
import { aboutText, sectionText } from "./report-text";
import { copyProfileSlices, type CopyProfile } from "./share-copy";
import { wholly } from "./slices";
import type { SystemMarks } from "./system-work";

export type OcelAskLog = FlatLog & { ids: string[][] };
export interface OcelQuestion { question: string; about: string; parts: readonly string[]; named: boolean; before: readonly Asked[]; marks: SystemMarks }
export interface OcelTold { question: string; text: string; key: NameKey[]; cases: number }

/** Objects a question names and those that share steps with them: told step by step up to so many, and of one kind only where there are so few. */
const MOST_NAMED = 3, MOST_BESIDE = 6, FEW_OF_A_KIND = 3, MOST_LISTED = 12;

/** What people ask of an object-centric log. `types`: those with most steps first. */
export function ocelQuestions(types: readonly string[]): string[] {
  const [first, second] = types.map(severalOf);
  return ["Where do objects wait for each other, and what would help?", "What should we change first, and what would it bring?",
    ...(second ? [`How do the ${first} and the ${second} hang together?`] : []), "Explain this process to somebody new in the team.", "Write a summary for the management, half a page."];
}

/** What is known of the log, whatever is asked: the report's text, and the values that change while an object lives. */
export function ocelKnown({ name, overview, found, changing, written }: { name: string; overview: OcelOverview; found: OcelInShort; changing?: OcelChangingValue[]; written: Date }): { about: string; parts: string[] } {
  const { about, sections } = ocelReport({ name, overview, found, picture: null, written }), rows = changingValueRows(changing);
  return { about: aboutText(about), parts: [...sections.map(sectionText), rows.length ? sectionText({ title: "Values that change while an object lives", blocks: [{ kind: "table",
    columns: [{ header: "Kind of object" }, { header: "Value" }, { header: "Objects it changes for", right: true }, { header: "Changes", right: true }, { header: "At the end" }],
    rows: rows.map((row) => [row.type, row.attribute, `${row.changed} of ${row.objects}`, String(row.changes), row.end]) }] }) : null].filter((part) => part !== null) };
}

const profiles = new WeakMap<OcelAskLog, CopyProfile>(), typeParts = new WeakMap<OcelAskLog, string[]>();
const profileOf = (log: OcelAskLog): CopyProfile => { let own = profiles.get(log); if (!own) profiles.set(log, own = wholly(copyProfileSlices(log.traces, log.names))); return own; };
const partsOf = (log: OcelAskLog): string[] => {
  let own = typeParts.get(log);
  if (!own) typeParts.set(log, own = [followsText(countedLog(log), `How the ${severalOf(log.type)} go from step to step`), columnsText(profileOf(log), `What the log says of the ${severalOf(log.type)}`, "How many of them have each value:")].filter((part) => part !== null));
  return own;
};

/** The objects a question names, each with its steps, and after them those it shares steps with. */
export function objectsNamed(question: string, logs: readonly OcelAskLog[], named: boolean): { parts: string[]; count: number } {
  const asked = logs.flatMap((log) => wholly(casesNamed(question, log.traces)).map((place) => ({ log, place }))).slice(0, MOST_NAMED), told = new Set(asked.map(({ log, place }) => log.traces[place])), parts: string[] = [], beside: string[] = [];
  const text = (log: OcelAskLog, place: number, title: string) => caseText(log.traces[place], log.names, new Set(named ? [] : profileOf(log).columns.filter(({ kind }) => kind === "contact").map(({ key }) => key)), title);
  for (const { log, place } of asked) {
    const id = log.traces[place].case_id, events = new Set(log.ids[place]), shared: string[] = [];
    for (const other of logs) {
      const all = other.traces.flatMap((trace, at) => trace !== log.traces[place] && other.ids[at].some((event) => events.has(event)) ? [at] : []);
      if (!all.length) continue;
      shared.push(`- ${other.type}: ${all.slice(0, MOST_LISTED).map((at) => other.traces[at].case_id).join(", ")}${all.length > MOST_LISTED ? ` and ${(all.length - MOST_LISTED).toLocaleString("en-US")} more` : ""}`);
      if (all.length <= FEW_OF_A_KIND) for (const at of all) if (beside.length < MOST_BESIDE && !told.has(other.traces[at])) { told.add(other.traces[at]); beside.push(text(other, at, `${other.type}: ${other.traces[at].case_id}, which shares steps with ${id}`)); }
    }
    parts.push(`${text(log, place, `${log.type}: ${id}, which the question names`)}${shared.length ? `\n\nObjects it shares steps with:\n\n${shared.join("\n")}` : ""}`);
  }
  return { parts: [...parts, ...beside], count: asked.length };
}

/** The whole text for a chat. */
export function ocelAsked(logs: readonly OcelAskLog[], { question, about, parts, named, before, marks }: OcelQuestion): OcelTold {
  const objects = objectsNamed(question, logs, named), own = logs.map(partsOf), most = Math.max(0, ...own.map(({ length }) => length));
  // First how each kind moves, then what is known of each: where there is no room for all, every kind has had its turn.
  const all = [...objects.parts, ...parts, ...Array.from({ length: most }, (_, at) => own.flatMap((one) => one.slice(at, at + 1))).flat()];
  const write = (renamed: boolean) => promptText({ question, about, parts: all, renamed, before, objects: true }), plain = write(false);
  if (named) return { question, text: plain, key: [], cases: objects.count };
  const key = wholly(namesSaidIn([plain], logs.map((log) => ({ traces: log.traces, names: log.names, profile: profileOf(log) })), marks));
  return { question, text: withoutNames(write(key.length > 0), key), key, cases: objects.count };
}
