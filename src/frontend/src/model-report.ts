// Round RJ: what a drawn process of one's own says beside its steps, for the report: where the cases wait, whether they go the way
// it says at its choices, and who works in its lanes. The same findings as on Conformance, in the same words.
import type { StepFigure } from "./bpmn-picture";
import { brokenOverTimeSlices, brokenSentences } from "./broken-rules";
import type { RuleResult } from "./case-rules";
import { choiceFigures, choiceName, choiceRule, choiceTables, brokenAt, foundWords, keptWords, modelChoicesSlices, waysWords } from "./model-choices";
import { deadlineName, deadlineRule, deadlineTables, deadlineWords, modelDeadlinesSlices, setAside, tookWords, withDeadlines, type Deadline, type DeadlineClock } from "./model-deadlines";
import { handsTables, modelHandsSlices, sameWords, whoWords, wrongWords } from "./model-hands";
import { formerOf, versionLines, versionNames, versionsSlices, versionTables } from "./model-versions";
import { modelSaidRulesSlices, ruleAside, saidRuleName, saidRuleTables, saidRuleWordsOf } from "./model-said-rules";
import { modelTimesSlices, timeTable, timeWords } from "./model-times";
import type { LogCases } from "./over-time";
import type { Held } from "./model-verdict";
import type { OwnModel } from "./own-model";
import type { ReportBlock, ReportText } from "./report";
import type { SheetTable } from "./sheet-export";
import type { Slices } from "./slices";
import type { Measure } from "./timing-overview";
import type { Trace } from "./types";

/** How the log's times and people are to be read. */
export interface ReadLog { measure: Measure; duration: (seconds: number) => string; person: (name: string) => boolean; /** Round RP: the cases already under way when the log starts. */ begun?: Uint8Array; /** Round RK: how the times a drawing gives are counted. */ counted?: DeadlineClock; /** These are days of the calendar, also where only working hours count. */ calendar?: (seconds: number) => string; }
export interface ModelFindings { /** The drawing's figures with what the findings say on them. */ figures: (steps: ReadonlyMap<string, StepFigure>) => ReadonlyMap<string, StepFigure>; lines: ReadonlyMap<string, string>; /** Round RT: the same findings, for how many cases keep to all of it. */ held: Held; blocks: ReportBlock[]; tables: SheetTable[]; }

const MOST_CHOICES = 8, MOST_LINES = 5, MOST_CHANGES = 12;
export function* modelFindingsSlices(own: OwnModel, cases: Pick<LogCases, "table" | "running" | "end">, traces: readonly Trace[], { measure, duration, person, counted, begun, calendar = duration }: ReadLog): Slices<ModelFindings> {
  const { table, running } = cases, held = counted ? (yield* modelDeadlinesSlices(own, cases, counted)).filter((one) => !setAside(own, one)) : [], said = (deadline: Deadline) => tookWords(deadline, counted!, calendar);
  const taken = yield* modelChoicesSlices(own, table, running), times = yield* modelTimesSlices(own, table, measure), hands = yield* modelHandsSlices(own, table, person);
  // Round RL: since when each is kept to better or worse, and what the version of the drawing before this one had otherwise.
  const since = function* (rule: RuleResult): Slices<ReportText[]> { const over = counted && rule.broken.length ? yield* brokenOverTimeSlices(rule, table, counted.clock) : null, [line] = over ? brokenSentences(rule, null, over) : []; return line ? [" ", ...line] : []; };
  const former = counted ? formerOf(own, table.names) : null, versions = former && (yield* versionsSlices(own, former, cases, counted!.clock, counted!, begun));
  const blocks: ReportBlock[] = [], waits = timeWords(own, times, duration), { nodes, lines } = choiceFigures(taken);
  if (waits) blocks.push({ kind: "text", text: [waits] });
  if (versions) {
    const called = versionNames(versions), { changes } = versions;
    blocks.push({ kind: "subheading", text: `${called.own} beside ${called.former}` }, ...versionLines(versions).map((text) => ({ kind: "text" as const, text })));
    if (changes.length) blocks.push({ kind: "table", columns: [{ header: "What changed" }, { header: `In ${called.own}` }, { header: `In ${called.former}` }], rows: changes.slice(0, MOST_CHANGES).map(({ what, own: now, former: then }) => [what, now, then]) });
    if (changes.length > MOST_CHANGES) blocks.push({ kind: "text", small: true, text: [`${changes.length - MOST_CHANGES} more ${changes.length === MOST_CHANGES + 1 ? "change is" : "changes are"} in the Excel file.`] });
  }
  if (held.length) {
    const items: ReportText[][] = [];
    for (const one of [...held].sort((a, b) => b.broken.length - a.broken.length).slice(0, MOST_CHOICES)) { const { broken, line } = deadlineWords(one, said(one.deadline)); items.push([`${deadlineName(one.deadline)}: `, ...broken.map((words) => ({ b: `${words} ` })), line, ...yield* since(deadlineRule(one, cases))]); }
    blocks.push({ kind: "subheading", text: "The times the model gives" }, { kind: "list", items });
  }
  const ruled = yield* modelSaidRulesSlices(own, cases, begun), asked = ruled.filter((one) => !ruleAside(own, one)).sort((a, b) => b.result.kept.missed - a.result.kept.missed);
  if (asked.length) {
    const items: ReportText[][] = [];
    for (const one of asked.slice(0, MOST_CHOICES)) { const { broken, line } = saidRuleWordsOf(one); items.push([`${saidRuleName(one)}: `, ...(broken ? [{ b: `${broken} ` }] : []), line, ...yield* since(one.result)]); }
    blocks.push({ kind: "subheading", text: "The rules the model gives" }, { kind: "list", items });
    if (asked.length > MOST_CHOICES) blocks.push({ kind: "text", small: true, text: [`${asked.length - MOST_CHOICES} more ${asked.length === MOST_CHOICES + 1 ? "rule is" : "rules are"} in the Excel file.`] });
  }
  if (taken.some(({ choice }) => !choice.clock)) {
    const wrong = (one: (typeof taken)[number]) => brokenAt(one).length, sorted = taken.filter(({ choice }) => !choice.clock).sort((a, b) => wrong(b) - wrong(a));
    const items: ReportText[][] = [];
    for (const one of sorted.slice(0, MOST_CHOICES)) {
      const { broken, line } = keptWords(one);
      items.push([`${choiceName(one.choice)}: `, ...broken.map(({ words }) => ({ b: `${words} ` })), ...(line ? [`${line} `] : []), waysWords(one), ...(one.found ? [` ${foundWords(one)}`] : []), ...yield* since(choiceRule(one))]);
    }
    blocks.push({ kind: "subheading", text: "The model's choices" }, { kind: "list", items });
    if (sorted.length > MOST_CHOICES) blocks.push({ kind: "text", small: true, text: [`The model has ${sorted.length - MOST_CHOICES} more ${sorted.length === MOST_CHOICES + 1 ? "choice" : "choices"}.`] });
  }
  if (hands?.lanes.some(({ who }) => who.length)) {
    const found = [...hands.wrong.map(wrongWords), ...hands.same.map(sameWords)];
    blocks.push({ kind: "subheading", text: "Who works in the model's lanes" });
    if (found.length) blocks.push({ kind: "list", items: found.slice(0, MOST_LINES).map((words) => [`${words}.`]) });
    blocks.push({ kind: "table", columns: [{ header: "Lane" }, { header: "Its steps in the log" }, { header: "Who does them" }], rows: hands.lanes.map((lane) => [lane.lane, lane.steps.join(", "), lane.who.length ? whoWords(lane) : "nobody named"]) });
  }
  return { held: { choices: taken, times: held, rules: ruled }, figures: (steps) => withDeadlines(new Map([...steps, ...nodes]), held, own, said), lines, blocks, tables: [...(versions ? versionTables(versions, traces) : []), ...timeTable(own, times), ...deadlineTables(held, traces, table.names), ...(counted ? saidRuleTables(asked, traces, table, counted.clock, calendar) : []), ...choiceTables(taken, traces), ...(hands ? handsTables(hands, traces) : [])] };
}
