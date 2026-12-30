// Round RF: what a language model is told of the log beside a question.
//
// "Ask a model" sent how often each step, each pair of steps and each path comes, and nothing else: no time at all. Asked why
// some returns take so long, no model could say more than what returns are. The page knows the answer (Timing, "In short" and
// the report find it), so that is what goes along: the report's text, what the columns hold, which step follows which, and every
// event of a case the question names.
import { inChunks, type Slices } from "./slices";
import type { CopyProfile } from "./share-copy";
import type { MineraExport, Trace } from "./types";

/** Characters a prompt holds at most, about 20,000 tokens: every chat takes that much, and a big log's report is a third of it. */
export const MOST_TOLD = 80_000;
const MOST_CASES = 3, MOST_EVENTS = 150, MOST_FOLLOWS = 40, MOST_VALUES = 6, MOST_COLUMNS = 40, LONG_VALUE = 60;
const count = (value: number) => value.toLocaleString("en-US");
const short = (value: string, most = LONG_VALUE) => { const own = value.replace(/\s+/g, " ").trim(); return own.length > most ? `${own.slice(0, most - 1)}…` : own; };
const cell = (value: string) => short(value).replace(/\|/g, "\\|");

/** What people ask of a process, to begin with; `slow` where the log knows how long cases take. */
export function questionsToAsk({ slow, people, filtered }: { slow: boolean; people: boolean; filtered: boolean }): string[] {
  return [
    ...(slow ? ["Where does this process lose most time, and why?"] : []),
    "What should we change first, and what would it bring?",
    ...(filtered ? ["What sets these cases apart from the others?"] : []),
    "Explain this process to somebody new in the team.",
    "Write a summary for the management, half a page.",
    ...(people ? ["Which steps hang on a single person?"] : []),
  ];
}

/** Which step comes right after which, the most common first. */
export function followsText(data: Pick<MineraExport, "activities" | "edges">, title = "Which step comes right after which"): string | null {
  const name = (id: number) => data.activities[id]?.name, own = data.edges.filter(({ source, target }) => name(source) !== undefined && name(target) !== undefined).sort((a, b) => b.count - a.count);
  if (!own.length) return null;
  const more = own.length - MOST_FOLLOWS;
  return `## ${title}\n\n${own.slice(0, MOST_FOLLOWS).map(({ source, target, count: times }) => `- ${name(source)} → ${name(target)}: ${count(times)} times`).join("\n")}${more > 0 ? `\n\n${count(more)} rarer ones are left out.` : ""}`;
}

/** What the log's columns hold: their most common values, for how many cases each. Of what names somebody or was typed freely only how much there is. */
export function columnsText({ columns, casesWith }: CopyProfile, title = "The columns of the log", intro = "Beside the case, the step, its time and who did it:"): string | null {
  const own = columns.filter(({ role, kind }) => (role === "event" || role === "of case") && kind !== "empty");
  if (!own.length) return null;
  const lines = own.slice(0, MOST_COLUMNS).map((column) => {
    const all = casesWith.get(column.id), how = `${count(column.values)}${all ? "" : " or more"} different values`;
    if (column.kind === "group" && all) {
      const common = [...all].sort(([, a], [, b]) => b - a), rest = common.length - MOST_VALUES;
      return `- ${column.name}: ${common.slice(0, MOST_VALUES).map(([value, cases]) => `“${short(value)}” ${count(cases)} ${cases === 1 ? "case" : "cases"}`).join(", ")}${rest > 0 ? ` and ${count(rest)} more` : ""}`;
    }
    return `- ${column.name}: ${column.kind === "number" ? "a number" : column.kind === "date" ? "a date" : column.kind === "people" ? "who" : how}${column.kind === "number" || column.kind === "date" ? `, such as ${short(column.example)}` : column.kind === "people" ? `, ${how}` : ""}`;
  });
  if (own.length > MOST_COLUMNS) lines.push(`- and ${count(own.length - MOST_COLUMNS)} more columns`);
  return `## ${title}\n\n${intro}\n\n${lines.join("\n")}`;
}

/** A number is a case where it is long enough or called one: "14 days" does not name case 14. */
const CALLED = /(?:\b(?:case|fall|cas|caso|vorgang|order|ticket|id|no|nr|number)\b\.?|#)\s*[“"']?$/iu;
/** The cases a question names, by their number as the log writes it, whatever stands around it. */
export function* casesNamed(question: string, traces: readonly Trace[]): Slices<number[]> {
  const parts = [...question.matchAll(/[^\s“”„‟‚‘’«»‹›"'(),;?!]+/gu)].flatMap((found) => {
    const text = found[0].replace(/[.:]+$/, "");
    if (!text || !/\d/.test(text) && !/^\p{Lu}/u.test(text)) return [];
    return /^\d{1,3}$/.test(text) && !CALLED.test(question.slice(0, found.index)) ? [] : [{ from: found.index, text }];
  });
  // Ids of several words ("Case 7", "ORD 2024 17") too.
  const names = new Set(parts.map(({ text }) => text)), tokens = [...question.matchAll(/\S+/gu)];
  for (let from = 0; from < tokens.length; from++) for (let length = 2; length <= 4 && from + length <= tokens.length; length++) {
    const last = tokens[from + length - 1], run = question.slice(tokens[from].index, last.index + last[0].length).replace(/^[“”„‚‘«»‹›"'(]+|[“”‘’«»‹›"'),;.:?!]+$/g, "");
    if (/\d/.test(run)) names.add(run);
  }
  const found: number[] = [];
  if (names.size) yield* inChunks(traces.length, (from, to) => { for (let c = from; c < to && found.length < MOST_CASES; c++) if (names.has(traces[c].case_id)) found.push(c); });
  return found;
}

/** Every event of a case, in a table: when, what, who, and what else the log says of it. `leave` holds the columns that say more than they should. */
export function caseText(trace: Trace, activityNames: readonly string[], leave: ReadonlySet<string> = new Set(), title = `Case ${trace.case_id}, which the question names`): string {
  const events = trace.events.slice(0, MOST_EVENTS), attributes = Object.entries(trace.attributes ?? {}).filter(([key, value]) => value && !leave.has(key));
  const keys = [...new Set(events.flatMap((event) => Object.entries(event.attributes ?? {}).filter(([key, value]) => value && !leave.has(key)).map(([key]) => key)))];
  const valueOf = (event: Trace["events"][number], key: string) => event.attributes?.[key] ?? "";
  // What is the same at every step is said once, above the table.
  const same = keys.filter((key) => events.every((event) => valueOf(event, key) === valueOf(events[0], key))), changing = keys.filter((key) => !same.includes(key)).slice(0, 8);
  const about = [...attributes.map(([key, value]) => `${key}: ${short(value!)}`), ...same.map((key) => `${key}: ${short(valueOf(events[0], key))}`)].slice(0, MOST_COLUMNS);
  const who = events.some(({ resource }) => resource), phase = events.some(({ lifecycle }) => lifecycle);
  const rows = events.map((event) => [event.timestamp, activityNames[event.activity] ?? "?", ...(phase ? [event.lifecycle ?? ""] : []), ...(who ? [event.resource ?? ""] : []), ...changing.map((key) => valueOf(event, key))]);
  const head = ["When", "Step", ...(phase ? ["State"] : []), ...(who ? ["Who"] : []), ...changing];
  return `## ${title}\n\n${about.length ? `${about.join("; ")}\n\n` : ""}${[head, head.map(() => "---"), ...rows].map((row) => `| ${row.map(cell).join(" | ")} |`).join("\n")}${trace.events.length > MOST_EVENTS ? `\n\n${count(trace.events.length - MOST_EVENTS)} later events are left out.` : ""}`;
}

/**
 * As many of the parts as a prompt holds. The first are the ones that matter most (the case asked for, "In short"); of those that do
 * not fit the names are said, so that nobody takes them for all there is.
 */
export function partsThatFit(parts: readonly string[], most = MOST_TOLD): { told: string[]; left: string[] } {
  const told: string[] = [], left: string[] = [];
  let room = most;
  for (const part of parts) if (part.length + 2 <= room) { told.push(part); room -= part.length + 2; } else left.push(/^#+ (.*)/.exec(part)?.[1] ?? "");
  return { told, left: left.filter(Boolean) };
}

export interface Asked { question: string; answer: string }
/** The whole text for a chat: who asks, what is known, what was said before, the question last. */
export function promptText({ question, about, parts, renamed, before = [], objects = false }: { /** The log is an object-centric one. */ objects?: boolean; question: string; about: string; parts: readonly string[]; /** Names read "Person 1". */ renamed: boolean; before?: readonly Asked[] }): string {
  const { told, left } = partsThatFit(parts);
  return [
    `You help somebody understand how work goes in their organisation. Below is what the process mining program Minera found in an ${objects ? "object-centric event log: every step has a time and one or more objects of several kinds (an order, its items, the parcel they leave in), and each object goes through steps of its own" : "event log: every case (an order, a claim, a ticket) goes through steps, and each step has a time"}.`,
    `- The figures were worked out from all the ${objects ? "objects" : "cases"} named under “The log”. Rely on them, name the ones you use, and do not make up others.\n- “Typically” is the median. A dash or an empty cell means that the log does not say.\n- Tell what the figures show apart from what you conclude. What goes together need not be the cause.\n- Where they do not answer the question, say so, and say what to look at next in the log or whom to ask.${renamed ? "\n- Names were replaced by numbers (“Person 1”, “Customer 2”), also those of teams and companies. Use these as they are." : ""}\n- Write in plain words, in the language of the question.`,
    `# The log\n\n${about}`,
    ...told,
    ...(left.length ? [`Left out here, as there was no room: ${left.map((title) => `“${title}”`).join(", ")}.`] : []),
    ...(before.length ? [`# Asked before\n\n${before.map((own) => `Question: ${own.question}\n\nAnswer: ${own.answer}`).join("\n\n")}`] : []),
    `# The question\n\n${question.trim()}`,
  ].join("\n\n");
}
