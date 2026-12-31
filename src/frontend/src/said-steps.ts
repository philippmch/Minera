// Round RO: a procedure as people write it, line by line in the plain form written-process.ts reads.
//
// "One step a line" is what the page asks for, and what is pasted there is a procedure: "Assessor is ordered and the damage assessed",
// "Ab 400.000 Euro braucht es ein Zweitvotum", "If not handed in within 30 days the label expires". Each such line was one box with
// a sentence in it, which no case ever did: "No case does all the model says". The log knows what its steps are called. Here they
// are looked for in the sentences, and what stands between them says whether they follow each other, exclude each other, or are
// only for some. Lines in which no step of the log is found stay as they are.
import { numbersSaid } from "./choice-words";
import { someCasesIn } from "./not-every-case";
import { sameStep, spokenOf, wordStem } from "./model-steps";
import { sayTimes, timeSaid } from "./time-said";
import { ANY_TIME_LINE, anyTimeIn } from "./any-time";
import { allowedLine } from "./allowed-order";
import { allowedEarlier, conditionWithout, doneWith, goesWithout, lineFor, needsStep, saidValues, saysAll, stepWords, whomIn, whomOfBefore, type NamedColumn } from "./for-whom";
import { askedIn, ruleLine, settledRules, stepOfRule, type AskedRules } from "./said-rules";

export interface SaidLine { text: string; depth: number; number: number; /** A number or dot stands before it. */ marked: boolean; /** Round RP: an empty line stands below it. */ apart?: boolean; }
/** A line that was not read word for word: what it says, and the lines it amounts to. */
export interface ReadLine { number: number; said: string; as: string[]; }
export interface ToldLines { lines: SaidLine[]; title: string; read: ReadLine[]; /** What stands there and is not checked. */ aside: Aside[]; }
/** `lost`: a rule all the same, of which these words name no step of the log; `untimed`: said to be done at once. */
export interface Aside { number: number; text: string; lost?: string; untimed?: true; }
/** What is known of the log: its steps, and those after which nearly every case is over. */
export interface SaidLog { names: readonly string[]; over?: ReadonlySet<string>; /** Round RS: what its cases are told by. */ columns?: readonly NamedColumn[]; }

const END_WORDS = String.raw`(?:the |das |der )?(?:(?:process|procedure|case|claim|prozess|vorgang|verfahren|ablauf|fall)\s+)?(?:ends?(?: here| there)?|stops?|is over|is closed|done|finished|endet|ende|ist (?:beendet|zu ende)|stoppt)`;
const ENDS = new RegExp(String.raw`\s*(?:[,;.–—-]|\s(?:and|und|so))\s*(?:then |dann )?${END_WORDS}\s*\.?$`, "iu");
const IF = /^(?:only\s+|nur\s+)?(?:if|when|whenever|in case(?: of)?|in the case of|wenn|falls|sofern|im falle?(?: von)?|si|en cas de|als|indien)\s+(?=\S)/iu;
const FOR = /^(?:only\s+|nur\s+)?(?:for|with|bei|für|mit|pour|para)\s+(?=\S)/iu;
const ELSE = /^(?:(?:or else|else|otherwise|sonst|andernfalls|ansonsten)\s*[,:]?|(?:if not|wenn nicht|falls nicht)\s*[,:])\s+(?=\S)/iu;
/** "Fehlt etwas, …", "Will der Kunde andere Konditionen: …": German asks with the verb first. */
const VERB_FIRST = /^(?:fehlt|fehlen|ist|sind|liegt|liegen|wird|werden|will|wollen|kommt|kommen|gibt es|reicht|reichen|passt|stimmt|hat|haben|braucht|brauchen|lehnt|meldet|zahlt|antwortet)\s+[^,:.]+[,:]\s*(?=\S)/iu;
const IN_ANY_ORDER = /\s*[,–—-]?\s*\(?(?:in any order|in parallel|side by side|(?:at|all at) the same time|simultaneously|gleichzeitig|parallel|in beliebiger reihenfolge)\)?\s*\.?$/iu;
const AS_NEEDED = /\s*[,–—-]?\s*\(?(?:as|if|when|where) (?:needed|necessary|required|applicable|appropriate|indicated)\)?\s*\.?$|\s*[,–—-]?\s*\(?(?:bei bedarf|falls (?:nötig|erforderlich)|wenn nötig|ggf\.?)\)?\s*\.?$/iu;
const SOME_FIRST = /^(?:(?:if|where|when|as) (?:needed|necessary|required)|optionally|possibly|ggf\.?|gegebenenfalls|evtl\.?|bei bedarf|falls (?:nötig|erforderlich))\s+(?=\S)/iu;
/** "Damaged samples are rejected": done only with those that are so. */
const SUCH = /^((?:all |any )?(?:damaged|incomplete|missing|invalid|wrong|incorrect|defective|faulty|broken|unclear|expired|unpaid|late|disputed|duplicate|rejected|declined|failed|unusable|suspicious|doubtful|beschädigte|fehlerhafte|unvollständige|ungültige|falsche|defekte|unklare|abgelaufene|doppelte|abgelehnte|fehlende|verdächtige|strittige)[nrs]?\s+\p{L}+)\s+(?=(?:is|are|gets?|must be|have to be|wird|werden|müssen)\s)/iu;
const MAY = /\b(?:may|might|can|could|kann|können|könnte)\b/iu;
const UNTIL = /\s*,?\s+(?:until|till|bis)\s+(?!zu\b)(\p{L}.*)$/iu;
const AGAIN = /^(?:(?:then|dann)\s+)?(?:(.+?)\s+(?:once\s+)?again|(?:nochmals?|noch einmal|erneut|wieder)\s+(.+))\s*\.?$/iu;
const BESIDE = /^(.+?)\s+(?:(?:runs?|running|happens?|is done|goes on|läuft|laufen|erfolgt)\s+)?(?:in\s+)?(?:parallel|alongside|at the same time|side by side|gleichzeitig|zeitgleich)\s*(?:to|with|as|zu[mr]?|mit)?\s+(.+)$/iu;
const ENDS_AFTER = /^(.+?)\s+(?:ends?|stops?|enden?|endet)\s+(?:after|with|nach|mit)\s+(?:step|schritt|point|punkt|no\.?|nr\.?)\s*(\d{1,3})\.?$/iu;
const BACK_TO_NUMBER = /((?:back\s+to|return\s+to|zurück\s+(?:zu[mr]?|nach)|weiter\s+(?:bei|mit))\s+)(?:(?:step|schritt|point|punkt|no\.?|nr\.?)\s*)?(\d{1,3})(?!\d|\.\d)/iu;
const BACK_WORDS = /^(?:(?:then|and|dann|und)\s+)*(?:go(?:es)?\s+)?(?:back to|zurück)(?!\p{L})/iu, SENT_BACK = /^(?:if [^:]+:\s*)?(?:(?:the|a|der|die|das)\s+)?(?:\p{L}+\s+){1,2}(?:goes|go|is sent|are sent|is given|geht|gehen|wird|werden)\s+(?=(?:back to|zurück (?:zu[mr]?|an|in)) )/iu;
const DECIDES = /^(?:the )?(?:decision|decide|outcome|result|entscheidung|entscheiden|ergebnis|décision|decisión)(?!\p{L})\s*([^:]*?)\s*:\s*/iu;
const HELPS = /^(?:werden|wird|braucht es(?: eine?n?)?|is|are|must|should|soll(?:en)?|muss|müssen)\s+(?=\S)/iu, WAITS = /^(?:(?:and |und )?(?:we )?wait(?:s|ing)? (?:for|until)|warten? auf)\s+(?:the |a |an |die |den |das |ein(?:e|en)? )?(.+)$/iu, THAT = /(?<!\p{L})(?:them|it|these|those|sie|diese)(?!\p{L})/giu;
/** "The customer sends an estimate" is "Estimate received" in the log of who gets it. */
const SENT = /^(?:(?:the|a|an|der|die|das|ein|eine)\s+)?(?!we\s|wir\s|you\s)\p{L}+\s+(?:sends?|submits?|provides?|uploads?|delivers?|hands? in|brings?|returns?|schickt|sendet|reicht|liefert|bringt)\s+(?:(?:us|in|back|uns|the|a|an|his|her|their|der|die|das|den|ein|eine|einen|seine?n?|ihren?)\s+)*(.+?)(?:\s+ein)?$/iu;
/** "…, which we check", "…, die wir prüfen": a second step, with what the first was about. */
const WHICH = /^(.+\s(\S+)),\s+(?:which|that|who|den|die|das|welche[nrs]?)\s+(?:(?:is|are|gets?)\s+)?(?:(?:we|they|wir)\s+)?(?:(?:then|dann)\s+)?(\p{L}.*)$/iu;
const TITLE = /(?<!\p{L})(?:process|procedure|workflow|guideline|instructions?|sop|policy|ablauf|prozess\p{L}*|verfahren\p{L}*|richtlinie|(?:arbeits|dienst)anweisung|leitfaden|processus|proc[ée]dure|proceso|processo)(?!\p{L})|^how (?:we|to|do|does|is|are)\s|^wie (?:wir|ein|man)\s|^how\s.+\s(?:goes?|works?|runs?|done|handled)$/iu;
const OTHER_PERSON = /(?:different|other|another|second|not the same)\s+(?:person|people|employee|user|colleague)|someone else|four[- ]eyes|vier[- ]augen|andere[nr]?\s+(?:person|mitarbeiter)/iu;
/** Where a clause of a sentence begins. */
const BEGINS = /^(?:the|a|an|we|they|it|he|she|our|der|die|das|den|dem|ein|eine|einen|wir|sie|er|es|le|la|les|un|une|el|los)$/iu;

const tidy = (text: string) => text.replace(/\s+/g, " ").trim().replace(/^[\s,;:–—-]+|[\s,;:–—-]+$|(?<=[^.\s]{2})\.$/gu, "");
/** From here on a step of the log is found in some words, and in words of which half stands elsewhere in the sentence. */
const FOUND = 0.7, HALF = 0.78;

interface Found { name: string; like: number; }
interface Several { kind: "then" | "one" | "any"; optional: boolean; steps: { words: string; name: string }[]; }

/** What was found for some words, for as long as the log is open: a letter typed changes one line of them. */
const foundBefore = new WeakMap<readonly string[], Map<string, Found | null>>();
function foundIn(names: readonly string[]): Map<string, Found | null> { let own = foundBefore.get(names); if (!own || own.size > 50_000) foundBefore.set(names, own = new Map()); return own; }

/** The lines in the plain form. */
export function toldLines(all: readonly SaidLine[], { names, over = new Set(), columns = [] }: SaidLog): ToldLines {
  // Round RP: "Not in every case: CT report" is said of the list and no line of it.
  const lines = names.length ? all.filter(({ text }) => someCasesIn(text) === null) : all;
  const told: ToldLines = { lines: [], title: "", read: [], aside: [] };
  if (!names.length) return { ...told, lines: [...lines] };
  const exact = new Set(names.map((name) => name.trim().toLocaleLowerCase())), isStep = (text: string) => exact.has(tidy(text).toLocaleLowerCase()) || exact.has(text.trim().toLocaleLowerCase());
  const kept = foundIn(names);
  /** The step of the log some words are about. */
  const stepIn = (text: string): Found | null => {
    const own = tidy(withoutTime(text.replace(/\([^()]*\)|\[[^[\]]*\]/g, " ")).words.replace(HELPS, ""));
    let best = kept.get(own);
    if (best === undefined) {
      best = null;
      if (/\p{L}{2}/u.test(own)) for (const name of names) { const like = Math.max(sameStep(own, name), spokenOf(own, name)), so = best as Found | null; if (like >= 0.6 && (!so || like > so.like || like === so.like && like < 0.95 && so.name.length < name.length && name.toLowerCase().includes(so.name.toLowerCase()))) best = { name, like }; }
      const sent = best && best.like >= FOUND ? undefined : SENT.exec(own)?.[1];
      if (sent) best = [`${sent} received`, `${sent} eingegangen`].map(stepIn).find((one) => one && one.like >= HALF) ?? best;
      kept.set(own, best);
    }
    return best;
  };
  const found = (text: string, least = FOUND) => { const own = stepIn(text); return own && own.like >= least ? own : null; };
  /** Round RS: whether some words name a kind of case the log knows: "standard changes", "interns". */
  const words_ = stepWords(names), kinds = new Map<string, ReturnType<typeof saidValues>>(), kindOf = (words: string) => { let own = kinds.get(words); if (!own) kinds.set(words, own = columns.length ? saidValues(words.replace(/^not\s/iu, ""), columns, words_) : []); return own; }, isKind = (words: string) => kindOf(words).length > 0;
  const exempt: { step: string; whom: string; line: SaidLine; read: string[] }[] = [];
  /** A step by the words that stand there, where it is found by them again; else as the log has it. */
  const wordsFor = (text: string, { name }: Found) => { const { words, time } = withoutTime(tidy(text)), own = `${tidy(words.replace(HELPS, ""))}${time ? ` (${time})` : ""}`, bare = tidy(own.replace(/\([^()]*\)|\[[^[\]]*\]/g, " ")); return bare.split(" ").length <= 5 && sameStep(bare, name) >= 0.85 && stepIn(own)?.name === name ? own : `${name}${/(?:\s*(?:\([^()]*\)|\[[^[\]]*\]))+$/.exec(own)?.[0] ?? ""}`; };

  /** Several steps in one sentence. */
  const severalIn = (sentence: string): Several | null => {
    const which = WHICH.exec(sentence);
    if (which) { const first = found(which[1]), then = found(`${which[2]} ${which[3]}`, HALF); if (first && then && first.name !== then.name) { const { time } = withoutTime(`${which[2]} ${which[3]}`); return { kind: "then", optional: false, steps: [{ words: wordsFor(which[1], first), name: first.name }, { words: `${then.name}${time ? ` (${time})` : ""}`, name: then.name }] }; } }
    // "Pay fee (or fee waived)".
    let text = sentence.replace(/\s*\(((?:or|oder)\s[^()]+)\)/iu, " $1"), any = false, optional = false;
    for (let turn = 0; turn < 2; turn++) { if (IN_ANY_ORDER.test(text)) { any = true; text = text.replace(IN_ANY_ORDER, ""); } if (AS_NEEDED.test(text)) { optional = true; text = text.replace(AS_NEEDED, ""); } }
    // What stands in brackets is no part of the list.
    const held: string[] = [], open = text.replace(/\([^()]*\)|\[[^[\]]*\]/g, (own) => `\u0001${held.push(own) - 1}\u0002`), whole = (part: string) => part.replace(/\u0001(\d+)\u0002/g, (_, at: string) => held[Number(at)]);
    const cut = open.split(/(\s*(?:,\s*)?\s(?:and\s*\/\s*or|und\s*\/\s*oder|bzw\.)\s+|\s*(?:,\s*)?\s(?:and then|then|und dann|dann|and|or|und|oder)\s+|\s*[,;]\s+|\s+\/\s+)/iu), parts = cut.filter((_, at) => at % 2 === 0).map((part) => tidy(whole(part))), between = cut.filter((_, at) => at % 2 === 1).map((own) => own.trim().toLowerCase().replace(/^,\s*/, ""));
    if (parts.length < 2 || (stepIn(text)?.like ?? 0) >= 0.95) return null;
    const list = parts.map((part) => part.replace(/\([^()]*\)/g, " ").split(/\s+/).filter(Boolean)), first = list[0], last = list[list.length - 1], used = new Set<string>();
    const steps = parts.map((said, at): { words: string; name: string; half?: boolean } | null => {
      const some_ = SOME_FIRST.exec(said), part = some_ ? said.slice(some_[0].length) : said;
      // "Grant or refuse visa", "Order and check goods", "Claim comes in and is registered": the other half stands with another part.
      const halves = [...(at < list.length - 1 && last.length > 1 ? [`${part} ${last.slice(1).join(" ")}`] : []), ...(at > 0 && first.length > 1 ? [`${first.slice(0, -1).join(" ")} ${part}`, `${first[0]} ${part}`, `${part} ${first.slice(1).join(" ")}`, `${first[first.length - 1]} ${part}`] : [])], waits = WAITS.exec(part)?.[1], subject = at > 0 ? /^(.+?)\s+(?:is|are|was|were|must|has to|have to|wird|werden|muss|müssen)\s/iu.exec(parts[0])?.[1] : undefined;
      if (subject) halves.push(`${subject} ${part}`);
      if (waits) halves.push(`${waits} received`, `${waits} eingegangen`);
      const plain = found(part), own = [...(plain ? [{ ...plain, words: part }] : []), ...halves.flatMap((words) => { const one = found(words, HALF); return one && one.like > (plain?.like ?? 0) + 0.1 ? [{ ...one, words }] : []; })].filter(({ name }) => !used.has(name)).sort((a, b) => b.like - a.like)[0];
      if (!own) return null;
      used.add(own.name);
      return { words: `${wordsFor(own.words, own)}${some_ && !optional ? " (if needed)" : ""}`, name: own.name, ...(own.words !== part ? { half: true } : {}) };
    });
    const all = steps.filter((step) => step !== null);
    // A word between two steps that is none of them belongs to what is said, unless it is half of the sentence.
    if (all.length < 2 || all.length * 2 < parts.length) return null;
    const either = between.some((own) => /^(?:or|oder|\/|bzw\.)$/.test(own)), some = between.some((own) => /\/\s*(?:or|oder)$/.test(own));
    // "Issue or refuse permit (max. 90 days)": the time is for either.
    const time = either && /\([^()]*\)$/.exec(parts[parts.length - 1])?.[0];
    if (time && timeSaid(time.slice(1, -1))) for (const step of all.slice(0, -1)) if (step.half && !step.words.endsWith(")")) step.words += ` ${time}`;
    return { kind: any || some || optional && either ? "any" : either ? "one" : "then", optional: optional || some, steps: all };
  };

  /** "The user is not happy the ticket is reopened": where the condition ends and the step begins. */
  const partedAt = (text: string, least = 1): { given: string; rest: string } | null => {
    const words = text.split(" ");
    let best: { at: number; like: number } | null = null;
    for (let at = least; at < words.length; at++) {
      const rest = words.slice(at).join(" "), own = found(rest) ?? (severalIn(rest) ? { like: FOUND } : null);
      if (!own) continue;
      const like = own.like + (BEGINS.test(words[at]) ? 0.25 : 0) + (/[,:]$/.test(words[at - 1]) ? 0.4 : 0);
      if (!best || like > best.like + 0.01) best = { at, like };
    }
    return best && { given: tidy(words.slice(0, best.at).join(" ")), rest: words.slice(best.at).join(" ") };
  };
  /** "Damages above 5,000 EUR an assessor is ordered": the number, and what is done then. */
  const numberFirst = (text: string): { given: string; rest: string } | null => {
    const words = text.split(" ");
    for (let at = 1; at < words.length; at++) {
      const given = words.slice(0, at).join(" ");
      if (/[([]/.test(given)) return null;
      if (!numbersSaid(given)) continue;
      const end = /^(?:€|\$|£|eur|euros?|usd|dollars?|gbp|pounds?|chf|m2|m²|kg|%)[,:]?$/iu.test(words[at]) ? at + 1 : at, rest = words.slice(end).join(" ");
      return rest && (found(rest) || severalIn(rest) || partedAt(rest)) ? { given: tidy(words.slice(0, end).join(" ")), rest } : null;
    }
    return null;
  };

  /** What is done, as one line of steps, or as lines below one. */
  const doneIn = (sentence: string, way: boolean): string[] => {
    const chain = sentence.split(/\s*(?:-+>|→)\s*/);
    if (chain.length > 1) { const all = chain.map((part, at) => /^(?:go )?back to |^zurück /iu.test(part) ? [part] : doneIn(part, way && at === chain.length - 1)); return [all.every(({ length }) => length === 1) ? all.map(([one]) => one).join(" -> ") : sentence]; }
    let text = sentence.trim(), ending = "";
    if (!isStep(text)) text = text.replace(SENT_BACK, "");
    if (BACK_WORDS.test(text)) return [text];
    const back = isStep(text) ? null : /^(.+?),\s*((?:(?:then|and|dann|und)\s+)*(?:(?:go\s+)?back to|zurück\s)\s*\S.*)$/iu.exec(text);
    if (back) { const done = doneIn(back[1], false); return done.length === 1 ? [`${done[0]}, ${back[2]}`] : [sentence]; }
    const over_ = ENDS.exec(text);
    if (over_ && over_.index > 0 && !isStep(text)) { text = text.slice(0, over_.index); ending = ", end"; }
    const until = /(?<!\p{L})(?:wait\p{L}*|wart\p{L}*)\s+(?:until|till|bis)(?!\p{L})/iu.test(text) ? null : UNTIL.exec(text);
    let repeats = "";
    if (until && !timeSaid(until[0]) && !isStep(text) && found(text.slice(0, until.index))) { text = text.slice(0, until.index); repeats = " (may repeat)"; }
    const several = isStep(text) ? null : severalIn(text), ends = (name: string) => way && over.has(name) ? ", end" : "";
    if (several) {
      const { kind, optional, steps } = several, also = optional ? " (if needed)" : "";
      if (kind === "then") return [`${steps.map(({ words }) => `${words}${also}${repeats}`).join(" -> ")}${ending || ends(steps[steps.length - 1].name)}`];
      if (kind === "any") return ["In any order:", ...steps.map(({ words }) => `  ${words}${also}${repeats}`)];
      // Of two ways out the one that ends the cases in the log ends here as well, if the other goes on.
      const last = steps.filter(({ name }) => over.has(name));
      return ["One of:", ...steps.map(({ words, name }) => `  ${words}${repeats}${ending || (last.length < steps.length && over.has(name) ? ", end" : "")}`)];
    }
    const one = way || ending || repeats ? found(text) : null;
    return [`${text}${repeats}${ending || (one ? ends(one.name) : "")}`];
  };
  /** "If documents are missing, request them", "Refunds over 200: approval by the team lead": what it is about stands in the condition. */
  const aboutIt = (given: string, rest: string): string => {
    const about = /^((?:\p{L}+[\s-]+){0,2}?\p{L}+)(?=\s+(?:is|are|was|were|has|have|ist|sind|hat|haben|fehlt|fehlen|not|nicht|over|above|under|below|über|unter|ab|from|of|[<>≥≤])(?!\p{L}))/iu.exec(given.replace(/^(?:any |some |the |a |an |die |der |das |ein(?:e|er|en)? )/iu, ""))?.[1];
    if (!about) return rest;
    const said = rest.replace(THAT, about);
    if (said !== rest) return said;
    if (found(rest) || severalIn(rest)) return rest;
    const own = found(`${about} ${rest}`, HALF);
    return own ? own.name : rest;
  };
  /** Something done only in some cases. */
  const only = (head: string, about: string): string[] => { const rest = aboutIt(head.replace(IF, "").replace(/[:?]$/, ""), about); const done = doneIn(rest, true); return done.length === 1 ? [`${head} ${done[0]}`] : [head, ...done.map((line) => `  ${line}`)]; };

  const [head, ...others] = lines, top = Math.min(...lines.map(({ depth }) => depth)), alone = head?.apart === true && others.filter(({ apart }) => apart).length * 2 < others.length && !askedIn(head.text, names) && !severalIn(head.text), titled = head && !head.marked && others.length > 1 && (alone || TITLE.test(tidy(head.text))) && (alone && /^(?:how|wie)\s/iu.test(head.text) || !found(head.text, 0.6)) && !/[:?？]$|-+>|→/u.test(head.text);
  if (titled) told.title = tidy(head.text);
  const own = titled ? others : [...lines], out = told.lines, numbered = own.filter(({ marked, depth }) => marked && depth === top), firstOf = new Map<number, SaidLine>();
  /** Round RP: what sentences ask for besides the steps, settled once these are known. */
  const rules: { line: SaidLine; asked: AskedRules; /** Round RS: for these cases alone. */ whom?: string; last: readonly string[]; earlier: readonly string[]; read: string[]; said: string }[] = [];
  const later: { after: number; line: SaidLine; text: string }[] = [];
  const say = (line: SaidLine, as: string[], at = out.length) => {
    const next = as.map((text): SaidLine => { const inside = text.length - text.trimStart().length; return { ...line, text: text.trimStart(), depth: line.depth + inside * 0.2 }; });
    out.splice(at, 0, ...next);
    return next;
  };
  const some = new Set(all.flatMap(({ text }) => { const few = names.length ? someCasesIn(text) : null; return few === null ? [] : names.includes(few) ? [few] : few.split(few.includes(";") ? /\s*;\s*/ : /\s*,\s*/).flatMap((part) => (part && found(part, 0.6)?.name) || []); }));
  let readAs: string[] = [];
  own.forEach((line, index) => {
    const deeper = (own[index + 1]?.depth ?? -1) > line.depth, more = !inWay(index) && own.slice(index + 1).some(({ depth, text }) => depth <= line.depth && askedIn(text, names)?.step !== null);
    // "Unterlagen prüfen. Fehlt etwas, werden Unterlagen nachgefordert": two sentences are two lines.
    const sentences = isStep(line.text) ? [line.text] : line.text.split(/(?<=\p{L}{3}|\)|\])\.\s+(?=\p{Lu})/u), cut = sentences.length > 1 && (sentences.filter((one) => found(one.replace(/^[^:]{1,60}:\s+/u, ""), 0.6)).length > 1 || sentences.some((one) => askedIn(one, names) || whomOfBefore(one))) ? sentences : [line.text];
    const before = out.length, whole: string[] = readAs = [];
    cut.forEach((sentence, place) => {
      const as = forWhom(line, sentence, deeper && place === cut.length - 1, more || place < cut.length - 1, index);
      if (as) whole.push(...as);
    });
    if (!firstOf.has(line.number) && out.length > before) firstOf.set(line.number, out[before]);
    if (whole.length !== 1 || whole[0] !== line.text) told.read.push({ number: line.number, said: line.text, as: whole });
  });
  // Round RS: "Standard changes need no CAB approval" is said of that step, wherever the list has it.
  for (const { step, whom, line, read } of exempt) {
    const at = out.find(({ text }) => !text.startsWith(ANY_TIME_LINE) && !BACK_WORDS.test(text) && namesIn(text.replace(/^[^:?]{1,80}[:?]\s+/u, "")).includes(step));
    if (!at) {
      // Told of nowhere else, it has its place where it stands; behind all steps it has none.
      const next = out.findIndex(({ number }) => number > line.number);
      if (next < 1) { told.aside.push({ number: line.number, text: line.text }); continue; }
      const own_ = { ...line, text: lineFor(step, whom), depth: Math.min(line.depth, out[next].depth) };
      out.splice(next, 0, own_);
      read.push(own_.text);
      continue;
    }
    at.text = at.text.split(" -> ").length > 1 ? at.text.split(" -> ").map((part) => found(part)?.name === step ? lineFor(part, whom) : part).join(" -> ") : lineFor(at.text, whom);
    read.push(at.text);
  }
  for (const { after, line, text } of later) {
    // Behind the line it names and all that is below it.
    const marked = numbered[after - 1];
    let at = marked ? out.findIndex(({ number }) => number === marked.number) : -1;
    if (at < 0) continue;
    const { depth } = out[at];
    for (at++; at < out.length && (out[at].depth > depth || out[at].number === marked.number); at++);
    say({ ...line, depth }, ["One of:", `  ${text}, end`, "  go on"], at);
  }
  // One step of the log is called alike wherever it stands: "Angebot verschicken" and further down "Angebot verschickt".
  const called = new Map<string, string>();
  for (const line of out) if (!line.text.startsWith(ANY_TIME_LINE)) line.text = line.text.split(" -> ").map((part) => {
    const lead = /^(?:[^:?]{1,60}[:?]\s+)?/u.exec(part)![0], own_ = /^[^,([:?]+/u.exec(part.slice(lead.length))?.[0] ?? "", bare = tidy(withoutTime(own_).words), step = found(bare, 0.85), spoken_ = step || !bare || isWay(line.text) ? null : found(bare);
    if (spoken_ && sameStep(bare, spoken_.name) < 0.6 && !BACK_WORDS.test(bare)) return `${lead}${spoken_.name}${(/(?:\s*(?:\([^()]*\)|\[[^[\]]*\]))+(?:, (?:end|back to .+))?$|, (?:end|back to .+)$/iu.exec(part) ?? [""])[0]}${withoutTime(own_).time ? ` (${withoutTime(own_).time.trim()})` : ""}`;
    if (!step) return part;
    const before = called.get(step.name);
    // Said in other words than the check finds it by, "Doctor sees the patient": by the log's own name then.
    if (before === undefined) { called.set(step.name, bare); return part; }
    return before === bare || exact.has(bare.toLocaleLowerCase()) && exact.has(before.toLocaleLowerCase()) ? part : `${lead}${part.slice(lead.length).replace(bare, () => before)}`;
  }).join(" -> ");
  // Round RP: "Not in every case: CT report": wherever the list has it.
  if (some.size) for (const line of out) if (!line.text.startsWith(ANY_TIME_LINE)) line.text = line.text.split(" -> ").map((part) => {
    const lead = /^(?:[^:?]{1,60}[:?]\s+)?/u.exec(part)![0], words = /^[^,([:?]+/u.exec(part.slice(lead.length))?.[0].trimEnd() ?? "", step = words && !BACK_WORDS.test(words) && !isWay(part) ? found(withoutTime(words).words) : null, at = lead.length + words.length;
    return step && some.has(step.name) && !isOptional(part) ? `${part.slice(0, at)} (if needed)${part.slice(at)}` : part;
  }).join(" -> ");
  // "Back to planning" is back to where the list has it, in whatever words.
  for (const line of out) { const back = /^(.*?(?:back to|zurück (?:zu[mr]?|nach|an|in))\s+)(?!step |schritt |\d)([^,;:([]+)$/iu.exec(line.text), to = back && !isStep(line.text) ? found(back[2])?.name : undefined; if (!to) continue; for (const other of out) { const part = other === line || isWay(other.text) ? undefined : other.text.split(" -> ").map((one) => tidy(/^[^,([]+/u.exec(one)?.[0] ?? "")).find((one) => found(one)?.name === to); if (part !== undefined) { line.text = `${back![1]}${tidy(withoutTime(part).words)}`; break; } } }
  // "Back to 3" is back to the line with that number, however many steps stand before it.
  for (const line of out) line.text = line.text.replace(BACK_TO_NUMBER, (whole, back: string, number: string) => { const to = numbered[Number(number) - 1], first = to && firstOf.get(to.number)?.text; return first && !IF.test(first) && !/[:?]$/.test(first) ? `${back}${tidy(first.split(/\s*->\s*|\s*[([]|,\s/)[0])}` : whole; });
  const listed = new Set(stepsBefore()), written = new Set<string>(), of = (number: number) => { const to = (numbered.length ? numbered : own.filter(({ depth }) => depth === top))[number - 1]; return to ? out.filter((line) => line.number === to.number).flatMap(({ text }) => namesIn(text)) : []; };
  const asRules = rules.map((one) => ({ ...one, settled: settledRules(one.asked, { line: of, last: one.last, earlier: one.earlier, listed }).map((rule) => one.whom === undefined || rule.only !== undefined ? rule : { ...rule, only: one.whom }) }));
  // "A report must not be sent before validation" at the end of a list that stops there: what comes only after its last step comes next.
  const final = out[out.length - 1];
  if (final && final.depth === top && !isWay(final.text) && !final.text.startsWith(ANY_TIME_LINE) && !/, (?:end|back to .+)$/iu.test(final.text)) for (const { line, settled, read } of asRules) {
    const next = settled.find(({ rule: { kind, a, b }, loose, only: some_ }) => kind === "before" && !loose && !some_ && !listed.has(b) && namesIn(final.text).at(-1) === a)?.rule.b;
    if (next) { say({ ...line, depth: top }, [next]); read.push(next); listed.add(next); break; }
  }
  for (const { line, asked, settled, read, said } of asRules) {
    if (!settled.length && asked.lost === undefined) told.aside.push({ number: line.number, text: said });
    for (const rule of settled) { const text = ruleLine(rule); read.push(text); if (!written.has(text)) { written.add(text); out.push({ text, depth: top, number: line.number, marked: false }); } }
  }
  if (rules.length) told.read = told.read.filter(({ said, as }) => as.length !== 1 || as[0] !== said);
  return told;

  /** Round RS: a sentence that says for whom its step is, put into lines as `plain` does and then for these alone. */
  function forWhom(line: SaidLine, sentence: string, deeper: boolean, more: boolean, index: number): string[] | null {
    const text = sentence.trim(), all = () => plain(line, sentence, deeper, more, index);
    if (isStep(text) || !text.includes(" ")) return all();
    const held = conditionWithout(text, isKind);
    if (held && held !== text) return plain(line, held, deeper, more, index);
    /** The lines from here on are for these alone. */
    const only = (from: number, whom: string): string[] => {
      const own_ = out.slice(from).filter((one) => !one.text.startsWith(ANY_TIME_LINE));
      if (!own_.length) return [];
      const least = Math.min(...own_.map(({ depth }) => depth)), heads = own_.filter(({ depth }) => depth === least);
      if (heads.length === own_.length || own_.length > 1 && IF.test(own_[0].text) && heads.length === 1) for (const one of heads) one.text = lineFor(one.text, whom);
      else { for (const one of own_) one.depth += 0.1; out.splice(from, 0, { ...line, text: `If ${whom}:`, depth: least }); }
      return out.slice(from).map((one) => `${"  ".repeat(Math.round((one.depth - least) * 5))}${one.text}`);
    };
    const before = whomOfBefore(text);
    if (before && !deeper) {
      const last = out[out.length - 1];
      if (!last) return all();
      const from = out.findIndex(({ number }) => number === last.number), said = only(from, before);
      // Said of the line before in one of its own: what that one is read as changes with it.
      if (last.number !== line.number) { const held = told.read.find(({ number }) => number === last.number); if (held) held.as = said; } else readAs.length = 0;
      return said;
    }
    const allowed = allowedEarlier(text), first = allowed && (found(allowed.first) ?? found(`${allowed.whom} ${allowed.first}`)), then = first && (found(allowed!.then.replace(THAT, "")) ?? found(`${allowed!.whom} ${allowed!.then.replace(THAT, "")}`));
    // "Customs may inspect the container before clearance" is where that step is told, unless another line has it.
    if (first && then && first.name !== then.name && own.some((other) => other !== line && askedIn(other.text, names)?.step !== null && namesIn(other.text).includes(first.name))) { const whom = allowed!.whom, of = whom && !isKind(whom) && saysAll(whom, words_) ? null : whom, as = allowedLine(first.name, then.name, of); out.push({ text: as, depth: top, number: line.number, marked: false }); return [as]; }
    const without = askedIn(text, names)?.rules.length ? null : goesWithout(text), step = without && (isKind(without.whom) || numbersSaid(without.whom)) ? found(without.step) ?? found(`${without.whom} ${without.step}`) : null;
    if (step && !deeper) { const read = readAs; exempt.push({ step: step.name, whom: `not ${without!.whom}`, line, read }); return []; }
    for (const [who, needs] of [[needsStep(text), true], [doneWith(text), false]] as const) {
      const kind = who && !IF.test(text) ? kindOf(who.whom)[0] : undefined, number = needs && who && !IF.test(text) && numbersSaid(who.whom) !== null && !timeSaid(who.whom) && !/^(?:ab|über|unter|bis|mehr|weniger|von|above|over|from|under|below|up to|at|more|less|exceeding)(?!\p{L})/iu.test(who.whom);
      if (!who || !kind && !number || !needs && kind!.bare || !(found(who.step) || severalIn(who.step) || found(who.step.replace(/\s+(?:before|prior to|within|after|vor|nach|innerhalb)\s.*$/iu, "")))) continue;
      const from = out.length;
      plain(line, who.step, deeper, more, index);
      if (out.length > from) return only(from, who.whom);
    }
    const some_ = askedIn(text, names) && !isKind(whomIn(text, () => false, isKind)?.whom ?? "") ? null : whomIn(text, (words) => !isKind(words) && found(words) !== null, isKind);
    if (some_ && (found(some_.rest, 0.6) || severalIn(some_.rest) || isKind(some_.whom) || numberFirst(some_.rest))) {
      const from = out.length, asked_ = rules.length, read = forWhom(line, some_.rest, deeper, more, index);
      // "Whoever implements it must not approve it, except for emergency changes": the rule is for the others alone.
      for (const rule of rules.slice(asked_)) rule.whom ??= some_.whom;
      if (read && out.length > from) return only(from, some_.whom);
      if (rules.length > asked_) return read;
    }
    return all();
  }
  /** One sentence put into plain lines; what it was read as, or null for nothing. */
  function plain(line: SaidLine, sentence: string, deeper: boolean, more: boolean, index: number): string[] | null {
    const as = (text: string[]): string[] => { say(line, text); return text; }, text = sentence.trim(), base = tidy(text.replace(ENDS, ""));
    if (isStep(text) || isStep(base) || text.split(/\s*(?:-+>|→)\s*/).every(isStep)) return as([text]);
    // "Close" is the log's "Closed", and no end that nobody recorded.
    if (new RegExp(`^${END_WORDS}\\.?$|^(?:close|finish|cancel)d?$`, "iu").test(base)) { const step = found(base, 0.85); return as([step ? step.name : text]); }
    const ruled = askedIn(text, names);
    if (ruled) {
      const before = stepsBefore(), own_ = ruled.step === null ? undefined : settledRules(ruled, { last: before.slice(0, 1), earlier: before.slice(0, 1) })[0], named = ruled.step === null ? [] : namesIn(ruled.step), name = own_ ? stepOfRule(own_) : named[0];
      // "A payment block must be removed" is "Block removed", whatever else is called like it.
      const step = ruled.step !== null && name && named.length < 2 && named[0] !== name ? name : ruled.step;
      // "Emergency changes must not be approved before the test".
      const about = /^(?:for |bei |für )?(\S.*?),?\s+(?:must|may|can|should|shall|are|is|have to|has to|need|dürfen|darf|müssen|muss|sollen|werden|wird)\s/iu.exec(text)?.[1], whose = about && kindOf(about)[0] && !kindOf(about)[0].bare ? about : null;
      if (ruled.lost !== undefined) told.aside.push({ number: line.number, text, lost: ruled.lost });
      rules.push({ line, asked: ruled, last: before.slice(0, 1), earlier: name ? earlierThan(name, before) : before.slice(1, 2), read: readAs, said: text, ...(whose ? { whom: whose } : {}) });
      // A step that has its place in another line is not done twice; one said of only behind the numbered steps has none.
      if (step === null || name && own.some((other) => other !== line && askedIn(other.text, names)?.step !== null && namesIn(other.text).includes(name))) return [];
      return name && !line.marked && line.depth === top && numbered.length > 2 && !own.slice(index + 1).some(({ marked }) => marked) ? as([`${ANY_TIME_LINE} ${name}`]) : plain(line, step, deeper, more, index);
    }
    // Round RS: "… can be rejected at any time; it then ends".
    const any = anyTimeIn(text) ?? anyTimeIn(text.replace(/(?:[;,]\s*|\s+)(?:(?:and|it|this|that|which|the|process|case|then|und|es|sie|er|der|die|das|damit|dann|vorgang|prozess|fall)\s+)+(?:ends?|stops?|endet|closes?|is over|is closed)(?:\s+(?:then|there|it|the (?:process|case)|dann|damit|der (?:prozess|vorgang|fall)|den (?:prozess|vorgang|fall)))?\.?$/iu, ""));
    if (any !== null) {
      const below: string[] = [];
      if (!any && deeper) { for (let at = index + 1; at < own.length && own[at].depth > line.depth; at++) below.push(own[at].text); own.splice(index + 1, below.length); }
      const marked = new Set<string>(), unmarked = (part: string) => part.replace(/([^,;]+?)\s*\((?:then )?(?:end|ends|ende|endet)\)/giu, (_, words: string) => { const step = found(words, 0.6)?.name; if (step) marked.add(step); return words; });
      const list = (any ? [any] : below).map(unmarked).flatMap((part) => { const more_ = isStep(part) ? null : severalIn(part); if (more_) return more_.steps.map(({ name }) => name); return part.split(/\s*[,;]\s*/).map((one) => found(one, 0.6)?.name ?? tidy(one)); }).filter(Boolean);
      return as([`${ANY_TIME_LINE} ${list.map((name) => over.has(name) || marked.has(name) ? `${name} (end)` : name).join(", ")}`]);
    }
    const after = ENDS_AFTER.exec(text);
    if (after && Number(after[2]) <= numbered.length) { const step = found(after[1]), said = step ? step.name : tidy(after[1]); later.push({ after: Number(after[2]), line, text: said }); return [`after ${after[2]}: One of:`, `  ${said}, end`, "  go on"]; }
    // Times for one value each: "P1 within 4 hours, P2 within 1 day" stands at the step before.
    const times = sayTimes(text), last = out[out.length - 1];
    const untimed = () => { for (const words of times!.untimed) told.aside.push({ number: line.number, text: words, untimed: true }); };
    if (times && !times.head && last && !isWay(last.text)) { untimed(); last.text = `${last.text}${times.each.map((time) => ` (${time})`).join("")}`; return [last.text]; }
    if (times?.head && (found(times.head) || !found(text))) untimed(); if (times?.head && (found(times.head) || !found(text))) return as([`${times.head}${times.each.map((time) => ` (${time})`).join("")}`]);
    const decides = DECIDES.exec(text);
    if (decides && (!decides[1] || timeSaid(decides[1])?.only)) {
      const rest = text.slice(decides[0].length), time = decides[1] ? ` (${decides[1]})` : "";
      if (deeper) return as([`${tidy(rest || decides[0])}?`]);
      const done = doneIn(rest, false);
      if (rest) return as(done.length === 1 ? [`${done[0]}${time}`] : done.map((one, at) => at && time ? one.replace(/(?=, end$)|$/, time) : one));
    }
    // "Both submit their review": done once by each of them.
    if (/^(?:both|beide|all (?:two|three|four)|alle (?:zwei|drei|vier))\s+(?!of these|davon)/iu.test(text) && !deeper && !/[:(]/.test(text) && !severalIn(text) && found(text)) return as([`${text.replace(/\.$/, "")} (may repeat)`]);
    const otherwise = ELSE.exec(text);
    if (otherwise && !/^\s*(?:if|wenn|falls)\s/iu.test(text.slice(otherwise[0].length))) { const said = only("Otherwise:", text.slice(otherwise[0].length)); return as(deeper && said.length > 1 ? [text] : said); }

    // "Damaged samples are rejected", "Second vote from 400,000": only for these.
    const such = SUCH.exec(text), of_ = such && found(text), chained = such && !deeper ? severalIn(text) : null;
    if (chained?.kind === "then") return as([`If ${such![1].replace(/^(?:all|any)\s+/iu, "")}: ${chained.steps.map(({ words, name }, at) => at ? words : name).join(" -> ")}`]);
    if (such && of_ && !deeper) return as([`If ${such[1].replace(/^(?:all|any)\s+/iu, "")}: ${doneIn(`${of_.name}`, true)[0]}`]);
    const from_ = /^(.+?),?\s+(?:only |nur )?((?:ab|über|unter|over|above|below|under|from)\s+(?:(?:€|\$|£|eur|usd)\s*)?\d[\d.,]*\s*(?:€|\$|£|\p{L}{1,8}|%)?)\.?$/iu.exec(text);
    if (from_ && !deeper && numbersSaid(from_[2]) && !timeSaid(from_[2]) && found(from_[1]) && !/[([:]/.test(from_[1])) return as([`${from_[1]} (${from_[2]})`]);
    // Only for some: "If …", "For … above 5,000", "Ab 400.000 Euro …", "Fehlt etwas, …".
    const verb = VERB_FIRST.exec(text), given = IF.test(text) ? text.replace(IF, "") : null;
    let parted: { given: string; rest: string } | null = null;
    if (verb) parted = { given: tidy(verb[0]), rest: text.slice(verb[0].length) };
    else if (given !== null) { const sign = /^([^:,]+?)\s*(?::|,(?!\d)|\s->)\s*(?:then\s+|dann\s+|so\s+)?(\S.*)$/u.exec(given); const early = !sign || /^\s*->/.test(given.slice(sign[1].length)) ? partedAt(sign ? sign[1] : given, 2) : null; parted = early ? { ...early, rest: sign ? `${early.rest} -> ${sign[2]}` : early.rest } : sign && { given: sign[1], rest: sign[2] }; }
    else if (/^[^:]{1,60}:\s/.test(text)) { const own_ = /^([^:]+):\s+(\S.*)$/u.exec(text)!; if (numbersSaid(own_[1]) && !timeSaid(own_[1])) parted = { given: own_[1], rest: own_[2] }; }
    else parted = numberFirst(FOR.test(text) ? text.replace(FOR, "") : text);
    // "Ab 400.000 Euro: …" and "Fehlt etwas? …" are said without an "if".
    const first = parted && (given !== null ? `${IF.exec(text)![0].replace(/^(?:only|nur)\s+/iu, "").trim()} ${parted.given}:` : verb ? `${parted.given}?` : `${parted.given[0].toLocaleUpperCase()}${parted.given.slice(1)}:`);
    if (parted) parted = { ...parted, rest: aboutIt(parted.given, parted.rest) };
    if (parted && (!deeper || doneIn(parted.rest, true).length === 1) && (found(parted.rest, 0.6) || severalIn(parted.rest) || ENDS.test(`,${parted.rest}`))) {
      const step = lastStep(), turned = given !== null && step ? withoutNot(parted.given) : null;
      // "Hand in the parcel" and then "if not handed in within 30 days the label expires": instead of it, or before it.
      if (turned !== null && step && sameStep(tidy(turned.replace(/\s+(?:within|after|in|innerhalb|binnen|nach)\s.*$/iu, "")), step.name) >= 0.5) {
        const time = timeSaid(parted.given), wait = time ? ` (after ${/\d.*$/.exec(parted.given.slice(parted.given.search(/\d/)))?.[0] ?? ""})` : "", done = doneIn(parted.rest, true), last_ = out.pop()!;
        const said = done.map((one) => one.replace(/(, end)?$/, (ends) => `${wait}${ends}`));
        const all = /, end$/.test(said[said.length - 1]) ? ["One of:", `  ${last_.text}`, ...said.map((one) => `  ${one}`)] : [...said.map((one) => `${one} (if needed)`), last_.text];
        say({ ...line, depth: last_.depth }, all);
        return all;
      }
      const said = doneIn(parted.rest, true).map((one) => one.replace(/^(\s*)(\S.*?)\.?$/u, (_, inside: string, words: string) => inside + words.replace(HELPS, "")));
      return as(said.length === 1 ? [`${first} ${said[0]}`] : verb ? [first!, "  yes:", ...said.map((one) => `    ${one}`)] : [first!, ...said.map((one) => `  ${one}`)]);
    }
    if (given !== null || verb) return as([text]);

    const led = /^([^:]{1,60}?)\s*:\s+(\S.*)$/u.exec(text);
    // "High priority: technician on site within 48 hours": a time for a step that has its place already.
    if (led && !deeper && !timeSaid(led[1])) {
      const { words, time } = withoutTime(led[2]), step = time ? found(words) : null, at = step ? out.find((other) => !isWay(other.text) && !other.text.startsWith(ANY_TIME_LINE) && other.text.split(" -> ").some((part) => found(part)?.name === step.name)) : undefined;
      if (at) { at.text = at.text.split(" -> ").map((part) => found(part)?.name === step!.name ? `${part} (${led[1]}: ${time})` : part).join(" -> "); return [at.text]; }
    }
    if (led && !deeper && /^(?:bei|for|on|im falle?)\s/iu.test(led[1]) && found(led[2])) return as(only(`If ${led[1].replace(FOR, "")}:`, led[2]));
    if (led && !deeper && !timeSaid(led[1]) && !timeSaid(led[2])?.only) {
      // Whoever does a step does not end the process: "Exchange wanted: send exchange, done" is a condition, and so is the line like it before.
      if (ENDS.test(led[2]) && more && !numbersSaid(led[1])) {
        const last_ = out[out.length - 1], beside = last_ && last_.depth === line.depth && !IF.test(last_.text) ? /^([^:]{1,60}?)\s*:\s+(\S.*)$/u.exec(last_.text) : null;
        if (beside && !numbersSaid(beside[1])) last_.text = `If ${beside[1]}: ${beside[2]}`;
        return as(only(`If ${led[1]}:`, led[2]));
      }
      const done = severalIn(led[2]) ? doneIn(led[2], numbersSaid(led[1]) !== null) : null;
      return as(done ? done.length === 1 ? [`${led[1]}: ${done[0]}`] : [`${led[1]}:`, ...done.map((one) => `  ${one}`)] : [text]);
    }
    if (/[:?？]\s*$/u.test(text)) return as([text]);
    const asked = /^(.*?[?？])\s*(\S.*)$/u.exec(text);
    if (asked && !deeper) { const done = doneBack(asked[2]); return as(done.length === 1 ? [`${asked[1]} ${done[0]}`] : [asked[1], "  yes:", ...done.map((one) => `    ${one}`)]); }

    // "Background check runs in parallel to the interview".
    const beside = BESIDE.exec(text), other = beside && lastStep();
    if (beside && other && !deeper && stepIn(beside[2])?.name === other.name || beside && other && !deeper && spoken(beside[2], other.name)) { const last_ = out.pop()!, all = ["In any order:", `  ${last_.text}`, `  ${tidy(beside![1])}`]; say({ ...line, depth: last_.depth }, all); return all; }

    // A remark behind the step: "Validate - must be a different person than in step 4".
    const remark = /^(.*\S)\s+[–—-]\s+(\S.*)$/u.exec(text);
    if (remark && found(remark[1]) && !found(remark[2]) && !timeSaid(remark[2]) && !IF.test(remark[2]) && !numbersSaid(remark[2]) && !/^(?:optional|if|falls|only|nur|repeat|ggf|bei bedarf)/iu.test(remark[2])) { told.aside.push({ number: line.number, text: remark[2] }); return plain(line, remark[1], deeper, more, index); }

    const done = doneBack(text);
    // The process does not end in the middle of the list: what ends there is only for some.
    if (more && !deeper && done.length === 1 && /, end$/.test(done[0])) return as(["One of:", `  ${done[0]}`, "  go on"]);
    // "Photos may be requested".
    if (done.length === 1 && MAY.test(text) && !/ if | wenn | falls /iu.test(text)) { const step = found(text); if (step) return as([`${wordsFor(text.replace(MAY, " "), step)} (if needed)`]); }
    return as(deeper && done.length > 1 ? [text] : done);
  }
  /** The steps a line names. */
  function namesIn(text: string): string[] { const step = isStep(text) ? null : severalIn(text); return step ? step.steps.map(({ name }) => name) : text.split(/\s*(?:-+>|→)\s*/).flatMap((part) => found(part, 0.6)?.name ?? []); }
  /** The steps read so far, the last one first. */
  function stepsBefore(): string[] { return [...out].reverse().filter(({ text }) => !text.startsWith(ANY_TIME_LINE)).flatMap(({ text }) => text.split(" -> ").reverse().flatMap((part) => found(part.replace(/^[^:?]{1,60}[:?]\s+/u, ""))?.name ?? [])); }
  /** "Second approval by another person": than whoever did the approval before it, or else the step before it. */
  function earlierThan(name: string, before: readonly string[]): string[] { const others = before.filter((other) => other !== name), alike = others.find((other) => sameStep(other.replace(/\d+/g, ""), name.replace(/\d+|(?<!\p{L})(?:first|second|third|erste|zweite|dritte)\p{L}?(?!\p{L})/giu, "")) >= 0.5); return alike ? [alike] : others.slice(0, 1); }
  /** Whether a line stands below a condition or a question. */
  function inWay(index: number): boolean { for (let at = index - 1, { depth } = own[index]; at >= 0; at--) if (own[at].depth < depth) { if (isWay(own[at].text) || /:\s*$|^[^:]{1,40}:\s/.test(own[at].text)) return true; ({ depth } = own[at]); } return false; }
  /** The step that stands before the one that is read. */
  function lastStep(): Found | null { const last = out[out.length - 1]; return last && !isWay(last.text) ? found(last.text.replace(/\s*(?:\([^()]*\)|\[[^[\]]*\])\s*$/g, "")) : null; }
  function spoken(words: string, name: string) { const own = words.split(/[^\p{L}]+/u).filter((word) => word.length > 3).map(wordStem), all = name.split(/[^\p{L}]+/u).map(wordStem); return own.length > 0 && own.every((word) => all.includes(word)); }
  /** "Request more documents, wait for upload, check again": the last of them leads back. */
  function doneBack(text: string): string[] {
    const cut = /^(.*\S)\s*(?:,|;|\s(?:and|und)(?: then| dann)?)\s+(\S[^,;]*)$/iu.exec(text), again = cut && AGAIN.exec(cut[2]);
    if (cut && again) { const words = tidy(again[1] ?? again[2]), stems = words.split(/[^\p{L}]+/u).filter((word) => word.length > 2).map(wordStem), to = [...out].reverse().map((line) => ({ line, first: tidy(line.text.split(/\s*[([]|\s*->\s*/)[0]) })).find(({ line, first }) => !isWay(line.text) && stems.length > 0 && stems.every((stem) => first.split(/[^\p{L}]+/u).map(wordStem).includes(stem))); if (to) { const done = doneIn(cut[1], false); if (done.length === 1) return [`${done[0]}, back to ${to.first}`]; } }
    return doneIn(text, false);
  }
}
/** "The ticket closes automatically after 5 days": the words and the time. */
function withoutTime(text: string): { words: string; time: string } {
  const cut = /^(.*?\p{L}.*?)[\s,]+((?:(?:no|not) later than|at the latest|at most|spätestens|innerhalb(?: von)?|within|after|binnen|nach|max\.?)\s+\d.*)$/iu.exec(text);
  return cut && timeSaid(cut[2]) ? { words: cut[1], time: cut[2] } : { words: text, time: "" };
}
const isOptional = (part: string) => /\((?:if needed|optional)\)/iu.test(part);
const isWay = (text: string) => /[:?？]\s*$/u.test(text) || IF.test(text) || /^(?:go on|otherwise|yes|no|ja|nein)(?!\p{L})/iu.test(text);
/** "Not handed in within 30 days" without its "not"; null where it has none. */
function withoutNot(text: string): string | null { const own = text.replace(/(?<!\p{L})(?:not|nicht|no|kein[en]?|never)(?!\p{L})\s*/iu, ""); return own === text ? null : own; }
/** Of what is only said and not checked, why. */
export const asideWords = ({ number, text, lost, untimed }: Aside): string => `Line ${number}: “${text}” ${lost !== undefined ? `is a rule, but no step of the log was found for “${lost}”, so it is not checked` : untimed ? "names no length of time, so it is not checked" : `is a remark and is not checked${OTHER_PERSON.test(text) ? "; “Two steps by different people” on the Rules page does that" : ""}`}.`;
