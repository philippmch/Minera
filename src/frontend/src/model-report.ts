// Round RJ: what a drawn process of one's own says beside its steps, for the report: where the cases wait, whether they go the way
// it says at its choices, and who works in its lanes. The same findings as on Conformance, in the same words.
import type { StepFigure } from "./bpmn-picture";
import { choiceFigures, choiceName, choiceTables, brokenAt, keptWords, modelChoicesSlices, waysWords } from "./model-choices";
import { handsTables, modelHandsSlices, sameWords, whoWords, wrongWords } from "./model-hands";
import { modelTimesSlices, timeTable, timeWords } from "./model-times";
import type { LogCases } from "./over-time";
import type { OwnModel } from "./own-model";
import type { ReportBlock, ReportText } from "./report";
import type { SheetTable } from "./sheet-export";
import type { Slices } from "./slices";
import type { Measure } from "./timing-overview";
import type { Trace } from "./types";

/** How the log's times and people are to be read. */
export interface ReadLog { measure: Measure; duration: (seconds: number) => string; person: (name: string) => boolean; }
export interface ModelFindings { nodes: ReadonlyMap<string, StepFigure>; lines: ReadonlyMap<string, string>; blocks: ReportBlock[]; tables: SheetTable[]; }

const MOST_CHOICES = 8, MOST_LINES = 5;
export function* modelFindingsSlices(own: OwnModel, { table, running }: Pick<LogCases, "table" | "running">, traces: readonly Trace[], { measure, duration, person }: ReadLog): Slices<ModelFindings> {
  const taken = yield* modelChoicesSlices(own, table, running), times = yield* modelTimesSlices(own, table, measure), hands = yield* modelHandsSlices(own, table, person);
  const blocks: ReportBlock[] = [], waits = timeWords(own, times, duration), { nodes, lines } = choiceFigures(taken);
  if (waits) blocks.push({ kind: "text", text: [waits] });
  if (taken.length) {
    const wrong = (one: (typeof taken)[number]) => brokenAt(one).length, sorted = [...taken].sort((a, b) => wrong(b) - wrong(a));
    blocks.push({ kind: "subheading", text: "The model's choices" }, { kind: "list", items: sorted.slice(0, MOST_CHOICES).map((one): ReportText[] => {
      const { broken, line } = keptWords(one);
      return [`${choiceName(one.choice)}: `, ...broken.map(({ words }) => ({ b: `${words} ` })), ...(line ? [`${line} `] : []), waysWords(one)];
    }) });
    if (sorted.length > MOST_CHOICES) blocks.push({ kind: "text", small: true, text: [`The model has ${sorted.length - MOST_CHOICES} more ${sorted.length === MOST_CHOICES + 1 ? "choice" : "choices"}.`] });
  }
  if (hands?.lanes.some(({ who }) => who.length)) {
    const found = [...hands.wrong.map(wrongWords), ...hands.same.map(sameWords)];
    blocks.push({ kind: "subheading", text: "Who works in the model's lanes" });
    if (found.length) blocks.push({ kind: "list", items: found.slice(0, MOST_LINES).map((words) => [`${words}.`]) });
    blocks.push({ kind: "table", columns: [{ header: "Lane" }, { header: "Its steps in the log" }, { header: "Who does them" }], rows: hands.lanes.map((lane) => [lane.lane, lane.steps.join(", "), lane.who.length ? whoWords(lane) : "nobody named"]) });
  }
  return { nodes, lines, blocks, tables: [...timeTable(own, times), ...choiceTables(taken, traces), ...(hands ? handsTables(hands, traces) : [])] };
}
