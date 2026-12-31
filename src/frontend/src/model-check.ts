// Round QJ: what a check against a model says of the cases, in words.
//
// Conformance led with "51.7% fitness" and a paragraph on what the search counts as a cost, where 87% of the cases did what the
// model says. The optimal alignments hold what the others did instead: a step the model has not, one too many, one left out, or
// done at another place. Here these are told by the case and not by the move, and the cases of the log are found again by their
// paths, so that they can be opened, kept, and held against those that do as the model says.
import { MET, MISSED, NOT_FOR, OPEN, RUNNING } from "./case-target";
import type { RuleResult } from "./case-rules";
import { alsoFine, fineOf, fineWords, withoutFine } from "./model-fine";
import { someWords, type FineFor } from "./fine-for-some";
import { eventsIn, stepAt } from "./lean-cases";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import type { AlignmentMove, Alignments, MineraExport, Trace, VariantAlignment } from "./types";

/** new: a step the model does not have; more: one more often than it allows; missing: one it asks for left out; order: one at another place; begin: this step first, where the model has several before it; stop: nothing after this step, where the model goes on. */
export type DifferenceKind = "new" | "more" | "missing" | "order" | "begin" | "stop";
const KIND_ORDER: readonly DifferenceKind[] = ["new", "more", "missing", "order", "begin", "stop"];

export interface PathDifference { kind: DifferenceKind; step: string; times: number; /** Of `order`: whether it comes later than the model has it; not told where it is not asked for at all on this path. */ late?: boolean; /** Of `stop`: the step the model has next. */ next?: string; /** Round RQ: of `stop` and `begin`: the steps left out behind or before it. */ rest?: readonly string[]; }

/** A path whose cases do not do what the model says, and what they do instead. */
export interface DifferingPath { steps: readonly string[]; count: number; differs: readonly PathDifference[]; /** Round RQ: more cases of it that only stop because they still run; and whether these cases all do. */ waiting?: number; running?: boolean; /** Round RR: only those of its cases that are these (fine-for-some.ts). */ meant?: VariantAlignment["meant"]; }

export interface StepDifference { step: string; cases: number; }
export interface KindDifference { kind: DifferenceKind; cases: number; /** Those of most cases first. */ steps: readonly StepDifference[]; }

export interface ModelCheck {
  /** Cases that were aligned, and how many of them do what the model says from start to end. */
  cases: number;
  through: number;
  /** Cases still running that have kept to the model so far, where the log's cases are known (settledCheck): not among the paths' counts. */
  waiting: number;
  /** Cases whose search did not end, by their paths. */
  unknown: number;
  unknownPaths: readonly (readonly string[])[];
  paths: readonly DifferingPath[];
  kinds: readonly KindDifference[];
  /** Round RR: for each case whom of those something is fine for it is, where paths stand apart for it. */
  meant?: Int32Array;
}

const silent = (move: AlignmentMove) => move.silent === true || (move.activity === null && move.activity_name == null);

/** What a path does otherwise than the model, by its alignment: `inModel` are the steps the model has. */
function differencesOf(moves: readonly AlignmentMove[], nameOf: (move: AlignmentMove) => string, inModel: ReadonlySet<string>): PathDifference[] {
  const own = new Map<string, { log: number; model: number; firstLog: number; firstModel: number }>(), last = moves.reduce((found, move, at) => move.type !== "model" && !silent(move) ? at : found, -1);
  // What the model asks for after the last step of the case is not left out one by one: the case stops there.
  let next: string | null = null;
  const rest = new Set<string>();
  // Round RI: nor what it asks for before the first one. An export of a year has cases that had begun in the year before: "Vertrag
  // unterschrieben", "Darlehen ausgezahlt" and nothing else left out six steps, or, where a refusal is the shorter way through the
  // model, did two too many and stopped. Neither says what these cases are.
  const done = moves.flatMap((move) => move.type === "model" || silent(move) ? [] : [nameOf(move)]), first = moves.findIndex((move) => move.type !== "model" && !silent(move) && inModel.has(nameOf(move)));
  const before = new Set(moves.slice(0, Math.max(0, first)).filter((move) => move.type === "model" && !silent(move) && !done.includes(nameOf(move)))), apart = first >= 0 && !moves.some((move) => move.type === "sync" && !silent(move)) && moves.some((move) => move.type === "model" && !silent(move));
  if (apart || before.size > 1) {
    const found: PathDifference[] = apart ? [...new Set(done.filter((step) => !inModel.has(step)))].map((step) => ({ kind: "new", step, times: done.filter((own) => own === step).length })) : differencesOf(moves.filter((move) => !before.has(move)), nameOf, inModel);
    return [...found, { kind: "begin" as const, step: nameOf(moves[first]), times: 1, ...(apart ? {} : { rest: [...new Set([...before].map(nameOf))] }) }].sort((x, y) => KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind));
  }
  moves.forEach((move, at) => {
    if (move.type === "sync" || silent(move)) return;
    const step = nameOf(move);
    if (last >= 0 && at > last && !own.get(step)?.log) { next ??= step; rest.add(step); return; }
    let count = own.get(step);
    if (!count) own.set(step, count = { log: 0, model: 0, firstLog: -1, firstModel: -1 });
    if (move.type === "log") { count.log++; if (count.firstLog < 0) count.firstLog = at; } else { count.model++; if (count.firstModel < 0) count.firstModel = at; }
  });
  const found: PathDifference[] = [], asAsked = new Set(moves.filter((move) => move.type === "sync" && !silent(move)).map(nameOf));
  for (const [step, { log, model, firstLog, firstModel }] of own) {
    // Done, but not where the model has it: neither left out nor one too many.
    const moved = Math.min(log, model);
    if (moved) found.push({ kind: "order", step, times: moved, late: firstLog > firstModel });
    // Round RM: done once, where the model does not have it, is not too often either.
    if (log === 1 && !model && inModel.has(step) && !asAsked.has(step)) { found.push({ kind: "order", step, times: 1 }); continue; }
    if (log > moved) found.push({ kind: inModel.has(step) ? "more" : "new", step, times: log - moved });
    if (model > moved) found.push({ kind: "missing", step, times: model - moved });
  }
  if (next !== null) found.push({ kind: "stop", step: nameOf(moves[last]), times: 1, next, rest: [...rest] });
  return found.sort((x, y) => KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind));
}

/** Round RO: of a case that ended with a step that may end it anywhere ("Application withdrawn") nothing more is asked. */
export function untilOver(moves: AlignmentMove[], nameOf: (move: AlignmentMove) => string, over: ReadonlySet<string>): AlignmentMove[] {
  let last = moves.length - 1;
  while (last >= 0 && (moves[last].type === "model" || silent(moves[last]))) last--;
  if (last < 0 || moves[last].type !== "log" || !over.has(nameOf(moves[last]))) return moves;
  // Where the search put the step among those left out says nothing.
  let from = last;
  while (from > 0 && (moves[from - 1].type === "model" || silent(moves[from - 1]) || moves[from - 1].type === "log" && over.has(nameOf(moves[from - 1])))) from--;
  return moves.filter((move, at) => at < from || move.type !== "model" || silent(move));
}

/** What the alignments of a log say of its cases. `uncounted`: steps only the log has that are no difference (round RI); `has`: steps the model has, also where no case does one as it says (round RM); `over`: steps that may end a case anywhere (round RO); `fine`: what the reader does not mind (round RQ). */
export function modelCheck(alignments: Alignments, activities: MineraExport["activities"], uncounted?: ReadonlySet<string>, has?: Iterable<string>, over?: ReadonlySet<string>, fine?: ReadonlySet<string>): ModelCheck {
  const nameOf = (move: AlignmentMove) => move.activity_name ?? (move.activity === null ? "?" : activities[move.activity]?.name ?? "?");
  const inModel = new Set<string>(has), looked = new Set<object>();
  // A step any case does as the model says, or should have done, is one the model has.
  for (const { moves } of alignments.variants) for (const move of moves) if (move.type !== "log" && !silent(move) && !looked.has(move)) { looked.add(move); inModel.add(nameOf(move)); }
  const paths: DifferingPath[] = [];
  let differing = 0;
  for (const { moves: all, count, activities: steps, activity_names, meant, fine: also } of alignments.variants) {
    const every = over?.size ? untilOver(all, nameOf, over) : all;
    const moves = withoutFine(uncounted?.size ? every.filter((move) => move.type !== "log" || !uncounted.has(nameOf(move))) : every, nameOf, alsoFine(fine, also));
    if (!moves.some((move) => move.type !== "sync" && !silent(move))) continue;
    paths.push({ steps: activity_names ?? steps.map((id) => id === null ? "?" : activities[id]?.name ?? "?"), count, differs: differencesOf(moves, nameOf, inModel), ...(meant ? { meant } : {}) });
    differing += count;
  }
  paths.sort((x, y) => y.count - x.count);
  const late = alignments.unaligned_variants ?? [], unknown = alignments.unaligned_traces ?? late.reduce((sum, { count }) => sum + count, 0);
  const cases = Math.max(0, alignments.trace_count - unknown);
  return { cases, through: Math.max(0, cases - differing), waiting: 0, unknown, unknownPaths: late.map(({ activity_names }) => activity_names), paths, kinds: kindsOf(paths), ...(alignments.meant ? { meant: alignments.meant } : {}) };
}

function kindsOf(paths: readonly DifferingPath[]): KindDifference[] {
  return KIND_ORDER.flatMap((kind) => {
    const steps = new Map<string, number>();
    let cases = 0;
    for (const { count, differs } of paths) {
      if (!count) continue;
      const own = new Set(differs.filter((one) => one.kind === kind).map(({ step }) => step));
      if (own.size) cases += count;
      for (const step of own) steps.set(step, (steps.get(step) ?? 0) + count);
    }
    return cases ? [{ kind, cases, steps: [...steps].map(([step, own]) => ({ step, cases: own })).sort((x, y) => y.cases - x.cases) }] : [];
  }).sort((x, y) => y.cases - x.cases);
}

/** Which of the differing cases are meant: all, those of a kind, or of a kind at one step. */
export interface PickedDifference { kind: DifferenceKind | null; step: string | null; }
export const picks = ({ kind, step }: PickedDifference, { differs }: DifferingPath): boolean =>
  kind === null || differs.some((one) => one.kind === kind && (step === null || one.step === step));

const count = (value: number) => value.toLocaleString("en-US");
const cases = (value: number) => `${count(value)} ${value === 1 ? "case" : "cases"}`;
const shown = (step: string) => step === "" ? "“ ”" : `“${step}”`;

export const KIND_WORDS: Record<DifferenceKind, string> = {
  new: "They do a step the model does not have", more: "They do a step more often than the model allows",
  missing: "They leave out a step the model asks for", order: "They do a step at another place than the model has it",
  begin: "They begin in the middle of the model, as if begun before the log", stop: "They stop before the end of the model",
};
/** The cases meant, as a filter and the comparison name them. */
export function pickedWords({ kind, step }: PickedDifference): string {
  const own = step === null ? null : shown(step);
  switch (kind) {
    case null: return "cases that differ from the model";
    case "new": return own ? `cases with ${own}, which the model does not have` : "cases with a step the model does not have";
    case "more": return `cases that do ${own ?? "a step"} more often than the model allows`;
    case "missing": return `cases that leave out ${own ?? "a step the model asks for"}`;
    case "order": return `cases that do ${own ?? "a step"} at another place than the model has it`;
    case "begin": return `cases that begin${own ? ` with ${own},` : ""} in the middle of the model`;
    case "stop": return `cases that stop${own ? ` after ${own}` : ""} before the end of the model`;
  }
}

/** "87% of the cases do what the model says", and how many the others are. */
export function checkWords({ cases: all, through, waiting }: Pick<ModelCheck, "cases" | "through" | "waiting">): { head: string; line: string } {
  if (!all) return { head: "No case could be checked", line: "The search for what the cases do otherwise ended before the first of them was done." };
  if (through === all) return { head: "Every case does what the model says", line: `${all === 1 ? "The one case goes" : `All ${cases(all)} go`} through the model from start to end.` };
  const others = all - through - waiting, still = waiting ? `${count(waiting)} more ${waiting === 1 ? "is probably still running and has" : "are probably still running and have"} kept to it so far` : "";
  const start = `${count(through)} of ${cases(all)} ${through === 1 ? "goes" : "go"} through it from start to end`;
  if (!others) return { head: "Every case does what the model says, as far as it has come", line: `${start}; ${still}.` };
  if (!through && !waiting) return { head: "No case does just what the model says", line: `${all === 1 ? "The one case does" : `Each of the ${cases(all)} does`} something else at one step or more:` };
  return { head: through ? `${shareText(through, all)} of the cases do what the model says` : "No case does all the model says", line: `${start}${still ? `; ${still}` : ""}. The other ${count(others)} ${others === 1 ? "does" : "do"} something else at one step or more:` };
}

/** Round RT: the same while what the model says besides its steps is not known yet. */
export function stepsAloneWords({ cases: all, through, waiting }: Pick<ModelCheck, "cases" | "through" | "waiting">): { head: string; line: string } {
  const as = through + waiting;
  return { head: !as ? "No case takes the steps as the model has them" : as === all ? "Every case takes the steps as the model has them" : `${shareText(as, all)} of the cases take the steps as the model has them`, line: `${count(as)} of ${cases(all)}${waiting ? `, ${count(waiting)} of them probably still running` : ""}.` };
}

/** "most often “T03” (55 cases) and “T07-1” (45)", or the one step it is. */
export function stepsWords({ kind, steps }: KindDifference): string {
  const [first, second] = steps, more = steps.length - 2, after = kind === "stop" ? "after " : kind === "begin" ? "with " : "";
  if (!second) return `${after}${shown(first.step)}`;
  return `${more > 0 ? "most often " : ""}${after}${shown(first.step)} (${cases(first.cases)}) and ${shown(second.step)} (${count(second.cases)})${more > 0 ? `; ${count(more)} more ${more === 1 ? "step" : "steps"}` : ""}`;
}

const PATH_WORDS = { new: "not in the model", more: "too often", missing: "left out", elsewhere: "not where the model has it", early: "earlier than in the model", late: "later than in the model" } as const;
/** What a case does otherwise, in words: "Not in the model: “T11”, “T12”; left out: “T10”". */
export function pathWords({ differs }: DifferingPath): string {
  const said = new Map<string, string[]>();
  for (const { kind, step, times, late } of differs) {
    if (kind === "stop" || kind === "begin") continue;
    const words = PATH_WORDS[kind === "order" ? late === undefined ? "elsewhere" : late ? "late" : "early" : kind], own = `${shown(step)}${times > 1 ? ` ×${count(times)}` : ""}`, held = said.get(words);
    if (held) held.push(own); else said.set(words, [own]);
  }
  const stop = differs.find(({ kind }) => kind === "stop"), begin = differs.find(({ kind }) => kind === "begin");
  const line = [...[...said].map(([words, steps]) => `${words}: ${steps.join(", ")}`), ...(begin ? [`begins with ${shown(begin.step)}, in the middle of the model`] : []), ...(stop ? [`stops after ${shown(stop.step)}, before ${shown(stop.next ?? "")}`] : [])].join("; ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** The cases of a log against the paths of a check: its path among the differing ones, -1 for a case that does as the model says, -2 for one not known, -3 for one that has so far. */
export interface CheckedCases { of: Int32Array; /** Every differing path has as many cases here as the check counted. */ whole: boolean; }
const THROUGH = -1, UNKNOWN = -2, WAITING = -3;

/** Finds the cases of each path. The steps are told apart by their names: a check of a loaded model numbers them its own way. */
export function* checkedCaseSlices({ paths, unknownPaths, cases: all, unknown, meant }: ModelCheck, traces: readonly Trace[], names: readonly string[]): Slices<CheckedCases> {
  const ids = new Map(names.map((name, id) => [name, id])), of = new Int32Array(traces.length).fill(THROUGH), held = new Int32Array(paths.length);
  let whole = all + unknown === traces.length, late = 0;
  const known = new Map<number, { steps: Int32Array; path: number }[]>(), hash = (from: number, step: number) => Math.imul(from ^ step + 1, 0x01000193) ^ from >>> 15;
  const add = (own: readonly string[], path: number) => {
    const steps = Int32Array.from(own, (name) => ids.get(name) ?? -1), key = steps.reduce(hash, steps.length);
    const same = known.get(key);
    if (same) same.push({ steps, path }); else known.set(key, [{ steps, path }]);
  };
  const isMeant = (path: number, index: number) => { const own = path < 0 ? undefined : paths[path].meant; return !own || ((meant?.[index] ?? 0) & own.of) === own.is; };
  paths.forEach(({ steps }, path) => add(steps, path));
  unknownPaths.forEach((steps) => add(steps, UNKNOWN));
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const trace = traces[index], size = eventsIn(trace);
      let key = size;
      for (let at = 0; at < size; at++) key = hash(key, stepAt(trace, at)!);
      const found = known.get(key)?.find(({ steps, path }) => steps.length === size && steps.every((step, at) => step === stepAt(trace, at)) && isMeant(path, index));
      if (!found) continue;
      of[index] = found.path;
      if (found.path === UNKNOWN) late++; else held[found.path]++;
    }
  });
  if (late !== unknown || paths.some(({ count }, path) => held[path] !== count)) whole = false;
  return { of, whole };
}

/** The same check where some cases still run: that they stop is no difference, as what the model has next may yet come. */
export function settledCheck(check: ModelCheck, { of, whole }: CheckedCases, running: Uint8Array): { check: ModelCheck; found: CheckedCases } {
  const paths = check.paths.map((path) => ({ ...path })), own = of.slice(), others = new Map<number, number>();
  let waiting = 0;
  of.forEach((at, index) => {
    if (at < 0 || running[index] !== RUNNING || !check.paths[at].differs.some(({ kind }) => kind === "stop")) return;
    const { steps, differs } = check.paths[at], left = differs.filter(({ kind }) => kind !== "stop");
    paths[at].count--;
    if (!left.length) { own[index] = WAITING; waiting++; paths[at].waiting = (paths[at].waiting ?? 0) + 1; return; }
    let other = others.get(at);
    if (other === undefined) { others.set(at, other = paths.length); paths.push({ steps, count: 0, differs: left, running: true }); }
    own[index] = other;
    paths[other].count++;
  });
  return { check: { ...check, paths, kinds: kindsOf(paths), waiting }, found: { of: own, whole } };
}

/** The check as a rule every case is held to, for who breaks it most often and since when (broken-rules.ts); cases that may yet do what they lack are open. */
export function asRule({ of }: CheckedCases): RuleResult {
  const met = Int8Array.from(of, (path) => path === THROUGH ? MET : path === UNKNOWN ? NOT_FOR : path === WAITING ? OPEN : MISSED), broken: number[] = [];
  met.forEach((how, index) => { if (how === MISSED) broken.push(index); });
  return { rule: { kind: "has", a: "", b: "" }, met, kept: { met: met.reduce((sum, how) => sum + Number(how === MET), 0), missed: broken.length }, broken, how: null, groups: null, missing: null, cut: 0 };
}

/** Where the cases meant stand in the log. */
export function pickedCases({ paths }: ModelCheck, { of }: CheckedCases, picked: PickedDifference): number[] {
  const wanted = paths.map((path) => picks(picked, path)), found: number[] = [];
  of.forEach((path, index) => { if (path >= 0 && wanted[path]) found.push(index); });
  return found;
}

/** Round RT: what the model says besides its steps, for the same tables: how many do all of it, each thing that is not kept to, and what each case does. */
export interface TablesBesides { through: number; waiting: number; broken: readonly number[]; lines: readonly { words: string; name: string; cases: number }[]; says: ReadonlyMap<number, readonly string[]>; }
/** What the cases do otherwise, and each case that does, for a workbook. */
export function checkTables(check: ModelCheck, found: CheckedCases | null, traces: readonly Trace[], fine?: ReadonlySet<string>, /** Round RR: and for some cases only. */ some: readonly FineFor[] = [], besides?: TablesBesides | null): SheetTable[] {
  const { through, waiting } = besides ?? check;
  const rows = found ? (besides?.broken ?? pickedCases(check, found, { kind: null, step: null })).map((index) => { const path = check.paths[found.of[index]]; return [traces[index].case_id, [...path ? [pathWords(path)] : [], ...besides?.says.get(index) ?? []].join("; ")]; }) : [];
  return [
    { name: "Against the model", columns: [{ header: "What cases do" }, { header: "Step" }, { header: "Cases", kind: "count" }, { header: "Share of the cases", kind: "percent" }],
      rows: [["What the model says", "", through, check.cases ? through / check.cases : null], ...(waiting ? [["Still running, as the model says so far", "", waiting, waiting / check.cases]] : []), ...check.kinds.flatMap(({ kind, steps }) => steps.map(({ step, cases }) => [KIND_WORDS[kind].replace(/^They (.)/u, (_, first: string) => first.toUpperCase()), kind === "stop" ? `after ${shown(step)}` : kind === "begin" ? `with ${shown(step)}` : step, cases, cases / check.cases])), ...(besides?.lines ?? []).map(({ words, name, cases: own }) => [words, name, own, check.cases ? own / check.cases : null]), ...[...fine ?? []].flatMap((key) => { const own = fineOf(key); return own ? [[`Taken as fine: ${fineWords({ kind: own.kind, steps: [own.step] }).replace(/^The/, "the").replace(/^Not/, "not")}`, own.step, null, null]] : []; }), ...some.map((one) => [`Taken as fine: ${someWords([one])[0].replace(/^The/, "the").replace(/^Not/, "not")}`, one.step, null, null])] },
    ...(rows.length ? [{ name: "Cases that differ", columns: [{ header: "Case" }, { header: "What it does otherwise" }], rows, size: rows.length }] : []),
  ];
}
