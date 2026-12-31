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
import { choiceTexts, conditionWords, meets, numberConditions, numbersSaid, saysNo, saysYes, valuesSaid } from "./choice-words";
import type { FlatCases } from "./flat-cases";
import { besideNumber, conditionParts, namedColumns, saidValues, saysMore, stepWords } from "./for-whom";
import { modelFlow, ownSteps, type ChoiceBranch, type ModelChoice } from "./model-flow";
import { sameStep, wordStem } from "./model-steps";
import type { OwnModel } from "./own-model";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** What decides, as the log knows it: the way each case should go, by its place among the choice's ways, -1 where that is not said. */
export interface ChoiceRule { id: string; label: string; want: Int8Array; /** For each way what its cases have in the column: "400,000 or more". */ words: readonly (string | null)[]; /** What a case has in it. */ has: (index: number) => string; /** Round RS: several columns decide together; the words name them. */ several?: true; /** What is said of the cases and found in no column. */ unknown?: readonly string[]; }
/** The cases that should go a way: how many went any, and which of them did not go this one. */
export interface WayKept { way: number; of: number; broken: readonly number[]; /** Round RT: so many go another way, and that is taken as fine. */ fine?: number; }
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
/** Round RR: a limit nobody keeps to agrees with the ways as often as a column that has nothing to do with them, half the time: the log's one sum of money is taken all the same. */
const UNKEPT = 0.4;
/** Round RK: from this share of the cases on that go another way than the drawing says it is asked what they go by. */
const ASTRAY = 0.01;

/** Which way a step of the log tells of at a choice. */
interface Telling { /** By the step: the way, -1 for none, -2 where several lead to it. */ of: Int32Array; /** How surely: 2 for a step right behind the choice that only this way has, 1 for one of its further steps, 0 for one the others come to later. The less sure ones tell only where no surer one was done. */ surely: Uint8Array; /** 1 for a step no case comes to but through the choice. */ sure: Uint8Array; }
/**
 * Round RR: what tells the ways apart. It was only the step right after the choice: "over 25,000: second approval" is followed by
 * "Price difference queried", which one case in ten needs, and the 220 invoices over 25,000 paid without a second approval were
 * said nothing of. Any step further on tells as well: one only this way comes to, or one that comes after all of them, of the way
 * that has no step of its own.
 */
function tellingOf({ branches, from, earlier, around }: ModelChoice, names: readonly string[], place: ReadonlyMap<string, number>): Telling {
  const of = new Int32Array(names.length).fill(-1), surely = new Uint8Array(names.length), sure = new Uint8Array(names.length);
  branches.forEach(({ next }, way) => { for (const name of next.steps) { const step = place.get(name)!; of[step] = of[step] === -1 ? way : -2; } });
  const bare = branches.flatMap((own, way) => own.far.size && !ownSteps(branches, own).length ? [way] : []), round = bare.length === 1 ? bare[0] : -1;
  for (const name of new Set(branches.flatMap(({ far }) => [...far]))) {
    const step = place.get(name)!, comes = branches.flatMap(({ far }, way) => far.has(name) ? [way] : []);
    // What stands before the choice too says nothing of where the case went.
    const next = of[step] !== -1;
    if (!next && !from.has(name) && !earlier.has(name)) of[step] = comes.length === 1 ? comes[0] : comes.includes(round) ? round : -1;
    if (of[step] >= 0) { surely[step] = comes.length > 1 ? 0 : next ? 2 : 1; sure[step] = Number(!around.has(name)); }
  }
  return { of, surely, sure };
}

/** The way cases go at each choice, read on their steps. */
function* waysSlices(choices: readonly ModelChoice[], { names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">, running: Uint8Array): Slices<{ choice: ModelChoice; ways: Int32Array; told: boolean[] }[]> {
  const place = new Map(names.map((name, step) => [name, step])), size = offsets.length - 1;
  const all = choices.map((choice) => {
    const telling = tellingOf(choice, names, place), { of } = telling, leads = new Uint8Array(names.length), before = new Uint8Array(names.length);
    for (const name of choice.from) leads[place.get(name)!] = 1;
    for (const name of choice.earlier) before[place.get(name)!] = 1;
    const over = choice.branches.flatMap(({ next }, way) => next.ends ? [way] : []), told = choice.branches.map((_, way) => of.includes(way) || over.length === 1 && over[0] === way);
    return { choice, ...telling, leads, before, over: over.length === 1 ? over[0] : -1, told, ways: new Int32Array(size), nexts: choice.branches.map(({ next }) => new Set([...next.steps].map((name) => place.get(name)!))), come: [0, 0] };
  }).filter(({ choice, told }) => choice.branches.length <= MOST_WAYS && told.some(Boolean));
  yield* inChunks(size, (from, to) => {
    for (const { choice, of, surely, sure, leads, before, over, ways, nexts, come } of all) for (let index = from; index < to; index++) {
      // `maybe`: the way a less sure step tells of, until a surer one is done; `told`: since the case came here last.
      let at = offsets[index], open = choice.first, went = 0, maybe = -1, told = false, begun = false, by = 0, here = choice.first;
      for (const end = offsets[index + 1]; at < end; at++) {
        const step = steps[at], way = of[step];
        // Whoever left out the step right before the choice has been here all the same, once at a step there is no other way to.
        if (way !== -1 && (open || way >= 0 && begun && !went && maybe < 0 && sure[step] || way >= 0 && maybe >= 0 && surely[step] > surely[by])) {
          if (way >= 0 && surely[step] < 2) { if (!told) { maybe = way; by = step; } } else if (way >= 0) { went |= 1 << way; maybe = -1; told = true; }
          open = choice.several;
        }
        if (before[step]) begun = true;
        if (leads[step]) {
          // Done before the case came here at all, a step tells of its way only where it is one of that way alone.
          if (here) { if (maybe >= 0) went |= 1 << maybe; told = false; } else told = went !== 0;
          maybe = -1; here = open = true;
        }
      }
      if (maybe >= 0) { went |= 1 << maybe; come[Number(!nexts[maybe].has(by))]++; }
      if (open && !went && over >= 0 && running[index] !== RUNNING) went = 1 << over;
      ways[index] = went;
    }
  });
  // Where most of those that go round do the step that comes next it is named by that one.
  return all.map(({ choice, ways, told, come: [next, later] }) => ({ choice: next >= later ? { ...choice, branches: choice.branches.map(({ past: _, ...own }) => own) } : choice, ways, told }));
}

const plain = (text: string) => text.trim().toLowerCase().replace(/[\s_-]+/g, " ");
/** Whether a text of the drawing speaks of a column: "Ab 400.000 € Darlehenssumme?" of "Darlehensbetrag" it does not know, "Amount > 5,000" of "Loan amount" it does. */
export function speaksOf(texts: readonly string[], label: string): boolean {
  const own = label.replace(/^\w+:/, "").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").split(/[^\p{L}]+/u).map(wordStem).filter(({ length }) => length >= 4);
  const said = texts.flatMap((text) => text.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").split(/[^\p{L}]+/u)).map(wordStem).filter(({ length }) => length >= 4);
  return own.some((word) => said.some((other) => other === word || word.includes(other) || other.includes(word)));
}
const MONEY = /[€$£]|\b(?:eur|usd|chf|gbp)\b/i;

interface Possible { rule: ChoiceRule; /** Named in the drawing; of the kind the drawing speaks of; a sum of money. */ named: boolean; fits: boolean; money?: boolean; /** Round RS: as many things as it accounts for of those said ("above 50,000, not framework orders"). */ said?: number; /** How often cases go the way it says, the ways counted alike; NaN where too few tell. */ agrees: number; }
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
    return [{ rule: { id: column.id, label: column.label, want, words, has: (index) => Number.isNaN(values[index]) ? "" : amountTextOf(column.label)(values[index]) }, named: speaksOf(texts, column.label), fits: !money || amountKind(column.label) === 2, money: amountKind(column.label) === 2, agrees: agreement(want, ways, asked.length) }];
  });
}

function byValue({ choice, ways }: { choice: ModelChoice; ways: Int32Array }, { columns, names: steps }: Pick<FlatCases, "columns" | "names">): Possible[] {
  const { branches, name } = choice, texts = choiceTexts(choice), yes = branches.length === 2 ? branches.findIndex((branch) => saysYes(branch.name)) : -1, asked = yes >= 0 && saysNo(branches[1 - yes].name) || yes >= 0 && !branches[1 - yes].name ? name.replace(/[\s?]+$/u, "") : null;
  const said = branches.map(valuesSaid), found: Possible[] = [], words_ = stepWords(steps);
  for (const [id, { label, values, of, late }] of columns ?? []) {
    // How it came out is known only after the choice.
    if (late || values.length < 2 || saysOutcome(label)) continue;
    // Round RS: "Standard changes" is the way of those with Change type "Standard".
    const spoken = asked ? null : branches.map((branch, way) => said[way].length && !numbersSaid(branch.name) ? new Set(saidValues(branch.name, [{ id, label, values }], words_)[0]?.values ?? []) : null);
    const wayOf = values.map((value) => { if (asked) return plain(value) === plain(asked) || sameStep(value, asked) >= 0.85 ? yes : -1; const own = said.flatMap((names, way) => names.some((one) => plain(one) === plain(value) || sameStep(one, value) >= 0.85) || spoken![way]?.has(value) ? [way] : []); return own.length === 1 ? own[0] : -1; });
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

/** What of a condition one column tells: for each case 1 where it is so, 0 where not, -1 where the case has no value. */
interface PartTold { id: string; label: string; is: Int8Array; so: string; not: string; has: (index: number) => string; }
const listedValues = (values: readonly string[]) => values.map((value) => `“${value}”`).join(" or ");
/**
 * Round RS: a condition of several parts, or one that says who is excepted: "Above 50,000 EUR, not framework orders?", "Not standard
 * changes?", "High-risk changes?". Each part is looked for in the log's columns, and a case goes the way it says where all are so.
 */
function bySaid({ choice, ways }: { choice: ModelChoice; ways: Int32Array }, { columns, amounts, names }: Pick<FlatCases, "columns" | "amounts" | "names">, plainOnes: ReadonlySet<string>): Possible[] {
  const { branches, name, note = "" } = choice, yes = branches.length === 2 ? branches.findIndex((branch) => saysYes(branch.name)) : -1;
  if (yes < 0 || !(saysNo(branches[1 - yes].name) || !branches[1 - yes].name)) return [];
  const read = (text: string) => conditionParts(text).flatMap((part) => saysMore(part.text) && !part.not ? [{ ...part, number: true }, { text: besideNumber(part.text), not: false, number: false, beside: true }] : [{ ...part, number: numbersSaid(part.text) !== null }]) as { text: string; not: boolean; number: boolean; /** Said beside a number: "Invoice total" may as well be what the column is called. */ beside?: true }[];
  const parts = [name, note].map(read).find((all) => all.length > 0) ?? [];
  if (!parts.length || parts.length === 1 && parts[0].number && !parts[0].not) return [];
  const known = stepWords(names), asked = namedColumns({ columns }), size = ways.length;
  const agreed = (is: Int8Array) => agreement(Int8Array.from(is, (one) => one < 0 ? -1 : one ? yes : 1 - yes), ways, 2);
  const told: PartTold[][] = [], unknown: string[] = [];
  let before: { id: string; values: readonly string[]; not: boolean; at: number } | null = null, sure = false;
  const byColumn = (id: string, values: readonly string[], not: boolean): PartTold => {
    const { label, values: all, of } = columns!.get(id)!, meant = new Set(values), takes = all.map((value) => meant.has(value) !== not), some = takes.reduce((sum, own) => sum + Number(own), 0);
    // Whichever is said in fewer values: "not “None”" rather than all the others.
    const own = all.filter((_, at) => takes[at]), others = all.filter((_, at) => !takes[at]), so = !not && own.length <= Math.max(2, others.length), words = so ? listedValues(own) : `not ${listedValues(others)}`, less = so ? `not ${listedValues(own)}` : listedValues(others);
    return { id, label, is: Int8Array.from(of, (value) => value === NO_VALUE ? -1 : Number(takes[value])), so: some ? words : "no value", not: less, has: (index) => of[index] === NO_VALUE ? "" : all[of[index]] };
  };
  for (const part of parts) {
    if (part.number) {
      const found = byNumber({ choice: { ...choice, name: part.text, note: "" }, ways }, amounts?.columns ?? []).sort((a, b) => Number(b.named) - Number(a.named) || Number(b.fits) - Number(a.fits) || (b.agrees || 0) - (a.agrees || 0));
      if (!found.length) { unknown.push(part.text); continue; }
      told.push(found.map(({ rule }): PartTold => ({ id: rule.id, label: rule.label, is: Int8Array.from(rule.want, (way) => way < 0 ? -1 : Number((way === yes) !== part.not)), so: `of ${rule.words[part.not ? 1 - yes : yes]}`, not: `of ${rule.words[part.not ? yes : 1 - yes]}`, has: rule.has })));
      before = null;
      continue;
    }
    const found = saidValues(part.text, asked, known);
    // "Not interns, contractors": the second is excepted as well.
    const same = before && !part.not ? found.find(({ id }) => id === before!.id) : undefined;
    if (same) { const both: string[] = [...new Set([...before!.values, ...same.values])]; before = { ...before!, values: both }; told[before.at] = [byColumn(before.id, both, before.not)]; continue; }
    if (!found.length) { if (!part.beside) unknown.push(part.text); continue; }
    if (found.length === 1 || found[0].sure > found[1].sure) sure = true;
    const own = found.map(({ id, values, sure: like }) => ({ like, part: byColumn(id, values, part.not) })).map((one) => ({ ...one, agrees: agreed(one.part.is) })).sort((a, b) => b.like - a.like || (b.agrees || 0) - (a.agrees || 0));
    before = { id: own[0].part.id, values: found.find(({ id }) => id === own[0].part.id)!.values, not: part.not, at: told.length };
    told.push(own.map(({ part: one }) => one));
  }
  if (!told.length || parts[0].number && !parts[0].not && told.length === 1 && !unknown.length && told[0][0].so.startsWith("of ")) return [];
  // The part that several columns may be meant by is given each of them, the others the likeliest.
  const open = Math.max(0, told.findIndex((all) => all.length > 1)), combined = told[open].map((one) => told.map((all, at) => at === open ? one : all[0]));
  return combined.flatMap((all): Possible[] => {
    const want = new Int8Array(size);
    for (let index = 0; index < size; index++) { let is = 1; for (const { is: own } of all) { if (own[index] === 0) { is = 0; break; } if (own[index] < 0) is = -1; } want[index] = is < 0 ? -1 : is ? yes : 1 - yes; }
    if (new Set(want.filter((way) => way >= 0)).size < 2) return [];
    const one = all.length === 1 ? all[0] : null, several = all.length > 1, words = branches.map((_, way) => one ? way === yes ? one.so : one.not : all.map(({ label, so, not }) => `${label} ${way === yes ? so : not}`).join(way === yes ? " and " : " or ")), agrees = agreement(want, ways, 2);
    const id = [...new Set(all.map(({ id: own }) => own))].join(" + ");
    // What is found word for word is found already.
    if (one && plainOnes.has(id) && !unknown.length && !parts[0].not) return [];
    return [{ rule: { id, label: [...new Set(all.map(({ label }) => label))].join(" and "), want, words: one ? words.map((said) => said.replace(/^of /, "")) : words, has: (index) => one ? one.has(index) : all.map(({ label, has }) => `${label} ${has(index) || "–"}`).join(", "), ...(several ? { several: true as const } : {}), ...(unknown.length ? { unknown } : {}) }, named: several || sure || parts[0].number, fits: true, agrees, said: all.length }];
  });
}

/** Round RT: which of a log's cases some words with a number mean, "orders above 10,000 EUR, not framework orders": 1 for those, -1 where the log does not say; null where no column has it, or several may. */
export function casesSaid(text: string, table: FlatCases): { is: Int8Array; words: string } | null {
  const none = new Set<string>(), way = (name: string): ChoiceBranch => ({ id: name, name, condition: "", next: { steps: none, ends: false }, to: null, far: none }), choice: ModelChoice = { id: "", name: text, several: false, branches: [way("yes"), way("no")], from: none, first: true, earlier: none, around: none };
  const asked = { choice, ways: new Int32Array(table.offsets.length - 1) }, not = /^(?:not|nicht)\s+(.*)$/iu.exec(text), plainly = not ? [] : byNumber(asked, table.amounts?.columns ?? []), possible = [...bySaid(asked, table, new Set()).filter(({ rule: { unknown } }) => !unknown), ...plainly];
  const several = possible.filter(({ said = 0 }) => said > 1), left = several.length ? several : possible, named = left.filter((one) => one.named && (one.said !== undefined || one.fits)), fits = left.filter(({ fits: own }) => own), money = fits.filter((one) => one.money), found = named[0] ?? (fits.length === 1 ? fits[0] : money.length === 1 ? money[0] : null);
  return found && found.rule.words[0] !== null ? { is: Int8Array.from(found.rule.want, (own) => own < 0 ? -1 : own === 0 ? 1 : 0), words: valueWords(found.rule, 0) } : null;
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
    const plainly = [...byNumber({ choice, ways }, table.amounts?.columns ?? []), ...byValue({ choice, ways }, table)], together = bySaid({ choice, ways }, table, new Set(plainly.map(({ rule: { id } }) => id))), taken_ = new Set(together.map(({ rule: { id } }) => id));
    const possible = [...plainly.filter(({ rule: { id } }) => !taken_.has(id)), ...together]
      .sort((a, b) => (b.said ?? 0) - (a.said ?? 0) || Number(b.named) - Number(a.named) || Number(b.fits) - Number(a.fits) || (b.agrees || 0) - (a.agrees || 0));
    const by = own.columns?.get(choice.id), only = possible.filter(({ fits }) => fits).length === 1;
    // Taken unasked: what the drawing names, or what the cases go by; of several amounts of money the one they go by.
    const rule = by === "" ? null : possible.find(({ rule: { id } }) => id === by)?.rule ?? possible.find(({ named, fits, money, agrees }) => named || fits && (agrees >= AGREES || only && !(agrees < (money ? UNKEPT : 0.5))))?.rule ?? null;
    const kept = (rule ? keptWays(rule, ways, told) : []).map((one) => one.broken.length && own.columns?.get(fineWayKey(choice.id, one.way)) === "" ? { ...one, broken: [], fine: one.broken.length } : one), broken = kept.reduce((sum, one) => sum + one.broken.length, 0);
    // Where the drawing's limit is kept to nothing better is looked for.
    const other = !rule || broken >= ASTRAY * came ? yield* foundRuleSlices(ways, choice.branches.length, table) : null, found = other && (!rule || other.other.length <= broken / 2) ? other : null;
    taken.push({ choice, came, ways, went: counted.map((cases, way) => told[way] ? cases : null), rule, columns: possible.map(({ rule: { id, label } }) => ({ id, label })), kept, found });
  }
  return taken;
}
/** Round RT: under which key it is kept that cases that should go a way need not: "small orders may have the approval all the same". Among the columns, so that the model's file and the next export have it too. */
export const fineWayKey = (choice: string, way: number): string => `${choice} way ${way}`;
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
export function wayWords({ name, to, next, past }: Pick<ChoiceBranch, "name" | "to"> & Partial<Pick<ChoiceBranch, "next" | "past">>): string {
  if (name && past && (saysYes(name) || saysNo(name))) return `“${name}”, past “${past}”`;
  if (name) return to && (saysYes(name) || saysNo(name)) ? `“${name}”, to “${to}”` : `“${name}”`;
  // Round RN: past a step that may be left out, to the next that may be.
  const steps = [...next?.steps ?? []];
  return to ? `to “${to}”` : !steps.length ? "to the end" : steps.length > 2 ? "on to what comes next" : `on to ${steps.map((step) => `“${step}”`).join(" or ")}`;
}
/**
 * Round RT: "46 of the 2,338 cases with Change type “Standard” do not go “no”, to “The change is scheduled”" had to be read twice to
 * find that they have an approval nobody asked for. Where one of two ways is a step more and the other goes round it, it is told by
 * the step: who has none, and who has it all the same. `alone`: the way has no other step.
 */
function stepMore({ branches, earlier }: Pick<ModelChoice, "branches" | "earlier">): { way: number; step: string; alone: boolean } | null {
  if (branches.length !== 2) return null;
  const own = branches.map((branch) => ownSteps(branches, branch)), way = own.findIndex((steps) => steps.length > 0), step = way < 0 || own[1 - way].length ? null : onlyFirst(branches[way], own[way], earlier);
  return step === null ? null : { way, step, alone: own[way].length === 1 };
}
/** The step a way begins with, where it is one, no other way has it and it does not stand before the choice too. */
const onlyFirst = ({ next }: Pick<ChoiceBranch, "next">, own: readonly string[], earlier: ReadonlySet<string>): string | null => { const [first] = next.steps; return next.steps.size === 1 && !next.ends && own.includes(first) && !earlier.has(first) ? first : null; };
/** What cases that go a way do, and what those do that should and do not: "have “CAB approval”", "have no “CAB approval”"; of `many` cases or one. */
function goWords(choice: ModelChoice, way: number, many: boolean): string {
  const more = stepMore(choice);
  if (!more) return `${many ? "go" : "goes"} ${wayWords(choice.branches[way])}`;
  return more.alone ? `${many ? "have" : "has"} ${way === more.way ? "" : "no "}“${more.step}”` : way === more.way ? `${many ? "go" : "goes"} on to “${more.step}”` : `${many ? "do" : "does"} not go on to “${more.step}”`;
}
function astrayWords(choice: ModelChoice, way: number, many: boolean): string {
  const more = stepMore(choice), { branches, earlier } = choice;
  if (more) return way === more.way ? goWords(choice, 1 - way, many) : `${goWords(choice, 1 - way, many)} all the same`;
  const step = onlyFirst(branches[way], ownSteps(branches, branches[way]), earlier);
  return step !== null ? `${many ? "do" : "does"} not go on to “${step}”` : `${many ? "do" : "does"} not go ${wayWords(branches[way])}`;
}
/** What the choice is called: by its own text, or by the ways it leads. */
export const choiceName = ({ name, from }: Pick<ModelChoice, "name" | "from">): string => name ? `“${name}”` : from.size ? `The choice after ${[...from].slice(0, 2).map((step) => `“${step}”`).join(" or ")}` : "The first choice";
export const brokenAt = ({ kept }: Pick<ChoiceTaken, "kept">): number[] => [...new Set(kept.flatMap(({ broken }) => broken))].sort((a, b) => a - b);

/** "548 of 3,185 cases go “ja”, to “Zweitvotum einholen” (17%); 2,637 “nein” (83%)". */
export function waysWords({ choice, came, went }: ChoiceTaken): string {
  const { branches } = choice, step = stepMore(choice);
  if (step && went[0] !== null && went[1] !== null) { const does = went[step.way]!, not = went[1 - step.way]!; return `Of ${cases(came)} ${count(does)} ${goWords(choice, step.way, does !== 1)} (${shareText(does, came)}), ${count(not)} ${not === 1 ? "does" : "do"} not${does + not > came ? "; some come to it more than once" : ""}.`; }
  const known = branches.flatMap((branch, way) => went[way] === null ? [] : [{ words: wayWords(branch), cases: went[way]! }]).sort((a, b) => b.cases - a.cases), shown = known.slice(0, 4), more = known.length - shown.length;
  return `Of ${cases(came)} ${shown.map(({ words, cases: own }, at) => `${count(own)} ${at ? "" : own === 1 ? "goes " : "go "}${words} (${shareText(own, came)})`).join(", ")}${more > 0 ? ` and ${count(more)} more ways` : ""}${known.reduce((sum, { cases: own }) => sum + own, 0) > came ? "; some come to it more than once" : ""}.`;
}
/** "71 of the 609 cases with Darlehensbetrag of 400,000 or more do not go “ja”, to “Zweitvotum einholen”." for each way not kept to, the most first; one sentence where all are. */
export function keptWords({ choice, rule, kept }: ChoiceTaken): { broken: { way: number; words: string; cases: readonly number[] }[]; line: string | null } {
  if (!rule || !kept.length) return { broken: [], line: null };
  const broken = kept.filter((one) => one.broken.length).sort((a, b) => b.broken.length - a.broken.length).map(({ way, of, broken: own }) => ({ way, cases: own, words: `${count(own.length)} of the ${cases(of)} with ${valueWords(rule, way)} ${astrayWords(choice, way, own.length !== 1)}.` }));
  const all = kept.reduce((sum, { of }) => sum + of, 0), wrong = kept.reduce((sum, one) => sum + one.broken.length, 0);
  return { broken, line: `${wrong ? `${count(all - wrong)} of ${cases(all)} go` : all === 1 ? "The one case goes" : `All ${cases(all)} go`} the way ${rule.label} ${rule.several ? "say" : "says"}${kept.some(({ fine }) => fine) ? " or as is taken as fine" : ""}.${unknownWords(rule)}` };
}
/** Round RT: "46 with Change type “Standard” have “CAB approval” all the same": what is taken as fine at a choice. */
export const fineWays = ({ choice, rule, kept }: Pick<ChoiceTaken, "choice" | "rule" | "kept">): { way: number; words: string }[] => rule ? kept.flatMap(({ way, fine }) => fine ? [{ way, words: `${count(fine)} with ${valueWords(rule, way)} ${astrayWords(choice, way, fine !== 1)}` }] : []) : [];
/** Round RS: "“low-value parts” is no value of the log": the others of what is said decide alone. */
const unknownWords = ({ unknown }: ChoiceRule) => unknown?.length ? ` Which cases are “${unknown.join("”, “")}” no column of the log says, so this is not looked at.` : "";
/** What a case has in what decides. */
export const hasWords = (rule: ChoiceRule, index: number): string => rule.several ? rule.has(index) : `${rule.label} ${rule.has(index)}`;
/** Round RK: "In the log Darlehensbetrag decides: 548 of the 619 cases with 400,000 or more go “ja”, to “Zweitvotum einholen”, and 2,542 of the 2,542 with under 400,000 “nein”, to …"; null where nothing was found. */
export function foundWords({ choice, rule, found }: Pick<ChoiceTaken, "choice" | "rule" | "found">): string | null {
  if (!found) return null;
  const sides = found.sides.flatMap(({ of, go }, way) => found.words[way] !== null && of ? [{ way, of, go }] : []).sort((a, b) => a.go - b.go || a.way - b.way), shown = sides.slice(0, 3), all = ({ of, go }: { of: number; go: number }) => of === go ? `all ${count(of)}` : `${count(go)} of the ${count(of)}`;
  const told = shown.map((one, at) => `${all(one)} ${at ? "" : "cases "}with ${found.words[one.way]} ${goWords(choice, one.way, one.go !== 1)}`), more = sides.length - shown.length;
  const lead = rule && rule.id === found.id && found.limit !== null ? `In the log ${rule.label} decides at another limit, ${found.limit.toLocaleString("en-US", { maximumFractionDigits: 6 })}` : rule ? `In the log it is rather ${found.label} that decides` : `In the log ${found.label} decides`;
  return `${lead}: ${told.length > 1 ? `${told.slice(0, -1).join(", ")} and ${told[told.length - 1]}` : told[0]}${more > 0 ? `, and so on for ${count(more)} more ${more === 1 ? "way" : "ways"}` : ""}.`;
}
/** The cases that go otherwise than nearly all with the same value. */
export const foundOtherWords = ({ found }: Pick<ChoiceTaken, "found">): string => `cases that go another way than most with their ${found!.label}`;

const valueWords = ({ label, words, several }: ChoiceRule, way: number) => several ? words[way]! : `${label} ${words[way]!.startsWith("“") || words[way]!.startsWith("not ") ? "" : "of "}${words[way]}`;
/** The cases meant, as a filter and the comparison name them. */
export const brokenWords = ({ choice, rule }: ChoiceTaken, way: number | null): string => way === null || !rule ? "cases that go another way than the model says" : `cases with ${valueWords(rule, way)} that ${astrayWords(choice, way, true)}`;
/** Round RT: what the cases that do not go a way do, short: "no “Quotes obtained”"; the choice's name where they go another. */
export function astrayShort(choice: ModelChoice, way: number): string {
  const more = stepMore(choice);
  return more?.alone ? way === more.way ? `no “${more.step}”` : `“${more.step}” all the same` : choiceName(choice);
}
/** Round RT: what one of these cases does: "Amount EUR 12,000: no “Quotes obtained”". */
export function strayCaseWords({ choice, rule, ways }: Pick<ChoiceTaken, "choice" | "rule" | "ways">, index: number): string {
  const { branches } = choice, want = rule!.want[index], more = stepMore(choice);
  return `${hasWords(rule!, index)}: ${more?.alone ? want === more.way ? `no “${more.step}”` : `“${more.step}” all the same` : `${branches.filter((_, way) => ways[index] >> way & 1).map(wayWords).join(" and ")}, not ${wayWords(branches[want])}`}`;
}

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
  const wrong = taken.flatMap((one) => one.kept.flatMap(({ way, broken }) => broken.map((index) => [traces[index].case_id, one.choice.name, one.rule!.several ? one.rule!.has(index) : `${one.rule!.label}: ${one.rule!.has(index)}`, wayWords(one.choice.branches[way]), one.choice.branches.filter((_, other) => one.ways[index] >> other & 1).map(wayWords).join("; ")])));
  return [
    { name: "The model's choices", columns: [{ header: "Choice" }, { header: "Way" }, { header: "Cases", kind: "count" }, { header: "Share of the cases", kind: "percent" }, { header: "For cases with" }, { header: "Of these go another way", kind: "count" }, { header: "In the log these have" }],
      rows: taken.flatMap((one) => one.choice.branches.map((branch, way) => { const kept = one.kept.find((own) => own.way === way); return [one.choice.name, wayWords(branch), one.went[way], one.went[way] === null ? null : one.went[way]! / one.came, one.rule?.words[way] ? valueWords(one.rule, way) : "", kept ? kept.broken.length : null, one.found?.words[way] ? `${one.found.label}: ${one.found.words[way]}` : ""]; })) },
    ...(wrong.length ? [{ name: "Another way", columns: [{ header: "Case" }, { header: "Choice" }, { header: "It has" }, { header: "The model says" }, { header: "It went" }], rows: wrong }] : []),
  ];
}
