// Round RI: which step of the log each step of a drawn process is.
//
// "Bonität prüfen" is what the drawing asks for, "Bonität geprüft" what the system writes once it is done. Held against each other
// as they are, no case did a single thing the model says: "Each of the 3,778 cases does something else". The names are matched
// here by their words, whoever knows better can change it, and what the log does not record is left out of the check instead of
// being missing in every case.
import { isBeginOrEnd, isStep, mayLack, type BpmnFile } from "./bpmn-file";
import { likeliestFirst } from "./same-steps";
import { stepSpelling } from "./step-names";

/** A step of the model, by its name; `event`: drawn as an event ("Vertrag unterschrieben") and not as work. */
export interface ModelStep { name: string; event: boolean; /** Round RL: a clock, "Cooling-off 5 days" or "Every Monday": the log need not know it. Round RM: nor a bare "Start" or a choice. */ clock?: true; }
/** The log's steps each of the model's steps stands for: several where it is any of them, none where the log does not have it. */
export type StepMatch = ReadonlyMap<string, readonly string[]>;
export interface GuessedSteps { match: StepMatch; /** Steps taken for one another that are named rather differently. */ unsure: ReadonlySet<string>; }

const SMALL = new Set("a an the to of for and is was are be been has have had in on by with at from der die das den dem des ein eine einen einer und ist sind wird wurde wurden worden hat haben im am zu zur zum von vom fuer mit an auf le la les un une de du des et est sont a ete el los las y es fue del se il lo gli e di da het een en van is werd wordt".split(" "));
const NOT = new Set("not no non un nicht kein keine ohne without never nie pas ne sans niet geen sin".split(" "));
/** Verbs whose forms share no beginning. */
const FORMS = new Map(Object.entries({ sent: "send", paid: "pay", made: "make", done: "do", held: "hold", told: "tell", registration: "regist", submission: "submi", resubmission: "resubmi", seen: "see", sees: "see", saw: "see", found: "find", kept: "keep", sold: "sell", drawn: "draw", shown: "show", driven: "drive", bought: "buy", chosen: "choose", written: "write", withdrawn: "withdraw", taken: "take", given: "give", built: "build", met: "meet", brought: "bring",
  gesendet: "send", gesandt: "send", versandt: "versend", geschrieben: "schreib", unterschrieben: "unterschreib", eingegangen: "eingeh", ausgegangen: "ausgeh", abgeschlossen: "abschliess", angenommen: "annehm", uebernommen: "uebernehm", vorgenommen: "vornehm", entschieden: "entscheid", beschlossen: "beschliess", getroffen: "treff", gestrichen: "streich", erhalten: "erhalt", angeboten: "anbiet", bezogen: "bezieh", eingezogen: "einzieh", ueberwiesen: "ueberweis", abgewiesen: "abweis", zurueckgewiesen: "zurueckweis", angerufen: "anruf", abgebrochen: "abbrech", besprochen: "besprech", begonnen: "beginn", geliefert: "liefer" }));
/** Round RK: words for one and the same work, by their stems: "Erinnerung senden" is "Erinnerung verschickt". */
const ALIKE = new Map(Object.entries({ anoth: "oth", verschick: "send", versend: "send", schick: "send", zuschick: "send", zusend: "send", abschick: "absend", dispatch: "send", arriv: "receiv", eintreff: "eingeh", eintriff: "eingeh", eintraf: "eingeh", eingetroff: "eingeh" }));
/** "geprüft" has a "ge" of its form, "eingehen" and "freigeben" one of their own. */
const PREFIXED = /^(ab|an|auf|aus|bei|durch|ein|fest|frei|gegen|her|hin|los|mit|nach|nieder|um|unter|vor|weg|weiter|wieder|zu|zurueck|zusammen|bereit|statt|teil)ge(?![bh]en$)(?=[a-z]{3})/;
const ENDING = /(?:ations?|ances?|ierungen|ierung|ungen|ung|ments?|ings?|ed|ieren|iert|tion|ions?|als?|en|et|te|es|er|e|t|s|n)$/;

const unprefixed = (word: string) => word.replace(PREFIXED, "$1").replace(/^ge(?=[a-z]{3,}(?:t|en)$)/, "");
/** Round RO: the "t" of "grant" and "count" is no ending. A word down to what its forms share: "geprüft", "prüfen" and "Prüfung" are "pruef", "approved" and "approval" "approv". */
export function wordStem(word: string): string {
  const own = stepSpelling(word), known = FORMS.get(own);
  // Round RP: "give" is cut to "giv", and so has to be what "given" stands for.
  if (known) { const stem = known.length > 3 ? known.replace(/e$/, "") : known; return ALIKE.get(stem) ?? stem; }
  if (/\d/.test(own)) return own;
  let stem = unprefixed(own);
  for (let turn = 0; turn < 2; turn++) { const cut = stem.replace(ENDING, ""); if (cut.length < 3 || cut.length === stem.length - 1 && /(?<!n)nt$/.test(stem) && !own.startsWith("ge")) break; stem = cut.replace(/([bdfglmnprt])\1$/, "$1"); }
  stem = stem.replace(/([bdfglmnprt])\1$/, "$1");
  return ALIKE.get(stem) ?? stem;
}

/** Round RN: procedures tell what is done, "Der Antrag geht ein", "Die Bank zahlt das Darlehen aus": the verb with its other half before it again. */
const APART = /^(?:ab|an|auf|aus|bei|durch|ein|fest|frei|los|mit|nach|vor|weg|weiter|zu|zurück|zusammen|bereit)$/;
function joinedVerb(words: string[]): string[] {
  const last = words.length - 1;
  if (last < 1 || !APART.test(words[last])) return words;
  const verb = (form: RegExp) => (word: string, index: number) => index < last && form.test(word) && !SMALL.has(stepSpelling(word)) && !NOT.has(stepSpelling(word));
  // "Die neuen Unterlagen gehen ein": several do it, and words before them may end alike.
  const one = words.findIndex(verb(/^\p{Ll}{2,}t$/u)), at = one >= 0 ? one : words.reduce((found, word, index) => verb(/^\p{Ll}{2,}en$/u)(word, index) ? index : found, -1);
  return at < 0 ? words : words.flatMap((word, index) => index === last ? [] : index === at ? [words[last] + word] : [word]);
}

/** Round RP: "First interview" is the log's "Interview 1". */
const PLACES = new Map([["first", "1"], ["1st", "1"], ["second", "2"], ["2nd", "2"], ["third", "3"], ["3rd", "3"], ["fourth", "4"], ["4th", "4"], ...["erst", "zweit", "dritt", "viert"].flatMap((word, at) => ["e", "er", "es", "en", "em"].map((end): [string, string] => [word + end, String(at + 1)]))]);

interface Words { stems: string[]; not: boolean; numbers: string; /** Its words as one, for a name written together elsewhere. */ whole: string; }
/** Round RO: the words of what was looked at lately. A procedure is read again with each letter typed, every part of it beside every step of the log. */
const lately = new Map<string, Words>(), LATELY = 20_000;
function wordsOf(name: string): Words {
  let own = lately.get(name);
  if (!own) { if (lately.size >= LATELY) lately.clear(); lately.set(name, own = wordsIn(name)); }
  return own;
}
function wordsIn(name: string): Words {
  // "2.1 Antrag prüfen", "A07 - Check": how a drawing numbers its steps is no part of their names.
  const bare = name.replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2").replace(/^\s*(?:[A-Za-z]{0,2}\d+(?:\.\d+)*[.):]?\s*[-–:.)]*\s+)(?=\p{L})/u, "");
  const all = joinedVerb(bare.split(/[^\p{L}\p{N}]+/u).filter(Boolean)), said = all.map((word) => stepSpelling(word)), kept = all.filter((_, index) => !SMALL.has(said[index]) && !NOT.has(said[index]));
  const stems = (kept.length ? kept : all).map((word) => PLACES.get(word.toLowerCase()) ?? wordStem(word)).filter(Boolean);
  return { stems, not: said.some((word) => NOT.has(word)), numbers: said.map((word) => PLACES.get(word) ?? word).filter((word) => /^\d+$/.test(word)).join(" "), whole: kept.map((word) => unprefixed(stepSpelling(word))).join("") };
}

const pairsLately = new Map<string, ReadonlyMap<string, number>>();
function pairsIn(text: string): ReadonlyMap<string, number> { let own = pairsLately.get(text); if (!own) { const pairs = new Map<string, number>(); for (let at = 0; at + 1 < text.length; at++) { const pair = text.slice(at, at + 2); pairs.set(pair, (pairs.get(pair) ?? 0) + 1); } if (pairsLately.size >= LATELY) pairsLately.clear(); pairsLately.set(text, own = pairs); } return own; }
/** Letters two words share, for words written together in one name and apart in the other. */
function sameLetters(a: string, b: string): number {
  const one = pairsIn(a), two = pairsIn(b);
  let both = 0;
  for (const [pair, times] of one) both += Math.min(times, two.get(pair) ?? 0);
  return a.length + b.length > 2 ? 2 * both / (a.length + b.length - 2) : 0;
}
const alikeWord = (a: string, b: string): number => a === b ? 1 : a.length > 3 && b.length > 3 ? a.length > 4 && b.length > 4 && (a.startsWith(b) || b.startsWith(a)) ? 0.8 : a.slice(0, 4) === b.slice(0, 4) ? 0.5 : sameLetters(a, b) >= 0.75 ? 0.7 : 0 : 0;

/** "PO created" beside "Create purchase order": the letters written out as the other name has them. */
function writtenOut(name: string, other: string): string {
  const words = other.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return name.replace(/(?<![\p{L}\p{N}])\p{Lu}{2,4}(?![\p{L}\p{N}])/gu, (short) => {
    for (let at = 0; at + short.length <= words.length; at++) if (words.slice(at, at + short.length).map((word) => word[0].toUpperCase()).join("") === short) return words.slice(at, at + short.length).join(" ");
    return short;
  });
}

/** Round RP: how a name is spelled, and whether letters stand in it that may be short for words: asked of each pair of sixty sentences and 400 steps. */
const spelledLately = new Map<string, { spelling: string; short: boolean }>();
function spelledOf(name: string): { spelling: string; short: boolean } {
  let own = spelledLately.get(name);
  if (!own) { if (spelledLately.size >= LATELY) spelledLately.clear(); spelledLately.set(name, own = { spelling: stepSpelling(name), short: /(?<![\p{L}\p{N}])\p{Lu}{2,4}(?![\p{L}\p{N}])/u.test(name) }); }
  return own;
}

/** How surely two names are of one step, from 0 to 1. */
export function sameStep(a: string, b: string): number {
  if (a === b) return 1;
  const first = spelledOf(a), second = spelledOf(b);
  if (first.spelling === second.spelling && first.spelling) return 0.99;
  const one = wordsOf(first.short ? writtenOut(a, b) : a), two = wordsOf(second.short ? writtenOut(b, a) : b);
  if (one.not !== two.not || !one.stems.length || !two.stems.length || one.numbers && two.numbers && one.numbers !== two.numbers) return 0;
  const left = [...two.stems];
  let found = 0;
  for (const word of [...one.stems].sort((x, y) => y.length - x.length)) {
    let best = -1, like = 0;
    left.forEach((other, index) => { const own = alikeWord(word, other); if (own > like) { like = own; best = index; } });
    if (best >= 0) { found += like; left.splice(best, 1); }
  }
  const more = Math.max(one.stems.length, two.stems.length), fewer = Math.min(one.stems.length, two.stems.length);
  // "Zweitvotum einholen" and "Zweitvotum": all of the one is in the other. One word of a long name says less.
  const words = Math.max(found / more, more - fewer === 1 || fewer > 1 ? 0.8 * found / fewer : 0), letters = sameLetters(one.whole, two.whole);
  // "Rechnungsprüfung" and "Rechnung geprüft": one word there, two here.
  return Math.min(0.98, Math.max(words, letters >= (more > fewer ? 0.72 : 0.85) ? letters : 0));
}

/** Round RO: whether a sentence speaks of a step: all words of its name are in it, "The customer hands the parcel in at a shop" has "Parcel handed in". 0 to 0.8. */
export function spokenOf(sentence: string, name: string): number {
  const one = wordsOf(sentence), two = wordsOf(name), left = [...one.stems];
  if (one.not !== two.not || !two.stems.length || !two.stems.some((word) => word.length > 2)) return 0;
  for (const word of two.stems) { const at = left.findIndex((other) => alikeWord(word, other) >= (two.stems.length > 1 ? 0.8 : 1)); if (at < 0) return 0; left.splice(at, 1); }
  // A single word says less the more others there are.
  return left.length > (two.stems.length > 1 ? 8 : 4) ? 0.6 : left.length > 3 && two.stems.length === 1 ? 0.7 : 0.8;
}

/** From here on two names are taken for one step, and from here on without a question. */
const TAKEN = 0.6, SURE = 0.85;

/** Finds the log's step for each of the model's, the surest first; none is taken twice. */
export function guessedSteps(model: readonly ModelStep[], log: readonly string[]): GuessedSteps {
  const pairs = model.flatMap((step, place) => log.map((name, at) => ({ step, place, name, at, like: sameStep(step.name, name) }))).filter(({ step, like }) => like >= (step.event && isBeginOrEnd(step.name) ? SURE : TAKEN)); // Round RO: a drawing's "Start" was taken for "Search started".
  // Where the work and its outcome are both drawn, "Darlehen auszahlen" and then the end "Darlehen ausgezahlt", the log's step is the work.
  const less = ({ event, clock }: ModelStep) => event || clock ? 0.1 : 0;
  pairs.sort((a, b) => b.like - less(b.step) - (a.like - less(a.step)) || a.place - b.place || a.at - b.at);
  const match = new Map<string, readonly string[]>(model.map(({ name }) => [name, []])), taken = new Set<string>(), unsure = new Set<string>();
  for (const { step, name, like } of pairs) {
    if (taken.has(name) || match.get(step.name)!.length) continue;
    match.set(step.name, [name]);
    taken.add(name);
    if (like < SURE) unsure.add(step.name);
  }
  return { match, unsure };
}

/** The log's steps to choose from for one of the model's, the likeliest first. */
export const stepsFor = (name: string, log: readonly string[]): string[] => {
  const like = new Map(log.map((own) => [own, sameStep(name, own)]));
  return likeliestFirst(name, log).map((own, at) => ({ own, at })).sort((a, b) => like.get(b.own)! - like.get(a.own)! || a.at - b.at).map(({ own }) => own);
};
/** Steps of the log the model has none for. */
export const onlyInLog = (match: StepMatch, log: readonly string[]): string[] => { const held = new Set([...match.values()].flat()); return log.filter((name) => !held.has(name)); };
export const matchedSteps = (match: StepMatch): number => [...match.values()].filter(({ length }) => length > 0).length;

/** The steps of a drawn process by name, in the order they are come to. */
export function drawnSteps(file: BpmnFile, process: string): ModelStep[] {
  const own = file.nodes.filter((node) => node.process === process), byId = new Map(own.map((node) => [node.id, node])), after = new Map<string, string[]>(), come = new Set<string>(), steps = new Map<string, ModelStep>();
  const lead = (from: string, to: string) => { const held = after.get(from); if (held) held.push(to); else after.set(from, [to]); };
  for (const { from, to } of file.flows) lead(from, to);
  for (const { id, within, on, kind } of own) { if (kind === "boundary" && on) lead(on, id); if (within !== null && kind === "start") lead(within, id); }
  const line = [...own.filter(({ kind, within }) => kind === "start" && within === null), ...own].map(({ id }) => id);
  const go = (first: string) => {
    const waiting = [first];
    for (let at = 0; at < waiting.length; at++) {
      const node = byId.get(waiting[at]);
      if (!node || come.has(node.id)) continue;
      come.add(node.id);
      if (isStep(node, file)) { const event = node.kind !== "task" && node.kind !== "subprocess" && !node.asStep, clock = mayLack(node), held = steps.get(node.name); if (!held) steps.set(node.name, { name: node.name, event, ...(clock ? { clock: true as const } : {}) }); else { held.event &&= event; if (!clock) delete held.clock; } }
      waiting.push(...after.get(node.id) ?? []);
    }
  };
  line.forEach(go);
  return [...steps.values()];
}
