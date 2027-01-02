// Round LM-C374: a table asked for in words.
//
// "How many kept the promised date, by region and month" is how the question comes, in a mail or from across the desk. The
// tables (cross-table.ts) can answer it, after up to eight menus whose names have to be known first. Here the words are read
// against what the log has: its steps, columns, their values and who did the steps. Nothing is guessed in silence: a word that
// fits two names says which one was taken and offers the others, and one that fits nothing is named.

import { BY_STEP } from "./open-ages";
import { firstPeriods, MOST_COLUMNS, MOST_FIGURES, type Dimension, type FigureSpec, type PeriodUnit, type TableSpec } from "./cross-table";

const COLUMNS = "Columns of the log", WHO = "step:who", STEP_NAME = "step:name";

interface NumberColumn { id: string; label: string; sums: boolean; /** Whether it is money rather than a size or a rating. */ likely?: boolean }
/** What the words are read against. */
export interface WordsKnown {
  /** What cases and what steps can be told apart by. */
  dimensions: readonly Dimension[];
  stepDimensions: readonly Dimension[];
  steps: readonly string[];
  /** The step most cases begin with. */
  first?: string;
  /** The figures on offer, by their ids, and how the targets among them are called. */
  figures: readonly { id: string; label: string }[];
  stepFigures: readonly { id: string; label: string }[];
  numbers: readonly NumberColumn[];
  stepNumbers: readonly NumberColumn[];
  /** What the file calls a case and who did a step. */
  called?: { case?: string; who?: string };
  /** The deadline of the log no case is held to yet: "Promised date". */
  due?: string;
}
/** A word that fits several names: what it was taken for, and the others. */
export interface WordsGuess { said: string; from: number; to: number; as: string; others: string[] }
export interface WordsRead {
  /** Null where the words name nothing to show. */
  spec: TableSpec | null;
  /** Words that say something nobody here knows. */
  unread: string[];
  guesses: WordsGuess[];
  /** Values the words name: the table has them beside the others, so keeping only their cases is offered. */
  values: { dimension: Dimension; place: number }[];
  /** Cases are to be held to their deadline first: nothing else says what is late. */
  needsTarget?: true;
  /** What else is to be known of the answer. */
  notes: string[];
}

interface Token { text: string; word: string; from: number; to: number; quoted: boolean }
type Name =
  | { kind: "step"; name: string } | { kind: "column"; name: string; id: string; number?: undefined } | { kind: "number"; name: string }
  | { kind: "value"; name: string; id: string; value: string } | { kind: "person"; name: string } | { kind: "case"; name: string } | { kind: "who"; name: string };
interface Found { at: number; end: number; name: Name }

/** A word as it is compared: without capitals, accents and the ending of more than one. */
export function plainWord(text: string): string {
  const word = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (word.length <= 3 || /\d/.test(word)) return word;
  return word.replace(/ies$/, "y").replace(/(ss|sh|ch|x)es$/, "$1").replace(/([^s])s$/, "$1");
}
function tokensOf(text: string): Token[] {
  const quotes = [...text.matchAll(/[“"„«]([^“”"„«»]+)[”"“»]/g)].map((found) => [found.index, found.index + found[0].length]);
  return [...text.matchAll(/[\p{L}\p{M}\p{N}]+|%/gu)].map((found) => ({ text: found[0], word: found[0] === "%" ? "percent" : plainWord(found[0]), from: found.index, to: found.index + found[0].length, quoted: quotes.some(([from, to]) => found.index >= from && found.index < to) }));
}
const wordsOf = (name: string) => tokensOf(name).map(({ word }) => word);

const set = (words: string) => new Set(words.split(" ").map(plainWord));
const BY = set("by per each every across versus vs split grouped within");
const UNIT: Readonly<Record<string, PeriodUnit>> = { day: "day", daily: "day", week: "week", weekly: "week", month: "month", monthly: "month", quarter: "quarter", quarterly: "quarter", year: "year", yearly: "year", annual: "year" };
const STARTED = set("start started starting began begun begin new created came come incoming arrived arriving opened submitted"), ENDED = set("ended ending finished finish completed complete closed close done resolved concluded");
const OPEN = set("open backlog unfinished running pending outstanding wip ongoing"), AGE = set("old age aged aging ageing"), OVERDUE = set("overdue");
const COUNT = set("many number count counted volume workload"), LONG = set("long duration durations time times fast faster fastest slow slower slowest quick quicker quickest typical median longest shortest throughput lead cycle turnaround"), MEAN = set("average avg mean"), TOTAL = set("total sum added");
const SHARE = set("share percent percentage proportion rate fraction ratio"), LATE = set("late delayed missed"), KEPT = set("ontime target sla kept keep punctual deadline met"), AGAIN = set("again twice repeated repeat repeatedly rework reworked");
const WAIT = set("wait waits waiting waited"), WORK = set("work working worked effort"), STEPS = set("step event activity task"), WHO_WORDS = set("who person people employee staff colleague user agent worker resource");
const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONEY = set("amount value cost worth money revenue price"), CHANGE = set("change changed growth trend compared comparison previous"), ENDS = set("outcome result"), CASES = set("case order ticket request claim invoice application item");
const UNTIL = set("to until till and before"), SINCE = set("from between after since");
const STOP = set("a an the of in on at for with to from between and or as is are was were be been do does did has have had how what which when where why show me give make i we us our they them their it its this that these those all any please table chart list see want need would like can could should there than then much log data broken down most top highest lowest least biggest largest more less often usually normally take takes taken took get gets go goes going went gone through but not only also side row column figure last until till before after since against into out next same total overall whole say tell go happen happened spent spend past due compare handle handled");
const KEYWORDS = new Set([...BY, ...Object.keys(UNIT), ...STARTED, ...ENDED, ...OPEN, ...AGE, ...OVERDUE, ...COUNT, ...LONG, ...MEAN, ...TOTAL, ...SHARE, ...LATE, ...KEPT, ...AGAIN, ...WAIT, ...WORK, ...STEPS, ...WHO_WORDS, ...MONEY, ...CHANGE, ...ENDS, ...CASES, ...STOP, "weekday", "hour", "progress", "end", "once"]);

/** One letter too many, too few, another one or two changed over. */
function nearly(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return a === b;
  let from = 0, x = a.length, y = b.length;
  while (from < x && from < y && a[from] === b[from]) from++;
  while (x > from && y > from && a[x - 1] === b[y - 1]) { x--; y--; }
  return x - from <= 1 && y - from <= 1 || x - from === 2 && y - from === 2 && a[from] === b[y - 1] && a[x - 1] === b[from];
}

/** "How many invoices did we send" is about "Invoice sent". */
const PAST: Readonly<Record<string, string>> = { send: "sent", pay: "paid", build: "built", make: "made", sell: "sold", give: "given", take: "taken", write: "written" };
const verb = (word: string) => PAST[word] ?? (word.length >= 5 ? word.replace(/(?:ing|ed|e)$/, "") : word);
/** Words that may stand between two of one name: "offers that were accepted". */
const BETWEEN = set("the a an that which were was are is be been did do does we our us get got have has");

/** How much a name is worth where a word fits several: what stands after "by" is a column, what stands elsewhere a step. */
const rank = (name: Name, by: boolean) => (by ? ["column", "who", "case", "step", "number", "value", "person"] : ["case", "step", "number", "column", "who", "person", "value"]).indexOf(name.kind);
/** Values of a column a word alone is looked for in: of thousands of customers only the whole name counts. */
const MOST_PARTS = 2_000;

interface Index { whole: Map<string, Name[]>; parts: Map<string, Name[]>; longest: number }
const indexes = new WeakMap<WordsKnown, Index>();
function indexOf(known: WordsKnown): Index {
  const made = indexes.get(known);
  if (made) return made;
  const whole = new Map<string, Name[]>(), parts = new Map<string, Name[]>();
  let longest = 1;
  const add = (map: Map<string, Name[]>, key: string, name: Name) => { const own = map.get(key); if (!own) map.set(key, [name]); else if (!own.some((other) => other.kind === name.kind && other.name === name.name && (other as { id?: string }).id === (name as { id?: string }).id)) own.push(name); };
  const enter = (name: Name, apart = true) => {
    const words = wordsOf(name.name);
    if (!words.length || words.length > 12) return;
    longest = Math.max(longest, words.length); add(whole, words.join(" "), name);
    if (apart) for (const word of words) if (word.length >= 3 && !STOP.has(word)) add(parts, word, name);
  };
  for (const name of known.steps) enter({ kind: "step", name });
  const columns = [...known.dimensions, ...known.stepDimensions].filter(({ head }) => head === COLUMNS);
  for (const { id, label } of columns) enter({ kind: "column", name: label, id });
  for (const { label } of [...known.numbers, ...known.stepNumbers]) enter({ kind: "number", name: numberName(label) });
  for (const { id, groups, inOrder } of columns) if (!inOrder) for (const group of groups) if (!group.band) enter({ kind: "value", name: group.name.short, id, value: group.id }, groups.length <= MOST_PARTS);
  const people = known.stepDimensions.find(({ id }) => id === WHO)?.groups ?? [];
  for (const { id } of people) enter({ kind: "person", name: id }, people.length <= MOST_PARTS);
  if (known.called?.case) enter({ kind: "case", name: known.called.case });
  if (known.called?.who) enter({ kind: "who", name: known.called.who }, false);
  const index = { whole, parts, longest };
  indexes.set(known, index);
  return index;
}
const numberName = (label: string) => label.replace(/: (?:the last one of each case|all of a case added up)$/, "");

/** The names the words hold: whole ones first, the longest of them, then those a word is a part of. */
function namesIn(tokens: readonly Token[], known: WordsKnown): { found: Found[]; guesses: WordsGuess[] } {
  const { whole, parts, longest } = indexOf(known), found: Found[] = [], guesses: WordsGuess[] = [], taken = new Uint8Array(tokens.length);
  const afterBy = (at: number) => { for (let own = at - 1; own >= 0; own--) { if (BY.has(tokens[own].word)) return true; if (!taken[own] && !/^(?:and|the|or)$/.test(tokens[own].word)) return false; } return false; };
  const take = (at: number, end: number, names: readonly Name[]) => {
    const by = afterBy(at), best = [...names].sort((a, b) => rank(a, by) - rank(b, by)), [name] = best;
    found.push({ at, end, name }); taken.fill(1, at, end);
    // The same column for cases and for steps, or as a number and by its bands, is one.
    const others = [...new Set(best.filter((own) => own.kind === name.kind || own.kind === "step" && name.kind !== "case" && name.kind !== "who" && !by).map((own) => own.name))].filter((own) => own !== name.name);
    if (others.length) guesses.push({ said: tokens.slice(at, end).map(({ text }) => text).join(" "), from: tokens[at].from, to: tokens[end - 1].to, as: name.name, others: others.slice(0, 5) });
  };
  for (let length = Math.min(longest, tokens.length); length > 0; length--) for (let at = 0; at + length <= tokens.length; at++) {
    if (taken.subarray(at, at + length).some(Boolean)) continue;
    const run = tokens.slice(at, at + length), names = whole.get(run.map(({ word }) => word).join(" "));
    // "open", "closed" and "time" mean what they say, unless they are quoted or written as the log's own step is.
    const own = names && run.every(({ word, quoted }) => KEYWORDS.has(word) && !quoted) ? names.filter((name) => name.kind === "case" || name.kind === "column" && afterBy(at) || at > 0 && name.name === run.map(({ text }) => text).join(" ") && /^\p{Lu}/u.test(name.name)) : names;
    if (own?.length) take(at, at + length, own);
  }
  const vocabulary = [...parts.keys()].filter((word) => word.length >= 5);
  const verbs = new Map([...parts.keys()].map((word) => [verb(word), word]));
  const fits = (at: number): Name[] => {
    const { word } = tokens[at];
    if (taken[at] || KEYWORDS.has(word) && !CASES.has(word) || word.length < 3) return [];
    const same = parts.has(word) ? word : verbs.get(verb(word)), near = same ?? (word.length >= 5 && !/\d/.test(word) ? vocabulary.find((own) => nearly(word, own)) : undefined);
    return near ? parts.get(near)! : [];
  };
  for (let at = 0; at < tokens.length; at++) {
    let names = fits(at), end = at + 1;
    if (!names.length) continue;
    let weak = CASES.has(tokens[at].word);
    for (let next = at + 1; next < tokens.length; next++) { if (BETWEEN.has(tokens[next].word) && !taken[next]) continue; const more = fits(next), both = names.filter((name) => more.includes(name)); if (!both.length) break; names = both; end = next + 1; weak &&= CASES.has(tokens[next].word); }
    // "Orders" are the cases, whatever steps are called after them; "orders shipped" is one of these steps.
    if (weak) continue;
    take(at, end, names); at = end - 1;
  }
  return { found: found.sort((a, b) => a.at - b.at), guesses: guesses.sort((a, b) => a.from - b.from) };
}

/** A dimension the words ask for: in a table of cases and in one of steps. */
/** A month, quarter or year named by itself: "in October". */
interface When { unit: PeriodUnit; short: string; said: string }

interface Side { cases?: string; steps?: string; by: boolean; unit?: PeriodUnit; said: string; value?: true }

/** The table the words ask for. */
export function tableInWords(text: string, known: WordsKnown): WordsRead {
  const tokens = tokensOf(text), { found, guesses } = namesIn(tokens, known), notes: string[] = [], unread: string[] = [], values: WordsRead["values"] = [];
  const at = new Map(found.flatMap((own) => Array.from({ length: own.end - own.at }, (_, place) => [own.at + place, own] as const)));
  const has = (words: ReadonlySet<string>) => tokens.some(({ word }, place) => !at.has(place) && words.has(word));
  const lower = text.toLowerCase(), dimension = (id: string | undefined, of = known.dimensions) => id === undefined ? undefined : of.find((own) => own.id === id);
  const offered = (id: string) => known.figures.some((own) => own.id === id), offeredSteps = (id: string) => known.stepFigures.some((own) => own.id === id);

  const inTime = /\b(?:on|in) time\b|\bon schedule\b|\bas promised\b/.test(lower), open = has(OPEN) || /\bin progress\b/.test(lower), overdue = has(OVERDUE) || /\bpast (?:their |the )?due\b/.test(lower);
  const again = has(AGAIN) || /\bmore than once\b/.test(lower), endWords = has(ENDS) || /\bhow\b.*\bends?\b/.test(lower) && !open;
  const late = has(LATE) || overdue && !open, kept = has(KEPT) || inTime || late, share = has(SHARE);
  const mean = has(MEAN), total = has(TOTAL), count = has(COUNT), wait = has(WAIT), work = has(WORK);
  let long = tokens.some(({ word }, place) => !at.has(place) && LONG.has(word) && !(inTime && word === "time")) && !/\bhow long ago\b/.test(lower);
  const ended = has(ENDED), started = has(STARTED);

  // Rows and columns, in the order they are said.
  const sides: Side[] = [], stepsSaid: Found[] = [], numbersSaid: Name[] = [], people: string[] = [], when: When[] = [];
  let by = false, stepsWord = false, who = false, caseWord = false, change: TableSpec["change"];
  const side = (own: Side) => { if (!sides.some((other) => (own.cases ?? own.steps) === (other.cases ?? other.steps))) sides.push(own); };
  const column = (id: string) => { const label = [...known.dimensions, ...known.stepDimensions].find((own) => own.id === id)?.label; return { cases: known.dimensions.find((own) => own.head === COLUMNS && own.label === label)?.id, steps: known.stepDimensions.find((own) => own.head === COLUMNS && own.label === label)?.id }; };
  for (let place = 0; place < tokens.length; place++) {
    const { word, text: said } = tokens[place], own = at.get(place);
    if (own) {
      const { name } = own, words = tokens.slice(own.at, own.end).map(({ text }) => text).join(" ");
      if (name.kind === "step") stepsSaid.push(own);
      else if (name.kind === "number" && !by) numbersSaid.push(name);
      else if (name.kind === "column" || name.kind === "number") {
        const id = name.kind === "column" ? name.id : [...known.dimensions, ...known.stepDimensions].find(({ label, head }) => head === COLUMNS && label === name.name)?.id;
        // "Region North": the value behind its column says which of them is meant.
        const next = at.get(own.end);
        if (next?.name.kind === "value" && known.dimensions.concat(known.stepDimensions).find((item) => item.id === (next.name as { id: string }).id)?.label === name.name) { place = own.end - 1; continue; }
        if (id) side({ ...column(id), by, said: words }); else unread.push(words);
      } else if (name.kind === "value") {
        const { cases, steps } = column(name.id), groups = dimension(cases)?.groups ?? [], found = groups.findIndex(({ id }) => id === name.value);
        if (found >= 0 && !values.some((own) => own.dimension.id === cases && own.place === found)) values.push({ dimension: dimension(cases)!, place: found });
        side({ cases, steps, by: false, said: words, value: true });
      } else if (name.kind === "person") people.push(name.name);
      else if (name.kind === "who") { who = true; side({ cases: "resource", steps: WHO, by, said: words }); }
      else caseWord = true;
      place = own.end - 1;
      continue;
    }
    const month = word === "may" && said !== "May" ? -1 : word.length >= 3 ? MONTH_NAMES.findIndex((name) => name === word || name.slice(0, 3) === word || name.slice(0, 4) === word) : -1, quarter = /^q[1-4]$/.test(word);
    if (month >= 0 || quarter) {
      const year = /^(?:19|20)\d\d$/.exec(tokens[place + 1]?.word ?? "")?.[0], unit = quarter ? "quarter" : "month", name = quarter ? word.toUpperCase() : `${said[0].toUpperCase()}${MONTH_NAMES[month].slice(1, 3)}`;
      when.push({ unit, short: year ? `${name} ${year}` : name, said }); side({ unit, by: false, said, value: true }); by = false;
      if (year) place++;
      continue;
    }
    if (/^(?:19|20)\d\d$/.test(word)) { const years = known.dimensions.find(({ id }) => id === "started:year"); if (years) { when.push({ unit: "year", short: word, said }); side({ unit: "year", by: false, said, value: true }); } else if (!known.dimensions.some(({ period, groups }) => period && groups.some(({ id }) => id.endsWith(` ${word}`)))) unread.push(said); continue; }
    if (BY.has(word)) { by = true; continue; }
    // "Changes by department" counts what the log is of; "the change against the month before" is a figure.
    if (word === "change" && (!place || COUNT.has(tokens[place - 1].word) || BY.has(tokens[place + 1]?.word))) { caseWord = true; continue; }
    if (CHANGE.has(word)) { change = "before"; continue; }
    if (UNIT[word]) {
      if (change && /^(?:last|previous|before|year|prior)$/.test(tokens[place - 1]?.word ?? "") || change && !by) { if (UNIT[word] === "year") change = "year"; continue; }
      side({ unit: UNIT[word], by, said }); continue;
    }
    if (word === "weekday") { side({ cases: "weekday", steps: "step:weekday", by, said }); continue; }
    if (word === "hour" && by) { side({ steps: "step:hour", by, said }); continue; }
    if (WHO_WORDS.has(word)) { who = true; side({ cases: "resource", steps: WHO, by, said }); continue; }
    if (STEPS.has(word)) { if (by && !/^(?:per|each)$/.test(tokens[place - 1]?.word ?? "") || by && !caseWord) side(open ? { cases: BY_STEP, by, said } : { steps: STEP_NAME, by, said }); else stepsWord = true; continue; }
    if (CASES.has(word)) { caseWord = true; continue; }
    if (by && !STOP.has(word) && KEYWORDS.has(word)) by = false;
    // A number that is no name, and any word nobody here knows.
    if (!KEYWORDS.has(word)) unread.push(said);
  }
  if (endWords) side({ cases: "end", steps: "end", by: true, said: "end" });
  if (overdue && open || has(AGE)) { const due = known.dimensions.find(({ id }) => id.startsWith("age:due:")); side({ cases: overdue && due ? due.id : "age:began", by: false, said: overdue ? "overdue" : "age" }); }

  // What is counted, and the figures.
  const names = stepsSaid.map(({ name }) => name.name), [one, two] = names, figures: FigureSpec[] = [], add = (figure: FigureSpec) => { if (!figures.some((own) => own.show === figure.show && own.step === figure.step && own.of === figure.of)) figures.push(figure); };
  const between = two !== undefined && names.length === 2 && one !== two && (() => {
    const [a, b] = stepsSaid, middle = tokens.slice(a.end, b.at), raw = text.slice(tokens[a.end - 1].to, tokens[b.at].from);
    return middle.every(({ word }) => STOP.has(word) || UNTIL.has(word)) && (/→|->|–/.test(raw) || middle.some(({ word }) => UNTIL.has(word) && word !== "and") || SINCE.has(tokens[a.at - 1]?.word) || SINCE.has(tokens[a.at - 2]?.word) || long);
  })();
  const number = (steps: boolean): NumberColumn | undefined => { const label = numbersSaid[0]?.name, own = (steps ? known.stepNumbers : known.numbers).filter((item) => numberName(item.label) === label); return own.find(({ label: full }) => full !== label && full.endsWith("added up") === (total || !mean && !long)) ?? own[0]; };
  // Who did how many of them, and when: the steps are counted, not their cases.
  const caseFigure = between || kept && !work || again || long && !one && !work && !wait;
  const asSteps = known.stepDimensions.length > 0 && !caseFigure && !open && (
    people.length > 0 || sides.some(({ cases, steps, unit }) => steps && !unit && (!cases || !dimension(cases))) || stepsWord && !caseWord && !(mean && sides.length) || work || wait && (Boolean(one) || who || stepsWord)
    || one !== undefined && names.length === 1 && !share && !caseWord && sides.some((own) => own.steps?.startsWith("step:"))
    || one !== undefined && names.length === 1 && !share && (count && !caseWord || who || long && !before(tokens, stepsSaid[0])) || who && !caseWord && !numbersSaid.length || numbersSaid.length > 0 && !number(false) && Boolean(number(true)));
  if (asSteps) {
    if (wait && offeredSteps("wait")) add({ show: "wait" });
    else if (long || work) { if (offeredSteps("booked")) add({ show: "booked" }); else if (long && offeredSteps("work")) add({ show: "work" }); else if (offeredSteps("worked") && work) add({ show: "worked" }); else { add({ show: "wait" }); notes.push("The log has no start of its steps, so this is the time since the step before."); } }
    const own = number(true);
    if (own) add({ show: mean ? "avg" : long && !total ? "mid" : "sum", of: own.id });
    if (share && !figures.length) add({ show: "ofRow" });
    if (!figures.length || count) { const show = caseWord ? "inCases" : "steps"; if (figures.length) figures.unshift({ show }); else add({ show }); }
  } else {
    if (kept) {
      const targets = known.figures.filter(({ id }) => id.startsWith("target:")), named = targets.find(({ label }) => [...sides.filter((own) => !own.by && !own.value).map(({ cases }) => dimension(cases)?.label), ...numbersSaid.map(({ name }) => name)].some((own) => own && label.includes(own))) ?? targets[0];
      const held = new Set([...targets.map(({ label }) => label), known.due ?? ""].flatMap(wordsOf));
      for (let place = unread.length - 1; place >= 0; place--) if (held.has(plainWord(unread[place]))) unread.splice(place, 1);
      if (!named) return { spec: null, unread: [], guesses: [], values: [], needsTarget: true, notes: [known.due ? `Nothing holds the cases to a date yet, so none counts as late or in time.` : "No target is set for this log yet, so nothing says what is late: fill in “Cases should finish within” below."] };
      else {
        add({ show: named.id });
        // The date a case is held to is no row of the table.
        for (let place = sides.length - 1; place >= 0; place--) { const label = dimension(sides[place].cases)?.label; if (!sides[place].by && !sides[place].value && label && named.label.includes(label)) sides.splice(place, 1); }
        if (late) notes.push("The share is of those that were in time; the others were late.");
      }
    }
    if (between) add({ show: "between", step: one, to: two });
    else if (again) add({ show: "again", ...(one !== undefined ? { step: one } : {}) });
    else if (one !== undefined && (long || wait) && known.first && known.first !== one) { add({ show: "between", step: known.first, to: one }); notes.push(`Counted from “${known.first}”, which most cases begin with.`); long = false; }
    else for (const step of names) add({ show: "through", step });
    if (share && !figures.length) { const value = values.find(({ dimension: { id } }) => !sides.some((own) => own.cases === id && !own.value)); if (value) { add({ show: "with", of: value.dimension.id, value: value.dimension.groups[value.place].id }); sides.splice(sides.findIndex((own) => own.cases === value.dimension.id), 1); } }
    const own = number(false), money = !own && has(MONEY);
    if (own) add({ show: mean ? "avg" : /\b(?:typical|median|middle)\b/.test(lower) ? "mid" : own.sums && (own.likely !== false || total) ? "sum" : "avg", of: own.id });
    else if (money) { const show = mean ? "each" : "total"; if (offered(show)) add({ show }); else if (offered("each")) add({ show: "each" }); else unread.push(...tokens.filter(({ word }) => MONEY.has(word)).map(({ text }) => text)); }
    if (stepsWord && !figures.length) add({ show: "steps" });
    if (!figures.length && (long || mean)) add({ show: mean ? "mean" : "median" });
    if (share && !figures.length) add({ show: "ofRow" });
    if (endWords && !figures.length && !count) add({ show: "ofRow" });
  }

  // The rows and the columns themselves.
  const all = asSteps ? known.stepDimensions : known.dimensions, ids: string[] = [], put = (id: string) => { if (!ids.includes(id)) ids.push(id); };
  if (people.length) sides.push({ steps: WHO, by: false, said: people[0] });
  for (const own of [...sides.filter((side) => side.by || !share || figures.some(({ show }) => show !== "ofRow")), ...(share && figures.every(({ show }) => show === "ofRow") ? sides.filter((side) => !side.by) : [])].sort((a, b) => Number(Boolean(a.value)) - Number(Boolean(b.value)))) {
    if (own.unit) {
      const did = asSteps ? "done" : open ? "open" : ended && !started ? "ended" : "started", units: PeriodUnit[] = ["day", "week", "month", "quarter", "year"];
      const unit = [...units.slice(units.indexOf(own.unit)), ...units.slice(0, units.indexOf(own.unit)).reverse()].find((unit) => all.some(({ id }) => id === `${did}:${unit}`));
      if (!unit) { unread.push(own.said); continue; }
      if (unit !== own.unit) notes.push(`The log has too ${units.indexOf(unit) > units.indexOf(own.unit) ? "many" : "few"} ${own.unit}s for a row each: these are its ${unit}s.`);
      put(`${did}:${unit}`);
      for (const { unit: asked, short, said } of own.value ? when : []) if (asked === own.unit && asked === unit && !asSteps) {
        const periods = dimension(`${did}:${unit}`)!, place = periods.groups.reduce((last, { id }, at) => id === short || id.startsWith(`${short} `) ? at : last, -1);
        if (place < 0) unread.push(said); else if (!periods.open) values.push({ dimension: periods, place });
      }
    } else {
      const id = asSteps ? own.steps : own.cases;
      if (id === undefined || !dimension(id, all)) { if (!(asSteps && own.steps === STEP_NAME && names.length === 1)) unread.push(own.said); } else put(id);
    }
  }
  if (!asSteps && open) {
    const among = (id: string) => dimension(id)?.among || dimension(id)?.open;
    if (!ids.some(among)) { if (dimension(BY_STEP)) { if (ids.length) put(BY_STEP); else { put(BY_STEP); if (dimension("age:began")) put("age:began"); } } else notes.push("No case of this log is open."); }
  }
  const something = ids.length > 0 || figures.length > 0 || names.length > 0 || (count || caseWord) && !unread.length;
  if (!something) return { spec: null, unread, guesses, values: [], notes: [] };
  if (!figures.length) add({ show: asSteps ? "steps" : "cases" });
  else if (!asSteps && count && !stepsWord && figures[0].show !== "cases" && !kept && !again) figures.unshift({ show: "cases" });
  const only = asSteps && names.length === 1 ? one : undefined;
  if (!ids.length) { const first = asSteps ? dimension(WHO, all) && !long && !wait ? dimension(WHO, all) : firstPeriods(all, "done") : firstPeriods(all); if (first) put(first.id); else if (all.length) put(all[0].id); }
  if (!ids.length) return { spec: null, unread, guesses, values: [], notes };

  const [first, second, third, ...rest] = ids, several = figures.length > 1;
  unread.push(...rest.map((id) => dimension(id, all)!.label));
  let rows = first, within: string | undefined, columns: string | null = null;
  if (third !== undefined) { within = second; if (several) unread.push(dimension(third, all)!.label); else columns = third; } else if (second !== undefined) { if (several) within = second; else columns = second; }
  // Three hundred customers go down the side, not across.
  const size = (id: string) => dimension(id, all)!, wide = (id: string) => !size(id).inOrder && size(id).groups.length > MOST_COLUMNS;
  if (columns && !within && wide(columns) && !wide(rows) && size(rows).groups.length <= 24) { [rows, columns] = [columns, rows]; if (figures[0].show === "ofRow") figures[0] = { show: "ofColumn" }; }
  // "The share of each region per month" is of the month, whichever of them goes down.
  if (figures[0].show === "ofRow" && columns && !within && size(columns).period && !size(rows).period) figures[0] = { show: "ofColumn" };
  if (figures[0].show === "ofRow" && columns === null) figures[0] = { show: "ofColumn" };
  // One figure by one thing says more beside how many cases it is of, and how many cases beside how long they take.
  if (columns === null && figures.length === 1) {
    const beside = asSteps ? figures[0].show === "steps" ? undefined : "steps" : figures[0].show === "cases" ? dimension(rows)?.among || dimension(rows)?.open || count || caseWord ? undefined : "median" : "cases";
    if (beside && !figures[0].show.startsWith("of")) figures.push({ show: beside });
  }
  const [figure, ...more] = figures.slice(0, MOST_FIGURES), timed = [rows, within, columns].some((id) => id && size(id).period);
  if (change && !timed) notes.push("A change against the time before needs months, weeks or another unit of time in the table.");
  const spec: TableSpec = { rows, columns, ...figure, ...(columns === null && more.length ? { more } : {}), ...(asSteps ? { count: "steps" } : {}), ...(within ? { within } : {}), ...(change && timed ? { change } : {}), ...(only !== undefined ? { only } : {}) };
  return { spec, unread: [...new Set(unread)], guesses, values, notes: [...new Set(notes)] };
}

/** Whether a step is what something waits for or comes up to: "until Meter set", "to Offer sent". */
function before(tokens: readonly Token[], { at }: Found): boolean {
  for (let place = at - 1; place >= Math.max(0, at - 3); place--) { if (/^(?:to|until|till)$/.test(tokens[place].word)) return true; if (!/^(?:the|a|an|first)$/.test(tokens[place].word)) return false; }
  return false;
}

/** The words with one name in place of what was said: a click on another meaning. */
export const wordsWith = (text: string, { from, to }: Pick<WordsGuess, "from" | "to">, name: string): string => {
  const quoted = /[“"„«]$/.test(text.slice(0, from)) && /^[”"“»]/.test(text.slice(to));
  return quoted ? `${text.slice(0, from)}${name}${text.slice(to)}` : `${text.slice(0, from)}“${name}”${text.slice(to)}`;
};

/** Questions this log has an answer to, in the words one can type. */
export function wordsToTry({ dimensions, steps, stepDimensions, figures, numbers }: WordsKnown, path: readonly string[]): string[] {
  const few = dimensions.filter(({ head, label, inOrder, groups }) => head === COLUMNS && !inOrder && groups.length > 1 && groups.length <= 24 && !numbers.some((own) => numberName(own.label) === label)), [one, two = one] = few.map(({ label }) => label), period = firstPeriods(dimensions), unit = period?.period?.unit;
  const from = path[0] ?? steps[0], to = path[Math.min(path.length - 1, Math.max(1, Math.ceil(path.length / 2)))], target = figures.some(({ id }) => id.startsWith("target:")), number = numbers.find(({ sums }) => sums);
  const people = stepDimensions.some(({ id }) => id === WHO);
  return [
    ...(one ? [`how long do cases take by ${one}${unit ? ` and ${unit}` : ""}`] : unit ? [`how many cases finished per ${unit}`] : []),
    ...(from && to && from !== to ? [`from ${from} to ${to}${two ? ` by ${two}` : unit ? ` per ${unit}` : ""}`] : []),
    ...(target ? [`share on time${one ? ` by ${one}` : unit ? ` per ${unit}` : ""}`] : []),
    ...(people && to ? [`who does ${to}${unit ? ` per ${unit}` : ""}`] : []),
    ...(number && one ? [`average ${numberName(number.label)} by ${one}`] : []),
  ].slice(0, 4);
}
