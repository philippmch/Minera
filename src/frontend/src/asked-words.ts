// Round LM-C375, out of table-words.ts (round LM-C374): how words typed by somebody are read against the names of a log. A table
// (table-words.ts) and a search for cases (case-words.ts) are both asked for in words: what a word is, which of the log's steps,
// columns, values and people it names, and what the small words of German say, is the same for both.

export interface Token { text: string; word: string; from: number; to: number; quoted: boolean }

/** A word as it is compared: without capitals, accents and the ending of more than one. */
export function plainWord(text: string): string {
  const word = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/ß/g, "ss");
  if (word.length <= 3 || /\d/.test(word)) return word;
  return word.replace(/ies$/, "y").replace(/(ss|sh|ch|x)es$/, "$1").replace(/([^s])s$/, "$1");
}
export function tokensOf(text: string): Token[] {
  const quotes = [...text.matchAll(/[“"„«]([^“”"„«»]+)[”"“»]/g)].map((found) => [found.index, found.index + found[0].length]);
  return [...text.matchAll(/[\p{L}\p{M}\p{N}]+|%/gu)].map((found) => ({ text: found[0], word: found[0] === "%" ? "percent" : plainWord(found[0]), from: found.index, to: found.index + found[0].length, quoted: quotes.some(([from, to]) => found.index >= from && found.index < to) }));
}
export const wordsOf = (name: string) => tokensOf(name).map(({ word }) => word);

export const wordSet = (words: string) => new Set(words.split(" ").map(plainWord));

/** What the small words of a question in German say, in the English the readers know; names of the log come before them. */
const GERMAN: ReadonlyMap<string, string> = new Map(Object.entries({
  nicht: "not", kein: "no", keine: "no", keinen: "no", keinem: "no", keiner: "no", keines: "no", ohne: "without", nie: "never", niemals: "never", außer: "except", ausser: "except", oder: "or", und: "and", weder: "neither", noch: "still", sondern: "but", aber: "but",
  mehr: "more", als: "than", über: "over", ueber: "over", unter: "under", länger: "longer", langsamer: "slower", kürzer: "shorter", schneller: "faster", weniger: "less", mindestens: "atleast", höchstens: "atmost", maximal: "atmost", genau: "exactly", bis: "until", von: "from", zwischen: "between",
  nach: "after", vor: "before", seit: "since", ab: "since", im: "in", am: "on", dem: "the", den: "the", der: "the", die: "the", das: "the", des: "the", ein: "a", eine: "a", einer: "a", einen: "a", einem: "a", mit: "with", bei: "at", für: "for", auf: "on", an: "on", zu: "to", zum: "to", zur: "to", durch: "through",
  einmal: "once", zweimal: "twice", dreimal: "thrice", mehrmals: "repeatedly", mehrfach: "repeatedly", wieder: "again", erneut: "again", mal: "times", tag: "day", tage: "day", tagen: "day", stunde: "hour", stunden: "hour", woche: "week", wochen: "week", monat: "month", monate: "month", monaten: "month", quartal: "quarter", jahr: "year", jahre: "year", jahren: "year", minute: "minute", minuten: "minute", wochentag: "weekday",
  offen: "open", offene: "open", offenen: "open", laufende: "open", unerledigt: "open", abgeschlossen: "finished", abgeschlossene: "finished", fertig: "finished", beendet: "ended", endet: "ended", enden: "ended", endeten: "ended", endete: "ended", zuletzt: "last", letzter: "last", letzte: "last", letzten: "last", erster: "first", erste: "first", begonnen: "started", beginnen: "started", begann: "started", gestartet: "started",
  dauer: "duration", dauern: "take", dauert: "take", dauerte: "take", dauerten: "take", gedauert: "take", lange: "long", lang: "long", wie: "how", viel: "many", viele: "many", wieviele: "many", anzahl: "count", zahl: "count", pro: "per", je: "per", jede: "per", jeder: "per", jedem: "per", jeden: "per", durchschnittlich: "average", durchschnitt: "average", mittel: "average", anteil: "share", summe: "total", gesamt: "total", zeit: "time",
  fall: "case", fälle: "case", fällen: "case", vorgang: "case", vorgänge: "case", vorgängen: "case", wer: "who", mitarbeiter: "employee", schritt: "step", schritte: "step", schritten: "step", direkt: "directly", gleich: "directly", dann: "then", danach: "then", verspätet: "late", überfällig: "overdue", überfällige: "overdue", pünktlich: "punctual", rechtzeitig: "punctual", betrag: "amount", kosten: "cost",
  zwei: "two", drei: "three", vier: "four", fünf: "five", sechs: "six", sieben: "seven", acht: "eight", neun: "nine", zehn: "ten", innerhalb: "within", binnen: "within", leer: "empty", fehlt: "missing", langsamste: "slowest", langsamsten: "slowest", längste: "longest", längsten: "longest", schnellste: "fastest", schnellsten: "fastest", kürzeste: "shortest", kürzesten: "shortest", teuerste: "costliest", teuersten: "costliest", neueste: "newest", neuesten: "newest", älteste: "oldest", ältesten: "oldest", sind: "are", ist: "are", war: "were", waren: "were", wurde: "were", wurden: "were", haben: "have", hat: "have", hatte: "have", hatten: "have", bin: "are", es: "it", sie: "they", ich: "i", wir: "we", alle: "all", nur: "only", zeige: "show", mir: "me", diese: "these", diesen: "this", diesem: "this", dieses: "this", dieser: "this", vorigen: "last", vorige: "last", vergangenen: "last", vergangene: "last", letztes: "last", letztem: "last", teurer: "dearer", günstiger: "cheaper", billiger: "cheaper", eingegangen: "received", gemeldet: "logged", erstellt: "created", angelegt: "created", eingereicht: "submitted", welche: "which", was: "what", immer: "still", bitte: "please",
}).map(([word, said]) => [plainWord(word), plainWord(said)]));
/** "Was" and "die" are words of English too, but say nothing in a question there either. */
export const inEnglish = (word: string): string => GERMAN.get(word) ?? word;

/** One letter too many, too few, another one or two changed over. */
export function nearly(a: string, b: string): boolean {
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
export const BETWEEN = wordSet("the a an that which were was are is be been did do does we our us get got have has");

/** Something of the log that words can name. */
export interface Named { kind: string; name: string; /** The column of a value: two columns may hold the same one. */ id?: string }
/** A word that fits several names: what it was taken for, and the others. */
export interface WordsGuess { said: string; from: number; to: number; as: string; others: string[] }
export interface FoundName<N extends Named> { at: number; end: number; name: N; /** Only part of the name was said. */ part?: true }
export interface NameIndex<N extends Named> { whole: Map<string, N[]>; parts: Map<string, N[]>; longest: number }

/** The names by their words; `silent`: words that say nothing by themselves, so no name is found by them. */
export function nameIndex<N extends Named>(names: Iterable<readonly [name: N, apart: boolean]>, silent: ReadonlySet<string>): NameIndex<N> {
  const whole = new Map<string, N[]>(), parts = new Map<string, N[]>();
  let longest = 1;
  const add = (map: Map<string, N[]>, key: string, name: N) => { const own = map.get(key); if (!own) map.set(key, [name]); else if (own.length < 200 && !own.some((other) => other.kind === name.kind && other.name === name.name && other.id === name.id)) own.push(name); };
  for (const [name, apart] of names) {
    const words = wordsOf(name.name);
    if (!words.length || words.length > 12) continue;
    longest = Math.max(longest, words.length); add(whole, words.join(" "), name);
    if (apart) for (const word of words) if (word.length >= 3 && !silent.has(word) && !GERMAN.has(word)) add(parts, word, name);
  }
  return { whole, parts, longest };
}

/** What the words of a question mean to whoever reads them, before the names of the log do. */
export interface OwnWords<N extends Named> {
  /** No part of a name is looked for under these. */
  keywords: ReadonlySet<string>;
  /** A whole name made of these alone counts only where it is quoted or written as the log does. */
  plain: ReadonlySet<string>;
  /** What cases are called: "orders" are the cases, whatever steps are called after them. */
  cases: ReadonlySet<string>;
  /** After these a column is meant. */
  by: ReadonlySet<string>;
  /** Which of several names is taken, the least first. */
  rank: (name: N, by: boolean) => number;
}

/** The names the words hold: whole ones first, the longest of them, then those a word is a part of. */
export function namesIn<N extends Named>(tokens: readonly Token[], { whole, parts, longest }: NameIndex<N>, { keywords, plain, cases, by: BY, rank }: OwnWords<N>): { found: FoundName<N>[]; guesses: WordsGuess[] } {
  const found: FoundName<N>[] = [], guesses: WordsGuess[] = [], taken = new Uint8Array(tokens.length);
  const afterBy = (at: number) => { for (let own = at - 1; own >= 0; own--) { if (BY.has(tokens[own].word)) return true; if (!taken[own] && !/^(?:and|the|or)$/.test(tokens[own].word)) return false; } return false; };
  const take = (at: number, end: number, names: readonly N[], part = false) => {
    const by = afterBy(at), best = [...names].sort((a, b) => rank(a, by) - rank(b, by)), [name] = best;
    found.push({ at, end, name, ...(part ? { part } : {}) }); taken.fill(1, at, end);
    // The same column for cases and for steps, or as a number and by its bands, is one.
    const others = [...new Set(best.filter((own) => own.kind === name.kind || own.kind === "step" && name.kind !== "case" && name.kind !== "who" && !by).map((own) => own.name))].filter((own) => own !== name.name);
    if (others.length) guesses.push({ said: tokens.slice(at, end).map(({ text }) => text).join(" "), from: tokens[at].from, to: tokens[end - 1].to, as: name.name, others: others.slice(0, 5) });
  };
  for (let length = Math.min(longest, tokens.length); length > 0; length--) for (let at = 0; at + length <= tokens.length; at++) {
    if (taken.subarray(at, at + length).some(Boolean)) continue;
    const run = tokens.slice(at, at + length), names = whole.get(run.map(({ word }) => word).join(" "));
    // "open", "closed" and "time" mean what they say, unless they are quoted or written as the log's own step is.
    const own = names && run.every(({ word, quoted }) => plain.has(word) && !quoted) ? names.filter((name) => name.kind === "case" || name.kind === "column" && afterBy(at) || at > 0 && name.name === run.map(({ text }) => text).join(" ") && /^\p{Lu}/u.test(name.name)) : names;
    if (own?.length) take(at, at + length, own);
  }
  const vocabulary = [...parts.keys()].filter((word) => word.length >= 5);
  const verbs = new Map([...parts.keys()].map((word) => [verb(word), word]));
  // "Meldungen" are more than one "Meldung", "geprüftes" is "geprüft".
  const bent = (word: string) => [/(?:en|er|es|em)$/, /nen$/].map((ending) => word.replace(ending, "")).find((own) => own !== word && own.length >= 5 && parts.has(own));
  const fits = (at: number): N[] => {
    const { word } = tokens[at];
    if (taken[at] || (keywords.has(word) || GERMAN.has(word)) && !cases.has(word) || word.length < 3) return [];
    const same = parts.has(word) ? word : verbs.get(verb(word)), near = same ?? (word.length >= 5 && !/\d/.test(word) ? vocabulary.find((own) => nearly(word, own)) ?? bent(word) : undefined);
    if (near) return parts.get(near)!;
    // "Bezirk" is the end of "Stadtbezirk".
    return word.length >= 5 && !/\d/.test(word) ? [...new Set(vocabulary.filter((own) => own.endsWith(word)).flatMap((own) => parts.get(own)!))] : [];
  };
  for (let at = 0; at < tokens.length; at++) {
    let names = fits(at), end = at + 1;
    if (!names.length) continue;
    let weak = cases.has(tokens[at].word);
    for (let next = at + 1; next < tokens.length; next++) { if (BETWEEN.has(tokens[next].word) && !taken[next]) continue; const more = fits(next), both = names.filter((name) => more.includes(name)); if (!both.length) break; names = both; end = next + 1; weak &&= cases.has(tokens[next].word); }
    // "Orders" are the cases, whatever steps are called after them; "orders shipped" is one of these steps.
    if (weak) continue;
    take(at, end, names, true); at = end - 1;
  }
  return { found: found.sort((a, b) => a.at - b.at), guesses: guesses.sort((a, b) => a.from - b.from) };
}

/** The words with one name in place of what was said: a click on another meaning. */
export const wordsWith = (text: string, { from, to }: Pick<WordsGuess, "from" | "to">, name: string): string => {
  const quoted = /[“"„«]$/.test(text.slice(0, from)) && /^[”"“»]/.test(text.slice(to));
  return quoted ? `${text.slice(0, from)}${name}${text.slice(to)}` : `${text.slice(0, from)}“${name}”${text.slice(to)}`;
};

/** Whether words ask for figures ("how many by region", "fee per month") rather than for cases. */
const FIGURES = wordSet("by per how many much average mean median typical total sum share percentage each trend");
export const asksForTable = (text: string): boolean => tokensOf(text).some(({ word }, at, all) => word === "nach" || FIGURES.has(inEnglish(word)) && !(word === "by" && at > 0 && /(?:ed|ne|en)$/.test(all[at - 1].word)));
