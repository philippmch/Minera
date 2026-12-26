// Round LM-C114: whom the cases wait for.
//
// The Resources table said how much each person does and how long the cases take that they had a hand in, which is long
// for whoever comes last in a long process and says nothing of them. What a manager asks is where a case lies: with the
// town hall for four weeks, with the grid operator for five, with one approver for three days and with the others for one.
// So the time of each case is given, piece by piece, to whoever does the step the piece ends with.
import { compareMedians, type SpanMeasure } from "./attribute-breakdown";
import { kindColumns } from "./case-columns";
import { alikeInSize, countsOfCases } from "./case-counts";
import type { ComparisonText } from "./compare";
import { helped, type HelpWanted } from "./finding-help";
import type { FlatCases } from "./flat-cases";
import { handsNextSlices, type HandsNext } from "./hands-next";
import { handsOverSlices } from "./hands-over";
import type { LogCases } from "./over-time";
import { shareText } from "./share-words";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { middleOf } from "./timing-overview";
import { ascending, inOrder } from "./sorted";

/**
 * Calls `visit` for every piece of a finished case's time, with the place of the event it ends with, and how much of it the
 * case waited for that step to start. Round LM-C174: all of it where the log knows no starts; NaN for the step a case
 * starts with, which nothing waits for. A recovery room was said to keep patients waiting for as long as it looked after them.
 */
export function* caseWaitPieces({ offsets, ends, starts, ids }: FlatCases, running: Uint8Array, measure: SpanMeasure, visit: (event: number, seconds: number, waited: number) => void): Slices<void> {
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index]) continue;
    let until = NaN;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const end = ends[at];
      if (Number.isNaN(end)) continue;
      const first = Number.isNaN(until);
      if (first) { until = starts && starts[at] < end ? starts[at] : end; if (until === end) continue; }
      const seconds = Math.max(0, measure(until, Math.max(until, end)));
      visit(at, seconds, first ? NaN : starts && starts[at] < end ? Math.min(seconds, starts[at] > until ? Math.max(0, measure(until, starts[at])) : 0) : seconds);
      until = Math.max(until, end);
    }
  } });
}

export interface StepWait { step: number; times: number; /** Seconds in all, and of the middle one. */ sum: number; typical: number; }
export interface ResourceWait { times: number; sum: number; typical: number; /** The steps waited for, the most time first. */ steps: readonly StepWait[]; /** Round LM-C174: the time of the cases that goes by while they work on them, where the log says when steps start. */ work?: { times: number; sum: number; typical: number }; }
/** Who keeps a step waiting longer than the others who do it: the slowest first. */
export interface SlowHands { step: number; people: readonly { name: string; typical: number; times: number }[]; others: number; /** Round LM-C136: the part of all the cases' time that goes by for that. */ lost?: number; /** Round LM-C139: it is the work itself that takes longer, not the wait for it: the times are those of the work. */ work?: true; /** Round LM-C183: it is the wait after the step they do, not the one before it (hands-over.ts). */ after?: true; }
export interface ResourceWaits {
  /** The time of all finished cases (seconds), what of it goes by waiting for steps that name nobody, what of it is work on them (0 where the log knows no starts), and by the resource's name in small letters. */
  total: number; nobody: number; worked: number;
  of: ReadonlyMap<string, ResourceWait>;
  slow: readonly SlowHands[];
  /** Round LM-C117: after whose work the cases go on otherwise than after the others' (hands-next.ts). */
  next: readonly HandsNext[];
}

/** Steps told of whose doers differ, people named for each. */
const STEPS_TOLD = 3, PEOPLE_TOLD = 3;
/** The part of all the cases' time that goes by for their being slower, at least. */
const LEAST_LOST = 0.003;
/** Round LM-C139: the part of somebody's longer times that must be left beside others who come from the same step, and the times of others to hold them against. */
const STAYS = 0.5, BESIDE = 5;

function* waitsOf({ table, running }: Pick<LogCases, "table" | "running">, measure: SpanMeasure, apart: ReadonlySet<string>, systems: ReadonlySet<string>): Slices<ResourceWaits | null> {
  const { people, steps, names } = table;
  if (!people) return null;
  const lists = new Map<number, number[]>(), waited = table.starts ? new Map<number, number[]>() : lists, working = new Map<number, number[]>(), width = names.length;
  const put = (map: Map<number, number[]>, key: number, seconds: number) => { const list = map.get(key); if (list) list.push(seconds); else map.set(key, [seconds]); };
  let total = 0, nobody = 0, worked = 0;
  yield* caseWaitPieces(table, running, measure, (at, seconds, wait) => {
    const who = people.of[at], work = seconds - (Number.isNaN(wait) ? 0 : wait);
    total += seconds; worked += work;
    if (who < 0) { nobody += seconds - work; return; }
    const key = who * width + steps[at];
    put(lists, key, seconds);
    if (waited === lists) return;
    if (!Number.isNaN(wait)) put(waited, key, wait);
    if (work > 0) put(working, who, work);
  });
  if (!(total > 0)) return null;
  const own = new Map<number, { all: Float64Array[]; steps: StepWait[] }>(), waitFor = (who: number, step: number, sorted: Float64Array) => {
    let entry = own.get(who);
    if (!entry) own.set(who, entry = { all: [], steps: [] });
    entry.all.push(sorted);
    entry.steps.push({ step, times: sorted.length, sum: sorted.reduce((sum, value) => sum + value, 0), typical: middleOf(sorted) });
  }, byStep = new Map<number, { who: number; sorted: Float64Array }[]>();
  let compared = 0;
  for (const [key, list] of lists) {
    const who = Math.floor(key / width), step = key % width, sorted = ascending(list);
    if (waited === lists) waitFor(who, step, sorted);
    // A robot's approvals in a second make no one slow, nor does what a customer takes.
    if (!apart.has(people.names[who])) { byStep.set(step, [...byStep.get(step) ?? [], { who, sorted }]); compared++; }
    yield;
  }
  if (waited !== lists) for (const [key, list] of waited) { waitFor(Math.floor(key / width), key % width, ascending(list)); yield; }
  const of = new Map<string, ResourceWait>();
  for (const who of new Set([...own.keys(), ...working.keys()])) {
    const { all, steps: done } = own.get(who) ?? { all: [], steps: [] }, sorted = all.length === 1 ? all[0] : inOrder(joined(all)), work = working.get(who);
    of.set(people.names[who], { times: sorted.length, sum: done.reduce((sum, item) => sum + item.sum, 0), typical: sorted.length ? middleOf(sorted) : 0, steps: done.sort((a, b) => b.sum - a.sum || a.step - b.step),
      ...(work ? { work: { times: work.length, sum: work.reduce((sum, value) => sum + value, 0), typical: middleOf(ascending(work)) } } : {}) });
    yield;
  }
  const slow: (SlowHands & { weight: number })[] = [], found: { step: number; others: number; weight: number; people: { who: number; typical: number; times: number }[] }[] = [];
  for (const [step, doers] of byStep) {
    if (doers.length < 2) continue;
    const all = inOrder(joined(doers.map(({ sorted }) => sorted)));
    const longer = doers.flatMap(({ who, sorted }) => { const found = compareMedians(all, sorted, true, compared); return found && found.median > found.othersMedian ? [{ who, sorted, typical: found.median }] : []; });
    yield;
    const rest = doers.filter(({ who }) => !longer.some((item) => item.who === who)), others = middleOf(inOrder(joined(rest.map(({ sorted }) => sorted))));
    // Beside the ones who are quicker, all of the usual ones are slow: that is not told of them.
    const told = longer.filter(({ typical }) => typical > others);
    if (!told.length || !rest.length || told.length > rest.length + 1) continue;
    const weight = told.reduce((sum, { typical, sorted }) => sum + (typical - others) * sorted.length, 0);
    // Round LM-C115: two minutes more for a blood test, where visits take four hours, hold nothing up.
    if (weight < LEAST_LOST * total) continue;
    found.push({ step, others, weight, people: told.sort((a, b) => b.typical - a.typical).map(({ who, typical, sorted }) => ({ who, typical, times: sorted.length })) });
  }
  // Round LM-C139: whoever loses leads after the proposal, where the others lose them after the first call, is not slower
  // than they are: held against each other are the times from the same step. Where the work's own start is known, a wait
  // is no wait where the operation itself takes longer.
  // Round LM-C140: nor is a surgeon slow whose operations are all hips: held against each other are the cases of one kind,
  // column by column. Where nobody else has that kind it is the kind that takes longer, and Cases by attribute says so.
  // Round LM-C205: nor is a radiologist who is given the large scans: held against each other are the cases with as much to do.
  if (found.length) {
    const { starts, offsets, columns } = table, kinds = [...kindColumns(columns, people.names), ...countsOfCases(table.amounts).flatMap(({ sizes }) => { const of = alikeInSize(sizes); return of ? [{ of }] : []; })];
    interface Done { who: number[]; seconds: number[]; before: number[]; cases: number[]; work: Map<number, number[]>; waited: Map<number, number[]>; }
    const asked = new Map(found.map(({ step }): [number, Done] => [step, { who: [], seconds: [], before: [], cases: [], work: new Map(), waited: new Map() }]));
    let index = 0;
    yield* caseWaitPieces(table, running, measure, (at, seconds, wait) => {
      const step = asked.get(steps[at]), who = people.of[at];
      if (!step || who < 0 || apart.has(people.names[who])) return;
      while (offsets[index + 1] <= at) index++;
      step.who.push(who); step.seconds.push(seconds); step.cases.push(index); step.before.push(at > offsets[index] ? steps[at - 1] : -1);
      if (starts && starts[at] < table.ends[at]) put(step.work, who, Math.max(0, measure(starts[at], table.ends[at])));
      if (starts && !Number.isNaN(wait)) put(step.waited, who, wait);
    });
    const typical = (lists: readonly number[][]) => middleOf(ascending(lists.flat()));
    for (const { step, others, weight, people: told } of found) {
      const { who, seconds, before, cases, work, waited } = asked.get(step)!, slower = new Set(told.map((person) => person.who));
      const rest = (of: ReadonlyMap<number, number[]>) => [...of].flatMap(([doer, list]) => slower.has(doer) ? [] : [list]);
      let stays = told;
      const byKind: ((at: number) => number)[] = [(at) => before[at], ...kinds.map(({ of }) => (at: number) => of[cases[at]])];
      for (const kindOf of byKind) {
        if (!stays.length) break;
        const strata = new Map<number, Map<number, number[]>>();
        yield* inChunks(who.length, (from, to) => { for (let at = from; at < to; at++) {
          let doers = strata.get(kindOf(at));
          if (!doers) strata.set(kindOf(at), doers = new Map());
          put(doers, who[at], seconds[at]);
        } });
        stays = stays.filter((person) => {
          let beside = 0;
          for (const doers of strata.values()) {
            const own = doers.get(person.who), usual = own ? rest(doers) : [];
            if (own && usual.reduce((sum, list) => sum + list.length, 0) >= BESIDE) beside += own.length * (typical([own]) - typical(usual));
          }
          return beside >= STAYS * person.times * (person.typical - others);
        });
      }
      yield;
      if (!stays.length) continue;
      const lost = stays.length === told.length ? weight : stays.reduce((sum, person) => sum + (person.typical - others) * person.times, 0);
      const worked = rest(work), usual = worked.length ? typical(worked) : NaN;
      const working = stays.flatMap((person) => { const own = work.get(person.who), took = own ? typical([own]) : NaN; return took - usual >= STAYS * (person.typical - others) ? [{ ...person, typical: took }] : []; });
      const inWork = working.length === stays.length;
      // Round LM-C174: a wait ends where the work starts, so its times are those until then.
      const waits = rest(waited), idle = waits.length ? typical(waits) : NaN, waiting = inWork || !waited.size ? stays : stays.flatMap((person) => { const own = waited.get(person.who), typically = own ? typical([own]) : NaN; return typically > idle ? [{ ...person, typical: typically }] : []; });
      if (!waiting.length) continue;
      slow.push({ step, weight: lost, others: inWork ? usual : waited.size ? idle : others, people: (inWork ? working : waiting).map(({ who, ...person }) => ({ name: people.names[who], ...person })), ...(inWork ? { work: true } as const : {}) });
      yield;
    }
  }
  const later = yield* handsOverSlices({ table, running }, measure, apart, total);
  return { total, nobody, worked, of, next: yield* handsNextSlices(table, running, apart, systems), slow: [...slow.map(({ weight, ...item }) => ({ ...item, lost: weight / total })), ...later].sort((a, b) => b.lost - a.lost).slice(0, STEPS_TOLD) };
}

function joined(parts: readonly Float64Array[]): Float64Array {
  const all = new Float64Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; }
  return all;
}

const shared = sharedSlices<ResourceWaits | null>();
/** `apart`: the systems and those outside, whose times are not held against the staff's (names in small letters); `systems`: of them the systems, whose work may have to be done again. */
export const resourceWaitSlices = (cases: Pick<LogCases, "table" | "running">, measure: SpanMeasure, apart: readonly string[] = [], systems: readonly string[] = [], wanted?: HelpWanted): Slices<ResourceWaits | null> =>
  shared(cases.table, [measure, cases.running, [...apart].sort().join("\n"), [...systems].sort().join("\n")], () => {
    const own = () => waitsOf(cases, measure, new Set(apart), new Set(systems));
    return wanted && !apart.length && !systems.length ? helped("hands", wanted, own) : own();
  });

/** Shares of the time a resource must have to be named, the first one and the next. */
const FIRST = 0.15, NEXT = 0.1, NAMED = 3;
/** Round LM-C150: four people with a quarter of the time each hold nothing up: the first must have this many times the share of the average one. */
const ABOVE_ALL = 1.25;
/** The part of the time spent waiting for someone that must go by before one of their steps for that one to be named. */
const MOST = 0.5;
const listed = (parts: readonly ComparisonText[][]): ComparisonText[] => parts.flatMap((part, at) => at ? [at === parts.length - 1 ? " and " : ", ", ...part] : part);

/** "Of the time cases take, 24% goes by waiting for Mairie (typically 26 days each time), 21% for Client (10 days) and 17% for Enedis (31 days)." Null where the time is spread over many. */
export function longestWaitedSentence(waits: ResourceWaits, resources: readonly string[], names: readonly string[], duration: (seconds: number) => string): ComparisonText[] | null {
  const all = resources.flatMap((name) => { const wait = waits.of.get(name.trim().toLowerCase()); return wait?.times ? [{ name, wait, share: wait.sum / waits.total }] : []; }).sort((a, b) => b.share - a.share);
  if (all.length < 3 || all[0].share < Math.max(FIRST, ABOVE_ALL * all.reduce((sum, { share }) => sum + share, 0) / all.length)) return null;
  // A batch user that matches invoices at night and pays them when they are due: the wait is the one for the payment.
  const long = ({ steps, sum, typical }: ResourceWait, each: string) => { const [top] = steps, one = steps.length > 1 && top.sum >= MOST * sum && duration(top.typical) !== duration(typical); return `(${one ? `before “${names[top.step]}” ` : ""}${each && "typically "}${duration(one ? top.typical : typical)}${each})`; };
  const [first, ...rest] = all.filter(({ share }) => share >= NEXT).slice(0, NAMED), share = (value: number) => shareText(value * waits.total, waits.total);
  return ["Of the time cases take, ", ...listed([
    [{ b: `${share(first.share)} goes by waiting for ${first.name}` }, ` ${long(first.wait, " each time")}`],
    ...rest.map((item): ComparisonText[] => [`${share(item.share)} for `, { b: item.name }, ` ${long(item.wait, "")}`]),
  ]), "."];
}

/** Round LM-C174: work on the cases below this share of their time is not told of. */
const WORKED = 0.03;
/** "Of the time cases take, 68% is work on them and 32% waiting. Most of the work is done by PACU (31% of the time, typically 75 minutes each time)." Null where the log knows no starts, or hardly any work. */
export function workedSentence({ total, worked, of }: ResourceWaits, resources: readonly string[], duration: (seconds: number) => string): ComparisonText[] | null {
  if (!(worked >= WORKED * total)) return null;
  const doers = resources.flatMap((name) => { const work = of.get(name.trim().toLowerCase())?.work; return work ? [{ name, work }] : []; }).sort((a, b) => b.work.sum - a.work.sum), [first] = doers, share = (seconds: number) => shareText(seconds, total);
  const most = doers.length > 2 && first.work.sum >= FIRST * total && first.work.sum >= ABOVE_ALL * doers.reduce((sum, { work }) => sum + work.sum, 0) / doers.length;
  return ["Of the time cases take, ", { b: `${share(worked)} is work on them` }, ` and ${share(total - worked)} waiting.`, ...(most ? [" The largest part of the work is that of ", { b: first.name }, ` (${share(first.work.sum)} of the time, typically ${duration(first.work.typical)} each time).`] : [])];
}

/** Whether two findings are of the same people: "“Claim approved” waits longer for R. Quist", and so does "“Claim rejected”". */
const samePeople = (a: SlowHands, b: SlowHands) => a.people.length === b.people.length && a.people.every(({ name }) => b.people.some((other) => other.name === name));

/** Round LM-C136: who keeps which steps waiting, a sentence for the same people at several steps: "R. Quist also keeps “Claim rejected” waiting longer (typically 5.8 days, the others 2 days)." */
export function slowHandsSentences(slow: readonly SlowHands[], resources: readonly string[], names: readonly string[], duration: (seconds: number) => string): ComparisonText[][] {
  const out: { first: SlowHands; more: SlowHands[] }[] = [];
  for (const item of slow) { const same = item.people.length === 1 ? out.find(({ first }) => first.work === item.work && first.after === item.after && samePeople(first, item)) : undefined; if (same) same.more.push(item); else out.push({ first: item, more: [] }); }
  return out.map(({ first, more }) => [...slowHandsSentence(first, resources, names, duration),
    ...(more.length ? [first.after ? ` So they do after ${listedText(more.map(({ step, people: [{ typical }], others }) => `“${names[step]}” (${duration(typical)}, after the others ${duration(others)})`))}.` : ` So does ${listedText(more.map(({ step, people: [{ typical }], others }) => `“${names[step]}” (${duration(typical)}, the others ${duration(others)})`))}.`] : [])]);
}
const listedText = (parts: readonly string[]) => parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];

/**
 * "“Approved by manager” waits for Hayes (typically 2.9 days) and Imrie (2.8 days) longer than for the others who do it (1.3 days).",
 * "After “Enhanced check” by R. Quist (typically 4.3 days), the next step comes later than after the others who do it (1.6 days)."
 */
export function slowHandsSentence({ step, people, others, work, after }: SlowHands, resources: readonly string[], names: readonly string[], duration: (seconds: number) => string): ComparisonText[] {
  const shown = people.slice(0, PEOPLE_TOLD), more = people.length - shown.length, spelled = (name: string) => resources.find((resource) => resource.trim().toLowerCase() === name) ?? name;
  if (after) return [`After “${names[step]}” by `, ...listed([...shown.map(({ name, typical }, at): ComparisonText[] => [{ b: spelled(name) }, ` (${at ? "" : "typically "}${duration(typical)})`]), ...(more ? [[`${more} more`]] : [])]), ", ", { b: "the next step comes later" }, ` than after the others who do it (${duration(others)}).`];
  return [`“${names[step]}” ${work ? "takes longer with" : "waits longer for"} `, ...listed([
    ...shown.map(({ name, typical }, at): ComparisonText[] => [{ b: spelled(name) }, ` (${at ? "" : "typically "}${duration(typical)})`]),
    ...(more ? [[`${more} more`]] : []),
  ]), ` than ${work ? "with" : "for"} the others who do it (${duration(others)}).`];
}
