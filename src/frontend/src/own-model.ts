// Round RI: a model of the company's own, held against the log by the names the log has for its steps.
//
// A drawing from Camunda, Signavio or Visio went to the server as it was: "Bonität prüfen" there and "Bonität geprüft" in the log
// were two steps, and what the drawing shows as an event was no step at all. The answer was that no case does what the model
// says, 100% of them something it does not have. Which step is which is found here first (model-steps.ts), can be changed, and is
// remembered for the log's next export; the model is then written with the log's names (bpmn-for-log.ts) and checked.
import { anyTimeSteps } from "./any-time";
import { rulesInNotes, type SaidRule } from "./said-rules";
import { modelFlow, notesOf } from "./model-flow";
import { bpmnForLog, pnmlForLog } from "./bpmn-for-log";
import { isStep, mayLack, processName, readBpmn, type BpmnFile } from "./bpmn-file";
import { drawingAsBpmn } from "./drawing-file";
import { bpmnDrawing, type BpmnDrawing, type StepFigure } from "./bpmn-picture";
import { markupText } from "./markup-sheets";
import { untilOver, type ModelCheck } from "./model-check";
import { fineForKey, readFineFor, type FineFor } from "./fine-for-some";
import { alsoFine, withoutFine } from "./model-fine";
import { exchangePetriModel, requestModelExchange, defaultModelExchange } from "./model-exchange";
import { drawnSteps, guessedSteps, matchedSteps, onlyInLog, type ModelStep, type StepMatch } from "./model-steps";
import { carriedIn, withCarried } from "./model-carried";
import { shareText } from "./share-words";
import { readStored, writeStored } from "./storage";
import type { AlignmentMove, Alignments, MineraExport } from "./types";

export interface OwnModel {
  /** As the user's file is called. */
  name: string;
  /** The file's text, to be opened again for the next export. */
  text: string;
  /** Read from a BPMN file; null for a net or a tree, of which there is no drawing. */
  bpmn: BpmnFile | null;
  /** The process of `bpmn` that is checked: a drawing can hold several, a pool each. */
  process: string;
  /** Of any other file: the net the server read from it. */
  pnml: string | null;
  steps: readonly ModelStep[];
  match: StepMatch;
  /** Steps found under a rather different name, and not looked at yet. */
  unsure: ReadonlySet<string>;
  /** Steps whose name in the log was chosen by hand. */
  chosen: ReadonlySet<string>;
  /** Steps only the log has that do not count against a case. */
  uncounted: ReadonlySet<string>;
  /** Round RJ: which column decides a choice of the drawing, by the choice's id, where that was chosen by hand; "" for none. */
  columns?: ReadonlyMap<string, string>;
  /** Round RO: the log's steps a remark lets come at any time, and those of them that may end a case wherever it stands. */
  any?: ReadonlySet<string>;
  over?: ReadonlySet<string>;
  /** Round RP: the rules its remarks say, "Whoever registers an invoice may not approve it", by the names of the log. */
  rules?: readonly SaidRule[];
  /** Round RQ: what the model is not meant that strictly about (model-fine.ts), as fineKey writes it. */
  fine?: ReadonlySet<string>;
  /** Round RR: and what only some cases may do (fine-for-some.ts). */
  fineFor?: readonly FineFor[];
  /** Its file brought all this along (model-carried.ts): nothing is guessed besides. */
  carried?: true;
  /** Round RS: what its remarks allow some cases (allowed-order.ts) was looked at: what is no longer fine after that was taken back by hand. */
  settled?: true;
}
/** What is remembered of a model besides its file. */
export interface RememberedModel { name: string; text: string; process: string; steps: string[]; chosen: [string, string[]][]; uncounted: string[]; columns?: [string, string][]; fine?: string[]; fineFor?: readonly FineFor[]; settled?: true; }

export interface DrawnProcess { id: string; name: string; steps: number; }
/** The processes of a drawing that have steps. */
export const drawnProcesses = (file: BpmnFile): DrawnProcess[] => file.processes.map(({ id }) => ({ id, name: processName(file, id), steps: drawnSteps(file, id).filter(({ clock }) => !clock).length })).filter(({ steps }) => steps > 0);

type Names = readonly string[];
const fineBefore = ({ fine, fineFor }: Partial<RememberedModel>): Pick<OwnModel, "fine" | "fineFor"> => { const some = readFineFor(fineFor); return { ...(fine?.length ? { fine: new Set(fine) } : {}), ...(some.length ? { fineFor: some } : {}) }; };
function matched(steps: readonly ModelStep[], names: Names, chosen: readonly (readonly [string, readonly string[]])[] = []): Pick<OwnModel, "steps" | "match" | "unsure" | "chosen"> {
  const has = new Set(names), own = new Set(steps.map(({ name }) => name)), said = new Map(chosen.flatMap(([step, to]) => { const left = to.filter((name) => has.has(name) || name === step); return own.has(step) && (left.length || !to.length) ? [[step, left] as const] : []; }));
  // What was chosen by hand stands; the others are found among the names that are left.
  const taken = new Set([...said.values()].flat()), found = guessedSteps(steps.filter(({ name }) => !said.has(name)), names.filter((name) => !taken.has(name)));
  return { steps, match: new Map(steps.map(({ name }) => [name, said.get(name) ?? found.match.get(name) ?? []])), unsure: found.unsure, chosen: new Set(said.keys()) };
}
const uncountedIn = (names: Names, kept: Iterable<string>) => { const has = new Set(names); return new Set([...kept].filter((name) => has.has(name))); };

/** Round RP: the rules in a drawing's remarks. One tied to a step speaks of that one: "by a different person than the check". */
function saidRulesOf(bpmn: BpmnFile, process: string, match: StepMatch, names: Names): SaidRule[] {
  if (!bpmn.notes.length) return [];
  const { before, comes } = modelFlow(bpmn, process, match, names), tied = notesOf(bpmn, process), has = new Set(names), at = new Map<string, { last: readonly string[]; earlier: readonly string[] }>();
  for (const node of bpmn.nodes) for (const text of tied.get(node.id) ?? []) if (node.process === process && before(node.id)) { const last = (match.get(node.name) ?? []).filter((name) => has.has(name)); if (last.length) at.set(text, { last, earlier: [...comes(node.id).steps].filter((name) => !last.includes(name)).slice(0, 3) }); }
  return rulesInNotes(bpmn.notes.map(({ text }) => ({ text, ...(at.has(text) ? { at: at.get(text)! } : {}) })), names);
}

/** The model of a drawing, its steps found in the log; null where the file is none or shows no steps. */
export function drawnModel(name: string, text: string, names: Names, before: Partial<RememberedModel> = {}): OwnModel | null {
  const bpmn = readBpmn(text), all = bpmn ? drawnProcesses(bpmn) : [];
  if (!bpmn || !all.length) return null;
  // Round RO: "At any time: Reassigned" says of a step that it has no place in the order: it is none of those drawn, and counts nowhere.
  const { any, over } = anyTimeSteps(bpmn.notes.map(({ text: said }) => said), names);
  const read = (process: string) => { const steps = drawnSteps(bpmn, process), own = new Set(steps.map(({ name: step }) => step)); return matched(steps, any.size ? names.filter((step) => !any.has(step) || own.has(step)) : names, before.chosen); };
  // Of several pools the one the log is of: with the most of its steps in it.
  const pool = all.some(({ id }) => id === before.process) ? before.process! : all.map(({ id, steps }) => ({ id, steps, found: all.length > 1 ? matchedSteps(read(id).match) : 0 })).sort((a, b) => b.found - a.found || b.steps - a.steps)[0].id;
  const found = read(pool), rules = saidRulesOf(bpmn, pool, found.match, names);
  return { name, text, bpmn, process: pool, pnml: null, ...found, ...(rules.length ? { rules } : {}), uncounted: uncountedIn(names, [...before.uncounted ?? [], ...before.uncounted && before.text === text ? [] : any]), ...(any.size ? { any, over } : {}), ...(before.columns?.length ? { columns: new Map(before.columns) } : {}), ...fineBefore(before), ...(before.text === text || before.settled ? { settled: true as const } : {}) };
}

/** Opens a model file, or throws a DrawingError in words; null where it is checked as it is: a net whose steps are all named as in the log, or a file only the server can say what is wrong with. */
export async function openOwnModel(file: File, names: Names, before: Partial<RememberedModel> = {}): Promise<OwnModel | null> {
  // Round RM: a page of draw.io, Visio or a presentation is a process too, written down as one first.
  const { text, carried } = carriedIn(await drawingAsBpmn(file) ?? markupText(new Uint8Array(await file.arrayBuffer())));
  // Round RR: what a file brings goes before what was said here of one of its name.
  if (/<(?:[\w.-]+:)?definitions\b/.test(text.slice(0, 8192))) { const own = drawnModel(file.name, text, names, carried ?? before); return own && carried ? { ...own, carried: true, settled: true } : own; }
  const format = /<pnml\b/.test(text.slice(0, 8192)) ? "pnml" as const : /<ptml\b/.test(text.slice(0, 8192)) ? "ptml" as const : null;
  if (!format) return null;
  try {
    const { result } = await requestModelExchange(file, { ...defaultModelExchange(), format }), net = exchangePetriModel(result), has = new Set(names);
    if (!net || !result.pnml || !net.activities.length || net.activities.every(({ name }) => has.has(name))) return null;
    return { name: file.name, text, bpmn: null, process: "", pnml: result.pnml, ...matched(net.activities.map(({ name }) => ({ name, event: false })), names, before.chosen), uncounted: uncountedIn(names, before.uncounted ?? []), ...fineBefore(before) };
  } catch { return null; }
}

/** Steps that stand in nearly every case. */
export const inNearlyEvery = ({ activities, trace_count }: Pick<MineraExport, "activities" | "trace_count">): Set<string> => new Set(activities.filter(({ count: times, rework_cases = 0 }) => rework_cases < 0.05 * trace_count && times - rework_cases >= 0.95 * trace_count).map(({ name }) => name));
/** A model not seen before: a step nearly every case does and the model does not show is one it does not draw, and no difference of any case. */
export const withUndrawn = (own: OwnModel, data: Pick<MineraExport, "activities" | "trace_count">): OwnModel => { const every = inNearlyEvery(data); return withUncounted(own, [...own.uncounted, ...onlyInLog(own.match, data.activities.map(({ name }) => name)).filter((name) => every.has(name))]); };

/** Another of the drawing's pools. */
export const withProcess = (own: OwnModel, process: string, names: Names): OwnModel => own.bpmn && process !== own.process ? { ...own, process, ...matched(drawnSteps(own.bpmn, process), names) } : own;

/** One step is another in the log than was found: `to` its names there, none where the log does not have it. */
export function withStep(own: OwnModel, step: string, to: readonly string[]): OwnModel {
  const match = new Map(own.match), chosen = new Set(own.chosen).add(step), unsure = new Set(own.unsure);
  // A step of the log stands for one of the model: whoever says it is this one says it is not the other.
  for (const [other, names] of match) if (other !== step && names.some((name) => to.includes(name) && name !== other)) { match.set(other, names.filter((name) => !to.includes(name) || name === other)); chosen.add(other); unsure.delete(other); }
  match.set(step, [...new Set(to)]);
  unsure.delete(step);
  return { ...own, match, chosen, unsure };
}
/** Round RQ: something is fine, or is a difference after all. */
export function withFine(own: OwnModel, keys: Iterable<string>, on: boolean): OwnModel {
  const fine = new Set(own.fine), uncounted = new Set(own.uncounted);
  // A step only the log has is one that does not count.
  for (const key of keys) { const set = key.startsWith("new:") ? uncounted : fine, held = key.startsWith("new:") ? key.slice(4) : key; if (on) set.add(held); else set.delete(held); }
  return { ...own, fine, uncounted };
}
/** Round RR: something is fine for some cases, or is a difference after all. */
export function withFineFor(own: OwnModel, some: readonly FineFor[], on: boolean): OwnModel {
  const keys = new Set(some.map(fineForKey)), left = (own.fineFor ?? []).filter((one) => !keys.has(fineForKey(one)));
  return { ...own, fineFor: on ? [...left, ...some] : left };
}
/** What is fine for some, of the steps the model or the log still has. */
export function fineForIn({ fineFor, match }: Pick<OwnModel, "fineFor" | "match">): readonly FineFor[] { if (!fineFor?.length) return NONE; const has = new Set([...match.values()].flat()), own = fineFor.filter(({ kind, step }) => kind === "new" ? !has.has(step) : has.has(step)); return own.length === fineFor.length ? fineFor : own; }
const NONE: readonly FineFor[] = [];
export const withUncounted = (own: OwnModel, uncounted: Iterable<string>): OwnModel => ({ ...own, uncounted: new Set(uncounted) });
/** Round RJ: another column decides a choice, or none. */
export const withColumn = (own: OwnModel, choice: string, column: string): OwnModel => ({ ...own, columns: new Map(own.columns).set(choice, column) });
/** Round RK: a time of the drawing is not meant as it is read, or is after all. */
export function withDeadline(own: OwnModel, id: string, aside: boolean): OwnModel { const columns = new Map(own.columns); if (aside) columns.set(id, ""); else columns.delete(id); return { ...own, columns }; }
export const sameMatch = (a: StepMatch, b: StepMatch): boolean => a.size === b.size && [...a].every(([step, to]) => { const other = b.get(step); return !!other && other.length === to.length && to.every((name, at) => name === other[at]); });

/** The model as it is sent to be checked, and what of it cannot be. */
export function modelToCheck(own: OwnModel): { file: File; left: string[] } {
  const base = own.name.replace(/\.[^.]*$/, "") || "model";
  if (own.bpmn) { const { xml, left } = bpmnForLog(own.bpmn, own.process, own.match); return { file: new File([xml], `${base}.bpmn`, { type: "application/xml" }), left }; }
  return { file: new File([pnmlForLog(own.pnml!, own.match)], `${base}.pnml`, { type: "application/xml" }), left: [] };
}

const inLog = ({ match }: Pick<OwnModel, "match">, names: Names) => { const has = new Set(names); return [...match].filter(([, to]) => to.some((name) => has.has(name))); };
/** Round RL: the log's steps a model draws. */
export const matchedStepsOf = (own: Pick<OwnModel, "match">, names: Names): Set<string> => { const has = new Set(names); return new Set([...own.match.values()].flat().filter((name) => has.has(name))); };
/** Whether so few of its steps were found that a check would say nothing: who opened it is asked for the names first. */
export function tooFewFound(own: OwnModel, names: Names): boolean {
  const work = own.steps.filter(({ event, clock, name }) => !event && !(clock && !own.match.get(name)?.length)), of = work.length ? work : own.steps, found = new Set(inLog(own, names).map(([step]) => step));
  return of.filter(({ name }) => found.has(name)).length * 2 < of.length && matchedSteps(own.match) * 2 < own.steps.length;
}

const KEY = "minera.ownModel", LONGEST = 1_000_000;
let session: RememberedModel | null = null;
const remembered = ({ name, text, process, steps, match, chosen, uncounted, columns, fine, fineFor }: OwnModel): RememberedModel => ({ name, text, process, steps: steps.map((step) => step.name), chosen: [...chosen].map((step) => [step, [...match.get(step) ?? []]]), uncounted: [...uncounted], ...(columns?.size ? { columns: [...columns] } : {}), ...(fine?.size ? { fine: [...fine] } : {}), ...(fineFor?.length ? { fineFor } : {}) });
/** Round RR: the drawing as a file that is checked the same way wherever it is opened. Names that were guessed go along as they were taken. */
export function modelToShare(own: OwnModel): { name: string; text: string } {
  const { name, text, ...said } = remembered({ ...own, chosen: new Set(own.match.keys()) });
  return { name: `${name.replace(/\.[^.]*$/, "") || "model"}.bpmn`, text: withCarried(text, said) };
}
/** Keeps the model for the log after a filter and for its next export. */
export function rememberModel(own: OwnModel): void {
  const next = remembered(own);
  // Another model checked in between does not count what is set aside for this one's log.
  session = next;
  const written = JSON.stringify(next);
  if (written.length <= LONGEST) writeStored(KEY, written);
}
export function rememberedModel(): RememberedModel | null {
  if (session) return session;
  try {
    const held = JSON.parse(readStored(KEY) ?? "null") as RememberedModel | null;
    return held && typeof held.text === "string" && typeof held.name === "string" && Array.isArray(held.steps) && Array.isArray(held.chosen) && Array.isArray(held.uncounted) ? held : null;
  } catch { return null; }
}
export const forgetSessionModel = (): void => { session = null; };
/** Round RL: the one checked since the page was opened. */
export const sessionModel = (): RememberedModel | null => session;
/** The model checked last, where this log has at least half of its steps: another export of the same process, or a part of it. */
export function modelForLog(names: Names): RememberedModel | null {
  const held = rememberedModel();
  if (!held || !held.steps.length) return null;
  return matchedSteps(matched(held.steps.map((name) => ({ name, event: false })), names, held.chosen).match) * 2 >= held.steps.length ? held : null;
}
/** What is known of a model from the last time, for a file opened again: the same one, or a newer version of it. */
export function knownOf(name: string): Partial<RememberedModel> { const held = rememberedModel(); return held?.name === name ? held : {}; }

const count = (value: number) => value.toLocaleString("en-US");
const quoted = (names: readonly string[], most = 3) => { const shown = names.slice(0, names.length === most + 1 ? most + 1 : most).map((name) => `“${name}”`), more = names.length - shown.length; return more ? `${shown.join(", ")} and ${count(more)} more` : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0] ?? ""; };

/** Which of the model's steps the log has, in sentences. */
export function matchWords(own: OwnModel, names: Names): { head: string; lines: string[] } {
  // Round RL: a clock the log does not have is no step that was not found.
  const steps = own.steps.filter(({ name, clock }) => !clock || own.match.get(name)!.length), all = steps.length, found = inLog(own, names), other = found.filter(([step, to]) => !to.includes(step)).length, held = new Set(found.map(([step]) => step)), asked = steps.filter(({ name }) => !held.has(name) && own.match.get(name)!.length).map(({ name }) => name), none = steps.filter(({ name }) => !own.match.get(name)!.length).map(({ name }) => name), lines: string[] = [];
  const head = found.length === all ? `${all === 1 ? "The model's one step is" : `All ${count(all)} steps of the model are`} in the log` : found.length ? `${count(found.length)} of the model's ${count(all)} steps ${found.length === 1 ? "is" : "are"} in the log` : `None of the model's ${count(all)} steps is in the log`;
  if (other) lines.push(other === found.length ? found.length === 1 ? "It has another name there." : "All of them have another name there." : `${count(other)} of them ${other === 1 ? "has" : "have"} another name there.`);
  if (none.length) lines.push(`${quoted(none)} ${none.length === 1 ? "was" : "were"} not found there, so no case is asked for ${none.length === 1 ? "it" : "them"}.`);
  if (asked.length) lines.push(`${quoted(asked)} ${asked.length === 1 ? "is" : "are"} not in the log either and ${asked.length === 1 ? "counts" : "count"} as left out.`);
  return { head, lines };
}
/** The guesses worth a look: "“Angebot versenden” is taken to be “Angebot verschickt”". */
export const guessWords = ({ unsure, match }: OwnModel): string | null => {
  const guesses = [...unsure].filter((step) => match.get(step)?.length), shown = guesses.slice(0, 3).map((step) => `“${step}” is taken to be “${match.get(step)![0]}”`), more = guesses.length - shown.length;
  return shown.length ? `${shown.length > 1 && !more ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown.join(", ")}${more ? ` and ${count(more)} more ${more === 1 ? "is" : "are"} a guess` : ""}. If that is wrong, change it.` : null;
};

/** What the cases do at one of the model's steps. */
export interface StepCases { done: number; left: number; more: number; moved: number; begin: number; stop: number; }
/** For each step of the model: how many cases do it, and how many leave it out, do it too often, at another place, or stop after it. */
export function stepCases({ match }: Pick<OwnModel, "match">, alignments: Alignments, activities: MineraExport["activities"], check: ModelCheck): Map<string, StepCases> {
  const steps = new Map<string, string[]>(), all = new Map<string, StepCases>();
  for (const [step, to] of match) { all.set(step, { done: 0, left: 0, more: 0, moved: 0, begin: 0, stop: 0 }); for (const name of to) { const held = steps.get(name); if (held) held.push(step); else steps.set(name, [step]); } }
  const nameOf = (move: AlignmentMove) => move.activity_name ?? (move.activity === null ? null : activities[move.activity]?.name ?? null);
  const tell = (names: Iterable<string | null>, own: keyof StepCases, cases: number) => { const said = new Set<string>(); for (const name of names) if (name !== null) for (const step of steps.get(name) ?? []) said.add(step); for (const step of said) all.get(step)![own] += cases; };
  for (const { moves, count: cases } of alignments.variants) tell(moves.filter(({ type }) => type !== "model").map(nameOf), "done", cases);
  for (const { count: cases, differs } of check.paths) for (const [kind, own] of [["missing", "left"], ["more", "more"], ["order", "moved"], ["begin", "begin"], ["stop", "stop"]] as const) tell(differs.filter((one) => one.kind === kind).map(({ step }) => step), own, cases);
  return all;
}

/** Round RN: the alignments as the cases are told of: a step only the log has that does not count is no difference in the scores and paths either. */
export function countedAlignments(alignments: Alignments, activities: MineraExport["activities"], uncounted: ReadonlySet<string>, over?: ReadonlySet<string>, fine?: ReadonlySet<string>): Alignments {
  if (!uncounted.size && !fine?.size && !alignments.meant) return alignments;
  const ended = (moves: AlignmentMove[]) => over?.size ? untilOver(moves, (move) => move.activity_name ?? (move.activity === null ? "" : activities[move.activity]?.name ?? ""), over) : moves;
  const aside = (move: AlignmentMove) => move.type === "log" && uncounted.has(move.activity_name ?? (move.activity === null ? "" : activities[move.activity]?.name ?? "")), nameOf = (move: AlignmentMove) => move.activity_name ?? (move.activity === null ? "?" : activities[move.activity]?.name ?? "?"), without = (all: AlignmentMove[], also?: readonly string[]) => { const moves = ended(all); return withoutFine(moves.some(aside) ? moves.filter((move) => !aside(move)) : moves, nameOf, alsoFine(fine, also)); };
  const variants = alignments.variants.map((variant) => { const own = (all: AlignmentMove[]) => without(all, variant.fine), moves = own(variant.moves); return moves === variant.moves ? variant : { ...variant, moves, ...(variant.alternatives ? { alternatives: variant.alternatives.map(own) } : {}), ...(variant.optimal_alignments ? { optimal_alignments: variant.optimal_alignments.map(own) } : {}) }; });
  return { ...alignments, variants, ...(alignments.activity_deviations ? { activity_deviations: alignments.activity_deviations.filter(({ activity, activity_name }) => !uncounted.has(activity_name ?? (activity === null ? "" : activities[activity]?.name ?? ""))) } : {}) };
}
const isSilent = (move: AlignmentMove) => move.silent === true || (move.activity === null && move.activity_name == null);
/** How many steps of a path are not as the model says. */
export const differencesIn = (moves: readonly AlignmentMove[]): number => moves.reduce((sum, move) => sum + Number(move.type !== "sync" && !isSilent(move)), 0);
/** Of all steps the cases do or leave out, the share that is as the model says; null where there are none. */
export function stepsThatFit({ variants }: Pick<Alignments, "variants">): { share: number; fit: number; of: number } | null {
  let fit = 0, of = 0;
  for (const { moves, count: times } of variants) { let own = 0, all = 0; for (const move of moves) if (!isSilent(move)) { all++; if (move.type === "sync") own++; } fit += own * times; of += all * times; }
  return of ? { share: fit / of, fit, of } : null;
}

const cases = (value: number) => `${count(value)} ${value === 1 ? "case" : "cases"}`;
/** The figures on the drawing: how many cases do a step, above it how many leave it out or end there. */
export function stepFigures(own: OwnModel, told: ReadonlyMap<string, StepCases>, all: number, names: Names): Map<string, StepFigure> {
  const figures = new Map<string, StepFigure>(), has = new Set(names);
  for (const node of own.bpmn?.nodes ?? []) {
    if (node.process !== own.process || !isStep(node, own.bpmn!)) continue;
    const to = own.match.get(node.name) ?? [], held = told.get(node.name), other = to.filter((name) => has.has(name) && name !== node.name);
    if (!to.length && mayLack(node)) continue;
    if (!to.length || !held) { figures.set(node.id, { figure: null, wrong: null, tint: 0, absent: true, title: `${node.name}\nNot in the log: no case is asked for it.` }); continue; }
    const { done, left, more, moved, begin, stop } = held;
    figures.set(node.id, {
      figure: count(done), wrong: [...(left ? [`−${count(left)}`] : []), ...(stop ? [`${count(stop)} stop`] : [])].join(" · ") || null, absent: false,
      // One case of thousands does not colour a step.
      tint: left + stop >= 0.01 * all && all ? Math.min(1, (left + stop) / all) : 0,
      title: [node.name, ...(other.length ? [`In the log: ${other.map((name) => `“${name}”`).join(", ")}`] : []), `${cases(done)} (${shareText(done, all)}) ${done === 1 ? "does" : "do"} it`, ...(left ? [`${cases(left)} ${left === 1 ? "leaves" : "leave"} it out`] : []), ...(more ? [`${cases(more)} ${more === 1 ? "does" : "do"} it more often than the model allows`] : []), ...(moved ? [`${cases(moved)} ${moved === 1 ? "does" : "do"} it at another place`] : []), ...(begin ? [`${cases(begin)} ${begin === 1 ? "begins" : "begin"} with it, in the middle of the model`] : []), ...(stop ? [`${cases(stop)} ${stop === 1 ? "stops" : "stop"} after it, before the end of the model`] : [])].join("\n"),
    });
  }
  return figures;
}
export const modelDrawing = ({ bpmn, process }: OwnModel): BpmnDrawing | null => bpmn && bpmnDrawing(bpmn, process);
/** Steps only the log has, those of most cases first. */
export const extraSteps = (own: OwnModel, activities: MineraExport["activities"]): string[] => { const times = new Map(activities.map(({ name, count: own_ }) => [name, own_ ?? 0])); return onlyInLog(own.match, [...times.keys()]).sort((a, b) => times.get(b)! - times.get(a)!); };
