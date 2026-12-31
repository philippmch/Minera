// Round RS: for whom a step is.
//
// "All changes are approved by the CAB, except standard changes", "Laptop ordered (not for interns)", "Above 50,000 the board approves,
// unless it is a framework order": hardly a procedure says of a step only what is done. Such a sentence was one box with all its words
// in it, and whoever is excepted was held to the step like all others. Here it is read for whom a step is, and by which column and
// values of the log these cases are told: "standard changes" are those with Change type "Standard", "unless the customer has discarded
// it" those with Device discarded "No".
import { numbersSaid } from "./choice-words";
import { saysOutcome } from "./case-columns";
import type { FlatCases } from "./flat-cases";
import { wordStem } from "./model-steps";
import { stepSpelling } from "./step-names";

/** A column of the log, as far as a text can name what is in it. */
export interface NamedColumn { id: string; label: string; values: readonly string[]; }
/** The values of a column some words name. */
export interface SaidValues { id: string; label: string; values: readonly string[]; /** How much of what is said the column accounts for: its values named, and its label. */ sure: number; /** Nothing is said but the values: "Finance" may as well be who does it. */ bare?: true; }

/** What a log's cases are told by before anything came of them. */
export const namedColumns = ({ columns }: Pick<FlatCases, "columns">): NamedColumn[] => [...columns ?? []].flatMap(([id, { label, values, late }]) => late || values.length < 2 || saysOutcome(label) ? [] : [{ id, label, values }]);

const wordsOf = (text: string) => text.replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2").split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((word) => stepSpelling(word)).filter(Boolean);
/** Words that say nothing of which cases are meant. */
const EMPTY = new Set("a an the of for to in is are be been was were it its they them he she this that these those any all every each some there only just and or if when where from with by at on has have had do does did which who also other others somebody someone something anybody anyone der die das den dem des ein eine einen einer einem und oder ist sind war wird werden hat haben es sie er fuer bei von mit im in am zu zur zum alle jede jeder jedes jeden nur auch wenn falls etwas jemand".split(" "));
/** What the cases are: said beside a value it says nothing more. */
const CASE = new Set("case cases order orders customer customers client clients patient patients person people staff employee employees colleague colleagues worker workers request requests application applications applicant applicants invoice invoices claim claims ticket tickets item items goods product products part parts material materials supplier suppliers vendor vendors change changes contract contracts purchase purchases payment payments type types kind kinds group groups job jobs project projects fall faelle auftrag auftraege bestellung bestellungen kunde kunden patienten person personen mitarbeiter mitarbeitende antrag antraege rechnung rechnungen schaden schaeden ticket artikel ware waren lieferant lieferanten vertrag vertraege art typ gruppe".split(" "));
const NOT = new Set("not no non never nicht kein keine keinen keiner nie ohne without".split(" "));
const YES = new Set(["yes", "y", "true", "ja", "j", "wahr", "1", "x", "oui", "si"]), NO = new Set(["no", "n", "false", "nein", "falsch", "0", "none", "nothing", "keine", "kein", "keiner", "ohne", "non", "na", "-", ""]);
const plainValue = (value: string) => stepSpelling(value.trim());

/** "interns" is "Intern", "contractors" "Contractor", "Rechnungen" "Rechnung". */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (short.length < 3) return false;
  if (long.startsWith(short) && /^(?:s|es|e|n|en|er|ern|r)$/.test(long.slice(short.length))) return true;
  return short.endsWith("y") && long === `${short.slice(0, -1)}ies`;
}
/** The same of a column's name, where a verb may stand for the noun: "harmed" for "Harm". */
const alike = (a: string, b: string) => sameWord(a, b) || a.length > 3 && b.length > 3 && wordStem(a) === wordStem(b) && wordStem(a).length > 2;

/** Which words of a text a value has, by their places; null where not all of its own are there, one behind the other. */
function valueIn(words: readonly string[], value: readonly string[]): number | null {
  if (!value.length) return null;
  for (let at = 0; at + value.length <= words.length; at++) if (value.every((own, place) => sameWord(words[at + place], own))) return at;
  return null;
}

/**
 * The columns by which the cases some words name are told, the surest first. `known`: words of the log itself, its steps' names, that
 * say nothing more where they stand beside a value: "standard changes" in a log that has a step "Change raised".
 */
export function saidValues(text: string, columns: readonly NamedColumn[], known: ReadonlySet<string> = new Set()): SaidValues[] {
  // ", which are pre-approved": what is said of them besides.
  const own = text.replace(/[,(]\s*(?:which|that|who|whose|since|because|as|die|der|das|da|weil|denn)\s.*$/iu, "").replace(/\s+(?:type|types|kind|typ)$/iu, " type"), found: SaidValues[] = [];
  const parts = own.split(/\s*[,;/]\s*|\s+(?:and|or|nor|und|oder|noch)\s+/iu).filter((part) => wordsOf(part).length);
  for (const column of columns) {
    const label = wordsOf(column.label), all = column.values.map((value) => wordsOf(value));
    /** What one part names; null where there are words nothing accounts for. */
    const valuesOf = (part: string): { values: number[]; sure: number; bare?: boolean } | null => {
      const words = wordsOf(part), not = words.some((word) => NOT.has(word));
      let best: { place: number; at: number; long: number } | null = null;
      all.forEach((value, place) => { const at = valueIn(words, value); if (at === null) return; const number = value.length === 1 && value[0].length < 3; if (number && !words.some((word, other) => other !== at && label.some((one) => alike(one, word)))) return; if (!best || value.length > best.long) best = { place, at, long: value.length }; });
      const hit = best as { place: number; at: number; long: number } | null;
      const left = words.filter((word, at) => !(hit && at >= hit.at && at < hit.at + hit.long) && !EMPTY.has(word) && !NOT.has(word)), named = left.filter((word) => label.some((one) => alike(one, word)));
      if (hit) {
        if (left.some((word) => !named.includes(word) && !CASE.has(word) && ![...known].some((one) => sameWord(one, word)))) return null;
        const negated = not && !all[hit.place].some((word) => NOT.has(word));
        return { values: negated ? all.flatMap((_, place) => place === hit.place ? [] : [place]) : [hit.place], sure: 2 * hit.long + named.length, bare: !left.length };
      }
      // "The customer has discarded it" of a column "Device discarded" with yes and no; "somebody was harmed" of "Harm" with "None", "Injury" and "Death".
      const no = column.values.flatMap((value, place) => NO.has(plainValue(value)) ? [place] : []), asks = label.filter((word) => !EMPTY.has(word) && !CASE.has(word));
      if (no.length !== 1 || column.values.length < 2 || !named.length || !asks.length) return null;
      const yes = column.values.flatMap((_, place) => place === no[0] ? [] : [place]), whether = yes.length === 1 && YES.has(plainValue(column.values[yes[0]]));
      const says = asks.filter((word) => left.some((one) => alike(word, one))).length;
      if (says * 2 < asks.length || !whether && yes.length > 12) return null;
      return { values: not ? no : yes, sure: says / asks.length };
    };
    const whole = valuesOf(own), each = whole || parts.length < 2 ? [] : parts.map(valuesOf);
    if (whole) found.push({ id: column.id, label: column.label, values: whole.values.map((at) => column.values[at]), sure: whole.sure, ...(whole.bare ? { bare: true as const } : {}) });
    else if (each.length && each.every((one) => one !== null)) found.push({ id: column.id, label: column.label, values: [...new Set(each.flatMap((one) => one!.values))].map((at) => column.values[at]), sure: Math.min(...each.map((one) => one!.sure)), ...(each.every((one) => one!.bare) ? { bare: true as const } : {}) });
  }
  return found.sort((a, b) => b.sure - a.sure);
}
/** The words of a log's steps, for `saidValues`. */
const wordsBefore = new WeakMap<readonly string[], ReadonlySet<string>>();
export function stepWords(names: readonly string[]): ReadonlySet<string> { let own = wordsBefore.get(names); if (!own) wordsBefore.set(names, own = new Set(names.flatMap(wordsOf))); return own; }

const EXCEPT = String.raw`(?:with the exception of|with exception of|except(?:ing)?(?: for| in case of| in the case of| when| if)?|excluding|excl\.|other than|apart from|unless|but not(?: for| in| if| when)?|not (?:needed |required |necessary |applicable )?(?:for|if|when|in case of)|mit ausnahme von|ausgenommen(?: bei| für)?|außer(?: bei| für| wenn| falls)?|ausser(?: bei| für| wenn| falls)?|es sei denn,?|aber nicht(?: bei| für)?|(?:gilt )?nicht (?:nötig |erforderlich )?(?:bei|für|wenn|falls))`;
const ONLY = String.raw`(?:(?:applies )?only (?:for|if|when|in case of|with|to)|(?:gilt )?nur (?:bei|für|wenn|falls|mit)|sofern)`;
/** "The customer has discarded it", "somebody was harmed": a sentence, and no kind of case. */
const SAYS = /(?<!\p{L})(?:has|have|had|is|are|was|were|does|do|did|hat|haben|ist|sind|war|wurde|wurden|wird|liegt)(?!\p{L})/iu;
const bare = (text: string) => text.replace(/\s+/g, " ").trim().replace(/^[\s,;:–—-]+|[\s,;:.–—-]+$/gu, "").replace(/^(?:for |bei |für )/iu, "");
/** "They are pre-approved": what is said of those excepted, and names none of them. */
const withoutMore = (text: string) => bare(text.replace(/(?<=\S\s+\S.*)\s+(?:exists?|applies|apply|is in place|vorliegt|vorliegen|besteht|bestehen)\.?$/iu, "").replace(/,\s*(?:which|that|who|whose|since|because|as (?:they|it)|die|der|das|da|weil|denn)\s.*$/iu, "")).replace(/^(?:(?:it|this|that) is |they are |es (?:ist|handelt sich um) |dies ist )/iu, "").replace(/^(?:a|an|the|any|all|der|die|das|den|dem|eine?[nrms]?)\s+(?=\S)/iu, (article: string, _: number, whole: string) => SAYS.test(whole) ? article : "");

/** For whom something is, in the form it is written down in: "not standard changes", "interns"; `loose`: also "employees only", which may as well say who does it. */
export function whomSaid(text: string, loose = false): string | null {
  // "Only above 50,000".
  const number = /^(?:only|nur)\s+((?:above|over|below|under|from|up to|more than|less than|über|unter|ab|bis|mehr als|weniger als)\s.*\d.*)$/iu.exec(bare(text));
  if (number) return number[1];
  const own = bare(text), except = new RegExp(`^${EXCEPT}\\s+(\\S.*)$`, "iu").exec(own), only = new RegExp(`^${ONLY}\\s+(\\S.*)$`, "iu").exec(own) ?? (loose ? /^(?:only|nur)\s+(\S.*)$/iu.exec(own) ?? /^(\S.*?)\s+(?:only|nur)$/iu.exec(own) : null);
  if (except) return `not ${withoutMore(except[1])}`;
  return only ? withoutMore(only[1]) : null;
}
/** Two conditions a step has at once. */
export const bothSaid = (a: string, b: string): string => /^(?:not|nicht)\s/iu.test(a) && !/^(?:not|nicht)\s/iu.test(b) ? bothSaid(b, a) : `${a.replace(/[?:\s]+$/u, "")} and ${/^(?:not|nicht)\s/iu.test(b) ? "" : "only "}${b}`;
/** A line of steps for some cases only. */
export function lineFor(line: string, whom: string): string {
  const led = /^((?:if|when|wenn|falls)\s[^:]*|[^:([]{1,60}(?=:\s))\s*:\s*(.*)$/iu.exec(line);
  if (led && (/^(?:if|when|wenn|falls)\s/iu.test(line) || numbersSaid(led[1]))) return `${bothSaid(led[1], whom)}: ${led[2]}`.trim();
  if (/\s->\s|:\s|, (?:end|back to .+)$/iu.test(line)) return `If ${whom}: ${line}`;
  const not = /^(?:not|nicht)\s+(.*)$/iu.exec(whom);
  const so = SAYS.test(whom);
  return `${line.replace(/\.$/, "")} (${not ? `${so ? "unless" : "not for"} ${not[1]}` : `${so ? "if" : "only for"} ${whom}`})`;
}

export interface Whom { /** The sentence without it. */ rest: string; whom: string; }
/** For whom a sentence says its step is, and the sentence without that; null where it says it of all. `isStep`: whether some words name a step: "not paid unless approved" is a rule. */
export function whomIn(sentence: string, isStep: (words: string) => boolean, isKind: (words: string) => boolean = () => false): Whom | null {
  const two = new RegExp(`^(.*\\S)\\s*\\(([^()]*\\S),\\s*((?:${EXCEPT}|${ONLY}|only|nur)\\s[^()]*)\\)$`, "iu").exec(sentence.trim().replace(/\.$/, "")), text = two && whomSaid(two[2], true) !== null ? `${two[1]} (${two[2]}) (${two[3]})` : sentence.trim().replace(/\.$/, "").replace(/(?<=(?<!\p{L})(?:all|everyone|everybody) )but (?!not\s)/iu, "except ");
  // "Except for interns, everybody gets a laptop", "For all but standard changes: …".
  const first = new RegExp(`^${EXCEPT}\\s+([^,:]+)\\s*[,:]\\s*(\\S.*)$`, "iu").exec(text);
  if (first && !/^(?:unless|not)\s/iu.test(text)) return { rest: first[2], whom: `not ${withoutMore(first[1])}` };
  const bracket = /^(.*\S)\s*\(([^()]+)\)$/u.exec(text), loosely = bracket && whomSaid(bracket[2], true), held = bracket && (whomSaid(bracket[2]) ?? (loosely && isKind(loosely) ? loosely : null));
  if (held) return { rest: bracket![1], whom: held };
  // "For high-risk changes, the plan is tested".
  const lead = /^(?:only |nur )?(?:for|in|with|in case of|bei|für|in den fällen von)\s+([^,:]+)\s*,\s*(\S.*)$/iu.exec(text);
  if (lead && isKind(withoutMore(lead[1]))) return { rest: lead[2], whom: withoutMore(lead[1]) };
  // "For high-risk changes a back-out plan is tested": as far as the words name cases.
  const led = lead ? null : /^(?:only |nur )?(?:for|in case of|bei|für)\s+(\S.*)$/iu.exec(text);
  if (led) {
    const words = led[1].split(" ");
    for (let long = 1; long < Math.min(words.length, 8); long++) if (isKind(withoutMore(words.slice(0, long).join(" ")))) {
      while (long < words.length - 1 && wordsOf(words[long]).every((word) => CASE.has(word) || /^(?:and|or|und|oder)$/.test(word))) long++;
      return { rest: words.slice(long).join(" "), whom: withoutMore(words.slice(0, long).join(" ")) };
    }
  }
  // "… is tested for high-risk and medium-risk changes", "Laptop ordered, employees only".
  const behind = /^(.*\S)\s+(?:for|in case of|bei|für)\s+(\S.*)$/iu.exec(text) ?? /^(.*\S)\s*[,;–—-]\s*([^,;]+?)\s+(?:only|nur)$/iu.exec(text);
  if (behind && !/(?<!\p{L})(?:only|not|except|but|no|nur|nicht|außer|ausser|needed|required|necessary)$/iu.test(behind[1]) && !/[([][^)\]]*$/.test(behind[1]) && !isStep(withoutMore(behind[2])) && isKind(withoutMore(behind[2]))) return { rest: behind[1].replace(/\s*[,;–—-]+$/u, ""), whom: withoutMore(behind[2]) };
  const tail = new RegExp(`^(.*?\\S)\\s*[,;–—-]?\\s+(${EXCEPT}|${ONLY})\\s+(\\S.*)$`, "iu").exec(text) ?? new RegExp(`^(.*?\\S)\\s*[,;–—-]\\s*(only|nur)\\s+(\\S.*)$`, "iu").exec(text);
  if (!tail || /[([][^)\]]*$/.test(tail[1])) return null;
  const whom = withoutMore(tail[3]), said = `${tail[2]} ${tail[3]}`;
  if (!whom || isStep(whom) || /^\d+\s*(?:day|hour|week|month|tag|stunde|woche|monat)/iu.test(whom)) return null;
  // "Is not paid unless …" is a rule about two steps, and "not if" and the like behind a verb belongs to it.
  if (/^(?:unless|es sei denn|only|nur)/iu.test(tail[2]) && /(?<!\p{L})(?:no|not|never|cannot|can['’]t|kein\p{L}*|nicht|nie)(?!\p{L})/iu.test(tail[1])) return null;
  if (/(?:if|when|wenn|falls|sofern)$/iu.test(tail[2]) && !isKind(whom)) return null;
  const own = whomSaid(said, isKind(whom));
  return own === null ? null : { rest: tail[1].replace(/\s*[,;–—-]+$/u, "").replace(/\s+(?:is|are|ist|sind)$/iu, ""), whom: own };
}

/** "If the amount is above 10,000, but not for framework orders, approve it": who is excepted belongs to the condition; it was cut at the first comma. */
export function conditionWithout(sentence: string, isKind: (words: string) => boolean): string | null {
  const found = new RegExp(`^((?:if|when|wenn|falls)\\s+\\S.*?)\\s*,?\\s+(?:and |und )?(?:${EXCEPT}|not|nicht)\\s+([^,:]+)\\s*[,:]\\s*(?:then |dann )?(\\S.*)$`, "iu").exec(sentence.trim()), whom = found && withoutMore(found[2]);
  return found && whom && isKind(whom) ? `${bothSaid(found[1].replace(/,$/, ""), `not ${whom}`)}: ${found[3]}` : null;
}

/** "This does not apply to framework orders", "Interns are exempt": said of the step before. */
export function whomOfBefore(sentence: string): string | null {
  const text = sentence.trim().replace(/\.$/, "");
  const not = /^(?:this|it|that|the (?:rule|step|above)|dies|das|dies(?:e|er) (?:schritt|regel))?\s*(?:does not|doesn['’]t|do not|gilt nicht)\s*(?:apply|hold|count)?\s*(?:to|for|für|bei)\s+(\S.*)$/iu.exec(text)?.[1]
    ?? /^(\S.*?)\s+(?:is|are|sind|ist)\s+(?:exempt(?:ed)?|excluded|excepted|(?:hiervon |davon )?ausgenommen)(?:\s+from (?:this|it|that))?$/iu.exec(text)?.[1]
    ?? new RegExp(`^(?:exceptions?|ausnahmen?)\\s*:\\s*(\\S.*)$`, "iu").exec(text)?.[1]
    ?? (/^unless\s/iu.test(text) ? undefined : new RegExp(`^${EXCEPT}\\s+([^,:]+)$`, "iu").exec(text)?.[1]);
  if (not) return `not ${withoutMore(not)}`;
  const only = /^(?:this|it|that|the (?:rule|step)|dies|das)\s+(?:only applies|applies only|is only|gilt nur|is needed only|is only needed)\s+(?:to|for|für|bei)\s+(\S.*)$/iu.exec(text)?.[1] ?? /^(?:only for|nur (?:für|bei))\s+([^,:]+)$/iu.exec(text)?.[1];
  return only ? withoutMore(only) : null;
}

/** "Standard changes need no CAB approval", "No goods receipt is needed for services", "Interns don't get a laptop": the step, and who goes without it. */
export function goesWithout(sentence: string): { step: string; whom: string } | null {
  // "Emergency changes must not be approved before the test" is a rule.
  if (/(?<!\p{L})(?:before|until|unless|without|after|vor|bevor|bis|ohne|nach|erst)(?!\p{L})/iu.test(sentence)) return null;
  const text = sentence.trim().replace(/\.$/, ""), is = (form: string) => new RegExp(form, "iu").exec(text);
  let found = is(String.raw`^(?:for |bei |für )?(.+?),?\s+(?:needs?|requires?|has|have|gets?|receives?|goes? through|go through|braucht|brauchen|benötigt|benötigen|erfordert|erfordern|bekommen|bekommt|erhalten|erhält)\s+(?:no|kein(?:e|en|er)?)\s+(.+)$`)
    ?? is(String.raw`^(.+?)\s+(?:do not|does not|don['’]t|doesn['’]t|need not|needn['’]t|must not|are not|is not)\s+(?!(?:required|needed|necessary)\s)(?:need|require|have|get|receive|go(?: through| to)?|be|undergo|pass)?\s*(?:to be |to |a |an |any |the )*(\S.*)$`)
    ?? is(String.raw`^(?:for |bei |für )(.+?),?\s+(?:no|kein(?:e|en|er)?)\s+(.+?)\s+(?:is|are|ist|sind)?\s*(?:needed|required|necessary|nötig|erforderlich|notwendig)$`)
    ?? is(String.raw`^(?:bei|für) (.+?) (?:ist|sind|entfällt|entfallen)\s+(?:kein(?:e|en|er)?\s+|die |der |das )?(.+?)(?:\s+(?:nötig|erforderlich|notwendig))?$`);
  found ??= is(String.raw`^(.+?)\s+(?:skips?|bypass(?:es)?|(?:do|does|go|goes) without|überspringen|überspringt)\s+(?:the |a |an |die |den |das )?(.+)$`)
    ?? is(String.raw`^((?:below|under|up to|above|over|unter|bis|über|ab)\s.*?\d.*?),?\s+(?:no|kein(?:e|en|er)?|(?:ist|sind) kein(?:e|en|er)?)\s+(\S.*?)(?:\s+(?:is|are|ist|sind))?(?:\s+(?:needed|required|necessary|nötig|erforderlich|notwendig))?$`);
  if (found) return { whom: withoutMore(found[1]), step: found[2].replace(/\s+(?:nötig|erforderlich|notwendig)$/iu, "") };
  found = is(String.raw`^(?:no|kein(?:e|en|er)?)\s+(.+?)\s+(?:(?:is|are|ist|sind)\s+)?(?:needed|required|necessary|nötig|erforderlich)\s+(?:for|in case of|bei|für)\s+(.+)$`) ?? is(String.raw`^(.+?)\s+(?:is|are|ist|sind)\s+(?:not|nicht)\s+(?:needed|required|necessary|nötig|erforderlich)\s+(?:for|in case of|bei|für)\s+(.+)$`) ?? is(String.raw`^(.+?)\s+(?:may|can|kann)\s+be (?:skipped|left out|omitted)\s+(?:for|in case of|with)\s+(.+)$`) ?? is(String.raw`^(.+?)\s+(?:entfällt|entfallen)\s+(?:bei|für)\s+(.+)$`);
  return found ? { step: found[1], whom: withoutMore(found[2]) } : null;
}
/** "High-risk changes need a tested back-out plan": who needs what. */
export function needsStep(sentence: string): { step: string; whom: string } | null {
  const found = /^(?:only |nur )?(?:for |bei |für )?(.+?),?\s+(?:also |additionally |always |zusätzlich )?(?:needs?|requires?|must have|have to have|must go through|must undergo|gets?|go(?:es)? (?:to|through)|gehen (?:an|in|zu[mr]?|durch)|braucht|brauchen|benötigt|benötigen|erfordert|erfordern|bekommen|bekommt|erhalten|erhält)\s+(?:also |auch |zusätzlich )?(?:a |an |the |eine?n? |die |den |das )?(\S.*)$/iu.exec(sentence.trim().replace(/\.$/, ""));
  return found ? { whom: withoutMore(found[1]), step: found[2] } : null;
}
/** "Normal and emergency changes are approved by the CAB": what is done with whom. */
export function doneWith(sentence: string): { step: string; whom: string } | null {
  const found = /^(?!(?:for|in|with|bei|für)\s)(.+?)\s+(?:is|are|must be|have to be|has to be|should be|will be|wird|werden|müssen|muss)\s+(?!not\s|nicht\s|only\s|nur\s)(\S.*)$/iu.exec(sentence.trim().replace(/\.$/, ""));
  return found ? { whom: withoutMore(found[1]), step: found[2] } : null;
}
/** Whether some words name no kind of case but all of them: "a change", "the order". */
export const saysAll = (text: string, known: ReadonlySet<string>): boolean => wordsOf(text).every((word) => EMPTY.has(word) || CASE.has(word) || [...known].some((one) => sameWord(one, word)));
/** "Emergency changes may be implemented before the CAB approves them": what is allowed, and to whom. */
export function allowedEarlier(sentence: string): { first: string; then: string; whom: string | null } | null {
  const text = sentence.trim().replace(/\.$/, "");
  if (/(?<!\p{L})(?:only|not|never|nur|nicht|nie|erst)(?!\p{L})/iu.test(text)) return null;
  const found = /^(?:(?:for|in case of|bei|für)\s+)?(.+?),?\s+(?:may|can|might|(?:is|are) allowed to|dürfen|darf|können|kann)\s+(?:already |auch |schon |bereits )?(.+?)\s+(?:before|prior to|vor|bevor|ahead of)\s+(\S.*)$/iu.exec(text);
  return found ? { whom: withoutMore(found[1]), first: found[2].replace(/^be /iu, ""), then: found[3] } : null;
}

/** A condition in its parts, all of which have to be so. */
export interface SaidPart { text: string; not: boolean; }
/** "Above 50,000 EUR, not framework orders?": numbers, and what is asked besides. */
export function conditionParts(text: string): SaidPart[] {
  const own = text.trim().replace(/[\s?？:]+$/u, "").replace(/^(?:only|nur)\s+/iu, "").replace(new RegExp(`(?:^|[,;]?\\s+)${EXCEPT}\\s+`, "giu"), (_, at: number) => at === 0 ? "not " : ", not ").replace(/,?\s+(?:and|und)\s+(?=(?:not|nicht)\s)/giu, ", ").replace(/,?\s+(?:and|und) (?:only|nur)\s+/giu, ", ");
  return own.split(/[,;]\s+/u).filter(Boolean).flatMap((part): SaidPart[] => { const not = /^(?:(?:and|und)\s+)?(?:not|nicht|no|kein(?:e|en)?)\s+(\S.*)$/iu.exec(part), words = withoutMore(not ? not[1] : part); return words ? [{ text: words, not: !!not }] : []; });
}
/** What a text says beside its number: "Single orders above 10,000 EUR" is about single orders too. */
export const besideNumber = (text: string): string => text.replace(/(?:€|\$|£)?\s*\d[\d.,'’\s]*(?:\p{Sc}|%|k€?|(?:eur(?:os?)?|usd|gbp|chf|dollars?|pounds?|mio|mn|million|thousand|tausend)(?!\p{L}))*\.?/giu, " ").replace(/(?<!\p{L})(?:not |nicht )?(?:over|above|more than|under|below|less than|from|up to|at least|at most|exceed(?:s|ing)?|worth|amount(?:s|ing)?(?: to| of)?|value|(?:greater|larger|higher|lower|smaller) than|über|unter|ab|bis(?: zu)?|mehr als|weniger als|mindestens|höchstens|and|und|or|oder|more|less|mehr|weniger|betrag|wert|summe)(?!\p{L})/giu, " ").replace(/[<>≤≥=]/g, " ").replace(/\s+/g, " ").trim();
/** Whether anything but its number is said in a text that names one. */
export const saysMore = (text: string): boolean => numbersSaid(text) !== null && wordsOf(besideNumber(text)).some((word) => !EMPTY.has(word) && !CASE.has(word));
