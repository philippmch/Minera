// Round LM-C109: rules a log's cases nearly all keep, offered on the Rules view with how many break them: a step that
// comes before another in 98 of 100 cases, a second approval from an amount on, two steps the same person hardly ever
// does both of, an invoice number that is there twice. The few exceptions are what a review looks for, and nobody
// has to know them beforehand.

import { amountValues, type AmountColumn } from "./case-amounts";
import { NO_VALUE } from "./case-columns";
import { listParts, listSeparator } from "./attribute-breakdown";
import { caseText, ruleKey, ruleResultSlices, WITHOUT, type CaseRule, type RuleResult } from "./case-rules";
import { columnLabel } from "./case-target";
import { amountNamed } from "./csv-column-guess";
import type { FlatCases } from "./flat-cases";
import { doerIn, stepsIn } from "./lean-cases";
import { measureNamed } from "./measures";
import { numbersOf, placeList } from "./number-list";
import { inChunks, sharedSlices, type Slices } from "./slices";
import type { OutcomeStandOut } from "./outcomes";
import { orderOf } from "./sorted";
import { outsideNamed, systemNamed } from "./system-work";
import type { Trace } from "./types";

/** Steps looked at, the most common; cases a step, or the cases a rule is for, must have. */
const STEPS = 40, FEWEST_CASES = 30;
/** A rule is kept by all but this share; one that holds for some cases only by all but the second. */
const EXCEPTIONS = 0.05, PART_EXCEPTIONS = 0.15;
/** Of the cases a rule is not for, at most this share does the step all the same. */
const ELSEWHERE = 0.01;
/** Suggestions in all, and of the order of steps. */
const MOST = 8, MOST_ORDER = 4;

/** Steps that check what someone else did, and those after which it is too late: who, and in what order, matters there most. */
const APPROVAL = /approv|authori[sz]|releas|sign(?:ed|ing|ature)?(?:[ _-]?off)?(?![\p{L}])|countersign|review|check|verif|validat|audit|genehmig|freigab|freigegeb|freigeb|bewillig|geprüft|prüfung|aprob|autoriz|aprov|approuv|valid[ée]|approvat|autorizz|goedkeur|goedgekeur|gecontroleer|godkän|godkend|godkjen|attest|zatwierdz|schvál|onay|承認|批准|审批|審批/iu;
const PAYMENT = /(?<!\p{L})(?:pay|paid|payment|payout|disburs|refund)|zahl(?:t|ung|en)(?!\p{L})|überw[ie]+s|erstatt|paiement|pay[ée](?!\p{L})|rembours|pagad|(?<!\p{L})pago|pagament|betaal|betaling|betald|utbetal|zaplac|płatno|ödeme|支払|付款|支付/iu;
const FINAL = /ship|dispatch|deliver|send|sent|clos|issue|publish|deploy|post(?:ed|ing)?(?!\p{L})|versand|versend|geliefert|gebucht|abgeschl|ausgestellt|livr|envoy|envi|verzond|verstuur|geboekt/iu;
/** What is not to begin before somebody allowed it: work, a purchase, a change to a system. */
const BEGUN = /(?<!\p{L})(?:work(?:ed|ing)?(?!flow)|implement|execut|install|deploy|purchase|order(?:ed| placed| sent)|start(?:ed)?(?!\p{L})|begun|began|travel|trip|contract|bestell|umsetz|umgesetzt|durchgef|ausgef|begonnen|beginn|commande|travaux|réalis|pedido|compra|ejecu|execu|ordin|eseg|besteld|uitgevoerd|gestart)/iu;
/** A step by which something was allowed ("Approved for payment"), not one that asks for it or turns it down ("Sent for approval", "Not yet approved"). */
const ALLOWED = /approv|authori[sz]|genehmig|freigab|freigegeb|bewillig|aprob|autoriz|aprov|approuv|approvat|autorizz|goedgekeur|godkän[dt]|godkend|godkjent|zatwierdz|schvál|onaylan|承認|批准|审批|審批/iu;
const NOT_YET = /request|submi|pending|await|wait|ask|need|requir|reject|refus|declin|denied|withdr|cancel|revok|dis-?appro|unappro|(?<!\p{L})(?:not|no|non|nicht|for|to|zur|zum|para|pour|per|ter)(?:\P{L}+\p{L}{1,3})?\P{L}+(?:approv|authori|genehm|freigab|freigeg|bewill|aprob|aprov|autori|goedk|godk)|beantrag|angeforder|angefragt|abgelehn|verweiger|ausstehend|solicit|demand|rechaz|rejeit|refusé|rifiut|afgewezen|avslag|odrzuc|zamít/iu;
const SYSTEM = /^(?:system|sys|auto|automatic|automated|batch|bot|robot|rpa|job|scheduler|workflow|api|service|nobody|none|unknown|n\/?a|-)(?![\p{L}])/iu;

/** Nobody of the house: "never by the same person" is no rule for a robot, nor for the customer. */
const aSystem = (name: string) => SYSTEM.test(name) || systemNamed(name) || outsideNamed(name);

interface Found { rule: CaseRule; broken: readonly number[]; weight: number; /** Cases it would be by chance. */ chance?: number; }

/** `cut`: the cases already under way when the log starts, whose first steps are not in it. */
export const suggestedRuleSlices = (traces: readonly Trace[], table: FlatCases, running: Uint8Array, cut: readonly string[] = NONE_CUT): Slices<RuleResult[]> =>
  // Round NA: found once a log, not each time its Rules are shown.
  suggestionsOf(table, [traces, running, cut.length ? cut : NONE_CUT], () => findSuggestions(traces, table, running, cut));
const suggestionsOf = sharedSlices<RuleResult[]>(), NONE_CUT: readonly string[] = [];

function* findSuggestions(traces: readonly Trace[], table: FlatCases, running: Uint8Array, cut: readonly string[]): Slices<RuleResult[]> {
  if (traces.length < FEWEST_CASES) return [];
  const steps = yield* wholeCases(table, cut);
  const found = [
    ...yield* peopleSlices(traces, table, steps),
    ...yield* partSlices(table, steps, yield* listsOf(traces)),
    ...yield* repeatedIdSlices(traces, table),
    ...yield* onceSlices(table, steps),
    ...yield* orderSlices(table, steps),
  ];
  const results = yield* ruleResultSlices(traces, table, running, found.slice(0, MOST).map(({ rule }) => rule), cut);
  // Counted as the rule counts them, where a case under way at the start may break it as well.
  return results.filter(({ kept: { met, missed }, rule }) => missed > 0 && missed <= (rule.when ? PART_EXCEPTIONS : 2 * EXCEPTIONS) * (met + missed));
}

function* wholeCases(table: FlatCases, cut: readonly string[]): Slices<Steps> {
  const cutIds = new Set(cut), whole = new Uint8Array(table.ids.length);
  table.ids.forEach((id, index) => { whole[index] = Number(!cutIds.has(id)); });
  return yield* firstTimesSlices(table, whole);
}

/** Cases somebody approved what they had done themselves in, for it to be told; and how far that is from chance (standard errors, and times). */
const OWN = 3, NOT_CHANCE = 3, TIMES_CHANCE = 2;
/**
 * Round LM-C156: the approvals of one's own work, where hardly anybody does that. In one plant every fifth invoice was entered
 * and approved by the same clerk, and only who opened Rules was told of it. Where the same few people do both steps as it
 * comes, some of their own are among them, and that is no news. The later step must be a check, and is held against the first.
 */
export const ownApprovalSlices = (traces: readonly Trace[], table: FlatCases, running: Uint8Array, cut: readonly string[] = NONE_CUT): Slices<RuleResult | null> =>
  ownApprovals(table, [running, cut.length ? cut : NONE_CUT], () => findOwnApprovals(traces, table, running, cut));
/** Round OC: found once: a target set on 3 million events had it found again (1 s), which goes by none. */
const ownApprovals = sharedSlices<RuleResult | null>();
function* findOwnApprovals(traces: readonly Trace[], table: FlatCases, running: Uint8Array, cut: readonly string[]): Slices<RuleResult | null> {
  if (traces.length < FEWEST_CASES || !table.people || !table.names.some((name) => APPROVAL.test(name))) return null;
  const found = (yield* peopleSlices(traces, table, yield* wholeCases(table, cut))).find(({ rule, broken, chance = 0 }) => APPROVAL.test(rule.b) && broken.length >= OWN
    && Math.abs(broken.length - chance) >= NOT_CHANCE * Math.sqrt(chance) && (broken.length >= TIMES_CHANCE * chance || broken.length <= chance / TIMES_CHANCE));
  return found ? (yield* ruleResultSlices(traces, table, running, [found.rule], cut))[0] ?? null : null;
}

/** Cases that went on before they were allowed to, for it to be told; and the share of the cases up to which it is the exception. */
const EARLY = 5, MOSTLY = 0.1;
/** Round LM-C301: the part of the cases with one approval that have the other as well, from which on it is given beside it and not in its place. */
const BESIDE = 0.8;
/** Round LM-C300: cases that came to a step before the approval it takes, or without one. */
export interface EarlyFinding { result: RuleResult; /** Of the cases, those the approval never came for. */ never: number; }
/**
 * Round LM-C300: one emergency change in ten was worked on before it was approved, and 45 of 2,600 expense reports were
 * paid first and approved later: too few for turned-orders.ts, which asks how the cases with a value go, and only who opened
 * Rules was told. It is the first thing an auditor looks for. A case another approval came in time for is not among them.
 */
export const earlySlices = (traces: readonly Trace[], table: FlatCases, running: Uint8Array, cut: readonly string[] = NONE_CUT): Slices<EarlyFinding | null> =>
  earlyFindings(table, [running, cut.length ? cut : NONE_CUT], () => findEarly(traces, table, running, cut));
const earlyFindings = sharedSlices<EarlyFinding | null>();
/** Whether an approval is for that very step by its name: "Approved for payment" allows "Payment sent", whoever else is asked as well. */
const forStep = (approval: string, step: string) => { const words = new Set(step.toLowerCase().match(/\p{L}{5,}/gu)); return (approval.toLowerCase().match(/\p{L}{5,}/gu) ?? []).some((word) => words.has(word)); };
const allows = (name: string) => ALLOWED.test(name) && !NOT_YET.test(name);
/** Sent back, or asked for again: that comes before the approval as a rule. */
const GONE_BACK = /(?<!\p{L})back(?!\p{L})|return|resubmi|remind|zurück|retour|devol|terug/iu;
/** Round LM-C301: a contract signed before the lawyers approved it. Not "Sent for signature", nor "Signed off", which is an approval itself. */
const SIGNED = /(?<!\p{L})(?:(?:counter|e-?)?signed(?! ?-?off)|unterschrieben|unterzeichnet|signée?|firmad[oa]|firmat[oa]|assinad[oa]|ondertekend|undertecknat|underskrevet|podpisan[oey]?)(?!\p{L})/iu;
/** Round LM-C338: that something was turned down. */
const REFUSED = /reject|refus|declin|denied|(?<!\p{L})dis-?approv|(?<!\p{L})not approv|abgelehn|verweiger|rechaz|deneg|rejeit|rifiut|respint|afgewezen|afgekeur|avslag|odrzuc|zamít/iu;
/** What follows a refusal as well as a grant: the answer goes out, the case is closed. Goods that leave all the same are another matter. */
const ANSWERED = /(?<!\p{L})(?:send|sent|clos|respon|abgeschl|envoy|envi|verzond|verstuur)/iu;
const tooLate = (name: string) => ALLOWED.test(name) || GONE_BACK.test(name) || NOT_YET.test(name) ? 0 : PAYMENT.test(name) ? 3 : SIGNED.test(name) || BEGUN.test(name) ? 2 : FINAL.test(name) ? 1 : 0;
function* findEarly(traces: readonly Trace[], table: FlatCases, running: Uint8Array, cut: readonly string[]): Slices<EarlyFinding | null> {
  const { names } = table, size = table.ids.length;
  if (size < FEWEST_CASES || !names.some(allows)) return null;
  const { ids, first, place, whole, cases } = yield* wholeCases(table, cut), width = ids.length;
  const granting = ids.map((_, at) => at).filter((at) => allows(names[ids[at]])), found: { a: number; b: number; weight: number; late: number; never: number }[] = [];
  // Round LM-C301: an approval that comes beside another one as a rule does not stand for it: of contracts signed before the lawyers approved them half had been approved by finance.
  const together = granting.map(() => new Int32Array(granting.length)), each = new Int32Array(granting.length);
  if (granting.length > 1) yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) granting.forEach((one, at) => {
    if (Number.isNaN(first[index * width + one])) return;
    each[at]++;
    granting.forEach((other, beside) => { if (!Number.isNaN(first[index * width + other])) together[at][beside]++; });
  }); });
  const refusing = ids.map((_, at) => at).filter((at) => REFUSED.test(names[ids[at]]));
  const insteadOf = granting.map((_, at) => (step: string) => granting.filter((one, other) => other !== at && (together[other][at] < BESIDE * each[other] || forStep(names[ids[one]], step))));
  for (let b = 0; b < width; b++) {
    const weight = tooLate(names[ids[b]]), answers = weight === 1 && ANSWERED.test(names[ids[b]]);
    if (!weight) continue;
    for (const [at, a] of granting.entries()) {
      let kept = 0, late = 0, never = 0, otherwise = 0;
      const instead = insteadOf[at](names[ids[b]]);
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
        const row = index * width, own = first[row + b], allowed = first[row + a];
        if (!whole[index] || Number.isNaN(own)) continue;
        if (allowed <= own) { kept++; continue; }
        // Round LM-C338: "In 48 of 500 cases “response sent” came without “authorisation granted”" was told of the payments the bank declines: that a customer is told so, or a
        // request is closed, takes no approval. That something was paid, begun or shipped after it was turned down stays the first thing to know.
        if (Number.isNaN(allowed) && answers && refusing.some((other) => first[row + other] <= own)) continue;
        if (Number.isNaN(allowed)) never++; else late++;
        if (instead.some((other) => first[row + other] <= own)) otherwise++;
      } });
      const early = late + never;
      if (early >= EARLY && early <= MOSTLY * (kept + early) && otherwise <= 0.2 * early) found.push({ a, b, weight, late, never });
    }
  }
  // The approval that did come, only later, says more than one that never came; and of what went ahead what was done first.
  const [best] = found.sort((x, y) => y.weight - x.weight || y.late - x.late || place[x.b] - place[y.b]);
  if (!best) return yield* findEarlyOfSome(traces, table, running, cut, { ids, first, place, whole, cases });
  const [result] = yield* ruleResultSlices(traces, table, running, [{ kind: "before", a: names[ids[best.a]], b: names[ids[best.b]] }], cut);
  return result?.kept.missed ? { result, never: Math.min(best.never, result.kept.missed) } : null;
}

/**
 * Round LM-C381: an approval only orders of 1,000 or more need: 12 of those 912 went out before it or without it, and as most orders need none it was told
 * on Rules alone, of the payments. Somebody who is asked for just that list read of the log that 99% of these orders are approved.
 */
function* findEarlyOfSome(traces: readonly Trace[], table: FlatCases, running: Uint8Array, cut: readonly string[], steps: Steps): Slices<EarlyFinding | null> {
  const some = (yield* partSlices(table, steps, [], allows)).filter(({ rule, broken }) => tooLate(rule.b!) > 0 && broken.length >= EARLY).sort((x, y) => tooLate(y.rule.b!) - tooLate(x.rule.b!) || y.broken.length - x.broken.length)[0];
  if (!some) return null;
  const [result] = yield* ruleResultSlices(traces, table, running, [some.rule], cut);
  if (!result?.kept.missed || result.kept.missed > MOSTLY * (result.kept.met + result.kept.missed)) return null;
  return { result, never: result.how?.reduce((sum, how) => sum + Number(how === WITHOUT), 0) ?? 0 };
}

interface Steps {
  /** The steps looked at, as the table numbers them. */
  ids: readonly number[];
  /** For each case, when it first did each of them (its place in the case where no time is), NaN where it did not. */
  first: Float64Array;
  /** Cases with each, and how far along in the case it comes on average (0 to 1). */
  cases: Int32Array;
  place: Float64Array;
  whole: Uint8Array;
}

function* firstTimesSlices({ names, offsets, steps, ends, ids }: FlatCases, whole: Uint8Array): Slices<Steps> {
  const events = new Int32Array(names.length);
  for (const step of steps) events[step]++;
  const common = names.map((_, step) => step).filter((step) => events[step] >= FEWEST_CASES).sort((x, y) => events[y] - events[x]).slice(0, STEPS);
  const width = common.length, of = new Int32Array(names.length).fill(-1), first = new Float64Array(ids.length * width).fill(NaN), cases = new Int32Array(width), place = new Float64Array(width);
  common.forEach((step, at) => { of[step] = at; });
  yield* inChunks(ids.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const length = offsets[index + 1] - offsets[index];
      // Times and places are not mixed within a case.
      let timed = true;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) if (Number.isNaN(ends[at])) timed = false;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        const step = of[steps[at]], own = timed ? ends[at] : at;
        if (step < 0) continue;
        const slot = index * width + step;
        if (Number.isNaN(first[slot])) { cases[step]++; place[step] += length > 1 ? (at - offsets[index]) / (length - 1) : 0; first[slot] = own; } else if (own < first[slot]) first[slot] = own;
      }
    }
  });
  for (let step = 0; step < width; step++) place[step] /= Math.max(1, cases[step]);
  return { ids: common, first, cases, place, whole };
}

/** Cases one person would do both steps in by chance, for it to say something that none did; and rules of each kind without a break. */
const EXPECTED = 10, MOST_APART = 2, MOST_KEPT = 5;
/**
 * Round RF: what no case breaks. In a log whose cases all keep one order the Rules view said that nothing stands out, below an
 * empty form; yet that every payment came after its approval is what an auditor wants to read, and a rule set on it holds the
 * next export to it. Of each step only what comes right before it is told: "paid" after "approved", not after "received" as well.
 */
export const alwaysKeptSlices = (traces: readonly Trace[], table: FlatCases, running: Uint8Array, cut: readonly string[] = NONE_CUT): Slices<RuleResult[]> =>
  alwaysKept(table, [traces, running, cut.length ? cut : NONE_CUT], () => findAlwaysKept(traces, table, running, cut));
const alwaysKept = sharedSlices<RuleResult[]>();
function* findAlwaysKept(traces: readonly Trace[], table: FlatCases, running: Uint8Array, cut: readonly string[]): Slices<RuleResult[]> {
  if (traces.length < FEWEST_CASES) return [];
  const steps = yield* wholeCases(table, cut), { ids, place } = steps, { names } = table, width = ids.length, { both, withB } = yield* orderCounts(table.ids.length, steps);
  // Two steps always recorded at one time have no order.
  const always = (a: number, b: number) => a !== b && withB[b] >= FEWEST_CASES && both[a * width + b] === withB[b] && !(withB[a] === withB[b] && both[b * width + a] === withB[a]);
  const pairs: { a: number; b: number; weight: number }[] = [], every = ids.map((_, at) => at);
  for (const a of every) for (const b of every) if (always(a, b) && !every.some((between) => always(a, between) && always(between, b))) pairs.push({ a, b, weight: orderWeight(names[ids[a]], names[ids[b]]) + place[b] });
  const order = pairs.sort((x, y) => y.weight - x.weight).slice(0, MOST_KEPT).sort((x, y) => place[x.b] - place[y.b] || place[x.a] - place[y.a]).map(({ a, b }): CaseRule => ({ kind: "before", a: names[ids[a]], b: names[ids[b]] }));
  const people = (yield* peopleSlices(traces, table, steps, true)).map(({ rule }) => rule);
  return (yield* ruleResultSlices(traces, table, running, [...people, ...order], cut)).filter(({ kept: { met, missed } }) => !missed && met >= FEWEST_CASES);
}

/** The lists share four in five of their cases. */
function nearlySame(x: readonly number[], y: readonly number[]): boolean {
  if (Math.min(x.length, y.length) < 0.8 * Math.max(x.length, y.length)) return false;
  const known = new Set(x);
  let shared = 0;
  for (const index of y) if (known.has(index)) shared++;
  return shared >= 0.8 * (x.length + y.length - shared);
}

/** The ones that say the most first; one whose exceptions are those of another is not said twice. */
function apart(found: Found[], most: number, taken: readonly Found[] = []): Found[] {
  const out: Found[] = [];
  for (const item of found.sort((x, y) => y.weight - x.weight || y.broken.length - x.broken.length)) {
    if (out.length === most) break;
    if (![...taken, ...out].some((other) => nearlySame(other.broken, item.broken))) out.push(item);
  }
  return out;
}

/** Of the cases with each step `b`, how many had come to `a` by then, and how many only came to it later. */
function* orderCounts(size: number, { ids, first, whole }: Steps): Slices<{ both: Int32Array; later: Int32Array; withB: Int32Array }> {
  const width = ids.length, both = new Int32Array(width * width), later = new Int32Array(width * width), withB = new Int32Array(width);
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      if (!whole[index]) continue;
      const row = index * width;
      for (let b = 0; b < width; b++) {
        const at = first[row + b];
        if (Number.isNaN(at)) continue;
        withB[b]++;
        for (let a = 0; a < width; a++) if (first[row + a] <= at) both[a * width + b]++; else if (first[row + a] > at) later[a * width + b]++;
      }
    }
  });
  return { both, later, withB };
}

/** Whether a rule of order is one a review asks for: what is approved, paid or sent. */
function orderWeight(first: string, second: string): number {
  const checked = APPROVAL.test(first);
  return (checked ? 4 : 0) + (PAYMENT.test(second) ? 3 : FINAL.test(second) || checked && BEGUN.test(second) ? 2 : 0);
}

/** A step that nearly always comes before another. */
function* orderSlices({ names, ids: cases }: FlatCases, steps: Steps): Slices<Found[]> {
  const { ids, first, place, whole } = steps, width = ids.length, { both, later, withB } = yield* orderCounts(cases.length, steps);
  const pairs: { a: number; b: number; weight: number }[] = [];
  for (let a = 0; a < width; a++) for (let b = 0; b < width; b++) {
    const broken = withB[b] - both[a * width + b];
    const [first, second] = [names[ids[a]], names[ids[b]]], checked = APPROVAL.test(first), paid = PAYMENT.test(second);
    // Round LM-C138: what goes out or is paid before it is approved is looked for even where it is one case in twelve. Where
    // the approval never comes, the cases were refused more likely.
    if (a === b || withB[b] < FEWEST_CASES || broken < 1 || broken > (checked && (paid || FINAL.test(second)) && later[a * width + b] >= 0.8 * broken ? 2 : 1) * EXCEPTIONS * withB[b]) continue;
    pairs.push({ a, b, weight: orderWeight(first, second) + place[b] + place[a] / 2 });
  }
  const found: Found[] = [];
  for (const { a, b, weight } of pairs.sort((x, y) => y.weight - x.weight).slice(0, 60)) {
    const broken: number[] = [];
    yield* inChunks(cases.length, (from, to) => { for (let index = from; index < to; index++) if (whole[index] && !Number.isNaN(first[index * width + b]) && !(first[index * width + a] <= first[index * width + b])) broken.push(index); });
    found.push({ rule: { kind: "before", a: names[ids[a]], b: names[ids[b]] }, broken, weight });
  }
  return apart(found, MOST_ORDER);
}

/** Round LM-C198: a column of lists ("laptop; access"): its more frequent items, and which of them each case has. */
interface ListColumn { id: string; list: string; items: readonly string[]; /** Each case's place in `holding`, -1 without a value. */ of: Int32Array; holding: readonly (readonly number[])[]; }
/** Cases read to find the columns of lists, how long a list may be, and items of each looked at. */
const LISTS_READ = 1000, LONGEST_LIST = 300, MOST_ITEMS = 40;

/** Requests with the label "security", among others or alone, go through "Security review": nothing was suggested, as a value was only one whole list. */
function* listsOf(traces: readonly Trace[]): Slices<ListColumn[]> {
  const every = Math.max(1, Math.floor(traces.length / LISTS_READ)), known = new Set<string>(), out: ListColumn[] = [];
  for (let index = 0; index < traces.length; index += every) {
    for (const key in traces[index].attributes ?? {}) if (key !== "concept:name") known.add(`case:${key}`);
    for (const key in traces[index].events[0]?.attributes ?? {}) known.add(`event:${key}`);
  }
  for (const id of known) {
    yield;
    const texts = new Map<string, number>();
    for (let index = 0; index < traces.length; index += every) { const text = caseText(traces[index], id); if (text) texts.set(text, (texts.get(text) ?? 0) + 1); }
    const list = [...texts.keys()].some((text) => text.length > LONGEST_LIST) ? null : listSeparator([...texts]);
    if (list === null) continue;
    const places = new Map<string, number>(), counts: number[] = [], lists: string[][] = [], of = new Int32Array(traces.length).fill(-1), cases = new Map<string, number>();
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
      const text = caseText(traces[index], id);
      if (!text) continue;
      let place = places.get(text);
      if (place === undefined) { places.set(text, place = lists.length); lists.push([...new Set(listParts(text, list))]); counts.push(0); }
      of[index] = place;
      counts[place]++;
    } });
    lists.forEach((items, place) => { for (const item of items) cases.set(item, (cases.get(item) ?? 0) + counts[place]); });
    const items = [...cases].filter(([, count]) => count >= FEWEST_CASES).sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)).slice(0, MOST_ITEMS).map(([item]) => item), at = new Map(items.map((item, own) => [item, own]));
    out.push({ id, list, items, of, holding: lists.map((own) => own.flatMap((item) => at.get(item) ?? [])) });
  }
  return out;
}

/** A step taken by the cases from an amount on, or with one value of a column, or one item of its lists, before most of them go on. */
function* partSlices(table: FlatCases, { ids, first, cases, place, whole }: Steps, lists: readonly ListColumn[], asked: (name: string) => boolean = () => true): Slices<Found[]> {
  const { names } = table, width = ids.length, size = table.ids.length, found: Found[] = [];
  // Round NW: the cases by each amount, from the lowest up: put in order once, not for each step.
  const byAmount = new Map<string, { values: Float64Array; order: Int32Array }>(), ordered = (column: AmountColumn) => {
    let own = byAmount.get(column.id);
    if (!own) {
      const values = amountValues(column, { how: "last" }), having = numbersOf(Int32Array, size, (_, index) => index).filter((index) => !Number.isNaN(values[index]));
      byAmount.set(column.id, own = { values, order: numbersOf(Int32Array, orderOf(numbersOf(Float64Array, having, (index) => values[index])), (place) => having[place]) });
    }
    return own;
  };
  for (let step = 0; step < width; step++) {
    if (cases[step] < FEWEST_CASES || cases[step] > 0.8 * size || !asked(names[ids[step]])) continue;
    // The step it has to be done before: the last of those nearly every case with it goes on to.
    const after = new Int32Array(width);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) { const row = index * width, own = first[row + step]; if (!Number.isNaN(own)) for (let b = 0; b < width; b++) if (first[row + b] >= own) after[b]++; } });
    const onward = ids.map((_, b) => b).filter((b) => b !== step && after[b] >= 0.8 * cases[step] && cases[b] > 1.2 * cases[step]).sort((x, y) => place[y] - place[x]);
    // Round LM-C381: an approval has to be there before the order goes out, not only before it is paid: 12 went out without it, and the 5 of them approved days later were said of nowhere.
    const next = (allows(names[ids[step]]) ? onward.filter((b) => tooLate(names[ids[b]]) > 0).pop() : undefined) ?? onward[0];
    if (next === undefined) continue;
    const reached: number[] = [], did = new Uint8Array(size), there = new Uint8Array(size);
    for (let index = 0; index < size; index++) if (whole[index] && !Number.isNaN(first[index * width + next])) { reached.push(index); there[index] = 1; did[index] = Number(first[index * width + step] <= first[index * width + next]); }
    const rule = { kind: "before" as const, a: names[ids[step]], b: names[ids[next]] }, own: Found[] = [];
    const add = (when: CaseRule["when"], holds: (index: number) => boolean) => { const broken = reached.filter((index) => holds(index) && !did[index]); if (broken.length) own.push({ rule: { ...rule, when }, broken, weight: -broken.length }); };
    for (const column of table.amounts?.columns ?? []) {
      if (column.against) continue;
      const { values, order } = ordered(column), from = boundOf(order.filter((index) => there[index]), values, did);
      if (from !== null) add({ column: column.id, test: "from", value: String(from) }, (index) => values[index] >= from);
    }
    for (const { id, list, items, of, holding } of lists) {
      const counts = items.map(() => [0, 0]), all = [0, 0];
      for (const index of reached) { all[did[index]]++; if (of[index] >= 0) for (const item of holding[of[index]]) counts[item][did[index]]++; }
      counts.forEach(([no, yes], item) => { if (isPart(yes, yes + no, all[1] - yes, all[0] + all[1] - yes - no)) add({ column: id, test: "holds", value: items[item], list }, (index) => of[index] >= 0 && holding[of[index]].includes(item)); });
    }
    for (const [id, column] of table.columns ?? []) {
      if (!column.tells || lists.some((own) => own.id === id)) continue;
      const counts = column.values.map(() => [0, 0]);
      for (const index of reached) if (column.of[index] !== NO_VALUE) counts[column.of[index]][did[index]]++;
      const all = counts.reduce((sum, [no, yes]) => [sum[0] + no, sum[1] + yes], [0, 0]);
      counts.forEach(([no, yes], value) => { if (isPart(yes, yes + no, all[1] - yes, all[0] + all[1] - yes - no)) add({ column: id, test: "is", value: column.values[value] }, (index) => column.of[index] === value); });
    }
    found.push(...apart(own, 1));
    yield;
  }
  return apart(found, 2);
}

/** Nearly all of the cases it is for do the step, and hardly any of the others. */
const isPart = (did: number, of: number, didElse: number, elsewhere: number) =>
  of >= FEWEST_CASES && elsewhere >= FEWEST_CASES && did < of && of - did <= PART_EXCEPTIONS * of && didElse <= ELSEWHERE * elsewhere;

/** `cases`: from the lowest amount up. The amount from which on the cases do the step, as round as the log allows; null where none tells them apart. */
function boundOf(cases: Int32Array, values: Float64Array, did: Uint8Array): number | null {
  const doing = cases.reduce((sum, index) => sum + did[index], 0);
  let best = -1, fewest = Infinity, below = 0;
  for (let at = 0; at < cases.length; at++) {
    if (at > 0 && values[cases[at]] > values[cases[at - 1]]) {
      // Doing it below the bound, and leaving it out above.
      const wrong = below + (cases.length - at) - (doing - below);
      if (wrong < fewest) { fewest = wrong; best = at; }
    }
    below += did[cases[at]];
  }
  if (best < 0) return null;
  let under = 0;
  for (let at = 0; at < best; at++) under += did[cases[at]];
  return isPart(doing - under, cases.length - best, under, best) ? roundest(values[cases[best - 1]], values[cases[best]]) : null;
}

/** The number with the fewest digits above `low` and up to `high`. */
export function roundest(low: number, high: number): number {
  for (let size = 10 ** Math.ceil(Math.log10(Math.max(Math.abs(high), 1e-6))); size > 1e-9; size /= 10) for (const step of [size, size / 2]) {
    const round = Math.floor(high / step + 1e-9) * step;
    if (round > low) return Number(round.toPrecision(12));
  }
  return high;
}

/** Two steps that are hardly ever done by one person: whoever enters it does not approve it. */
function* peopleSlices(traces: readonly Trace[], { names }: FlatCases, { ids, place, cases }: Steps, always = false): Slices<Found[]> {
  const width = ids.length, of = new Map(ids.map((step, at) => [step, at])), people = new Set<number>();
  const both = new Int32Array(width * width), same = new Int32Array(width * width), byWhom: Map<number, { did: number }>[] = ids.map(() => new Map()), withWhom = new Int32Array(width);
  // Round NA: each name is read once, not at each of its steps; and who did which step is kept for the pairs below:
  // from starts[case] on the step (its place in `ids`) and the number of whoever did it.
  const read = new Map<string, { of: number; system: boolean }>(), numbers = new Map<string, number>(), starts = new Int32Array(traces.length + 1), done = placeList(), doers = placeList();
  const whoIs = (resource: string) => {
    let known = read.get(resource);
    if (!known) {
      const name = resource.trim().toLowerCase();
      let number = numbers.get(name);
      if (number === undefined) numbers.set(name, number = numbers.size);
      read.set(resource, known = { of: number, system: aSystem(resource) });
      if (!known.system) people.add(number);
    }
    return known;
  };
  const doer = doerIn(traces);
  // Round NW: whoever did a step in the case being read is nearly always one: only where there are more is a list made of them.
  const who = new Int32Array(width).fill(-1), more = new Map<number, number[]>(), met: number[] = [];
  const didIt = (at: number, person: number) => who[at] === person || (more.get(at)?.includes(person) ?? false);
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      for (const at of met) who[at] = -1;
      met.length = 0;
      if (more.size) more.clear();
      const own = stepsIn(traces[index]);
      for (let event = 0; event < own.length; event++) {
        const at = of.get(own[event]), resource = at === undefined ? undefined : doer(index, event);
        if (at === undefined || !resource) continue;
        const person = whoIs(resource);
        done.push(at); doers.push(person.of);
        if (person.system || didIt(at, person.of)) continue;
        if (who[at] < 0) { who[at] = person.of; met.push(at); withWhom[at]++; } else more.set(at, [...more.get(at) ?? [], person.of]);
        const known = byWhom[at].get(person.of);
        if (known) known.did++; else byWhom[at].set(person.of, { did: 1 });
      }
      starts[index + 1] = done.length;
      for (let one = 0; one < met.length; one++) for (let other = 0; other < met.length; other++) {
        const a = met[one], b = met[other];
        if (a >= b) continue;
        both[a * width + b]++;
        if (didIt(b, who[a]) || more.get(a)?.some((person) => didIt(b, person))) same[a * width + b]++;
      }
    }
  });
  if (people.size < 3) return [];
  const pairs: { a: number; b: number; weight: number; chance: number }[] = [];
  for (let a = 0; a < width; a++) for (let b = a + 1; b < width; b++) {
    const cases = both[a * width + b], one = same[a * width + b], [first, second] = place[a] <= place[b] ? [a, b] : [b, a];
    if (cases < FEWEST_CASES || (always ? one > 0 : !one || one > 2 * EXCEPTIONS * cases)) continue;
    // By chance as many as the people who do both steps would do, were the cases dealt out at random.
    let chance = 0;
    for (const [person, { did }] of byWhom[a]) chance += did / withWhom[a] * (byWhom[b].get(person)?.did ?? 0) / withWhom[b] * cases;
    const checks = APPROVAL.test(names[ids[second]]);
    if (always ? chance >= EXPECTED : checks || (chance >= 15 && one <= chance / 3)) pairs.push({ a: first, b: second, chance, weight: (checks ? 2 : 0) + (APPROVAL.test(names[ids[first]]) ? 0 : 1) - place[first] });
  }
  if (always) return pairs.sort((x, y) => y.weight - x.weight).slice(0, MOST_APART).map(({ a, b, weight, chance }) => ({ rule: { kind: "people", a: names[ids[a]], b: names[ids[b]] }, broken: [], chance, weight }));
  const doneAt = done.all(), doersAt = doers.all();
  const oneDidBoth = (index: number, a: number, b: number) => {
    for (let one = starts[index]; one < starts[index + 1]; one++) if (doneAt[one] === a) for (let other = starts[index]; other < starts[index + 1]; other++) if (doneAt[other] === b && doersAt[other] === doersAt[one]) return true;
    return false;
  };
  const found: Found[] = [];
  for (const { a, b, weight, chance } of pairs.sort((x, y) => y.weight - x.weight).slice(0, 20)) {
    const broken: number[] = [];
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) if (oneDidBoth(index, a, b)) broken.push(index); });
    found.push({ rule: { kind: "people", a: names[ids[a]], b: names[ids[b]] }, broken, chance, weight: weight + cases[b] / traces.length });
  }
  return apart(found, 2);
}

/** A payment made more than once in a few cases. */
function* onceSlices({ names, offsets, steps, ids: cases }: FlatCases, { ids }: Steps): Slices<Found[]> {
  const found: Found[] = [];
  for (const step of ids) {
    if (!PAYMENT.test(names[step]) || APPROVAL.test(names[step])) continue;
    const broken: number[] = [];
    let having = 0;
    yield* inChunks(cases.length, (from, to) => { for (let index = from; index < to; index++) { let times = 0; for (let at = offsets[index]; at < offsets[index + 1]; at++) if (steps[at] === step) times++; if (times) having++; if (times > 1) broken.push(index); } });
    if (broken.length && broken.length <= EXCEPTIONS * having) found.push({ rule: { kind: "once", a: names[step], b: "" }, broken, weight: 0 });
  }
  return apart(found, 1);
}

const NUMBERED = /\d/, DATE = /^\d{1,4}[-./]\d{1,2}[-./]\d{1,4}|^\d{1,2}:\d{2}|^\d+[.,]\d{1,3}$/;
/** Cases read to find the columns that number something. */
const SAMPLED = 300;

/** Round LM-C339: where somebody lives or is reached: "No two cases with the same ADDRESS" was made a rule of building permits, though a house may need two. */
const WHERE_OR_WHOM = /address|adresse|anschrift|stra(?:ss|ß)e|street|direcci[oó]n|domicilio|indirizzo|endere[cç]o|adres|phone|telefon|tel[eé]fono|mobile|e-?mail|correo/iu;

/** A document's number that a few cases share: the same invoice entered twice. */
function* repeatedIdSlices(traces: readonly Trace[], table: FlatCases): Slices<Found[]> {
  const every = Math.max(1, Math.floor(traces.length / SAMPLED)), seen = new Map<string, { value: string; cases: number; changes: number; numbered: number }>();
  for (let index = 0; index < traces.length; index += every) {
    const trace = traces[index], own = new Map<string, string>(), changed = new Set<string>();
    for (const [key, value] of Object.entries(trace.attributes ?? {})) if (value && key !== "concept:name") own.set(`case:${key}`, value);
    for (const event of trace.events) for (const [key, value] of Object.entries(event.attributes ?? {})) if (value) { const id = `event:${key}`, before = own.get(id); if (before === undefined) own.set(id, value); else if (before !== value) changed.add(id); }
    for (const [id, value] of own) {
      const column = seen.get(id) ?? { value, cases: 0, changes: 0, numbered: 0 };
      column.cases++; if (changed.has(id)) column.changes++; if (NUMBERED.test(value) && value.length >= 4 && !DATE.test(value) && value !== trace.case_id) column.numbered++;
      seen.set(id, column);
    }
  }
  const steady = [...seen].filter(([, { cases, changes }]) => cases >= 20 && changes <= 0.02 * cases);
  const amounts = new Set((table.amounts?.columns ?? []).filter((column) => column.likely).map((column) => column.id)), found: Found[] = [];
  for (const [id] of steady.filter(([id, { cases, numbered }]) => !amounts.has(id) && !amountNamed(columnLabel(id)) && !measureNamed(columnLabel(id)) && !WHERE_OR_WHOM.test(columnLabel(id)) && numbered >= 0.95 * cases).slice(0, 8)) {
    const groups = new Map<string, number[]>();
    let having = 0;
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) { const value = caseText(traces[index], id).toLowerCase(); if (!value) continue; having++; const group = groups.get(value); if (group) group.push(index); else groups.set(value, [index]); } });
    const twice = [...groups.values()].filter((group) => group.length > 1);
    if (having < FEWEST_CASES || !twice.length || twice.reduce((sum, group) => sum + group.length, 0) > EXCEPTIONS * having) continue;
    // Another column most of them share, but not all, tells the same document from the same number by chance (each supplier numbers its own).
    let beside: { id: string; share: number } | null = null;
    for (const [other] of steady) {
      if (other === id) continue;
      const share = twice.filter((group) => { const [first, ...rest] = group.map((index) => caseText(traces[index], other)); return first !== "" && rest.includes(first); }).length / twice.length;
      const alike = steadyChance(traces, other, every);
      if (share >= 0.5 && share < 1 && share >= 3 * alike && (!beside || share - alike > beside.share)) beside = { id: other, share: share - alike };
    }
    const columns = beside ? [id, beside.id] : [id], broken = twice.flat().sort((x, y) => x - y);
    found.push({ rule: { kind: "unlike", a: "", b: "", columns }, broken, weight: /invoice|rechnung|factur|faktur|reference|referenz|beleg|document/iu.test(columnLabel(id)) ? 1 : 0 });
  }
  return apart(found, 1);
}

/** How often two cases have the same value in a column by chance. */
function steadyChance(traces: readonly Trace[], id: string, every: number): number {
  const counts = new Map<string, number>();
  let all = 0;
  for (let index = 0; index < traces.length; index += every) { const value = caseText(traces[index], id); if (value) { counts.set(value, (counts.get(value) ?? 0) + 1); all++; } }
  let chance = 0;
  for (const count of counts.values()) chance += count * (count - 1);
  return all > 1 ? chance / (all * (all - 1)) : 1;
}

/** A rule kept by most cases but not by those with one value (`item`). */
export interface TurnedRule { result: RuleResult; item: OutcomeStandOut; }

/**
 * Round LM-C192: the usual order of two steps that the cases with one value take the other way round (turned-orders.ts).
 * "In short" says of 49% of the orders for services that the invoice came before the goods and links to the rules, which
 * said that nothing stands out: too many cases do it for the few exceptions looked for above.
 */
export function* turnedRuleSlices(traces: readonly Trace[], table: FlatCases, running: Uint8Array, cut: readonly string[], turned: readonly OutcomeStandOut[]): Slices<TurnedRule[]> {
  const found: TurnedRule[] = [];
  for (const item of turned) {
    const { step, before } = item;
    if (before === undefined) continue;
    const [result] = yield* ruleResultSlices(traces, table, running, [{ kind: "before", a: table.names[before], b: table.names[step] }], cut);
    if (result?.kept.missed && result.kept.missed < result.kept.met) found.push({ result, item });
  }
  return found;
}

/** Those of `suggested` not set already, nor breaking the same cases as one that is. */
export function newSuggestions(suggested: readonly RuleResult[], set: readonly RuleResult[]): RuleResult[] {
  const keys = new Set(set.map(({ rule }) => ruleKey(rule)));
  return suggested.filter((item) => !keys.has(ruleKey(item.rule)) && !set.some((other) => other.kept.missed > 0 && nearlySame(other.broken, item.broken)));
}

