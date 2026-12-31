// Round RP: the rules that stand in a procedure beside its steps.
//
// "Whoever registered an invoice may not approve it", "No payment without confirmed cover", "A report must not be sent before
// validation": half of what a procedure says is no step. Each such sentence was a box with a sentence in it, which no case ever did,
// or a remark "that is not checked". They are the rules of the page Rules (case-rules.ts), said in words: here they are read, by the
// names of the log's steps, and held against its cases with everything else a model says. A remark in a drawing says them as well.
import { amountIn } from "./choice-words";
import { ruleWords, type CaseRule, type RuleKind } from "./case-rules";
import { sameStep, spokenOf } from "./model-steps";
import { timeSaid } from "./time-said";

export const RULE_LINE = "Rule:";
/** Round RS: what a procedure gives leave to (allowed-order.ts) is no rule. */
export const ALLOWED_LINE = "Allowed:";
export const isAllowedLine = (text: string): boolean => text.startsWith(ALLOWED_LINE);
/** A rule with its steps as the log has them; `only`: for these cases alone, as it is written ("Old Town"). */
export interface SaidRule { rule: CaseRule; only?: string; /** Of `before`: said of the first step, "Price differences must be settled before payment": where most cases never have it, it is not asked of these. */ loose?: true; }

/** Where a step of a rule is said: by names of the log it may be, the likeliest of them first, or by its place. */
export type RulePlace = { names: readonly string[] } | { /** "in step 4" */ line: number } | "last" | "earlier";
export interface AskedRule { kind: Exclude<RuleKind, "unlike" | "model">; /** Several where any of them is meant: "whoever measured the metals or counted the germs". */ a: readonly RulePlace[]; b: readonly RulePlace[]; only?: string; loose?: true; }
/** What a sentence asks for, and what of it is left to be read as a step: "Technical review by a different clerk than …" is one, "Nobody approves …" is none. */
export interface AskedRules { rules: AskedRule[]; step: string | null; /** A rule all the same, but no step of the log was found for these words of it. */ lost?: string; }

const NOT_TO = String.raw`(?:must not|mustn['’]t|may not|must never|may never|shall not|shall never|should not|should never|can ?not|can['’]t|(?:is|are) not (?:allowed|permitted) to|(?:is|are) never (?:allowed|permitted) to)`;
const ONE = String.raw`(?:person|people|persons|employee|employees|user|users|colleague|colleagues|clerk|clerks|(?!than|as|from|step)\p{L}+(?: (?!than|as|who|that|from)\p{L}+)?)`;
const OTHER = String.raw`(?:a |an |some |by )*(?:different|other|another|second)`;
const NOT_SAME = String.raw`(?:(?:must |may |should |can )?(?:not|never) (?:be )?(?:(?:done|made|held|carried out|performed|handled|given|checked) )?by the same ${ONE})`;
const START = /^(?:rule|regel|note|nb|important|control|wichtig|hinweis|achtung|segregation of duties|separation of duties|four[- ]eyes(?: principle)?|funktionstrennung|vier[- ]augen[- ]prinzip)\s*(?::|\s[–—-])\s*(?=\S)/iu;
const FOUR_EYES = /\s*[,;:–—-]?\s*\(?(?:(?:by |under |with )?(?:the )?(?:four|4|two)[- ]eyes?(?: principle| check| control)?|(?:im |nach dem )?(?:vier|4)[- ]augen(?:[- ]prinzip)?)(?: applies| gilt)?\)?\s*$/iu;

const tidy = (text: string) => text.replace(/["“”„«»]/g, "").replace(/\s+/g, " ").trim().replace(/^[\s,;:–—-]+|[\s,;:–—-]+$|(?<=[^.\s]{2})\.$/gu, "");
/** "Must be posted", "has to be done first", "darf … erfolgen": how strongly it is said is no part of the step. */
const MODAL = /(?<!\p{L})(?:must|has to|have to|needs? to|should|shall|may|can|will|always|first|only|also|muss|müssen|soll|sollen|darf|dürfen|immer|zuerst|erst|nur|auch)(?!\p{L})/giu, DONE = /(?<!\p{L})(?:be |been )?(?:done|carried out|performed|finished|completed|complete|made|there|erfolgen|erfolgt sein|gemacht(?: werden)?|erledigt(?: sein)?|abgeschlossen(?: sein)?|vorliegen|vorhanden sein|stattfinden|durchgeführt(?: werden)?)$/iu;
const bare = (text: string) => { const own = tidy(text), short = tidy(own.replace(MODAL, " ")).replace(DONE, "").replace(/\s(?:be|werden|sein)$/iu, "").trim(); return short || own; };

const FOUND = 0.7, TIED = 0.04;
const likely = new WeakMap<readonly string[], Map<string, { like: number; names: string[] }>>();
/** The steps of the log some words may be about: more than one where they are equally likely, "payment" beside "Payment run" and "Payment blocked". */
function stepsLike(words: string, names: readonly string[]): { like: number; names: string[] } {
  let kept = likely.get(names);
  if (!kept || kept.size > 20_000) likely.set(names, kept = new Map());
  let own = kept.get(words);
  if (!own) {
    const all = /\p{L}{2}/u.test(words) ? names.map((name) => ({ name, like: Math.max(sameStep(words, name), spokenOf(words, name)) })) : [], like = Math.max(0, ...all.map((one) => one.like));
    kept.set(words, own = { like, names: like >= FOUND ? all.filter((one) => one.like >= like - TIED).sort((a, b) => b.like - a.like).map(({ name }) => name) : [] });
  }
  return own;
}

const PRONOUN = /(?<!\p{L})(?:it|them|this|that|these|those|the same|sie|ihn|es|diese[nrs]?|die|den|das)(?!\p{L})/iu;
/** What a clause is about: "registered an invoice" and "the invoice is paid" are about the invoice, "die Rechnung erfasst hat" about "die Rechnung". */
function aboutOf(clause: string): string {
  const own = tidy(clause.replace(/\s+(?:hat|haben)$/iu, "")), words = own.split(" ");
  const passive = /^(.+?)\s+(?:(?:must|may|should|can|shall|has to|have to|needs? to|cannot|can['’]t)(?: not| never)? be|is|are|was|were|gets?|wird|werden|wurden?|ist|sind|muss|müssen)(?=\s|$)/iu.exec(own)?.[1], active = passive ? null : /^(?:.+?\s)?(?:must|may|should|can|shall|has to|have to|needs? to)\s+\p{L}+\s+(.+)$/iu.exec(own)?.[1];
  const about = passive ?? active ?? (words.length < 2 ? "" : /^(?:the|a|an|der|die|das|den|ein|eine|einen)$/iu.test(words[0]) ? words.slice(0, -1).join(" ") : words.slice(1).join(" "));
  return new RegExp(`^${PRONOUN.source}$`, "iu").test(about) ? "" : about;
}
/** The step a clause names, where need be with what the clause beside it is about: "approve it". */
function placeOf(clause: string, names: readonly string[], about = ""): RulePlace | null {
  const own = bare(clause), step = /^(?:in |at |bei |in der |im )?(?:step|schritt|point|punkt|no\.?|nr\.?)\s*(\d{1,3})$/iu.exec(tidy(clause));
  if (step) return { line: Number(step[1]) };
  const ways = [own, ...about ? [PRONOUN.test(own) ? own.replace(PRONOUN, about) : own.replace(/^(?:the|der|die|das) | (?:one|time)$/giu, "").includes(" ") ? own : `${own} ${about}`.replace(/ one /iu, " ")] : []].map((words) => stepsLike(words, names)), best = ways.reduce((a, b) => b.like > a.like + 0.05 ? b : a);
  if (best.names.length) return { names: best.names };
  // "An invoice is paid" where the log only has "Payment run": what is done says more than to what.
  const words = tidy(clause.replace(MODAL, " ")).replace(/\s+(?:werden|sein|ist|wird|sind)$/iu, "").split(" "), alone = words.length > 1 && /(?:ed|en|t|id|ade|one|eld)$/iu.test(words[words.length - 1]) ? stepsLike(words[words.length - 1], names) : null;
  if (alone?.names.length) return { names: alone.names };
  // Round RS: "Whoever implements a change must not approve it" where the log has "CAB approval".
  const verb = words.length === 2 && new RegExp(`^${PRONOUN.source}$`, "iu").test(words[1]) ? stepsLike(words[0], names) : null;
  return verb?.names.length ? { names: verb.names } : null;
}
/** "Whoever measured the metals or counted the germs": either of them. */
function placesOf(clause: string, names: readonly string[], about = ""): RulePlace[] {
  const parts = tidy(clause).split(/\s*,\s*|\s+(?:or|and|oder|und)\s+(?:who\s+)?/iu).filter(Boolean), all = parts.length > 1 ? parts.map((part) => placeOf(part, names, about)) : [];
  if (all.length > 1 && all.every((place) => place !== null)) return all;
  const whole = placeOf(clause, names, about);
  return whole ? [whole] : [];
}
/** "The permit is issued in Old Town": the step, and for whom it is said. */
function placeFor(clause: string, names: readonly string[], about = ""): { place: RulePlace; only?: string } | null {
  const place = placeOf(clause, names, about), cut = /^(.+\S)\s+(?:only )?(?:in|for|at|with|bei|für|im|mit)\s+(?:the |a |an |der |den |dem |die )?(\S.{1,40})$/iu.exec(tidy(clause)), less = cut && placeOf(cut[1], names, about);
  if (!place || !("names" in Object(place))) return place && { place };
  if (!cut || !less || !(typeof less === "object" && "names" in less) || !less.names.includes((place as { names: readonly string[] }).names[0]) || sameStep(cut[2], less.names[0]) >= 0.5) return { place };
  return { place: less, only: cut[2] };
}

const people = (a: readonly RulePlace[], b: readonly RulePlace[]): AskedRule => ({ kind: "people", a, b });
const before = (first: RulePlace, then: RulePlace, only?: string): AskedRule => ({ kind: "before", a: [first], b: [then], ...(only ? { only } : {}) });

/** Conditions, ways and questions are read as such. */
const NO_RULE = /^(?:Allowed:|(?:if(?! you )|when|whenever|in case|wenn|falls|sofern|otherwise|else|sonst|andernfalls)(?!\p{L}))|->|→|[?？:]\s*$/iu;
/** Reads what a sentence asks for; null where it is no rule. `names`: the log's steps. */
export function askedIn(sentence: string, names: readonly string[]): AskedRules | null {
  // A procedure is read again with each letter typed.
  let kept = readBefore.get(names);
  if (!kept || kept.size > 5000) readBefore.set(names, kept = new Map());
  let own = kept.get(sentence);
  if (own === undefined) kept.set(sentence, own = readAsked(sentence, names));
  return own;
}
const readBefore = new WeakMap<readonly string[], Map<string, AskedRules | null>>();
function readAsked(sentence: string, names: readonly string[]): AskedRules | null {
  let text = sentence.replace(/\s+/g, " ").trim().replace(/\.$/, "");
  if (NO_RULE.test(text)) return null;
  const named = START.exec(text), eyes = FOUR_EYES.exec(text);
  if (named) text = text.slice(named[0].length);
  // Round RT: "Orders above 10,000 EUR must not be placed before …" was asked of every order.
  const amount = /[“"]/.test(text) ? null : amountIn(text);
  if (amount) { const own = written(amount.rest, names), some = own ? { rules: [own], step: null } : asked(amount.rest, names); if (some?.rules.length && some.rules.every(({ only }) => only === undefined)) return { ...some, rules: some.rules.map((one) => ({ ...one, only: amount.whom })) }; }
  const own = written(text, names);
  if (own) return { rules: [own], step: null };
  if (eyes && eyes.index > 0 && FOUR_EYES.test(text)) {
    text = text.replace(FOUR_EYES, "").trim();
    const both = /^(.+?)\s+(?:and|und)\s+(.+)$/iu.exec(text.replace(/^.*?(?:for|bei|für)\s+/iu, "")), a = both && placeOf(both[1], names), b = both && placeOf(both[2], names);
    // "Four-eyes principle for approval and payment"; behind one step it is about that one and the one before.
    const more = asked(text, names);
    return more ?? (a && b ? { rules: [people([a], [b])], step: null } : placeOf(text, names) ? { rules: [people(["earlier"], [placeOf(text, names)!])], step: text } : null);
  }
  if (named && /eyes|augen/iu.test(named[0])) { const both = /^(.+?)\s+(?:and|und)\s+(.+)$/iu.exec(text), a = both && placeOf(both[1], names), b = both && placeOf(both[2], names); if (a && b && !new RegExp(NOT_TO, "iu").test(text) && !/different|verschieden|nicht/iu.test(text)) return { rules: [people([a], [b])], step: null }; }
  return asked(text, names);
}

/** As ruleWords has it, with or without its quotes: what "Write them like that" puts there. */
function written(text: string, names: readonly string[]): AskedRule | null {
  const cut = /^(.*), (only|not) for (.+)$/u.exec(text) ?? (/^.*, (?:only|not) (.+)$/u.exec(text)?.[1].match(AMOUNT_FIRST) ? /^(.*), (only|not) (.+)$/u.exec(text) : null), only = cut ? `${cut[2] === "not" ? "not " : ""}${cut[3]}` : undefined, own = cut ? cut[1] : text, q = "[“\"]?(.+?)[”\"]?";
  const forms: readonly [RegExp, AskedRule["kind"], 1 | 2][] = [[new RegExp(`^${q} only after ${q}$`, "iu"), "before", 2], [/^[“"](.+)[”"] before [“"](.+)[”"]$/u, "before", 1], [new RegExp(`^${q} and ${q} by different people$`, "iu"), "people", 1], [new RegExp(`^Never both ${q} and ${q}$`, "iu"), "never", 1], [new RegExp(`^${q} at most once$`, "iu"), "once", 1], [new RegExp(`^Every case has ${q}$`, "iu"), "has", 1], [new RegExp(`^After ${q} comes ${q}$`, "iu"), "after", 1]];
  for (const [form, kind, first] of forms) {
    const found = form.exec(own);
    if (!found) continue;
    const exact = (words: string): RulePlace | null => names.includes(words) ? { names: [words] } : placeOf(words, names), a = exact(found[first]), b = found[2] === undefined ? null : exact(found[first === 2 ? 1 : 2]);
    // "Payment only after approval" is said by people too: for whom it is stands behind it then.
    if (a && (b || found[2] === undefined)) { const said = !only && kind === "before" && !/[“"]/.test(own) ? placeFor(found[2], names)?.only : undefined; return { kind, a: [a], b: b ? [b] : [], ...(only ?? said ? { only: only ?? said } : {}), ...(kind === "before" && first === 1 ? { loose: true as const } : {}) }; }
  }
  return null;
}

function asked(text: string, names: readonly string[]): AskedRules | null {
  const is = (form: string) => new RegExp(form, "iu").exec(text), rule = (rules: AskedRule[] | null, step: string | null = null): AskedRules | null => rules?.length ? { rules, step } : null;
  const two = (one: string, other: string): AskedRule[] | null => { const a = placesOf(one, names, aboutOf(other)), b = placesOf(other, names, aboutOf(one)); return a.length && b.length ? [people(a, b)] : null; };
  /** The same of a sentence that is nothing but a rule. */
  const sure = (one: string, other: string): AskedRules => rule(two(one, other)) ?? { rules: [], step: null, lost: placesOf(one, names, aboutOf(other)).length ? other : one };

  // Two steps by different people. "Whoever registered an invoice may not approve it."
  let found = is(String.raw`^(?:whoever|who ever|(?:any|every)(?:one|body) who|those who|(?:the|a|an) ${ONE} (?:who|that)|people who|if you)\s+(.+?),?\s+(?:he or she |they |you )?${NOT_TO}\s+(?:also |then )?(?:be the (?:one|person) (?:who |that |to ))?(.+)$`)
    ?? is(String.raw`^(?:wer|(?:der|die|das) \p{L}+, (?:der|die|das))\s+(.+?),?\s+(?:der |die |das )?(?:darf|dürfen|soll|kann)\s+((?:(?:es|sie|ihn|diese[nrs]?|die|den|das|[^,]+?)\s+)?(?:nicht|nie|niemals)\s+.+)$`);
  if (found) return sure(found[1], found[2].replace(/(?<!\p{L})(?:nicht|nie|niemals|auch|selbst|zugleich)(?!\p{L})\s*/giu, ""));
  // Round RT: "The same person must not create the requisition and approve it", "Dieselbe Person darf nicht …".
  found = is(String.raw`^(?:the same|one|a single) ${ONE} ${NOT_TO}\s+(?:both\s+)?(.+?)\s+(?:and|or)\s+(?:also |then )?(.+)$`) ?? is(String.raw`^(?:dieselbe|die gleiche|eine) person (?:darf|soll|kann) nicht\s+(?:zugleich |gleichzeitig )?(.+?)\s+und\s+(?:auch )?(.+)$`);
  if (found) return sure(found[1], found[2]);
  // "Nobody closes an order they created themselves", "Niemand gibt eine Rechnung frei, die er selbst erfasst hat".
  found = is(String.raw`^(?:nobody|no one|no-one|no (?:employee|user|person|clerk|handler|manager|colleague))\s+(?:(?:may|can|should|must|is allowed to|is permitted to)\s+)?(.+?),?\s+(?:that |which |if )?(?:they|he|she|he or she|(?:he|she)\/(?:he|she))\s+(?:(?:themsel(?:f|ves)|himself|herself|personally)\s+)?(?:(?:have|has|had)\s+)?(.+?)(?:\s+(?:themsel(?:f|ves)|himself|herself|personally))?$`)
    ?? is(String.raw`^niemand\s+(?:darf\s+)?(.+?),\s+(?:die|den|das|was|wenn)\s+(?:er|sie|er oder sie)\s+(?:sie |ihn |es )?(?:selbst\s+)?(.+?)(?:\s+hat)?$`);
  if (found) return sure(found[2], found[1]);
  // ", never by whoever measured the metals or counted the germs".
  found = is(String.raw`^(.+?),?\s+(?:but |and |und |aber )?(?:not|never|nicht|nie) (?:by|durch|von) (?:whoever|(?:the |any)?(?:person|one|people|clerk|employee)s? (?:who|that)|(?:wer|der(?:selben|jenigen)? (?:person)?,? ?die))\s+(.+)$`);
  if (found && !new RegExp(`${NOT_TO}$|(?:must|may|should|can)$`, "iu").test(found[1])) { const step = found[1].replace(new RegExp(String.raw`\s+by ${OTHER} ${ONE}$`, "iu"), ""), rules = two(found[2], step); if (rules) return rule(rules, step); }
  // "Technical review by a different clerk than the completeness check", "… by someone other than the person who set it", "… must be a different person than in step 4".
  found = is(String.raw`^(.*?)\s*(?:[–—,:-]\s*)?(?:(?:must|should|has to|needs to|shall) (?:be )?)?(?:(?:done |made |held |given |carried out )?by )?(?:${OTHER} ${ONE}|some(?:one|body) (?:else|other)|not the same ${ONE}) (?:than|from|as|to) (?:(?:the )?(?:one|person|people|colleague|clerk|employee|user)s? (?:who|that|for|from|in|of) |whoever |that of |for |in |the one )?(.+)$`)
    ?? is(String.raw`^(.*?)\s*(?:[–—,-]\s*)?(?:muss |müssen |erfolgt |erfolgen )?(?:durch|von) (?:eine[nrm]? )?(?:andere[nrm]?|zweite[nrm]?) \p{L}+,? (?:als|wie) (?:bei |in |die |der |das |beim )?(.+)$`)
    ?? is(String.raw`^(.*?)\s*(?:[–—,-]\s*)?${NOT_SAME} (?:as|who|that|which) (?:the (?:one|person) (?:who|that|for) |in |for |did )?(.+)$`)
    ?? is(String.raw`^(.*?)\s*(?:[–—,-]\s*)?(?:darf |dürfen |soll )?nicht (?:von|durch) (?:der|die)(?:selbe[n]?|jenige[n]?)? ?(?:gleichen? )?person(?: (?:gemacht|erledigt|durchgeführt|übernommen) werden)?,? (?:wie|die) (?:bei |in )?(.+?)(?: hat)?$`);
  if (found && !timeSaid(found[2])) {
    const said = found[1].replace(/\s*(?:must|should|has to|needs to|have to|muss|darf|dürfen)(?: be)?$/iu, "").trim(), first = placesOf(found[2], names, said ? aboutOf(said) || nounOf(said) : ""), last = said ? placesOf(said, names, aboutOf(found[2])) : [];
    if (said ? last.length : true) {
      if (first.length) return rule([people(first, said ? last : ["last"])], said && !new RegExp(`${NOT_TO}`, "iu").test(text) && !/darf nicht/iu.test(text) ? said : said && last.length && !/^(?:it|this|that|das|dies|der|die)$/iu.test(said) ? null : null);
      // "The same recruiter as the first": of what is spoken of.
      if (!said) return rule([people(["earlier"], ["last"])]);
    }
  }
  // "Approval and payment by different people", "Freigabe und Zahlung nicht durch dieselbe Person".
  found = is(String.raw`^(.+?)\s+(?:and|und|&)\s+(.+?)\s*(?:,|must|should|have to|are|müssen|sind|dürfen)?\s*(?:be )?(?:(?:done |made |carried out |handled )?by (?:two )?(?:different|separate|two) ${ONE}|${NOT_SAME}|(?:durch|von) (?:zwei )?(?:verschiedene[nr]?|unterschiedliche[nr]?|zwei) \p{L}+|nicht (?:durch|von) (?:dieselbe[n]?|derselben|die gleiche|der gleichen) person)(?: (?:be )?(?:done|made|erledigt|gemacht)(?: werden)?)?$`);
  if (found) { const rules = two(found[1].replace(/^both\s+/iu, ""), found[2]); if (rules) return rule(rules); }
  // "Second approval by another person": than whoever did the one before.
  found = is(String.raw`^(.+?)\s*(?:[–—,-]\s*)?(?:(?:must|should|has to) be )?(?:(?:done |made |given )?by )?(?:(?<=by )|(?<=be ))(?:a |an )?(?:different|another|second|other) ${ONE}$`) ?? is(String.raw`^(.+?) by some(?:one|body) else$`) ?? is(String.raw`^(.+?)\s+(?:durch|von) (?:eine[nrm]? )?(?:andere[nrm]?|zweite[nrm]?) (?:person|mitarbeiter\p{L}*|kolleg\p{L}*|sachbearbeiter\p{L}*)$`);
  if (found) { const place = placeOf(found[1], names); if (place) return rule([people(["earlier"], [place])], found[1]); }
  if (/^(?:must|should|has to|to) be (?:done )?(?:by )?(?:a |an )?(?:different|another|second) \p{L}+$/iu.test(text)) return rule([people(["earlier"], ["last"])]);

  // Never twice. "Every claim is paid only once", "No invoice is paid twice", "Jede Rechnung wird nur einmal bezahlt".
  found = is(String.raw`^(?:no|kein[e]?)\s+(.+?)\s+(?:twice|two times|more than once|a second time|zweimal|doppelt|mehrmals|mehr als einmal)(?:\s+(\p{L}+(?: werden)?))?$`) ?? is(String.raw`^(?:(?:every|each|an?|the|jede[rsn]?|ein[e]?|die|der)\s+)?(.+?)\s+(?:only once|at most once|once only|no more than once|not more than once|never (?:be )?(?:done )?twice|nur einmal|höchstens einmal|maximal einmal|nicht mehr als einmal)(?:\s+(\p{L}+(?: werden)?))?$`)
    ?? is(String.raw`^(.+?)\s+(?:must|may|should) (?:not|never) be (\p{L}+) (?:twice|more than once|again)$`);
  if (found) { const place = placeOf(`${found[1]} ${found[2] ?? ""}`, names); if (place) return rule([{ kind: "once", a: [place], b: [] }]); }

  // In every case. "Validation is mandatory", "The inspection must never be skipped".
  found = is(String.raw`^(.+?)\s+(?:(?:is|are) (?:always )?(?:mandatory|compulsory|obligatory|required in (?:every|each|all) cases?|always required)|(?:must|may|should) (?:never|not) be (?:skipped|left out|omitted|missing)|ist (?:immer )?(?:pflicht|verpflichtend|zwingend(?: erforderlich)?)|darf (?:nie|nicht|niemals) (?:fehlen|entfallen|ausgelassen werden|übersprungen werden))$`);
  if (found) { const place = placeOf(found[1], names); if (place) return rule([{ kind: "has", a: [place], b: [] }], found[1]); }

  // "Declined claims must never be paid": not both.
  found = is(String.raw`^(?:a |an |any |the |once )?(\p{L}+(?:ed|en|te|t)) (\p{L}+(?: \p{L}+)?)\s+(?:(?:must|may|should|can) (?:not|never) be|(?:is|are) (?:never|not)|(?:must|may) (?:not|never))\s+(\p{L}+)$`) ?? is(String.raw`^(?:eine? )?(\p{L}+(?:te[nrs]?|ne[nrs]?)) (\p{Lu}\p{L}+)\s+(?:darf|dürfen|wird|werden)\s+(?:nicht|nie|niemals)\s+(?:mehr\s+)?(\p{L}+)(?: werden)?$`);
  if (found) { const a = placeOf(`${found[2]} ${found[1]}`, names), b = placeOf(found[3], names, found[2]); if (a && b) return rule([{ kind: "never", a: [a], b: [b] }]); }

  // One only after the other. "No payment without confirmed cover", "A report must not be sent before validation".
  const after = (then: string, first: string, step: string | null = null): AskedRules | null => { if (timeSaid(first) || timeSaid(then)?.only) return null; const a = placeFor(first, names, aboutOf(then)), b = placeFor(then, names, aboutOf(first)); return a && b ? rule([before(a.place, b.place, a.only ?? b.only)], step) : null; };
  const UNTIL = String.raw`(?:before|until|unless|without|prior to|ohne|vor|bevor|solange nicht)`;
  found = is(String.raw`^(?:no|never|kein[enr]?|nie)\s+(.+?)\s+${UNTIL}\s+(?:a |an |the )?(.+)$`) ?? is(String.raw`^(.+?)\s+(?:(?:must|may|should|can|shall) (?:not|never)|cannot|can['’]t|(?:is|are) (?:not|never)|(?:darf|dürfen|wird|werden) (?:nicht|nie|niemals))\s+(?:be )?(.*?)\s*${UNTIL}\s+(.+)$`);
  if (found) { const [then, first] = found.length > 3 ? [`${found[1]} ${found[2]}`, found[3]] : [found[1], found[2]], own = after(then, first); if (own) return own; }
  // "Antibiotics within 1 hour of triage, never before blood is taken", "Payout only once the contract is signed".
  found = is(String.raw`^(.+?),?\s+(?:but |and )?(?:not|never|nicht|nie)\s+(?:before|until|vor|bevor)\s+(.+)$`) ?? is(String.raw`^(.+?),?\s+(?:(?:must |may |can |should |is |are |darf |dürfen |wird )(?:be )?)?(?:(?:done|made|given|allowed|possible|started|erlaubt) )?(?:only|nur|erst)\s+(?:after|once|when|if|with|nach|wenn|nachdem|mit)\s+(.+)$`)
    ?? is(String.raw`^(.+?)\s+(?:may|can|is|are|darf) only (?:be )?(.+?)\s+(?:after|once|when|if)\s+(.+)$`);
  if (found) { const [then, first] = found.length > 3 ? [`${found[1]} ${found[2]}`, found[3]] : [found[1], found[2]], own = after(then, first, found.length > 3 ? then : found[1]); if (own) return own; if (!timeSaid(first) && placeOf(then, names) && /(?<!\p{L})(?:never|not|nicht|nie)\s+(?:before|until|vor|bevor)/iu.test(text)) return { rules: [], step: then, lost: first }; }
  // "Before the permit is issued, the fee has to be paid".
  found = is(String.raw`^vor\s+(?:der|dem|den)\s+(.+?)\s+(?:muss|müssen|soll|sollen)\s+(.+)$`) ?? is(String.raw`^(?:before|prior to|bevor|vor)\s+(.+?)(?:,\s*|\s+(?=(?:the|a|an) \p{L}+ (?:must|has to|have to|should)))(.+)$`);
  if (found) { const own = after(found[1], found[2], found[2]); if (own) return own; }
  // Round RT: "Payment before goods receipt is not allowed": the other way round.
  found = is(String.raw`^(.+?)\s+(?:before|prior to|without|vor|ohne)\s+(.+?)\s+(?:(?:is|are) (?:not (?:allowed|permitted|possible)|never (?:allowed|permitted)|forbidden|prohibited)|(?:ist|sind) (?:nicht (?:erlaubt|zulässig|gestattet|möglich)|unzulässig|verboten|untersagt))$`);
  if (found) { const own = after(found[1], found[2]); if (own) return own; }
  // "Goods receipt must be posted before approval", "Medication review before discharge".
  found = is(String.raw`^(.+?)\s+(?:before|prior to|bevor|vor)\s+(.+?)(?:\s+(?:erfolgen|erledigt sein|geschehen|vorliegen|durchgeführt werden))?$`);
  if (found && !/\d$/.test(found[1]) && !/^\d/.test(found[2])) {
    // Of two steps in front of it the last is meant: "queried with the supplier and must be settled before payment".
    const last = /^(.+?)\s*(?:,|\s(?:and|und))\s+(\S.*)$/iu.exec(found[1]), about = last ? nounsBefore(last[1]) : "", own = last ? after(`${about} ${last[2]}`.trim(), found[2]) ?? after(last[2], found[2]) : null, turned = own ?? after(found[1], found[2]);
    // Here the first is what stands first.
    if (turned) return { rules: turned.rules.map(({ a, b, ...rest }) => ({ ...rest, a: b, b: a, loose: true as const })), step: found[1] };
  }
  return null;
}
/** "Second interview": what it is called without its number. */
const nounOf = (text: string) => tidy(text).split(" ").slice(-1)[0];
/** "Price differences are queried with the supplier": what it is about. */
const nounsBefore = (text: string) => /^((?:\p{L}+\s+){0,2}?\p{L}+)\s+(?:is|are|was|were|must|has|have|wird|werden|muss|müssen)\s/iu.exec(tidy(text))?.[1] ?? "";

/** What the places stand for: `line`: the steps of a numbered line, `last` and `earlier`: the step it stands at and those before; `listed`: the model's steps, meant first where a word may be several. */
export interface RuleSpot { line?: (number: number) => readonly string[]; last?: readonly string[]; earlier?: readonly string[]; listed?: ReadonlySet<string>; }
/** Which of a rule's steps the rest of its sentence is: "Technical review" of "Technical review by a different clerk than the completeness check". */
export const stepOfRule = ({ rule: { kind, a, b }, loose }: SaidRule): string => kind === "people" || kind === "before" && !loose ? b : a;
/** The rules a sentence amounts to, by the names of the log. */
export function settledRules({ rules }: AskedRules, { line, last = [], earlier = [], listed }: RuleSpot): SaidRule[] {
  /** "Payment" is "Payment run" where the model has that and not "Payment blocked", and never what the other half of the rule is. */
  const at = (place: RulePlace, not: readonly string[] = []): readonly string[] => {
    if (place === "last") return last;
    if (place === "earlier") return earlier;
    if ("line" in place) return line?.(place.line) ?? [];
    const left = place.names.filter((name) => !not.includes(name)), of = left.length ? left : place.names;
    return [of.find((name) => listed?.has(name)) ?? of[0]];
  };
  const sure = (places: readonly RulePlace[]) => places.flatMap((place) => typeof place === "object" && "names" in place && place.names.length === 1 ? place.names : []);
  return rules.flatMap(({ kind, a, b, only, loose }): SaidRule[] => {
    const said = (one: string, other: string): SaidRule => ({ rule: { kind, a: one, b: other }, ...(only ? { only } : {}), ...(loose ? { loose } : {}) }), first = a.flatMap((place) => at(place, sure(b)));
    if (!b.length) return first.map((one) => said(one, ""));
    const then = b.flatMap((place) => at(place, first));
    return first.flatMap((one) => then.filter((other) => other !== one).map((other) => said(one, other)));
  });
}

/** "Rule: “Permit issued” only after “Heritage review”, only for Old Town". */
export const saidRuleWords = ({ rule, loose }: SaidRule): string => loose ? `“${rule.a}” before “${rule.b}”` : ruleWords(rule);
/** Round RS: "only for Old Town", "not for emergency changes". */
const AMOUNT_FIRST = /^(?:not |nicht )?(?:above|over|below|under|from|up to|at least|at most|more than|less than|between|exceeding|über|unter|ab|bis|mehr als|weniger als|mindestens|höchstens|zwischen)(?!\p{L})/iu;
export const onlyWords = (only: string): string => AMOUNT_FIRST.test(only) ? /^(?:not|nicht) /iu.test(only) ? only.replace(/^\S+/u, "not") : `only ${only}` : /^(?:not|nicht) /iu.test(only) ? `not for ${only.replace(/^\S+ /u, "")}` : `only for ${only}`;
export const ruleLine = (said: SaidRule): string => `${RULE_LINE} ${saidRuleWords(said)}${said.only ? `, ${onlyWords(said.only)}` : ""}`;
export const isRuleLine = (text: string): boolean => text.startsWith(RULE_LINE);

/** The rules a drawing's remarks say. `at`: the log's steps each stands at and those right before, where it is tied to one. */
export function rulesInNotes(notes: readonly { text: string; at?: { last: readonly string[]; earlier: readonly string[] } }[], names: readonly string[]): SaidRule[] {
  const found = new Map<string, SaidRule>();
  for (const { text, at } of notes) for (const line of text.split("\n")) {
    const own = askedIn(line, names);
    if (own) for (const one of settledRules(own, at ?? {})) found.set(ruleLine(one), one);
  }
  return [...found.values()];
}
