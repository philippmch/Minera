// Round LM-C375: cases asked for in words.
//
// "Plumbing jobs in Elm Park that took more than 30 days", "parts ordered but not signed off": this is how somebody says which
// cases they mean. The search of the Event log wanted every one of these words in a case, and so found none. Here such words
// are read against the steps, columns, values and people of the log (asked-words.ts) and become the terms the search already
// has (case-search.ts), so that what is found can be kept, left out, shared out and downloaded like any other search. Nothing
// is guessed in silence: what was understood is written under the search, a word with several meanings offers the others, and
// a word nobody here knows is named.

import { inEnglish, nameIndex, namesIn, plainWord, tokensOf, wordSet as set, type FoundName, type NameIndex, type Token, type WordsGuess } from "./asked-words";
import { inPeriod, monthNamed, queryColumnNames, queryPeriod, queryReading, spelledValues, termWords, type CaseState, type ParsedCaseQuery, type PlainTerm, type QueryOp, type QueryTerm, type SearchFilterContext } from "./case-search";
import { perCaseKeySlices } from "./case-table";
import { dateWall, dayFirstDates } from "./attribute-breakdown";
import { holdsDates } from "./case-conditions";
import type { CaseOrder } from "./case-order";
import { stepsIn } from "./lean-cases";
import type { LogColumnNames } from "./log-csv";
import type { Slices } from "./slices";
import type { Trace } from "./types";

/** A column of the log as the words can name it. */
export interface WordColumn { key: string; label: string; /** Its values, where they are words; none for numbers and dates. */ values: readonly string[]; numbers: boolean; /** Likely an amount of money. */ money: boolean; /** One value for the whole case. */ perCase: boolean; /** Its dates, each with its wall-clock time (a day by its end). */ dates?: readonly (readonly [value: string, wall: number])[] }
export interface CaseWordsKnown {
  steps: readonly string[];
  /** The step most cases begin with, and those every case has. */
  first?: string;
  always: ReadonlySet<string>;
  columns: readonly WordColumn[];
  people: readonly string[];
  /** What the file calls a case. */
  called?: string;
  /** The last time in the log, on its own clock. */
  latest?: number;
}
export interface CaseWordsRead {
  parsed: ParsedCaseQuery;
  /** Words that name nothing of the log: looked for in the cases' texts by whoever asks. */
  unread: string[];
  guesses: WordsGuess[];
  notes: string[];
  /** In which order the cases are asked for ("the slowest"). */
  order?: CaseOrder;
}

type Name = { kind: "step"; name: string } | { kind: "column"; name: string; id: string } | { kind: "value"; name: string; id: string } | { kind: "person"; name: string } | { kind: "case"; name: string };

const DAY = 86_400;
const UNITS: ReadonlyMap<string, number> = new Map(([["second sec s", 1], ["minute min", 60], ["hour hr h", 3600], ["day d", DAY], ["week wk w", 7 * DAY], ["month", 30 * DAY], ["quarter", 91 * DAY], ["year yr", 365 * DAY]] as const).flatMap(([words, seconds]) => [...set(words)].map((word) => [word, seconds] as const)));
/** How the search writes a duration back. */
const unitWords = (amount: number, word: string) => `${amount.toLocaleString("en-US", { maximumFractionDigits: 3 })} ${({ sec: "second", s: "second", min: "minute", hr: "hour", h: "hour", d: "day", wk: "week", w: "week", yr: "year" } as Record<string, string>)[word] ?? word}${amount === 1 ? "" : "s"}`;
const NUMBER_WORDS: ReadonlyMap<string, number> = new Map("zero one two three four five six seven eight nine ten eleven twelve".split(" ").map((word, number) => [plainWord(word), number]));
const NOT = set("skip skipped skipping omitted omitting not no without never except excluding nor neither none lacking minus didnt dont doesnt isnt wasnt werent hasnt havent didn don doesn isn wasn weren hasn haven aren cannot"), OR = set("or nor"), BUT = set("but with and that which who where whose");
const OVER = set("dearer pricier more over above greater longer exceeding exceed exceeds beyond slower higher larger later bigger"), UNDER = set("less under below fewer shorter faster quicker lower smaller cheaper sooner"), LEAST = set("atleast minimum min"), MOST = set("atmost maximum max upto within"), EXACT = set("exactly precisely equal");
const AGAIN = set("again repeatedly several multiple many"), SINCE = set("since from starting"), AFTER = set("after following"), BEFORE = set("before until till by prior"), DURING = set("in on during within of at"), THEN = set("then followed"), DIRECTLY = set("directly right immediately straight");
const ENDS = set("ended ending ends end last finally stopped stuck finished"), STARTS = set("logged raised registered submitted created filed received started starting starts start begins began beginning begin first opened"), ENDED = set("ended finished completed closed complete done resolved concluded");
/** These are looked for among the steps first: "never completed" is without the step "Work completed". */
const COMPLETED = set("finished completed closed done resolved concluded delayed missing opened began");
const OPEN = set("open unfinished running pending ongoing outstanding unresolved incomplete active"), LATE = set("late overdue delayed"), ON_TIME = set("punctual ontime"), EMPTY = set("empty missing blank unknown");
/** What cases of one kind of log are called: no word to miss in "emergency repairs never completed". */
const CALLED = set("repair permit incident complaint enquiry inquiry loan project");
const CASES = set("case order ticket request claim invoice application item job record"), PEOPLE = set("people person employee colleague staff user agent"), STEPS = set("step event");
/** Said, but nothing to look for. */
const STOP = set(`a an the of in on at for with to from between and or as is are was were be been being do does did doing has have had having i we us our you your they them their it its this that these those all any each
  show find me give list see want need would like can could should please which who whom whose where when what how there here only just also still yet than then so if
  take takes taken took taking last lasted lasting go goes going went gone get gets got come came coming through into out off up about around across some every ever where value column status
  time duration long old new happen happened reach reached reaching involve involving involved contain containing include including everything anything euro eur usd gbp dollar pound chf handle handled work worked working cost costs costing worth spent once twice thrice times time more less least most same once per by both either t s`);
const KEYWORDS = new Set([...NOT, ...OR, ...BUT, ...OVER, ...UNDER, ...LEAST, ...MOST, ...EXACT, ...AGAIN, ...SINCE, ...AFTER, ...BEFORE, ...DURING, ...THEN, ...DIRECTLY, ...STEPS, ...PEOPLE, ...STOP, ...UNITS.keys(), ...NUMBER_WORDS.keys()]);
/** Words that say how a case stands; the log's own "Closed" or "Open", written so, comes before them. */
const STATES = new Set([...ENDS, ...STARTS, ...ENDED, ...OPEN, ...LATE, ...ON_TIME, ...EMPTY]);
/** A sentence, not a few words to be found: what makes one. */
const ORDERS: ReadonlyMap<string, CaseOrder> = new Map(Object.entries({ slowest: "longest", longest: "longest", fastest: "shortest", quickest: "shortest", shortest: "shortest", newest: "latest", latest: "latest", oldest: "earliest", earliest: "earliest", costliest: "largest", priciest: "largest", largest: "largest", biggest: "largest", highest: "largest", cheapest: "smallest", smallest: "smallest", lowest: "smallest" } as const).map(([word, order]) => [plainWord(word), order]));
const SENTENCE = new Set([...ORDERS.keys(), ...NOT, ...set("or nor than atleast atmost twice thrice repeatedly overdue late unfinished between before since")]);
/** Values of a column looked for by their words; of more only the whole value counts, and of very many none. */
const MOST_PARTS = 2_000, MOST_VALUES = 20_000;
const MONEY = /cost|price|amount|value|fee|total|betrag|kosten|preis|summe|wert|montant|importe|[€$£]|\b(?:eur|usd|gbp|chf)\b/i;

const RANK = ["case", "step", "value", "person", "column"], RANK_BY = ["person", "case", "value", "step", "column"];
const rank = (name: Name, by: boolean) => (by ? RANK_BY : RANK).indexOf(name.kind);

const indexes = new WeakMap<CaseWordsKnown, NameIndex<Name>>();
function* namesOf({ steps, columns, people, called }: CaseWordsKnown): Generator<readonly [Name, boolean]> {
  for (const name of steps) yield [{ kind: "step", name }, true];
  for (const { key, label } of columns) yield [{ kind: "column", name: label, id: key }, true];
  for (const { key, values } of columns) for (const name of values) yield [{ kind: "value", name, id: key }, values.length <= MOST_PARTS];
  for (const name of people) yield [{ kind: "person", name }, people.length <= MOST_PARTS];
  if (called) yield [{ kind: "case", name: called }, true];
}
function indexOf(known: CaseWordsKnown): NameIndex<Name> {
  let made = indexes.get(known);
  if (!made) indexes.set(known, made = nameIndex(namesOf(known), KEYWORDS));
  return made;
}

function datesOf(values: readonly string[]): [string, number][] {
  const dayFirst = dayFirstDates(values);
  return values.flatMap((value): [string, number][] => { const wall = dateWall(value, dayFirst); return wall === null ? [] : [[value, wall]]; });
}

/** What the words are read against, out of the cases themselves. */
export function* caseWordsKnownSlices(traces: readonly Trace[], steps: readonly string[], names?: LogColumnNames | null, latest?: number): Slices<CaseWordsKnown> {
  const own = yield* perCaseKeySlices(traces), columns: WordColumn[] = [];
  for (const { name, column } of queryColumnNames(traces, names)) if (column.kind === "attribute") {
    yield;
    const values = spelledValues(traces, column, MOST_VALUES), few = values.slice(0, 200), numbers = few.length > 0 && few.every((value) => /^\s*[+-]?\d+(?:[.,]\d+)*\s*$/.test(value)), dates = !numbers && holdsDates(few);
    // "1" and "2" of a priority are its values; 300 different amounts are numbers.
    columns.push({ key: column.key, label: name, values: dates || values.length > MOST_VALUES || numbers && values.length > 12 ? [] : values, numbers, money: numbers && MONEY.test(name), perCase: own.has(column.key) || traces.some(({ attributes }) => attributes?.[column.key] !== undefined), ...(dates ? { dates: datesOf(values) } : {}) });
  }
  yield;
  const begun = new Uint32Array(steps.length), had = new Uint32Array(steps.length), seen = new Int32Array(steps.length).fill(-1);
  traces.forEach((trace, index) => { const path = stepsIn(trace); if (path.length) begun[path[0]]++; for (let at = 0; at < path.length; at++) if (seen[path[at]] !== index) { seen[path[at]] = index; had[path[at]]++; } });
  yield;
  const first = begun.reduce((best, cases, step) => cases > begun[best] ? step : best, 0);
  return { steps, ...(steps.length ? { first: steps[first] } : {}), always: new Set(steps.filter((_, step) => had[step] === traces.length)), columns, people: spelledValues(traces, { kind: "resource" }, MOST_VALUES), ...(names?.case_id ? { called: names.case_id } : {}), ...(latest !== undefined ? { latest } : {}) };
}

/** Whether a search reads as a sentence, in which "or" and "not" are no words to be found. */
export function saysSentence(text: string): boolean {
  const tokens = tokensOf(text);
  return tokens.length > 1 && tokens.some(({ word, quoted }, at) => !quoted && (SENTENCE.has(inEnglish(word)) || at > 0 && /^\d/.test(word) && UNITS.has(inEnglish(tokens[at + 1]?.word ?? ""))));
}

interface Item { kind: "name" | "number" | "date" | "word"; at: number; end: number; word: string; text: string; name?: Name; part?: true; number?: number; unit?: string; period?: readonly [number, number] }

/** A number as it is written in a sentence: "1,500", "1.500,00", "2.5", "5k". */
function numberIn(text: string): number | null {
  const match = /^(\d+(?:[.,']\d+)*)(k|m)?$/i.exec(text);
  if (!match) return null;
  const [, digits, scale] = match, last = Math.max(digits.lastIndexOf("."), digits.lastIndexOf(",")), after = last < 0 ? 0 : digits.length - last - 1;
  const grouped = last < 0 || after === 3 && /^\d{1,3}(?:[.,']\d{3})+$/.test(digits);
  const value = Number(grouped ? digits.replace(/[.,']/g, "") : `${digits.slice(0, last).replace(/[.,']/g, "")}.${digits.slice(last + 1)}`);
  return Number.isFinite(value) ? value * (scale ? /k/i.test(scale) ? 1e3 : 1e6 : 1) : null;
}

const CURRENCY = set("euro eur usd gbp dollar pound chf"), PRIOR = set("last previous past"), PRESENT = set("this current");
/** The calendar's last, or present, week, month, quarter or year, seen from the last day of the log. */
function calendarPeriod(which: string, unit: string, latest: number): { period: readonly [number, number]; text: string } | null {
  const back = PRIOR.has(which) ? 1 : PRESENT.has(which) ? 0 : -1, day = new Date(latest), year = day.getUTCFullYear(), month = day.getUTCMonth();
  if (back < 0) return null;
  if (unit === "week") { const from = Date.UTC(year, month, day.getUTCDate() - (day.getUTCDay() + 6) % 7 - 7 * back); return { period: [from, from + 7 * 86_400_000], text: `the week from ${new Date(from).toISOString().slice(0, 10)}` }; }
  const months = unit === "month" ? 1 : unit === "quarter" ? 3 : unit === "year" ? 12 : 0;
  if (!months) return null;
  const from = new Date(Date.UTC(year, Math.floor(month / months) * months - back * months, 1)), own = from.getUTCFullYear(), first = from.getUTCMonth();
  return { period: [from.getTime(), Date.UTC(own, first + months, 1)], text: months === 12 ? String(own) : months === 3 ? `Q${first / 3 + 1} ${own}` : from.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) };
}

/** The sentence as what it is made of: the names of the log, numbers with their units, dates, and words. */
function itemsIn(text: string, tokens: readonly Token[], found: readonly FoundName<Name>[], latest: number | undefined): Item[] {
  const items: Item[] = [], names = new Map(found.map((own) => [own.at, own]));
  const raw = (at: number, end: number) => text.slice(tokens[at].from, tokens[end - 1].to);
  for (let at = 0; at < tokens.length;) {
    const own = names.get(at);
    // ">" and the like stand between words.
    const sign = /(>=|≥|<=|≤|>|<)\s*[€$£]?\s*$/.exec(text.slice(at ? tokens[at - 1].to : 0, tokens[at].from))?.[1];
    if (sign) items.push({ kind: "word", at, end: at, word: ({ ">": "over", ">=": "atleast", "≥": "atleast", "<": "under", "<=": "atmost", "≤": "atmost" } as Record<string, string>)[sign], text: sign });
    if (own) { items.push({ kind: "name", at, end: own.end, word: "", text: raw(at, own.end), name: own.name, ...(own.part ? { part: true } : {}) }); at = own.end; continue; }
    const free = (end: number) => { for (let own = at; own < end; own++) if (own >= tokens.length || names.has(own)) return false; return true; };
    let end = 0, period: readonly [number, number] | null = null;
    const digit = /^\d/.test(tokens[at].word), dateLike = digit || monthNamed(tokens[at].text) !== null && !(tokens[at].text === "may" || tokens[at].text === "mar") || /^q[1-4]$/.test(tokens[at].word);
    if (dateLike) for (let length = 3; length > 0 && !period; length--) {
      if (!free(at + length)) continue;
      const said = raw(at, at + length).replace(/(\d)(?:st|nd|rd|th)\b/gi, "$1").replace(/^(\d{1,2})\.\s/, "$1 ");
      // "2026" alone is a year only where a date can stand, "30" is none.
      const ahead = items.at(-1), alone = !ahead || ahead.kind === "name" && ahead.name!.kind !== "column" && !UNITS.has(inEnglish(tokens[at + 1]?.word ?? "")) && !CURRENCY.has(tokens[at + 1]?.word ?? "");
      if (length === 1 && digit && !(/^(?:19|20)\d\d$/.test(said) && latest !== undefined && (SINCE_OR.has(ahead?.word ?? "") || alone && ahead && Math.abs(Number(said) - new Date(latest).getUTCFullYear()) <= 5))) continue;
      period = queryPeriod(said, latest); end = at + length;
    }
    // "Last month", "this year": by the last day of the log, which the line above the list names.
    const ago = !period && latest !== undefined && tokens.length > at + 1 && !names.has(at + 1) ? calendarPeriod(inEnglish(tokens[at].word), inEnglish(tokens[at + 1].word), latest) : null;
    if (ago) { items.push({ kind: "date", at, end: at + 2, word: "", text: ago.text, period: ago.period }); at += 2; continue; }
    if (period) { items.push({ kind: "date", at, end, word: "", text: raw(at, end), period }); at = end; continue; }
    if (digit) {
      end = at + 1;
      while (end < tokens.length && free(end + 1) && /^[.,']$/.test(text.slice(tokens[end - 1].to, tokens[end].from)) && /^\d/.test(tokens[end].word)) end++;
      // "30d", "12h"
      const glued = /^(\d+)([a-z]+)$/i.exec(tokens[end - 1].text), unit = glued && UNITS.has(inEnglish(plainWord(glued[2]))) ? inEnglish(plainWord(glued[2])) : undefined, number = numberIn(unit ? raw(at, end).replace(/[a-z]+$/i, "") : raw(at, end));
      if (number !== null) { items.push({ kind: "number", at, end, word: "", text: raw(at, end), number, ...(unit ? { unit } : {}) }); at = end; continue; }
    }
    const word = inEnglish(tokens[at].word), counted = NUMBER_WORDS.get(word);
    if (counted !== undefined) items.push({ kind: "number", at, end: at + 1, word, text: tokens[at].text, number: counted });
    else items.push({ kind: "word", at, end: at + 1, word, text: tokens[at].text });
    at++;
  }
  // "At least" and "at most" are one word, "up to" too; a unit belongs to its number.
  const out: Item[] = [];
  for (const item of items) {
    const before = out.at(-1);
    if (before?.kind === "word" && item.kind === "word" && (before.word === "at" && /^(?:least|most)$/.test(item.word) || before.word === "up" && item.word === "to")) { out[out.length - 1] = { ...before, end: item.end, word: before.word === "up" ? "upto" : `at${item.word}`, text: `${before.text} ${item.text}` }; continue; }
    if (before?.kind === "number" && !before.unit && item.kind === "word" && (UNITS.has(item.word) || item.word === "time" || STEPS.has(item.word) || PEOPLE.has(item.word))) { before.unit = item.word; before.end = item.end; continue; }
    // "A week", "an hour".
    if (before?.kind === "word" && /^an?$/.test(before.word) && item.kind === "word" && UNITS.has(item.word) && item.word.length > 1) { out[out.length - 1] = { ...before, kind: "number", end: item.end, number: 1, unit: item.word }; continue; }
    out.push(item);
  }
  return out;
}
const SINCE_OR = new Set([...SINCE, ...AFTER, ...BEFORE, ...DURING, "between", "and", "to"]);

interface Said { terms: QueryTerm[]; not: boolean }

/** The cases the words ask for. */
export function casesInWords(text: string, known: CaseWordsKnown, /** Whether the cases have a word nobody knows anywhere: it is then looked for, as ever. */ held?: (word: string) => boolean): CaseWordsRead {
  const tokens = movedNots(tokensOf(text), known), { found, guesses } = namesIn<Name>(tokens, indexOf(known), { keywords: new Set([...KEYWORDS, ...[...STATES].filter((word) => !COMPLETED.has(word))]), plain: new Set([...KEYWORDS, ...OPEN, ...STARTS]), cases: CASES, by: set("by"), rank });
  const items = itemsIn(text, tokens, found, known.latest), said: Said[] = [], unread: string[] = [], notes: string[] = [], byKey = new Map(known.columns.map((own) => [own.key, own]));
  const step = (name: string) => name.toLowerCase(), isWord = (item: Item | undefined, words: ReadonlySet<string>): boolean => item?.kind === "word" && words.has(item.word);

  let order: CaseOrder | undefined;
  let not = false, or = false, op: QueryOp | null = null, column: WordColumn | null = null, ended: string | null = null, between = false, span: { from: string; to: string } | null = null, count: { op: QueryOp; number: number } | null = null, rangeFrom: { period: readonly [number, number]; text: string } | null = null;
  /** The step said last, whose times, doer and dates may follow, and the last thing said with its column. */
  let last: { said: Said; place: number; step: string } | null = null, lastKey = "", lastNot = false, fresh = false;
  const put = (term: QueryTerm, key = ""): Said => {
    // "Without visit and sign-off", "not City or North": the "not" goes on for what is of one kind.
    const carried = !not && lastNot && key !== "" && key === lastKey && !fresh, negated = not || carried;
    let into = said.at(-1);
    // "In Elm Park, Northgate": a case is in one of them only.
    const anyOf = or || !fresh && key.startsWith("one:") && key === lastKey && into !== undefined && into.not === negated;
    if (anyOf && into) {
      if (into.not && !negated) { into.terms = [{ kind: "any", terms: into.terms, not: true }]; into.not = false; }
      into.terms.push(!into.not && negated ? { ...term, not: true } : term);
    } else said.push(into = { terms: [term], not: negated });
    lastKey = key; lastNot = negated; not = false; or = false; op = null; fresh = false; last = null;
    return into;
  };
  const putStep = (name: string) => { const into = put({ kind: "column", column: { kind: "activity" }, name: "Step", op: ":", value: name, not: false, whole: true, number: null }, "step"); last = { said: into, place: into.terms.length - 1, step: name }; };
  /** The step said last becomes more than that it was done. */
  const instead = (term: QueryTerm) => { if (last) last.said.terms[last.place] = term; };
  const unsay = (): boolean => { if (!last) return false; const { said: into, place } = last, gone = into.not; into.terms.splice(place, 1); if (!into.terms.length) said.splice(said.indexOf(into), 1); last = null; not ||= gone; return gone; };
  const attribute = ({ key, label }: WordColumn, value: string, how: QueryOp, number: number | null): PlainTerm => ({ kind: "column", column: { kind: "attribute", key }, name: label, op: how, value, not: false, whole: number === null, number });
  const date = (how: QueryOp, { period, text: value }: { period: readonly [number, number]; text: string }): PlainTerm => ({ kind: "column", column: { kind: ended ? "ended" : "started" }, name: ended ? "Ended" : "Started", op: how, value, not: false, whole: false, number: null, period });
  /** Ends with "finished" and the like that nothing came after. */
  const settleEnded = () => { if (ended && !said.some(({ terms }) => terms.some((term) => term.kind === "column" && term.column.kind === "ended"))) { not = !not; put({ kind: "state", state: "open", not: false }); } ended = null; };
  const flipped = (how: QueryOp): QueryOp => ({ ">": "<=", ">=": "<", "<": ">=", "<=": ">", "=": "!=", "!=": "=", ":": "!=" } as const)[how];

  for (let at = 0; at < items.length; at++) {
    const item = items[at], next = items[at + 1], before = items[at - 1];
    if (item.kind === "name") {
      const { name } = item as { name: Name };
      if (name.kind === "case") continue;
      if (name.kind === "step") {
        // "More than 20 days from booking to visit", "booked before triaged", "visit within 2 days after booking".
        const other = items.findIndex((own, place) => place > at && own.kind === "name" && own.name!.kind === "step"), middle = other < 0 ? [] : items.slice(at + 1, other), toward = other < 0 ? null : (items[other].name as { name: string }).name;
        const clean = middle.every((own) => own.kind === "number" ? own.unit !== undefined && UNITS.has(own.unit) : own.kind === "word" && !OR.has(own.word) && (!NOT.has(own.word) || comparison(middle[middle.indexOf(own) + 1]?.word ?? "") !== null));
        const arrow = other >= 0 && /(?:→|->|–>)/.test(text.slice(tokens[item.end - 1].to, tokens[items[other].at].from)), relation = [...middle].reverse().find((own) => isWord(own, AFTER) || isWord(own, BEFORE) || isWord(own, THEN) || isWord(own, SINCE) || own.kind === "word" && /^(?:to|and|of)$/.test(own.word));
        if (toward !== null && clean && (arrow || relation)) {
          const took = middle.find((own) => own.kind === "number"), asked = middle.find((own) => own.kind === "word" && comparison(own.word)), asks = asked ? comparison(asked.word)! : null, how = asks && middle.some((own) => isWord(own, NOT)) ? flipped(asks) : asks;
          const after = isWord(relation, AFTER) || isWord(relation, SINCE) || relation?.word === "of", way = after ? { from: toward, to: name.name } : { from: name.name, to: toward }, spanning = between || arrow || relation?.word === "to" || isWord(before, SINCE);
          const lastTerm = said.at(-1)?.terms.at(-1), held = spanning && !took && lastTerm?.kind === "column" && lastTerm.column.kind === "duration" && said.at(-1)!.terms.length === 1 ? said.pop()! : null;
          if (held) { const term = held.terms[0] as PlainTerm & { kind: "column" }; not ||= held.not; put({ ...term, column: { kind: "between", from: step(way.from), to: step(way.to) }, name: `${way.from} → ${way.to}` }); at = other; between = false; continue; }
          if (took) { const { number, unit } = took; put({ kind: "column", column: { kind: "between", from: step(way.from), to: step(way.to) }, name: `${way.from} → ${way.to}`, op: how ?? ">=", value: unitWords(number!, unit!), not: false, whole: false, number: number! * UNITS.get(unit!)! }); at = other; between = false; continue; }
          if (spanning) { span = way; at = other; between = false; continue; }
          if (relation && relation.word !== "and" && !asked && !isWord(relation, SINCE) && relation.word !== "of") { const directly = middle.some((own) => isWord(own, DIRECTLY)); put({ kind: "follows", step: step(way.from), other: step(way.to), directly, not: false }); at = other; continue; }
        }
        if (span) { notes.push(`“${span.from}” to “${span.to}” says no time to hold it to: “more than 5 days from … to …”.`); span = null; }
        if (count) { const own = count; count = null; put({ kind: "times", step: step(name.name), ...own, not: false }, "times"); last = { said: said.at(-1)!, place: said.at(-1)!.terms.length - 1, step: name.name }; continue; }
        // "Ended with no access", "stuck at triage", "the first step is ...".
        const lead = items.slice(Math.max(0, at - 4), at).reverse(), till = lead.findIndex((own) => own.kind !== "word" || !(STOP.has(own.word) || STEPS.has(own.word)) || ENDS.has(own.word) || STARTS.has(own.word)), edge = lead[till];
        if (edge?.kind === "word" && till > 0 && lead.slice(0, till).some(({ word }) => /^(?:with|in|at|as|on|step|is|was|by)$/.test(word)) && (ENDS.has(edge.word) || STARTS.has(edge.word))) { ended = null; put({ kind: ENDS.has(edge.word) ? "last" : "first", step: step(name.name), not: false }, "edge"); continue; }
        // "Nowak visited" is a visit of theirs.
        const lastSaid = said.at(-1)?.terms.at(-1);
        if (before?.kind === "name" && before.name!.kind === "person" && !not && lastSaid?.kind === "column" && lastSaid.column.kind === "resource") { said.at(-1)!.terms.splice(-1, 1, { kind: "on", step: step(name.name), by: lastSaid.value.toLowerCase(), value: lastSaid.value, not: false }); continue; }
        ended = null;
        // "Repairs never completed": every case has a step "Repair reported", and one word of it says nothing.
        if (item.part && known.always.has(name.name) && !not && !isWord(next, AGAIN) && next?.kind !== "number" && !isWord(next, OVER) && !dated(items, at + 1)) { const place = guesses.findIndex(({ from }) => from === tokens[item.at].from); if (place >= 0) guesses.splice(place, 1); continue; }
        putStep(name.name);
        continue;
      }
      if (name.kind === "person") {
        const by = before?.kind === "word" && /^(?:by|from|with)$/.test(before.word);
        if (last && by && items[at - 2]?.kind === "name") { const own = last.step; instead({ kind: "on", step: step(own), by: name.name.toLowerCase(), value: name.name, not: false }); last = null; lastKey = "on"; continue; }
        const lastSaid = said.at(-1)?.terms.at(-1);
        if (or && lastSaid?.kind === "on" && lastSaid.by !== undefined) { const own = lastSaid.step; put({ kind: "on", step: own, by: name.name.toLowerCase(), value: name.name, not: false }); continue; }
        put({ kind: "column", column: { kind: "resource" }, name: "Resource", op: ":", value: name.name, not: false, whole: true, number: null }, "person");
        continue;
      }
      if (name.kind === "value") {
        // The same value in several columns: the one just named, else the first.
        const own = column && column.values.includes(name.name) ? column : byKey.get(name.id)!;
        put(attribute(own, name.name, ":", null), `${own.perCase ? "one" : "own"}:${own.key}`);
        const others = known.columns.filter((other) => other !== own && other !== column && other.key !== own.key && other.values.includes(name.name)), from = tokens[item.at].from;
        if (others.length && !column && !guesses.some((guess) => guess.from === from)) guesses.push({ said: item.text, from, to: tokens[item.end - 1].to, as: `${own.label}: ${name.name}`, others: others.slice(0, 4).map(({ label }) => `${label}” “${name.name}`) });
        column = null;
        continue;
      }
      const own = byKey.get(name.id)!;
      if (not && !op && !comparesNext(items, at + 1) || isWord(next, EMPTY) || isWord(next, set("is")) && isWord(items[at + 2], EMPTY)) {
        // "Without a contractor", "contractor is missing": nothing stands there.
        const value = items.slice(at + 1, at + 3).some((later) => later.kind === "name" && later.name!.kind === "value" && (later.name as { id: string }).id === own.key);
        if (!value) { const negated = not && !isWord(next, EMPTY); not = not && isWord(next, EMPTY); put({ kind: "blank", key: own.key, not: false }); if (negated) lastNot = false; while (isWord(items[at + 1], EMPTY) || isWord(items[at + 1], set("is"))) at++; continue; }
      }
      column = own;
      continue;
    }
    if (item.kind === "date") {
      const period = item.period!, own = { period, text: item.text }, how: QueryOp = isWord(before, AFTER) ? ">" : isWord(before, SINCE) ? ">=" : isWord(before, BEFORE) ? before.word === "by" || /^(?:until|till)$/.test(before.word) ? "<=" : "<" : ":";
      const to = next?.kind === "word" && /^(?:and|to|until|till)$/.test(next.word) && items[at + 2]?.kind === "date" ? items[at + 2] : undefined;
      if (to && (between || how === ">=")) { rangeFrom = own; at += 2; }
      const until = to && rangeFrom ? { period: to.period!, text: to.text } : null;
      // "Target date in March": that date, not when the case started.
      if (column?.dates) {
        const { key, label, dates } = column, held = dates.filter(([, wall]) => until ? wall >= period[0] && wall < until.period[1] : inPeriod(wall, how, period)).map(([value]) => value);
        put({ kind: "among", key, name: label, values: held, op: until ? ":" : how, value: until ? `${own.text} to ${until.text}` : withYear(own), not: false });
        column = null; rangeFrom = null; between = false; continue;
      }
      // "Visit in March": that step, not the whole case.
      if (last && how !== ":" === false || last && items.slice(0, at).reverse().find((found) => found.kind === "name")?.name?.kind === "step") {
        const name: string = last!.step;
        if (name === known.first) { const gone = unsay(); not = gone; ended = null; }
        else { const on = (how: QueryOp, { period, text: value }: { period: readonly [number, number]; text: string }): QueryTerm => ({ kind: "on", step: step(name), op: how, period, value: withYear({ period, text: value }), not: false }); instead(until ? { kind: "on", step: step(name), op: ":", period: [period[0], until.period[1]], value: `${own.text} to ${until.text}`, not: false } : on(how, own)); last = null; rangeFrom = null; between = false; continue; }
      }
      if (until) put({ kind: "all", terms: [date(">=", own), date("<=", until)], not: false }); else put(date(how, own));
      if (!until && said.at(-1)!.terms.at(-1)!.kind === "all") notes.push("");
      rangeFrom = null; between = false; ended = null;
      continue;
    }
    if (item.kind === "number") {
      const { number, unit } = item as { number: number; unit?: string };
      // "The 10 slowest": all of them are listed, those first.
      if (next?.kind === "word" && (ORDERS.has(next.word) || next.word === "most")) continue;
      let how = op ?? null, to: number | undefined, end = at;
      const pair = between && isWord(next, set("and to")) && items[at + 2]?.kind === "number" ? items[at + 2] : undefined;
      if (pair) { to = pair.number!; end = at + 2; }
      const measure = unit ?? pair?.unit, tail = items[end + 1], tail2 = items[end + 2];
      // "30 days or more"; "under 50 or over 1,000" are two things.
      if (isWord(tail, OR) && (isWord(tail2, OVER) || isWord(tail2, UNDER)) && !comparesNext(items, end + 3)) { how = isWord(tail2, OVER) ? ">=" : "<="; end += 2; }
      else if (/^\s*\+/.test(text.slice(tokens[item.end - 1].to))) how ??= ">=";
      if (not && how) { how = flipped(how); not = false; }
      const both = (make: (how: QueryOp, number: number) => PlainTerm | QueryTerm): QueryTerm => to === undefined ? make(how ?? ":", number) : { kind: "all", terms: [make(">=", number), make("<=", to)], not: false };
      if (measure && UNITS.has(measure)) {
        const seconds = UNITS.get(measure)!, lately = isWord(before, set("last past")) && !op && known.latest !== undefined;
        if (lately) { const from = Math.ceil((known.latest! - number * seconds * 1000) / 86_400_000) * 86_400_000; put(date(">=", { period: [from, from + 86_400_000], text: new Date(from).toISOString().slice(0, 10) })); }
        else {
          // "Reopened within 2 weeks", "visit after 10 days": from the start of the case to that step.
          const reached = !span && last && known.first !== undefined && (last as { step: string }).step !== known.first && closely(items, at) ? (last as { step: string }).step : null;
          if (reached) { how ??= isWord(items.slice(0, at).reverse().find((own) => isWord(own, AFTER) || isWord(own, MOST)), AFTER) ? ">" : "<="; unsay(); span = { from: known.first!, to: reached }; }
          const way: { from: string; to: string } | null = span, name = way ? `${way.from} → ${way.to}` : "Duration";
          put(both((how, amount) => ({ kind: "column", column: way ? { kind: "between", from: step(way.from), to: step(way.to) } : { kind: "duration" }, name, op: how === ":" ? ">=" : how, value: unitWords(amount, measure), not: false, whole: false, number: amount * seconds })));
          span = null; ended = null;
        }
      } else if (measure === "time") times(how ?? "=", number);
      else if (measure && STEPS.has(measure)) put(both((how, amount) => ({ kind: "column", column: { kind: "events" }, name: "Events", op: how, value: String(amount), not: false, whole: false, number: amount })));
      else if (measure && PEOPLE.has(measure)) put(both((how, amount) => ({ kind: "people", op: how, number: amount, not: false })));
      else {
        const after = items.slice(end + 1, end + 4).find((own) => own.kind === "name" || own.kind === "word" && !STOP.has(own.word)), named: WordColumn | undefined = column ?? (after?.kind === "name" && after.name!.kind === "column" ? byKey.get((after.name as { id: string }).id) : undefined), sums = known.columns.filter(({ numbers }) => numbers);
        const own = named?.numbers ? named : after?.kind === "name" && after.name!.kind === "step" && Number.isInteger(number) && number < 100 ? undefined : sums.find(({ money }) => money) ?? (sums.length === 1 ? sums[0] : undefined);
        if (named && !named.numbers) { const value = named.values.find((value) => value === item.text); if (value !== undefined) put(attribute(named, value, ":", null)); else unread.push(item.text); }
        else if (own) { put(both((how, amount) => attribute(own, String(amount), how, amount))); if (after?.kind === "name" && after.name!.kind === "column" && own === named && !column) end = items.indexOf(after); }
        else if (after?.kind === "name" && after.name!.kind === "step") count = { op: how ?? ">=", number };
        else unread.push(item.text);
        column = null;
      }
      between = false; op = null; at = end;
      continue;
    }

    const { word } = item;
    if (word === "only" || word === "just") continue;
    if (ORDERS.has(word)) { order = ORDERS.get(word); continue; }
    if (word === "most" && next?.kind === "word" && /^(?:expensive|recent)$/.test(next.word)) { order = next.word === "recent" ? "latest" : "largest"; at++; continue; }
    if (NOT.has(word)) { if (word === "nor") or = true; if (word === "none") continue; not = word === "minus" ? true : !not || word === "nor"; lastNot = false; if (word === "neither") fresh = true; continue; }
    if (OR.has(word)) { or = said.length > 0; continue; }
    if (word === "and" || word === "but" || word === "with" || BUT.has(word)) { if (word !== "and") fresh = true; if (ended && word !== "with") settleEnded(); column = word === "and" ? column : null; continue; }
    if (word === "between") { between = true; continue; }
    // "Once" and "twice" are of the step beside them.
    const often = word === "once" ? 1 : word === "twice" ? 2 : word === "thrice" ? 3 : 0;
    if (often) { times(op ?? "=", often); op = null; continue; }
    if (AGAIN.has(word)) { if (next?.kind === "word" && next.word === "time") at++; times(">=", 2); continue; }
    const how = comparison(word);
    if (how) {
      // "Later" and "within" stand for a time only beside a number.
      if (comparesNext(items, at)) { if (how === ">" && op === "<=") continue; op = how; }
      continue;
    }
    if (word === "than" || STEPS.has(word) && !next) continue;
    if (word === "time" && (before?.word === "in" || before?.word === "on")) { put({ kind: "state", state: "late", not: true }); said.at(-1)!.terms = [{ kind: "state", state: "late", not: !said.at(-1)!.not }]; said.at(-1)!.not = false; continue; }
    if (ON_TIME.has(word)) { const negated = not; not = false; put({ kind: "state", state: "late", not: !negated }); continue; }
    if (LATE.has(word)) { put({ kind: "state", state: "late", not: false }); continue; }
    if (ENDED.has(word) || ENDS.has(word) && word !== "last" && word !== "end") { ended = item.text; if (!leads(items, at)) settleEnded(); continue; }
    if (STARTS.has(word)) { ended = null; continue; }
    if (OPEN.has(word)) { put({ kind: "state", state: "open", not: false }); continue; }
    if (PEOPLE.has(word) || CASES.has(word) || !not && CALLED.has(word) || KEYWORDS.has(word) || STATES.has(word)) continue;
    const plain = item.text.toLowerCase();
    if (word.length > 2 && held?.(plain)) { put({ kind: "text", text: plain, not: false }); continue; }
    unread.push(not ? `not ${item.text}` : item.text); not = false;
  }
  if (span) notes.push(`“${span.from}” to “${span.to}” says no time to hold it to: write “more than 5 days from ${span.from} to ${span.to}”.`);

  /** How often the step said last, or the next one, is done. */
  function times(how: QueryOp, number: number): void {
    if (last) { const own = last; instead({ kind: "times", step: step(own.step), op: how, number, not: false }); last = null; lastKey = "times"; }
    else count = { op: how, number };
  }

  const terms = said.flatMap(({ terms, not }): QueryTerm[] => {
    if (terms.length !== 1) return terms.length ? [{ kind: "any", terms, not }] : [];
    const [term] = terms;
    // "Between March and May" are two bounds, each a filter of its own.
    if (term.kind === "all" && !not && !term.not) return term.terms;
    return [not ? { ...term, not: !term.not } : term];
  });
  // "St Anns" is "St. Ann's", "J Okafor" is "J. Okafor & Sons": the letters beside a name that stand in it too are read with it.
  const beside = new Set(found.flatMap(({ at, end, name }) => { const own = new Set(tokensOf(name.name).map(({ word }) => word)), out: string[] = []; for (let place = at - 1; place >= 0 && own.has(tokens[place].word); place--) out.push(tokens[place].text); for (let place = end; place < tokens.length && own.has(tokens[place].word); place++) out.push(tokens[place].text); return out; }));
  for (let place = unread.length - 1; place >= 0; place--) if (beside.has(unread[place])) unread.splice(place, 1);
  // A "not" with nothing after it that the log knows must not be lost: without it the answer would be the contrary.
  if (not && !unread.length) notes.push("What is not wanted was not understood.");
  return { parsed: { terms, unknown: [] }, ...(order ? { order } : {}), unread: [...new Set(unread)], guesses: guesses.sort((a, b) => a.from - b.from), notes: notes.filter(Boolean) };
}

/** "June" as the log means it: "June 2026". */
const withYear = ({ period, text }: { period: readonly [number, number]; text: string }): string => /\d{4}/.test(text) ? text : `${text} ${new Date(period[0]).getUTCFullYear()}`;
/** Whether a duration belongs to the step right before it: "reopened within 2 weeks", "visit after 10 days", "done in less than a day". */
function closely(items: readonly Item[], at: number): boolean {
  let near = false;
  for (let place = at - 1; place >= 0 && place >= at - 5; place--) { const { kind, word } = items[place]; if (kind === "name") return near && items[place].name!.kind === "step"; if (kind !== "word" || !(comparison(word) || word === "than" || word === "in" || word === "after")) return false; near ||= word === "in" || word === "within" || word === "after"; }
  return false;
}
const comparison = (word: string): QueryOp | null => OVER.has(word) ? ">" : UNDER.has(word) ? "<" : LEAST.has(word) ? ">=" : MOST.has(word) ? "<=" : EXACT.has(word) ? "=" : null;
/** Whether a number, or a word for one, follows soon. */
function comparesNext(items: readonly Item[], from: number): boolean {
  for (let at = from; at < items.length && at < from + 5; at++) { const { kind, word } = items[at]; if (kind === "number" || kind === "word" && /^(?:once|twice|thrice)$/.test(word)) return true; if (kind !== "word" || !(comparison(word) || STOP.has(word) || BUT.has(word) && word !== "and" && word !== "but")) return false; }
  return false;
}
/** Whether a date follows, with the word before it. */
function dated(items: readonly Item[], from: number): boolean {
  for (let at = from; at < items.length && at < from + 3; at++) { if (items[at].kind === "date") return true; if (items[at].kind !== "word" || !SINCE_OR.has(items[at].word) && items[at].word !== "the") return false; }
  return false;
}
/** Whether what follows "ended" belongs to it: a date or the step it ended with. */
function leads(items: readonly Item[], at: number): boolean {
  for (let place = at + 1; place < items.length && place < at + 5; place++) { const { kind, word, name } = items[place]; if (kind === "date" || kind === "name" && name!.kind === "step" || kind === "number" && UNITS.has(items[place].unit ?? "")) return true; if (kind !== "word" || word === "and" || word === "but" || !STOP.has(word) && !SINCE_OR.has(word) && !STEPS.has(word) && !AFTER.has(word) && !comparison(word) && word !== "than") return false; }
  return false;
}

/** "Parts not ordered" is not "Parts ordered": a "not" within a name is put before it. */
function movedNots(tokens: Token[], known: CaseWordsKnown): Token[] {
  const { parts } = indexOf(known), steps = (token: Token | undefined) => new Set((token ? parts.get(token.word) ?? [] : []).filter(({ kind }) => kind === "step").map(({ name }) => name));
  for (let at = 1; at < tokens.length - 1; at++) {
    if (tokens[at].quoted || !/^(?:not|never|nicht|nie)$/.test(tokens[at].word)) continue;
    let left = at - 1; while (left > 0 && /^(?:was|were|is|are|been|has|have|had|wurde|wurden|ist|sind)$/.test(tokens[left].word)) left--;
    let right = at + 1; while (right < tokens.length - 1 && /^(?:been|be|yet|noch)$/.test(tokens[right].word)) right++;
    const own = steps(tokens[left]), shared = [...steps(tokens[right])].filter((name) => own.has(name));
    if (!shared.length || indexOf(known).whole.has(tokens.slice(left, right + 1).map(({ word }) => word).join(" "))) continue;
    const moved = tokens.slice(); moved.splice(left, right - left, tokens[at], tokens[left]);
    return movedNots(moved, known);
  }
  return tokens;
}

/** What was understood, in the words the filters have for it: "Estate is “Quayside” or “Northgate”, “Visit” is not done". */
export function caseWordsReading({ parsed: { terms } }: Pick<CaseWordsRead, "parsed">, context: SearchFilterContext & { lateWords?: string }): string {
  const state = (own: CaseState, not: boolean) => own === "open" ? not ? "finished" : "still open" : not ? "not late" : context.lateWords ?? "late";
  const one = (term: QueryTerm): string => {
    if (term.kind === "state") return state(term.state, term.not);
    // The filters read "more than" as "at least": here it is said as it was asked.
    if (term.kind === "column" && (term.column.kind === "duration" || term.column.kind === "between")) return `${term.column.kind === "duration" ? "the case" : `“${term.name.split(" → ").join("” to “")}”`} ${term.not ? "does not take" : "takes"} ${({ ">": "more than", "<": "less than", ">=": "at least", "<=": "at most", ":": "at least", "=": "at least", "!=": "not" } as const)[term.op]} ${term.value}`;
    const own = term.kind === "among" ? null : termWords(term, context);
    if (own !== null) return own;
    if (term.kind === "any") return term.not ? `not (${term.terms.map(one).join(" or ")})` : term.terms.map(one).join(" or ");
    if (term.kind === "all") return `${term.not ? "not (" : ""}${term.terms.map(one).join(" and ")}${term.not ? ")" : ""}`;
    const when = { ">": "after", ">=": "from", "<": "before", "<=": "up to", ":": "in", "=": "in", "!=": "not in" } as const;
    if (term.kind === "among") return `${term.name} is ${term.not ? "not " : ""}${when[term.op]} ${term.value}`;
    if (term.kind === "on") return `“${context.activities.find((name) => name.toLowerCase() === term.step) ?? term.step}” ${term.not ? "not " : ""}done ${when[term.op ?? ":"]} ${term.value}`;
    return term.kind === "text" ? `${term.not ? "without" : "with"} the words “${term.text}”` : queryReading({ terms: [{ ...term, not: false } as PlainTerm], unknown: [] }).replace(/^/, term.not ? "not " : "");
  };
  return terms.map(one).join(", ");
}

/** Searches in words this log has an answer to. */
export function caseWordsToTry({ columns, steps, always }: CaseWordsKnown): string[] {
  const few = columns.filter(({ perCase, numbers, values }) => perCase && !numbers && values.length > 1 && values.length <= 24), [one, two] = few, some = steps.filter((name) => !always.has(name));
  return [
    ...(one ? [`${one.values[0]}${two ? `, ${two.values[0]}` : ""}, longer than 10 days`] : []),
    ...(some.length ? [`without ${some[some.length - 1]}`] : []),
    ...(some.length > 1 ? [`${some[0]} more than once`] : []),
  ];
}
