// Round RJ: which way the cases go at each choice of a drawn process, and whether it is the way the drawing says.
//
// "Ab 400.000 €?" stands in the drawing of a loan, with "ja" to a second vote. Whether loans of 400,000 are given without one is what
// whoever has such a drawing wants to know first, and a check of the steps alone does not see it: either way is one the model
// allows. What decides is read from the drawing (choice-words.ts), found among the log's columns, and held against each case.
import type { StepFigure } from "./bpmn-picture";
import { amountKind, amountTextOf, amountValues, type AmountColumn } from "./case-amounts";
import { NO_VALUE, saysOutcome } from "./case-columns";
import { MET, MISSED, NOT_FOR, RUNNING } from "./case-target";
import type { RuleResult } from "./case-rules";
import { foundRuleSlices, type FoundRule } from "./choice-found";
import { choiceTexts, conditionWords, meets, numberConditions, saysNo, saysYes, valuesSaid } from "./choice-words";
import type { FlatCases } from "./flat-cases";
import { modelFlow, type ChoiceBranch, type ModelChoice } from "./model-flow";
import { sameStep, wordStem } from "./model-steps";
import type { OwnModel } from "./own-model";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** What decides, as the log knows it: the way each case should go, by its place among the choice's ways, -1 where that is not said. */
export interface ChoiceRule { id: string; label: string; want: Int8Array; /** For each way what its cases have in the column: "400,000 or more". */ words: readonly (string | null)[]; /** What a case has in it. */ has: (index: number) => string; }
/** The cases that should go a way: how many went any, and which of them did not go this one. */
export interface WayKept { way: number; of: number; broken: readonly number[]; }
export interface ChoiceTaken {
  choice: ModelChoice;
  /** How many cases went some way, and how many each; null for a way the log cannot tell from another. A case that comes to it twice can go two. */
  came: number;
  went: readonly (number | null)[];
  /** The ways each case went, a bit for each. */
  ways: Int32Array;
  rule: ChoiceRule | null;
  /** By the columns that can decide it, the likeliest first. */
  columns: readonly { id: string; label: string }[];
  kept: readonly WayKept[];
  /** Round RK: by what they go in the log, where the drawing does not say, or its own limit is not the one. */
  found: FoundRule | null;
}
/** By hand: which column decides a choice, "" for none. */
export type ChoiceColumns = ReadonlyMap<string, string>;

const MOST_WAYS = 30;
/** Cases a way needs in the log for its column to be found by how the cases go; and how often they must go it. */
const ENOUGH = 5, AGREES = 0.7;
/** Round RK: from this share of the cases on that go another way than the drawing says it is asked what they go by. */
const ASTRAY = 0.01;

/** The way cases go at each choice, read on their steps. */
function* waysSlices(choices: readonly ModelChoice[], { names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">, running: Uint8Array): Slices<{ choice: ModelChoice; ways: Int32Array; told: boolean[] }[]> {
  const place = new Map(names.map((name, step) => [name, step])), size = offsets.length - 1;
  const all = choices.map((choice) => {
    // Which way a step tells of: none where several lead to it.
    const of = new Int32Array(names.length).fill(-1), leads = new Uint8Array(names.length);
    choice.branches.forEach(({ next }, way) => { for (const name of next.steps) { const step = place.get(name)!; of[step] = of[step] === -1 ? way : -2; } });
    for (const name of choice.from) leads[place.get(name)!] = 1;
    const over = choice.branches.flatMap(({ next }, way) => next.ends ? [way] : []), told = choice.branches.map((_, way) => of.includes(way) || over.length === 1 && over[0] === way);
    return { choice, of, leads, over: over.length === 1 ? over[0] : -1, told, ways: new Int32Array(size) };
  }).filter(({ choice, told }) => choice.branches.length <= MOST_WAYS && told.some(Boolean));
  yield* inChunks(size, (from, to) => {
    for (const { choice, of, leads, over, ways } of all) for (let index = from; index < to; index++) {
      let at = offsets[index], open = choice.first, went = 0;
      for (const end = offsets[index + 1]; at < end; at++) {
        const step = steps[at];
        if (open && of[step] !== -1) { if (of[step] >= 0) went |= 1 << of[step]; open = choice.several; }
        if (leads[step]) open = true;
      }
      if (open && !went && over >= 0 && running[index] !== RUNNING) went = 1 << over;
      ways[index] = went;
    }
  });
  return all;
}

const plain = (text: string) => text.trim().toLowerCase().replace(/[\s_-]+/g, " ");
/** Whether a text of the drawing speaks of a column: "Ab 400.000 € Darlehenssumme?" of "Darlehensbetrag" it does not know, "Amount > 5,000" of "Loan amount" it does. */
export function speaksOf(texts: readonly string[], label: string): boolean {
  const own = label.replace(/^\w+:/, "").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").split(/[^\p{L}]+/u).map(wordStem).filter(({ length }) => length >= 4);
  const said = texts.flatMap((text) => text.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").split(/[^\p{L}]+/u)).map(wordStem).filter(({ length }) => length >= 4);
  return own.some((word) => said.some((other) => other === word || word.includes(other) || other.includes(word)));
}
const MONEY = /[€$£]|\b(?:eur|usd|chf|gbp)\b/i;

interface Possible { rule: ChoiceRule; /** Named in the drawing; of the kind the drawing speaks of. */ named: boolean; fits: boolean; /** How often cases go the way it says, the ways counted alike; NaN where too few tell. */ agrees: number; }
/** How often the cases that should go a way go it. */
function agreement(want: Int8Array, ways: Int32Array, many: number): number {
  const of = new Int32Array(many), kept = new Int32Array(many);
  want.forEach((way, index) => { if (way >= 0 && ways[index]) { of[way]++; if (ways[index] >> way & 1) kept[way]++; } });
  const shares = [...of].flatMap((cases, way) => cases >= ENOUGH ? [kept[way] / cases] : []);
  return shares.length > 1 ? shares.reduce((sum, share) => sum + share, 0) / shares.length : NaN;
}

function byNumber({ choice, ways }: { choice: ModelChoice; ways: Int32Array }, columns: readonly AmountColumn[]): Possible[] {
  const asked = numberConditions(choice);
  if (!asked) return [];
  const texts = choiceTexts(choice), money = texts.some((text) => MONEY.test(text)), words = asked.map((one) => one && conditionWords(one));
  return columns.flatMap((column) => {
    if (column.running || column.against) return [];
    const values = amountValues(column, { how: column.likely ?? "last" }), want = Int8Array.from(values, (value) => { if (Number.isNaN(value)) return -1; let found = -1; for (let way = 0; way < asked.length; way++) if (asked[way] && meets(asked[way]!, value)) { if (found >= 0) return -1; found = way; } return found; });
    // A number no case lies on the other side of is one of another thing.
    if (new Set(want.filter((way) => way >= 0)).size < 2) return [];
    return [{ rule: { id: column.id, label: column.label, want, words, has: (index) => Number.isNaN(values[index]) ? "" : amountTextOf(column.label)(values[index]) }, named: speaksOf(texts, column.label), fits: !money || amountKind(column.label) === 2, agrees: agreement(want, ways, asked.length) }];
  });
}

function byValue({ choice, ways }: { choice: ModelChoice; ways: Int32Array }, { columns }: Pick<FlatCases, "columns">): Possible[] {
  const { branches, name } = choice, texts = choiceTexts(choice), yes = branches.length === 2 ? branches.findIndex((branch) => saysYes(branch.name)) : -1, asked = yes >= 0 && saysNo(branches[1 - yes].name) || yes >= 0 && !branches[1 - yes].name ? name.replace(/[\s?]+$/u, "") : null;
  const said = branches.map(valuesSaid), found: Possible[] = [];
  for (const [id, { label, values, of, late }] of columns ?? []) {
    // How it came out is known only after the choice.
    if (late || values.length < 2 || saysOutcome(label)) continue;
    const wayOf = values.map((value) => { if (asked) return plain(value) === plain(asked) || sameStep(value, asked) >= 0.85 ? yes : -1; const own = said.flatMap((names, way) => names.some((one) => plain(one) === plain(value) || sameStep(one, value) >= 0.85) ? [way] : []); return own.length === 1 ? own[0] : -1; });
    const known = new Set(wayOf.filter((way) => way >= 0));
    if (!known.size || known.size < 2 && branches.length !== 2) continue;
    // Of two ways the one that names no value is that of all others.
    const other = known.size === 1 && branches.length === 2 && (asked || said[1 - [...known][0]].length === 0) ? 1 - [...known][0] : -1;
    if (known.size < 2 && other < 0) continue;
    const want = Int8Array.from(of, (value) => value === NO_VALUE ? -1 : wayOf[value] >= 0 ? wayOf[value] : other);
    const words = branches.map((_, way) => { const own = values.filter((_, at) => wayOf[at] === way).map((value) => `“${value}”`); return own.length ? own.join(" or ") : way === other ? `not ${values.filter((_, at) => wayOf[at] >= 0).map((value) => `“${value}”`).join(" or ")}` : null; });
    found.push({ rule: { id, label, want, words, has: (index) => of[index] === NO_VALUE ? "" : values[of[index]] }, named: speaksOf(texts, label), fits: true, agrees: agreement(want, ways, branches.length) });
  }
  return found;
}

/** Every choice of the drawing the log can tell the ways of. */
export function* modelChoicesSlices(own: OwnModel, table: FlatCases, running: Uint8Array): Slices<ChoiceTaken[]> {
  if (!own.bpmn) return [];
  const taken: ChoiceTaken[] = [];
  for (const { choice, ways, told } of yield* waysSlices(modelFlow(own.bpmn, own.process, own.match, table.names).choices, table, running)) {
    yield;
    const counted = choice.branches.map(() => 0);
    let came = 0;
    for (const went of ways) if (went) { came++; for (let way = 0; way < counted.length; way++) if (went >> way & 1) counted[way]++; }
    if (!came) continue;
    const possible = [...byNumber({ choice, ways }, table.amounts?.columns ?? []), ...byValue({ choice, ways }, table)]
      .sort((a, b) => Number(b.named) - Number(a.named) || Number(b.fits) - Number(a.fits) || (b.agrees || 0) - (a.agrees || 0));
    const by = own.columns?.get(choice.id), only = possible.filter(({ fits }) => fits).length === 1;
    // Taken unasked: what the drawing names, or what the cases go by; of several amounts of money the one they go by.
    const rule = by === "" ? null : possible.find(({ rule: { id } }) => id === by)?.rule ?? possible.find(({ named, fits, agrees }) => named || fits && (agrees >= AGREES || only && !(agrees < 0.5)))?.rule ?? null;
    const kept = rule ? keptWays(rule, ways, told) : [], broken = kept.reduce((sum, one) => sum + one.broken.length, 0);
    // Where the drawing's limit is kept to nothing better is looked for.
    const other = !rule || broken >= ASTRAY * came ? yield* foundRuleSlices(ways, choice.branches.length, table) : null, found = other && (!rule || other.other.length <= broken / 2) ? other : null;
    taken.push({ choice, came, ways, went: counted.map((cases, way) => told[way] ? cases : null), rule, columns: possible.map(({ rule: { id, label } }) => ({ id, label })), kept, found });
  }
  return taken;
}
function keptWays({ want, words }: ChoiceRule, ways: Int32Array, told: readonly boolean[]): WayKept[] {
  return words.flatMap((said, way) => {
    if (said === null || !told[way]) return [];
    const broken: number[] = [];
    let of = 0;
    want.forEach((own, index) => { if (own === way && ways[index]) { of++; if (!(ways[index] >> way & 1)) broken.push(index); } });
    return of ? [{ way, of, broken }] : [];
  });
}

const count = (value: number) => value.toLocaleString("en-US");
const cases = (value: number) => `${count(value)} ${value === 1 ? "case" : "cases"}`;
/** "“ja”, to “Zweitvotum einholen”"; an arrow without a name by where it leads. */
export function wayWords({ name, to, next }: Pick<ChoiceBranch, "name" | "to"> & Partial<Pick<ChoiceBranch, "next">>): string {
  if (name) return to && (saysYes(name) || saysNo(name)) ? `“${name}”, to “${to}”` : `“${name}”`;
  // Round RN: past a step that may be left out, to the next that may be.
  const steps = [...next?.steps ?? []];
  return to ? `to “${to}”` : !steps.length ? "to the end" : steps.length > 2 ? "on to what comes next" : `on to ${steps.map((step) => `“${step}”`).join(" or ")}`;
}
/** What the choice is called: by its own text, or by the ways it leads. */
export const choiceName = ({ name, from }: Pick<ModelChoice, "name" | "from">): string => name ? `“${name}”` : from.size ? `The choice after ${[...from].slice(0, 2).map((step) => `“${step}”`).join(" or ")}` : "The first choice";
export const brokenAt = ({ kept }: Pick<ChoiceTaken, "kept">): number[] => [...new Set(kept.flatMap(({ broken }) => broken))].sort((a, b) => a - b);

/** "548 of 3,185 cases go “ja”, to “Zweitvotum einholen” (17%); 2,637 “nein” (83%)". */
export function waysWords({ choice: { branches }, came, went }: ChoiceTaken): string {
  const known = branches.flatMap((branch, way) => went[way] === null ? [] : [{ words: wayWords(branch), cases: went[way]! }]).sort((a, b) => b.cases - a.cases), shown = known.slice(0, 4), more = known.length - shown.length;
  return `Of ${cases(came)} ${shown.map(({ words, cases: own }, at) => `${count(own)} ${at ? "" : own === 1 ? "goes " : "go "}${words} (${shareText(own, came)})`).join(", ")}${more > 0 ? ` and ${count(more)} more ways` : ""}${known.reduce((sum, { cases: own }) => sum + own, 0) > came ? "; some come to it more than once" : ""}.`;
}
/** "71 of the 609 cases with Darlehensbetrag of 400,000 or more do not go “ja”, to “Zweitvotum einholen”." for each way not kept to, the most first; one sentence where all are. */
export function keptWords({ choice: { branches }, rule, kept }: ChoiceTaken): { broken: { way: number; words: string; cases: readonly number[] }[]; line: string | null } {
  if (!rule || !kept.length) return { broken: [], line: null };
  const broken = kept.filter((one) => one.broken.length).sort((a, b) => b.broken.length - a.broken.length).map(({ way, of, broken: own }) => ({ way, cases: own, words: `${count(own.length)} of the ${cases(of)} with ${valueWords(rule, way)} ${own.length === 1 ? "does" : "do"} not go ${wayWords(branches[way])}.` }));
  const all = kept.reduce((sum, { of }) => sum + of, 0), wrong = kept.reduce((sum, one) => sum + one.broken.length, 0);
  return { broken, line: `${wrong ? `${count(all - wrong)} of ${cases(all)} go` : all === 1 ? "The one case goes" : `All ${cases(all)} go`} the way ${rule.label} says.` };
}
/** Round RK: "In the log Darlehensbetrag decides: 548 of the 619 cases with 400,000 or more go “ja”, to “Zweitvotum einholen”, and 2,542 of the 2,542 with under 400,000 “nein”, to …"; null where nothing was found. */
export function foundWords({ choice: { branches }, rule, found }: Pick<ChoiceTaken, "choice" | "rule" | "found">): string | null {
  if (!found) return null;
  const sides = found.sides.flatMap(({ of, go }, way) => found.words[way] !== null && of ? [{ way, of, go }] : []).sort((a, b) => a.go - b.go || a.way - b.way), shown = sides.slice(0, 3), all = ({ of, go }: { of: number; go: number }) => of === go ? `all ${count(of)}` : `${count(go)} of the ${count(of)}`;
  const told = shown.map((one, at) => `${all(one)} ${at ? "" : "cases "}with ${found.words[one.way]} go ${wayWords(branches[one.way])}`), more = sides.length - shown.length;
  const lead = rule && rule.id === found.id && found.limit !== null ? `In the log ${rule.label} decides at another limit, ${found.limit.toLocaleString("en-US", { maximumFractionDigits: 6 })}` : rule ? `In the log it is rather ${found.label} that decides` : `In the log ${found.label} decides`;
  return `${lead}: ${told.length > 1 ? `${told.slice(0, -1).join(", ")} and ${told[told.length - 1]}` : told[0]}${more > 0 ? `, and so on for ${count(more)} more ${more === 1 ? "way" : "ways"}` : ""}.`;
}
/** The cases that go otherwise than nearly all with the same value. */
export const foundOtherWords = ({ found }: Pick<ChoiceTaken, "found">): string => `cases that go another way than most with their ${found!.label}`;

const valueWords = ({ label, words }: ChoiceRule, way: number) => `${label} ${words[way]!.startsWith("“") || words[way]!.startsWith("not ") ? "" : "of "}${words[way]}`;
/** The cases meant, as a filter and the comparison name them. */
export const brokenWords = ({ choice: { branches }, rule }: ChoiceTaken, way: number | null): string => way === null || !rule ? "cases that go another way than the model says" : `cases with ${valueWords(rule, way)} that do not go ${wayWords(branches[way])}`;

/**
 * The choice as a rule the cases are held to, for with which value it is broken most often and since when. Round RL: a case that has
 * not come to it yet says nothing of how it will go: taken for one that may yet go wrong, a change of the last weeks was never told.
 */
export function choiceRule({ rule, ways, kept }: ChoiceTaken): RuleResult {
  const broken = brokenAt({ kept }), wrong = new Set(broken), asked = new Set(kept.map(({ way }) => way));
  const met = Int8Array.from(ways, (went, index) => wrong.has(index) ? MISSED : !rule || !asked.has(rule.want[index]) ? NOT_FOR : went ? MET : NOT_FOR);
  return { rule: { kind: "has", a: "", b: "" }, met, kept: { met: met.reduce((sum, how) => sum + Number(how === MET), 0), missed: broken.length }, broken, how: null, groups: null, missing: null, cut: 0 };
}

/** On the drawing: how many cases go each way, by the arrow's id, and at a choice how many go the wrong one. */
export function choiceFigures(taken: readonly ChoiceTaken[]): { nodes: Map<string, StepFigure>; lines: Map<string, string> } {
  const nodes = new Map<string, StepFigure>(), lines = new Map<string, string>();
  for (const one of taken) {
    const { choice, came, went } = one, broken = brokenAt(one).length, { broken: words, line } = keptWords(one);
    choice.branches.forEach(({ id }, way) => { if (went[way] !== null) lines.set(id, shareText(went[way]!, came)); });
    nodes.set(choice.id, { figure: null, wrong: broken ? `${count(broken)} other way` : null, tint: 0, absent: false, title: [choice.name || "A choice", waysWords(one), ...words.map((own) => own.words), ...(line ? [line] : []), ...(one.found ? [foundWords(one)!] : [])].join("\n") });
  }
  return { nodes, lines };
}

/** The choices for a workbook: how many cases go each way, and each case that goes another than the model says. */
export function choiceTables(taken: readonly ChoiceTaken[], traces: readonly Trace[]): SheetTable[] {
  if (!taken.length) return [];
  const wrong = taken.flatMap((one) => one.kept.flatMap(({ way, broken }) => broken.map((index) => [traces[index].case_id, one.choice.name, `${one.rule!.label}: ${one.rule!.has(index)}`, wayWords(one.choice.branches[way]), one.choice.branches.filter((_, other) => one.ways[index] >> other & 1).map(wayWords).join("; ")])));
  return [
    { name: "The model's choices", columns: [{ header: "Choice" }, { header: "Way" }, { header: "Cases", kind: "count" }, { header: "Share of the cases", kind: "percent" }, { header: "For cases with" }, { header: "Of these go another way", kind: "count" }, { header: "In the log these have" }],
      rows: taken.flatMap((one) => one.choice.branches.map((branch, way) => { const kept = one.kept.find((own) => own.way === way); return [one.choice.name, wayWords(branch), one.went[way], one.went[way] === null ? null : one.went[way]! / one.came, one.rule?.words[way] ? valueWords(one.rule, way) : "", kept ? kept.broken.length : null, one.found?.words[way] ? `${one.found.label}: ${one.found.words[way]}` : ""]; })) },
    ...(wrong.length ? [{ name: "Another way", columns: [{ header: "Case" }, { header: "Choice" }, { header: "It has" }, { header: "The model says" }, { header: "It went" }], rows: wrong }] : []),
  ];
}
