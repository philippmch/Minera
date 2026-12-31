// Round QK: which cases do not go the usual way, as a section of the report.
//
// Conformance says which cases leave the main paths, what they do instead and since when; whoever wrote a report had to go there and
// copy it. The section holds the same check, with the way most cases go drawn above it. Where a model of one's own was checked on
// Conformance it is that one. The check asks the server for the best match of every path (1 to 4 s), so it is made once it is wanted.
import type { ImportedModelCheck } from "./api";
import { brokenMostOften, brokenOverTimeSlices, brokenSentences, namingStep, smallShare } from "./broken-rules";
import { changePicture, drawnPicture, flowPicture, type ReportPicture } from "./report-pictures";
import { keepCheck, keptCheck, MAIN_PATHS } from "./kept-checks";
import type { LogClock } from "./log-clock";
import { HELD_WORDS, heldPartWords, modelVerdict, verdictTables, verdictWords } from "./model-verdict";
import { asRule, checkedCaseSlices, checkTables, KIND_WORDS, modelCheck, settledCheck, stepsWords, type DifferenceKind, type ModelCheck } from "./model-check";
import { begunCaseSlices } from "./open-cases";
import { modelFindingsSlices, type ReadLog } from "./model-report";
import { modelPaths } from "./model-paths";
import { fineByKind, fineIn, fineOf, fineWords } from "./model-fine";
import { alignedForSome, someWords } from "./fine-for-some";
import { fineForIn, matchWords, modelDrawing, stepCases, stepFigures, type OwnModel } from "./own-model";
import { logCasesSlices } from "./over-time";
import { REPORT_SECTIONS, type ReportBlock, type ReportSection, type ReportText } from "./report";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import type { Slices } from "./slices";
import type { AlignmentOptions, Alignments, MineraExport, ProcessTreeNode, Trace } from "./types";

/** What Conformance asks the server with. */
export interface CheckRequests {
  onCheckModel: (file: File) => Promise<ImportedModelCheck>;
  onRequestAlignment: (minerId: string, options?: AlignmentOptions, signal?: AbortSignal) => Promise<Alignments>;
}

/** A check of the log: against its main paths (`tree`: what they allow), or a model loaded on Conformance (`model`: its name). */
export interface UsualWay { check: ModelCheck; model: string | null; tree: ProcessTreeNode | null; /** The paths the model is of, and how many cases take them. */ paths: number; share: string;
  /** Round RI: a drawing of one's own, and what its figures are counted from. */
  drawn?: { own: OwnModel; alignments: Alignments; activities: MineraExport["activities"] } | null; }

const TITLE = REPORT_SECTIONS.find(({ id }) => id === "usual")!.title;
/** The model that was loaded on Conformance and is not the log's main paths. */
const ownModel = (data: MineraExport): string | null => { const kept = keptCheck(data); return kept?.imported && kept.importedName !== MAIN_PATHS ? kept.importedName ? `the ${kept.importedName.toLowerCase()}` : `“${kept.importedFile ?? "the loaded model"}”` : null; };
const mainPaths = (data: MineraExport) => modelPaths(data).find(({ label }) => label === MAIN_PATHS) ?? null;

/** What the section is called where these cases can be checked; null where there is nothing to hold them against. */
export const usualWayTitle = (data: MineraExport): string | null => ownModel(data) ? "Cases against the model" : mainPaths(data) ? TITLE : null;
/** Whether a check was made on Conformance: its report has the section without being asked. */
export const usualWayChecked = (data: MineraExport): boolean => { const kept = keptCheck(data); return !!kept?.imported && kept.step === "result"; };

/** Makes the check, or takes the one Conformance made. */
export async function checkUsualWay(data: MineraExport, { onCheckModel, onRequestAlignment }: CheckRequests, signal: AbortSignal): Promise<UsualWay> {
  const model = ownModel(data), paths = model ? null : mainPaths(data), names = data.activities.map(({ name }) => name);
  if (!model && !paths) throw new Error("No way through the process is common enough to hold the cases against.");
  const main = paths && await (await import("./common-paths")).pathsModel(names, paths, signal);
  let imported = keptCheck(data)?.imported ?? null;
  if (main && !imported) {
    signal.throwIfAborted();
    imported = await onCheckModel(main.file);
    // The server holds one loaded model: Conformance has this one now, and goes on with whatever else it was checking.
    const kept = keptCheck(data), goesOn = kept?.step === "result" && kept.minerId !== "imported";
    keepCheck(data, { step: "result", minerId: goesOn ? kept.minerId : "imported", methodId: goesOn ? kept.methodId : "alignments", imported, importedName: MAIN_PATHS, importedFile: main.file.name, importedGeneration: (kept?.importedGeneration ?? 0) + 1 });
  }
  signal.throwIfAborted();
  const alignments = await onRequestAlignment("imported", {}, signal);
  if (!alignments.computed) throw new Error("The search for what the cases do otherwise did not end. Conformance can search for longer.");
  const taken = paths?.variants.reduce((sum, { count }) => sum + count, 0) ?? 0;
  const activities = imported?.activities ?? data.activities, own = model ? keptCheck(data)?.own ?? null : null;
  return { check: own ? checkOwn(own, alignments, activities) : modelCheck(alignments, activities), drawn: own && { own, alignments, activities }, model, tree: main?.tree ?? null, paths: paths?.variants.length ?? 0, share: shareText(taken, data.trace_count) };
}

const checkOwn = (own: OwnModel, alignments: Alignments, activities: MineraExport["activities"]): ModelCheck => modelCheck(alignments, activities, own.uncounted, [...own.match.values()].flat(), own.over, fineIn(own));

const USUAL_WORDS: Record<DifferenceKind, string> = { new: "They do a step that is not on the usual way", more: "They do a step more often than usual", missing: "They leave out a step", order: "They do a step at another place", begin: "They begin in the middle, as if begun before the log", stop: "They stop before the end" };
const count = (value: number) => value.toLocaleString("en-US");

export interface UsualWaySection { section: ReportSection; tables: SheetTable[]; }
/** The check with the log's cases, written down. `diagram`: the main paths drawn, and what its figures count. */
export function* usualWaySlices({ check: first, model, paths, share, drawn }: UsualWay, { traces, names, logEnd, span, clock, diagram, read }: { /** When the log as it was opened begins and ends. */ span?: readonly [number, number] | null; traces: readonly Trace[]; names: readonly string[]; logEnd: number | null; clock: LogClock; diagram: { picture: ReportPicture; through: number | null } | null; /** Round RJ: how its times and people are read, for a drawing of one's own. */ read?: ReadLog }): Slices<UsualWaySection> {
  // Round RR: what is fine for some cases only is known with the cases.
  const some = drawn ? fineForIn(drawn.own) : [], alignments = drawn && some.length ? yield* alignedForSome(drawn.alignments, drawn.activities, some, traces, (yield* logCasesSlices(traces, names, logEnd)).table) : drawn?.alignments, whole = drawn && alignments !== drawn.alignments ? checkOwn(drawn.own, alignments!, drawn.activities) : first;
  const all = yield* checkedCaseSlices(whole, traces, names), cases = all.whole ? yield* logCasesSlices(traces, names, logEnd) : null;
  const settled = cases ? settledCheck(whole, all, cases.running) : null, check = settled?.check ?? whole, blocks: ReportBlock[] = [];
  const findings = drawn && cases && read ? yield* modelFindingsSlices(drawn.own, cases, traces, drawn.own.rules ? { ...read, begun: yield* begunCaseSlices(traces, names, span) } : read) : null;
  // Round RT: a model that says more than its steps is kept to by the cases that do all of it.
  const verdict = findings && settled && cases && drawn ? modelVerdict(drawn.own, findings.held, settled, cases) : null, others = check.cases - (verdict ?? check).through - (verdict ?? check).waiting;
  const way = model ? "do what the model says" : "go the usual way";
  blocks.push({ kind: "text", text: model ? [`Every case was held against ${model}, the model loaded on Conformance.`] : [paths === 1 ? `${share} of the cases take the same path. It is the usual way${diagram ? ":" : "."}` : `${share} of the cases take one of the ${count(paths)} most common paths. What these allow is the usual way${diagram ? ":" : "."}`] });
  if (diagram) {
    blocks.push({ kind: "picture", ...diagram.picture });
    if (diagram.through !== null && diagram.through < check.cases) blocks.push({ kind: "text", small: true, text: [`The diagram counts the ${count(diagram.through)} cases that go this way from start to end.`] });
  }
  if (!check.cases) return { section: { id: "usual", title: model ? "Cases against the model" : TITLE, blocks: [...blocks, { kind: "text", text: ["No case could be checked in the time there was."] }] }, tables: [] };
  const all_ = verdict && verdictWords(verdict);
  const line: ReportText[] = all_ ? [{ b: `${all_.head}.` }, ` ${all_.line}`] : check.through === check.cases ? [{ b: `All ${count(check.cases)} cases ${way}.` }]
    : [{ b: `${check.through ? shareText(check.through, check.cases) : "None"} of the cases ${way}` }, `, ${count(check.through)} of ${count(check.cases)}.${check.waiting ? ` ${count(check.waiting)} more ${check.waiting === 1 ? "is probably still running and has" : "are probably still running and have"} kept to it so far.` : ""}${others ? ` The other ${count(others)} ${others === 1 ? "does" : "do"} something else at one step or more:` : ""}`];
  blocks.push({ kind: "text", text: line });
  if (others) blocks.push({ kind: "list", items: [...check.kinds.map((own) => [{ b: (model ? KIND_WORDS : USUAL_WORDS)[own.kind] }, `: ${count(own.cases)} ${own.cases === 1 ? "case" : "cases"}, ${shareText(own.cases, check.cases)} of all, ${stepsWords(own)}.`]), ...(verdict?.parts ?? []).map((own) => [{ b: HELD_WORDS[own.kind] }, `: ${count(own.cases.length)} ${own.cases.length === 1 ? "case" : "cases"}, ${shareText(own.cases.length, check.cases)} of all, ${heldPartWords(own)}.`])] });
  if (drawn) {
    const drawing = modelDrawing(drawn.own), { head, lines } = matchWords(drawn.own, names);
    if (drawing) {
      blocks.push({ kind: "picture", ...drawnPicture(drawing, ((steps) => findings?.figures(steps) ?? steps)(stepFigures(drawn.own, stepCases(drawn.own, alignments!, drawn.activities, check), check.cases, names)), findings?.lines) });
      blocks.push({ kind: "text", small: true, text: [`Below each step stands how many cases do it, above it how many leave it out (−) or stop after it.${findings?.lines.size ? " At a choice stands how many of the cases go each way." : ""}`] });
    }
    const aside = [...drawn.own.uncounted], fine = [...fineIn(drawn.own) ?? []].flatMap((key) => fineOf(key) ?? []);
    if (fine.length || some.length) blocks.push({ kind: "text", small: true, text: [`Taken as fine, and not counted as a difference: ${[...fineByKind(fine).map((own) => fineWords(own, true)), ...someWords(some)].map((words, at) => at ? words.replace(/^The/, "the").replace(/^Not/, "not") : words).join("; ")}.`] });
    blocks.push({ kind: "text", small: true, text: [`${head}. ${lines.join(" ")}${aside.length ? ` ${aside.map((name) => `“${name}”`).join(", ")} ${aside.length === 1 ? "is" : "are"} only in the log and not counted as a difference.` : ""}`.trim()] });
  }
  if (settled && cases && others) {
    const rule = verdict?.result ?? asRule(settled.found), often = brokenMostOften(rule, traces, cases.table, namingStep(cases.table.names));
    yield;
    const over = yield* brokenOverTimeSlices(rule, cases.table, clock);
    for (const text of brokenSentences(rule, often, over)) blocks.push({ kind: "text", text });
    if (over && over.since !== null) blocks.push({ kind: "picture", ...changePicture(over.periods.map(({ name, cases: own, broken }) => ({ name, value: broken / own, words: broken ? smallShare(broken, own) : "0%", counted: true })), over.since, "Share of the cases that do something else, by when they started", "share") });
  }
  if (findings) blocks.push(...findings.blocks);
  if (check.unknown) blocks.push({ kind: "text", small: true, text: [`${count(check.unknown)} more ${check.unknown === 1 ? "case" : "cases"} could not be checked in the time there was.`] });
  return { section: { id: "usual", title: model ? "Cases against the model" : TITLE, blocks }, tables: [...checkTables(check, settled?.found ?? null, traces, drawn ? fineIn(drawn.own) : undefined, some, verdict && verdictTables(verdict)), ...findings?.tables ?? []] };
}

/** The diagram of a check against the main paths; none where it would not fit a page. */
export function usualWayDiagram(layout: Parameters<typeof flowPicture>[0]): ReportPicture | null {
  return layout.steps.length > MOST_STEPS ? null : flowPicture(layout);
}
const MOST_STEPS = 30;

/** The report's sections with this one where it belongs. */
export function withSection(sections: readonly ReportSection[], own: ReportSection | null): ReportSection[] {
  if (!own) return [...sections];
  const place = (id: string) => REPORT_SECTIONS.findIndex((section) => section.id === id), before = sections.findIndex(({ id }) => place(id) > place(own.id));
  return before < 0 ? [...sections, own] : [...sections.slice(0, before), own, ...sections.slice(before)];
}
