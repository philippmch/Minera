// Round RJ: what decides at a choice of a drawn process, read from what is written there: "Ab 400.000 €?" with "ja" and "nein",
// "> 10.000", "1,000 – 5,000", "${amount > 5000}".
import type { ChoiceBranch, ModelChoice } from "./model-flow";

/** Numbers from one to another; `not`: all others. */
export interface NumberCondition { from: number; fromIn: boolean; to: number; toIn: boolean; not?: boolean; }

const YES = /^(?:ja|yes|y|j|true|wahr|oui|vrai|s[iíì]|ok|sim|tak|ano|igen|evet|да|是|はい)$/iu, NO = /^(?:nein|no|n|false|falsch|non|faux|n[aã]o|nie|ne|nem|hayır|нет|否|いいえ|nee|nej|sonst|else|otherwise|andernfalls|default|standard flow|(?:(?:die|der|alle|all|the|les|los|gli|todos los|toutes? les) )?(?:rest|others?|andere[nrs]?|anderen? fälle|übrige[nrs]?|sonstige[nrs]?|autres?|otros?|otras?|altri|altre|overige))$/iu;
const bare = (name: string) => name.replace(/^[\s"“„'([]+|[\s"”“'.,:;!?)\]]+$/gu, "");
export const saysYes = (name: string): boolean => YES.test(bare(name));
export const saysNo = (name: string): boolean => NO.test(bare(name));

const NUMBER = String.raw`(?:€|\$|£|eur|usd|chf|gbp)?\s*(-?\d+(?:[.,'’   ]\d+)*)\s*(k(?!\p{L})|k€|t€|tsd\.?|tausend|thousand|mio\.?|mn|mill(?:ion(?:en|s)?)?\.?)?`;
/** Not a number of days or people's grades: how long something took is no column's number. */
const LASTS = String.raw`(?!\s*(?:-|–)?\s*(?:calendar |working |business |kalender|werk|arbeits)?(?:days?|tage?n?|weeks?|wochen?|months?|monate?n?|hours?|stunden?|std|minutes?|minuten|min|h|d|years?|jahre?n?|jours?|días?|semaines?|mois|heures?|uhr|am|pm)(?![\p{L}]))(?![\d.,]*\d)`;
type Side = ">=" | ">" | "<=" | "<";
/** The longer ones first: "not more than" is no "more than". */
const BEFORE: readonly [Side, string][] = [
  ["<=", String.raw`<=|=<|≤|(?<!\p{L})(?:nicht (?:über|mehr als)|not (?:over|above|more than)|no more than|höchstens|maximal|max\.?|maximum|at most|up to|bis(?: zu)?|jusqu['’]à|hasta|fino a|tot)(?!\p{L})`],
  [">=", String.raw`>=|=>|≥|(?<!\p{L})(?:nicht (?:unter|weniger als)|not (?:under|below|less than)|no less than|mindestens|minimum|min\.?|at least|from|ab|à partir de|a partir de|desde|vanaf)(?!\p{L})`],
  [">", String.raw`>|(?<!\p{L})(?:über|ueber|mehr als|more than|over|above|exceed(?:s|ing)?|(?:greater|larger|higher) than|(?:größer|groesser|höher)(?: als)?|oberhalb(?: von)?|plus de|supérieure? à|más de|superior a|oltre|meer dan|boven)(?!\p{L})`],
  ["<", String.raw`<|(?<!\p{L})(?:unter|below|under|less than|(?:smaller|lower) than|weniger als|(?:kleiner|geringer)(?: als)?|unterhalb(?: von)?|moins de|inférieure? à|menos de|inferior a|meno di|minder dan|onder)(?!\p{L})`],
];
const AFTER: readonly [Side, string][] = [[">=", String.raw`(?:or|and|oder|und) (?:more|above|over|mehr|höher|darüber)|et plus|o más|\+`], ["<=", String.raw`(?:or|and|oder|und) (?:less|below|under|weniger|darunter|geringer)|et moins|o menos`]];
const CURRENCY = String.raw`\s*(?:€|\$|£|eur(?:o)?|usd|chf|gbp)?\s*`;
const before = BEFORE.map(([side, words]) => [side, new RegExp(`(?:${words})\\s*(?:von |of |a |einem betrag von )?${NUMBER}${LASTS}`, "giu")] as const);
const after = AFTER.map(([side, words]) => [side, new RegExp(`${NUMBER}${CURRENCY}(?:${words})(?!\\p{L})`, "iu")] as const);
const RANGE = new RegExp(`${NUMBER}${CURRENCY}(?:-|–|—|bis|to|until)\\s*${NUMBER}${LASTS}`, "iu"), BETWEEN = new RegExp(`(?:between|zwischen|entre|tra)\\s+${NUMBER}${CURRENCY}(?:and|und|et|y|e)\\s+${NUMBER}${LASTS}`, "iu");
/** "1000 < amount": the number first. */
const TURNED = new RegExp(`${NUMBER}${CURRENCY}(<=|>=|<|>|≤|≥)\\s*(?=[\\p{L}_])`, "iu");

/** "400.000", "1,5 Mio", "10k" as numbers. */
function numberOf(text: string, unit: string | undefined): number {
  let plain = text.replace(/['’   ]/g, "");
  const marks = plain.match(/[.,]/g) ?? [], last = Math.max(plain.lastIndexOf("."), plain.lastIndexOf(","));
  // Three digits after each mark are thousands ("400.000"), unless it is one after a nothing ("0.125") or millions are counted.
  if (marks.length && (new Set(marks).size === 1 && plain.split(/[.,]/).slice(1).every(({ length }) => length === 3) && !/^-?0[.,]/.test(plain) && !(unit && marks.length === 1))) plain = plain.replace(/[.,]/g, "");
  else if (marks.length) plain = `${plain.slice(0, last).replace(/[.,]/g, "")}.${plain.slice(last + 1)}`;
  const own = Number(plain), more = unit?.toLowerCase() ?? "";
  return own * (/^(?:k|t)/.test(more) ? 1e3 : more ? 1e6 : 1);
}
const EVERY: NumberCondition = { from: -Infinity, fromIn: false, to: Infinity, toIn: false };
const sided = (side: Side, value: number): NumberCondition => side === ">=" || side === ">" ? { ...EVERY, from: value, fromIn: side === ">=" } : { ...EVERY, to: value, toIn: side === "<=" };
const both = (a: NumberCondition, b: NumberCondition): NumberCondition => ({ from: Math.max(a.from, b.from), fromIn: a.from === b.from ? a.fromIn && b.fromIn : a.from > b.from ? a.fromIn : b.fromIn, to: Math.min(a.to, b.to), toIn: a.to === b.to ? a.toIn && b.toIn : a.to < b.to ? a.toIn : b.toIn });

/** The numbers a text names, as a condition; null where it names none. */
export function numbersSaid(text: string): NumberCondition | null {
  const plain = text.replace(/&&|\band\b(?=\s*[\p{L}_]+\s*[<>])/giu, " ");
  // Either of two is no one range.
  if (/\|\|/.test(plain)) return null;
  const range = BETWEEN.exec(plain) ?? RANGE.exec(plain);
  if (range) { const unit = range[2] ?? range[4], low = numberOf(range[1], unit), high = numberOf(range[3], range[4]); if (low < high) return { from: low, fromIn: true, to: high, toIn: true }; }
  let found: NumberCondition | null = null, rest = plain;
  const add = (own: NumberCondition) => { found = found ? both(found, own) : own; };
  const turned = TURNED.exec(rest);
  if (turned) { const flip: Record<string, Side> = { "<": ">", "<=": ">=", "≤": ">=", ">": "<", ">=": "<=", "≥": "<=" }; add(sided(flip[turned[3]], numberOf(turned[1], turned[2]))); rest = rest.replace(turned[0], " "); }
  for (const [side, form] of before) rest = rest.replace(form, (_, value: string, unit: string | undefined) => { add(sided(side, numberOf(value, unit))); return " "; });
  if (!found) for (const [side, form] of after) { const own = form.exec(rest); if (own) { add(sided(side, numberOf(own[1], own[2]))); break; } }
  const said = found as NumberCondition | null;
  return said && said.from <= said.to ? said : null;
}
/**
 * Round RT: the amount a sentence is about, and the sentence without it: "Orders above 10,000 EUR must not be placed before …" is
 * "Orders must not be placed before …", for "orders above 10,000 EUR". Null where it names none, or a count of something else: "at least 2 people".
 */
export function amountIn(text: string): { whom: string; rest: string } | null {
  let first: { from: number; to: number } | null = null;
  for (const form of [new RegExp(BETWEEN.source, "giu"), ...before.map(([, own]) => new RegExp(own.source, "giu"))]) for (const found of text.matchAll(form)) if (!first || found.index < first.from) first = { from: found.index, to: found.index + found[0].length };
  if (!first) return null;
  const money = /^\s*(?:€|\$|£|(?:eur(?:os?)?|usd|chf|gbp|dollars?|pounds?)(?!\p{L}))/iu.exec(text.slice(first.to)), to = first.to + (money?.[0].length ?? 0), said = text.slice(first.from, to).trim(), number = numbersSaid(said);
  if (!number || !money && !/[€$£]|(?<!\p{L})(?:eur|usd|chf|gbp)(?!\p{L})/iu.test(said) && !(Math.max(...[number.from, number.to].filter(Number.isFinite).map(Math.abs)) >= 100)) return null;
  const ahead = text.slice(0, first.from), behind = text.slice(to).replace(/^\s*[,:]?\s+/u, " ").trimEnd();
  // "…, except below 500 EUR", "… if the amount is above 10,000 EUR", "For orders above 10,000 EUR, …", "Orders above 10,000 EUR …".
  const led = /(?:^|[,;]?\s+)(except(?: for| if| when)?|unless|but not(?: for| if)?|not for|außer(?: bei| wenn)?|ausser(?: bei| wenn)?|es sei denn,?|if|when|where|only if|for|with|in case of|bei|für|wenn|falls)\s+((?:(?:the|a|an|all|any|der|die|das|den|dem|ein|eine|einem|einen|einer)\s+)?(?:\p{L}+\s+){0,2}?(?:\p{L}+\s+)?)$/iu.exec(ahead);
  if (led) return { whom: `${/^(?:except|unless|but|not|au|es sei)/iu.test(led[1]) ? "not " : ""}${whomOf(led[2])}${said}`, rest: `${ahead.slice(0, led.index)}${behind}`.trim() };
  const noun = /(?:^|\s)(\p{L}{3,}\s+)$/u.exec(ahead);
  return { whom: `${noun ? /^(?:über|unter|ab|bis|mehr|weniger|zwischen|mindestens|höchstens)(?!\p{L})/iu.test(said) ? noun[1] : noun[1].toLowerCase() : ""}${noun ? said : said.charAt(0).toLowerCase() + said.slice(1)}`, rest: `${ahead}${behind.trimStart()}`.trim() };
}
/** "The amount is" says nothing beside the number. */
const whomOf = (words: string) => words.replace(/^(?:the|a|an|all|any|der|die|das|den|dem|eine?[nmr]?)\s+/iu, "").replace(/\s*(?:is|are|ist|sind|liegt)\s+$/iu, " ");
export const meets = ({ from, fromIn, to, toIn, not = false }: NumberCondition, value: number): boolean => ((fromIn ? value >= from : value > from) && (toIn ? value <= to : value < to)) !== not;
const flipped = (own: NumberCondition): NumberCondition => own.to === Infinity ? { ...EVERY, to: own.from, toIn: !own.fromIn } : own.from === -Infinity ? { ...EVERY, from: own.to, fromIn: !own.toIn } : { ...own, not: !own.not };

const shown = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 6 });
/** "400,000 or more", "under 400,000", "1,000 to 5,000". */
export function conditionWords({ from, fromIn, to, toIn, not }: NumberCondition): string {
  const own = to === Infinity ? fromIn ? `${shown(from)} or more` : `over ${shown(from)}` : from === -Infinity ? toIn ? `up to ${shown(to)}` : `under ${shown(to)}` : `${fromIn ? "" : "over "}${shown(from)} ${toIn ? "to" : "to under"} ${shown(to)}`;
  return not ? `not ${own}` : own;
}

/** What is written at a choice and on its ways. */
type SaidChoice = Pick<ModelChoice, "name" | "note"> & { branches: readonly Pick<ChoiceBranch, "name" | "condition">[] };

/** What has to be true for each of a choice's ways; null for a way of which it is not said. */
export function numberConditions({ name, branches, note = "" }: SaidChoice): (NumberCondition | null)[] | null {
  const own = branches.map((branch) => numbersSaid(branch.name) ?? numbersSaid(branch.condition)), asked = own.some(Boolean) ? null : numbersSaid(name) ?? numbersSaid(note);
  if (asked) branches.forEach((branch, at) => { own[at] = saysYes(branch.name) ? asked : saysNo(branch.name) ? flipped(asked) : null; });
  return withTheOther(own, flipped);
}
/** Of two ways one of which says when it is gone, the other is gone otherwise. */
function withTheOther<T>(own: (T | null)[], other: (own: T) => T): (T | null)[] | null {
  const said = own.filter((one) => one !== null);
  if (said.length === 1 && own.length === 2) return own.map((one) => one ?? other(said[0]!));
  return said.length > 1 || said.length === own.length && said.length ? own : null;
}
/** The texts of a choice a column may be named in. */
export const choiceTexts = ({ name, branches, note = "" }: SaidChoice): string[] => [name, note, ...branches.flatMap((branch) => [branch.name, branch.condition])].filter(Boolean);
/** The values a way names: "Neukunde", "Standard / Premium", "${kind == 'new'}". */
export function valuesSaid({ name, condition }: Pick<ChoiceBranch, "name" | "condition">): string[] {
  const quoted = [...condition.matchAll(/==\s*["']([^"']+)["']/g)].map(([, value]) => value);
  if (quoted.length) return quoted;
  return saysYes(name) || saysNo(name) ? [] : [name, ...name.split(/\s*[,;/|]\s*|\s+(?:oder|or|und|and|ou|o)\s+/iu)].map(bare).filter((value, at, all) => value && all.indexOf(value) === at);
}
