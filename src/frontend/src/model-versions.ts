// Round RL: a drawing of the process beside the one before it: what is another way in it, and which of the two the cases follow.
//
// A process is drawn anew: a check against money laundering comes in, the second vote from 300,000 instead of 400,000, five days for
// the valuation instead of seven. Whoever loads the new drawing wants to know since when it is lived and how many still go the old
// way. Conformance forgot the former drawing the moment the next one was opened, and the two had to be held side by side by eye.
import { brokenOverTimeSlices, sinceShares, type BrokenOverTime } from "./broken-rules";
import { MET, MISSED } from "./case-target";
import type { FlatCases } from "./flat-cases";
import type { LogClock } from "./log-clock";
import { brokenAt, modelChoicesSlices, type ChoiceTaken } from "./model-choices";
import { drawnDeadlines, modelDeadlinesSlices, setAside, type Deadline, type DeadlineClock, type DeadlineKept } from "./model-deadlines";
import { lanesOf, modelFlow, type ModelChoice } from "./model-flow";
import { modelSaidRulesSlices, ruleAside, saidRuleName, saidRuleWordsOf, type ModelRuleKept } from "./model-said-rules";
import { modelFitSlices, sameDrawing } from "./model-rules";
import { sameStep } from "./model-steps";
import type { LogCases } from "./over-time";
import { drawnModel, matchedStepsOf, rememberedModel, type OwnModel, type RememberedModel } from "./own-model";
import type { ReportText } from "./report";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import type { Slices } from "./slices";
import { saidWords } from "./time-said";
import type { Trace } from "./types";
import { textOf } from "./written-process";

/** One thing the two drawings do not have alike, as each has it. */
export interface VersionChange { kind: "step" | "name" | "lane" | "order" | "time" | "choice" | "rule"; what: string; own: string; former: string; }
/** Which cases take the steps as a drawing has them; `since`: how many do as the one above, by when they started. */
export interface VersionFits { of: number; both: readonly number[]; own: readonly number[]; former: readonly number[]; neither: readonly number[]; /** Cases still running, or begun before the log, of which it cannot be said. */ open: number; since: BrokenOverTime | null; }
export interface Versions { own: OwnModel; former: OwnModel; changes: readonly VersionChange[]; /** Null where the former was not checked against these cases. */ fits: VersionFits | null; }

let former: RememberedModel | null = null;
export const forgetFormer = (): void => { former = null; };
/** Of a drawing about to be checked: the one checked before it is its former version, where both are of one process. To be called before it is remembered. */
export function keepFormer(next: OwnModel, names: readonly string[]): void {
  const last = rememberedModel();
  if (!next.bpmn || !last || last.text === next.text && last.process === next.process) return;
  // Round RN: a list of steps that is still being put right is no new version of the process.
  if (textOf(last.text) !== null && textOf(next.text) !== null) return;
  const own = drawnModel(last.name, last.text, names, last);
  former = own && !sameDrawing(own, next) && sameProcess(own, next, names) ? last : null;
}
/** Whether two drawings are of one process: most of the log's steps the smaller of them draws are in the other too. */
function sameProcess(a: OwnModel, b: OwnModel, names: readonly string[]): boolean {
  const one = matchedStepsOf(a, names), two = matchedStepsOf(b, names), both = [...one].filter((name) => two.has(name)).length;
  return both >= 2 && both >= 0.6 * Math.min(one.size, two.size);
}
/** The version before a drawing, its steps found in the log; null where there is none. */
export function formerOf(own: OwnModel, names: readonly string[]): OwnModel | null {
  // Round RQ: both are held to the same: what is fine of the one is of the other.
  const held = own.bpmn && former && drawnModel(former.name, former.text, names, { ...former, fine: [...own.fine ?? []], fineFor: own.fineFor });
  return held && !sameDrawing(held, own) ? held : null;
}
/** What was said by hand of the last drawing, for another version of it: the names chosen, what does not count, what decides. Steps the new one draws are no longer left out. */
export function knownOfVersion(next: OwnModel, names: readonly string[]): OwnModel {
  const last = rememberedModel(), own = last && drawnModel(last.name, last.text, names, last), read = own && sameProcess(own, next, names) && drawnModel(next.name, next.text, names, { ...last, process: next.process });
  if (!read) return next;
  const drawn = matchedStepsOf(read, names);
  return { ...read, uncounted: new Set([...read.uncounted].filter((name) => !drawn.has(name))) };
}

const count = (value: number) => value.toLocaleString("en-US");
const cases = (value: number) => `${count(value)} ${value === 1 ? "case" : "cases"}`;
const quoted = (names: Iterable<string>) => { const all = [...names].map((name) => `“${name}”`); return all.length > 2 ? `${all[0]} or ${all.length - 1} others` : all.join(" or "); };
const NOT_DRAWN = "not drawn", SURE = 0.85, MOST_ORDERS = 5;

/** The steps of both drawings that are one, by name, by the log's step or by sound. */
function pairedSteps(own: OwnModel, former: OwnModel, has: ReadonlySet<string>): { pairs: [string, string][]; added: string[]; gone: string[] } {
  const drawn = ({ steps, match }: OwnModel) => new Set(steps.filter(({ name, clock }) => !clock || match.get(name)?.length).map(({ name }) => name)), left = drawn(former), open = drawn(own), pairs: [string, string][] = [];
  const take = (alike: (a: string, b: string) => boolean) => { for (const name of [...open]) { const other = [...left].find((one) => alike(name, one)); if (other !== undefined) { pairs.push([name, other]); open.delete(name); left.delete(other); } } };
  take((a, b) => a === b);
  take((a, b) => (own.match.get(a) ?? []).some((name) => has.has(name) && (former.match.get(b) ?? []).includes(name)));
  // Two steps that are each their own step of the log are not one.
  take((a, b) => !(own.match.get(a)?.some((name) => has.has(name)) && former.match.get(b)?.some((name) => has.has(name))) && sameStep(a, b) >= SURE);
  return { pairs, added: [...open], gone: [...left] };
}

/** Which of the log's steps come right after each in the drawing, and everything that can come later. */
function orderOf(own: OwnModel, names: readonly string[]) {
  const { goes, before } = modelFlow(own.bpmn!, own.process, own.match, names), next = new Map<string, Set<string>>(), later = new Map<string, Set<string>>();
  for (const { id, name, process } of own.bpmn!.nodes) if (process === own.process && before(id)) for (const step of own.match.get(name) ?? []) { const held = next.get(step) ?? new Set(); for (const to of goes(id).steps) held.add(to); next.set(step, held); }
  for (const step of next.keys()) { const come = new Set<string>(), waiting = [...next.get(step)!]; for (let at = 0; at < waiting.length; at++) if (!come.has(waiting[at])) { come.add(waiting[at]); waiting.push(...next.get(waiting[at]) ?? []); } later.set(step, come); }
  return { next, first: (a: string, b: string) => !!later.get(a)?.has(b) && !later.get(b)?.has(a) };
}

const timeWords = ({ text }: Deadline, from: string, kept: DeadlineKept | undefined): string => {
  if (!kept) return `${text}${from}, no case comes to it`;
  const late = kept.broken.filter(({ how }) => how !== "soon").length, soon = kept.broken.length - late;
  return `${text}${from}: ${late || soon ? `${late ? `${count(late)} of ${cases(kept.of)} late` : ""}${late && soon ? ", " : ""}${soon ? `${count(soon)}${late ? "" : ` of ${cases(kept.of)}`} too soon` : ""}` : `${kept.of === 1 ? "the one case is" : `all ${cases(kept.of)} are`} in time`}`;
};
const choiceText = ({ name, branches, note }: ModelChoice) => name || branches.map((branch) => branch.name).filter(Boolean).join(" / ") || note || "";
const choiceWords = (choice: ModelChoice, taken: ChoiceTaken | undefined): string => {
  const text = choiceText(choice), said = text ? `“${text}”` : "without a question";
  if (!taken) return said;
  const wrong = brokenAt(taken).length, of = taken.kept.reduce((sum, one) => sum + one.of, 0);
  return `${said}: ${of ? wrong ? `${count(wrong)} of ${cases(of)} go another way` : `all ${cases(of)} go the way it says` : `${cases(taken.came)} come to it`}`;
};
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((one) => b.has(one));
const meet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].some((one) => b.has(one));
/** Pairs of what both have: the first way of telling that finds a partner wins. */
function paired<T>(own: readonly T[], former: readonly T[], alike: readonly ((a: T, b: T) => boolean)[]): [T | null, T | null][] {
  const left = [...former], open = [...own], pairs: [T | null, T | null][] = [];
  for (const same of alike) for (const one of [...open]) { const at = left.findIndex((other) => same(one, other)); if (at >= 0) { pairs.push([one, left[at]]); left.splice(at, 1); open.splice(open.indexOf(one), 1); } }
  return [...own.map((one): [T | null, T | null] => pairs.find(([a]) => a === one) ?? [one, null]), ...left.map((one): [T | null, T | null] => [null, one])];
}

/** What the two drawings do not have alike, and how the log's cases keep to either. */
export function* versionsSlices(own: OwnModel, former: OwnModel, { table, running, end }: Pick<LogCases, "table" | "running" | "end">, clock: LogClock, counted: DeadlineClock, begun: Uint8Array | undefined = table.begun): Slices<Versions> {
  const { names, offsets, steps } = table, has = new Set(names), size = offsets.length - 1, changes: VersionChange[] = [];
  const { pairs, added, gone } = pairedSteps(own, former, has);
  const doing = (model: OwnModel, step: string): string => {
    const of = names.map((name) => !!model.match.get(step)?.includes(name));
    if (!of.includes(true)) return "drawn, not in the log";
    let done = 0;
    for (let index = 0; index < size; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (of[steps[at]]) { done++; break; }
    return `drawn: ${cases(done)} ${done === 1 ? "does" : "do"} it (${shareText(done, size)})`;
  };
  for (const step of added) { changes.push({ kind: "step", what: `“${step}”`, own: doing(own, step), former: NOT_DRAWN }); yield; }
  for (const step of gone) { changes.push({ kind: "step", what: `“${step}”`, own: NOT_DRAWN, former: doing(former, step) }); yield; }
  for (const [a, b] of pairs) if (a !== b) changes.push({ kind: "name", what: `“${a}”`, own: `called “${a}”`, former: `called “${b}”` });
  const laneOf = (model: OwnModel) => { const lanes = lanesOf(model.bpmn!, model.process), called = new Map(model.bpmn!.lanes.map(({ id, name }) => [id, name])); return new Map(model.bpmn!.nodes.flatMap(({ id, name, process }) => process === model.process && lanes.has(id) ? [[name, called.get(lanes.get(id)!) ?? ""] as const] : [])); }, lanes = laneOf(own), before = laneOf(former);
  for (const [a, b] of pairs) { const now = lanes.get(a), then = before.get(b); if (now && then && now !== then) changes.push({ kind: "lane", what: `“${a}”`, own: `in the lane “${now}”`, former: `in the lane “${then}”` }); }
  yield;
  const one = orderOf(own, names), two = orderOf(former, names), turned = new Set<string>();
  const both = new Set([...one.next.keys()].filter((step) => two.next.has(step)));
  // Only of steps that follow each other in one of the two: the rest follows from these.
  for (const [{ next }, other] of [[one, two], [two, one]] as const) for (const [a, all] of next) for (const b of all) if (a !== b && both.has(a) && both.has(b) && (next === one.next ? one : two).first(a, b) && other.first(b, a) && turned.size < MOST_ORDERS) turned.add(JSON.stringify(next === one.next ? [a, b] : [b, a]));
  for (const pair of turned) { const [a, b] = JSON.parse(pair) as [string, string]; changes.push({ kind: "order", what: `“${a}” and “${b}”`, own: `“${a}” first`, former: `“${b}” first` }); }
  yield;
  const timesOf = function* (model: OwnModel) { const kept = new Map((yield* modelDeadlinesSlices(model, { table, running, end }, counted)).map((item) => [item.deadline.id, item])); return { drawn: drawnDeadlines(model, names).filter((deadline) => !setAside(model, { deadline })), kept }; };
  const now = yield* timesOf(own), then = yield* timesOf(former);
  for (const [a, b] of paired(now.drawn, then.drawn, [(x, y) => !!x.whole && !!y.whole, (x, y) => x.id === y.id && meet(x.by, y.by), (x, y) => !x.whole && !y.whole && x.kind === y.kind && meet(x.by, y.by)])) {
    if (a && b && a.kind === b.kind && saidWords(a.time) === saidWords(b.time) && sameSet(a.from, b.from)) continue;
    const { at, by, whole } = (a ?? b)!, apart = a && b && !sameSet(a.from, b.from), side = (deadline: Deadline | null, kept: ReadonlyMap<string, DeadlineKept>) => deadline ? timeWords(deadline, apart && deadline.from.size ? ` after ${quoted(deadline.from)}` : "", kept.get(deadline.id)) : NOT_DRAWN;
    changes.push({ kind: "time", what: whole ? "The time for the whole case" : at === null ? `The time before ${quoted(by)}` : `The time for “${at}”`, own: side(a, now.kept), former: side(b, then.kept) });
  }
  const choicesOf = function* (model: OwnModel) { return { drawn: modelFlow(model.bpmn!, model.process, model.match, names).choices.filter(({ clock: waits }) => !waits), taken: new Map((yield* modelChoicesSlices(model, table, running)).map((item) => [item.choice.id, item])) }; };
  const ways = yield* choicesOf(own), old = yield* choicesOf(former), leads = ({ branches }: ModelChoice) => new Set(branches.map(({ to }) => to ?? "")), said = (choice: ModelChoice) => JSON.stringify([choice.name, choice.note ?? "", choice.branches.map(({ name, condition }) => `${name}|${condition}`).sort()]);
  for (const [a, b] of paired(ways.drawn, old.drawn, [(x, y) => x.id === y.id && (meet(x.from, y.from) || meet(leads(x), leads(y))), (x, y) => !!x.name && x.name === y.name, (x, y) => meet(x.from, y.from) && sameSet(leads(x), leads(y))])) {
    if (a && b ? said(a) === said(b) : !choiceText((a ?? b)!)) continue;
    const { from } = (a ?? b)!;
    changes.push({ kind: "choice", what: from.size ? `The choice after ${quoted(from)}` : "The first choice", own: a ? choiceWords(a, ways.taken.get(a.id)) : NOT_DRAWN, former: b ? choiceWords(b, old.taken.get(b.id)) : NOT_DRAWN });
  }
  const saidOf = function* (model: OwnModel) { return (yield* modelSaidRulesSlices(model, { table, running }, begun)).filter((one) => !ruleAside(model, one)); }, rules = yield* saidOf(own), ruled = yield* saidOf(former), ruleSays = (one: ModelRuleKept) => { const { broken, line } = saidRuleWordsOf(one); return broken ?? line; };
  for (const [all, other, now_] of [[rules, ruled, true], [ruled, rules, false]] as const) for (const one of all) if (!other.some(({ id }) => id === one.id)) changes.push({ kind: "rule", what: `The rule ${saidRuleName(one)}`, own: now_ ? ruleSays(one) : NOT_DRAWN, former: now_ ? NOT_DRAWN : ruleSays(one) });
  return { own, former, changes, fits: yield* fitsSlices(own, former, { table, running }, clock) };
}

function* fitsSlices(own: OwnModel, former: OwnModel, { table, running }: { table: FlatCases; running: Uint8Array }, clock: LogClock): Slices<VersionFits | null> {
  const a = yield* modelFitSlices(own, table, running), b = a && (yield* modelFitSlices(former, table, running));
  if (!a || !b) return null;
  const found = { both: [] as number[], own: [] as number[], former: [] as number[], neither: [] as number[] };
  a.forEach((how, index) => { const other = b[index]; if ((how === MET || how === MISSED) && (other === MET || other === MISSED)) found[how === MET ? other === MET ? "both" : "own" : other === MET ? "former" : "neither"].push(index); });
  yield;
  // Counted are those that do as the drawing says, where a rule counts those that do not.
  const since = yield* brokenOverTimeSlices({ met: a.map((how) => how === MET ? MISSED : how === MISSED ? MET : how) }, table, clock);
  return { of: found.both.length + found.own.length + found.former.length + found.neither.length, ...found, open: a.length - found.both.length - found.own.length - found.former.length - found.neither.length, since };
}

/** What the two are called: by their files, or by which was checked first where both are called alike. */
export const versionNames = ({ own, former }: Pick<Versions, "own" | "former">): { own: string; former: string } => own.name === former.name ? { own: `${own.name} (this one)`, former: `${former.name} (the other one)` } : { own: own.name, former: former.name };

/** How many cases take the steps as each drawing has them, and since when. */
export function versionLines(versions: Versions): ReportText[][] {
  const { fits } = versions, called = versionNames(versions);
  if (!fits?.of) return [];
  const line = (all: readonly number[]) => `${cases(all.length)} (${shareText(all.length, fits.of)})`, as = fits.both.length + fits.own.length, was = fits.both.length + fits.former.length;
  const lines: ReportText[][] = [[{ b: `${count(as)} of ${cases(fits.of)} (${shareText(as, fits.of)})` }, ` take the steps as ${called.own} has them, ${was ? `${count(was)} (${shareText(was, fits.of)})` : "none"} as ${called.former} has them${fits.both.length ? `, ${count(fits.both.length)} of these as both do` : ""}. ${fits.neither.length ? `${line(fits.neither)} ${fits.neither.length === 1 ? "goes" : "go"} neither way. ` : ""}${fits.open ? `${cases(fits.open)} that still ${fits.open === 1 ? "runs or" : "run or"} began before the log ${fits.open === 1 ? "is" : "are"} not counted.` : ""}`.trimEnd()]];
  const shares = fits.since && sinceShares(fits.since);
  if (shares) lines.push([{ b: `Since ${fits.since!.periods[fits.since!.since!].name}` }, ` ${shares.after} of the cases started take the steps as ${called.own} has them, ${shares.before} before.`]);
  return lines;
}
/** The groups of cases by which drawing they follow, as a filter and the comparison name them. */
export function versionGroups(versions: Versions): { label: string; words: string; cases: readonly number[] }[] {
  const { fits } = versions, called = versionNames(versions);
  return fits ? [
    { label: `Only as ${called.own} has them`, words: `cases that take the steps of ${called.own} and not of ${called.former}`, cases: fits.own },
    { label: `Only as ${called.former} has them`, words: `cases that take the steps of ${called.former} and not of ${called.own}`, cases: fits.former },
    { label: "As both have them", words: `cases that take the steps of both ${called.own} and ${called.former}`, cases: fits.both },
    { label: "As neither has them", words: `cases that take neither the steps of ${called.own} nor of ${called.former}`, cases: fits.neither },
  ].filter((group) => group.cases.length) : [];
}

export function versionTables(versions: Versions, traces: readonly Trace[]): SheetTable[] {
  const called = versionNames(versions), groups = versionGroups(versions);
  return [
    ...(versions.changes.length ? [{ name: "Two versions", columns: [{ header: "What changed" }, { header: `In ${called.own}` }, { header: `In ${called.former}` }], rows: versions.changes.map(({ what, own, former }) => [what, own, former]) }] : []),
    ...(groups.length ? [{ name: "Cases by version", columns: [{ header: "Case" }, { header: "Takes the steps" }], rows: groups.flatMap(({ label, cases: all }) => all.map((index) => [traces[index].case_id, label])) }] : []),
  ];
}
