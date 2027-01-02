// Round LM-C109: of the cases that break a rule (case-rules.ts): what happened in each and when, who did it, which
// cases do so most often and since when. A rule is broken by one case in a hundred: the shares are compared by how
// likely as many would be by chance, not by the five points two groups must differ by elsewhere.

import { saysNothing } from "./attribute-breakdown";
import type { ChosenAmount } from "./case-amounts";
import { NO_VALUE } from "./case-columns";
import { calendarSeconds } from "./calendar-seconds";
import { carriedOverSlices } from "./carried-over";
import { caseSpanSlices, everyGroup, startGroupingSlices } from "./case-groups";
import { LATER, personOfBoth, ruleWords, whenWords, WITHOUT, caseText, type RuleResult } from "./case-rules";
import type { EarlyFinding } from "./rule-suggestions";
import { MET, MISSED, OPEN, type TargetCount } from "./case-target";
import { errorsAmong, logFactorial } from "./chance";
import type { FlatCases } from "./flat-cases";
import { clockWall, type LogClock } from "./log-clock";
import { onlyOpen } from "./still-open";
import type { SheetCell, SheetTable } from "./sheet-export";
import type { Slices } from "./slices";
import { sharesApart, type ComparisonText } from "./compare";
import type { Trace } from "./types";

/** What a case did against a rule. */
export interface Breach {
  /** The case, by index. */
  index: number;
  /** "no “Approved”", "“Approved” 4 days later", "J. Moreau", "3 times". */
  what: string;
  /** When it was broken (ms), NaN where no time tells. */
  at: number;
  /** Who did the step it was broken with; "" where nobody is named, or it is no step. */
  who: string;
}

const count = (value: number) => value.toLocaleString("en-US");
/** Other cases named in full beside one with the same values. */
const NAMED = 3;

/** What each case that breaks `result`'s rule did, the latest first; those with the same values stand together. */
export function breaches({ rule, broken, how, groups }: RuleResult, traces: readonly Trace[], table: FlatCases, duration: (seconds: number) => string): Breach[] {
  const { names, offsets, steps, ends, starts, ids } = table, a = names.indexOf(rule.a), b = names.indexOf(rule.b);
  const doer = (index: number, step: number, which: "first" | "last") => {
    let found = "";
    for (const event of traces[index].events) if (event.activity === step && event.resource) { found = event.resource; if (which === "first") break; }
    return found;
  };
  const found = broken.map((index): Breach => {
    let firstA = -1, lastA = -1, secondA = -1, timesA = 0, firstB = -1, last = -1;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      if (steps[at] === a) { timesA++; if (firstA < 0) firstA = at; else if (secondA < 0) secondA = at; lastA = at; }
      if (steps[at] === b && firstB < 0) firstB = at;
      if (last < 0 || !(ends[at] < ends[last])) last = at;
    }
    const time = (at: number) => at < 0 ? NaN : ends[at];
    switch (rule.kind) {
      case "before": {
        const begun = starts && !Number.isNaN(starts[firstB]) ? starts[firstB] : time(firstB), late = (time(firstA) - begun) / 1000;
        return { index, at: begun, who: doer(index, b, "first"), what: how![index] === WITHOUT ? `no “${rule.a}”` : late > 0 ? `“${rule.a}” ${duration(late)} later` : `“${rule.a}” later` };
      }
      case "has": return { index, at: time(last), who: "", what: last < 0 ? "no steps" : `ended with “${names[steps[last]]}”` };
      case "after": return { index, at: time(lastA), who: doer(index, a, "last"), what: last === lastA || last < 0 ? "ended there" : `ended with “${names[steps[last]]}”` };
      case "people": { const who = personOfBoth(traces[index], a, b); return { index, at: Math.max(...[firstA, firstB].map(time)), who, what: `both by ${who}` }; }
      case "never": return { index, at: Math.max(...[firstA, firstB].map(time)), who: doer(index, time(firstA) > time(firstB) ? a : b, "first"), what: `“${time(firstA) > time(firstB) ? rule.b : rule.a}”, then “${time(firstA) > time(firstB) ? rule.a : rule.b}”` };
      case "once": return { index, at: time(secondA), who: doer(index, a, "last"), what: `${count(timesA)} times` };
      case "model": return { index, at: time(last), who: "", what: rule.b };
      case "unlike": {
        const others = groups!.get(index)!.filter((other) => other !== index), values = rule.columns!.map((id) => caseText(traces[index], id)).join(", ");
        return { index, at: time(offsets[index]), who: "", what: `${values}: as ${others.slice(0, NAMED).map((other) => ids[other]).join(", ")}${others.length > NAMED ? ` and ${count(others.length - NAMED)} more` : ""}` };
      }
    }
  });
  const latest = (x: Breach, y: Breach) => (Number.isNaN(y.at) ? -Infinity : y.at) - (Number.isNaN(x.at) ? -Infinity : x.at) || x.index - y.index;
  if (!groups) return found.sort(latest);
  // By the latest of those that belong together, and within them in the order they came in.
  const newest = new Map<readonly number[], number>();
  for (const { index, at } of found) { const group = groups.get(index)!; newest.set(group, Math.max(newest.get(group) ?? -Infinity, Number.isNaN(at) ? -Infinity : at)); }
  return found.sort((x, y) => { const [one, other] = [groups.get(x.index)!, groups.get(y.index)!]; return one === other ? x.at - y.at || x.index - y.index : newest.get(other)! - newest.get(one)! || one[0] - other[0]; });
}

/** Of a rule of order: how many cases never do the step and how many do it later; null for other rules or one that has only the first. */
export function orderSentence({ rule, how, broken }: RuleResult): ComparisonText[] | null {
  if (!how) return null;
  const later = broken.reduce((sum, index) => sum + (how[index] === LATER ? 1 : 0), 0), without = broken.length - later, step = `“${rule.a}”`;
  if (!broken.length) return null;
  if (!later) return [{ b: broken.length === 1 ? "It" : "They" }, ` never ${broken.length === 1 ? "has" : "have"} ${step} at all.`];
  if (!without) return [{ b: broken.length === 1 ? "It" : "They" }, ` ${broken.length === 1 ? "has" : "have"} ${step} only afterwards.`];
  return [{ b: count(without) }, ` never ${without === 1 ? "has" : "have"} ${step}, `, { b: count(later) }, ` ${later === 1 ? "has" : "have"} it only afterwards.`];
}

/** How likely at least `hits` of `drawn` fall on a part that is `share` of everything. */
export function atLeastByChance(hits: number, drawn: number, share: number): number {
  if (hits <= 0 || share >= 1) return 1;
  if (share <= 0) return 0;
  let sum = 0;
  for (let at = hits; at <= drawn; at++) {
    const one = Math.exp(logFactorial(drawn) - logFactorial(at) - logFactorial(drawn - at) + at * Math.log(share) + (drawn - at) * Math.log(1 - share));
    sum += one;
    if (at > drawn * share && one < 1e-12) break;
  }
  return Math.min(1, sum);
}

/** Cases behind a finding at least, how many times as often it must be, and the chance that any finding of a rule is none. */
const FEWEST = 5, TIMES = 2, CHANCE = 0.01;

/**
 * Round LM-C110: whether one of two groups breaks a rule more often than the other beyond chance, of `looked` such
 * questions: twice as often or more where few cases do, else as the shares of any step.
 */
export function brokenApart(a: TargetCount, b: TargetCount, looked = 1): boolean {
  const ofA = a.met + a.missed, ofB = b.met + b.missed;
  if (!ofA || !ofB) return false;
  if (sharesApart(a.missed, ofA, b.missed, ofB, errorsAmong(looked))) return true;
  const [more, fewer] = a.missed / ofA >= b.missed / ofB ? [a, b] : [b, a], of = more.met + more.missed, others = fewer.met + fewer.missed;
  return more.missed >= FEWEST && more.missed / of >= TIMES * fewer.missed / others && atLeastByChance(more.missed, more.missed + fewer.missed, of / (of + others)) <= CHANCE / looked;
}

export interface OftenBroken { label: string; value: string; broken: number; of: number; others: { broken: number; of: number }; }

/** Of the values found, how many are asked whether they only write down a step before nothing is said at all. */
const MOST_ECHOES = 40;
/** The value of a column, or the person at the step, whose cases break the rule most often; null where none does beyond chance. `skip`: values that say nothing of it; `echo`: those whose cases (`holds`) do not, by the column's id. */
export function brokenMostOften({ rule, met, broken }: RuleResult, traces: readonly Trace[], table: FlatCases, skip?: (value: string) => boolean, echo?: (holds: (index: number) => boolean, column: string | null, value: string) => boolean): OftenBroken | null {
  if (broken.length < FEWEST) return null;
  const found: { often: OftenBroken; chance: number; holds: (index: number) => boolean; column: string | null }[] = [];
  let looked = 0;
  const look = (label: string, values: readonly string[], of: (index: number) => number, column: string | null = null) => {
    const own = new Int32Array(values.length), all = new Int32Array(values.length);
    let missed = 0, held = 0;
    for (let index = 0; index < met.length; index++) {
      if (met[index] !== MET && met[index] !== MISSED) continue;
      const value = of(index);
      if (value < 0) continue;
      all[value]++; held++;
      if (met[index] === MISSED) { own[value]++; missed++; }
    }
    values.forEach((value, place) => {
      if (saysNothing(value) || skip?.(value) || !all[place] || all[place] === held) return;
      looked++;
      const others = { broken: missed - own[place], of: held - all[place] };
      if (own[place] < FEWEST || own[place] / all[place] < TIMES * others.broken / others.of) return;
      found.push({ often: { label, value, broken: own[place], of: all[place], others }, chance: atLeastByChance(own[place], missed, all[place] / held), holds: (index) => of(index) === place, column });
    });
  };
  for (const [id, column] of table.columns ?? []) {
    if (!column.tells || id === rule.when?.column || rule.columns?.includes(id)) continue;
    look(column.label, column.values, (index) => column.of[index] === NO_VALUE ? -1 : column.of[index], id);
  }
  // Who did the step: the one that must not come yet, the one that checks what another did.
  const step = table.names.indexOf(rule.kind === "once" || rule.kind === "after" ? rule.a : rule.b);
  if (step >= 0 && rule.kind !== "never" && rule.kind !== "unlike" && rule.kind !== "has") {
    const names = new Map<string, number>(), who = new Int32Array(traces.length).fill(-1);
    traces.forEach((trace, index) => { for (const event of trace.events) if (event.activity === step && event.resource) { let place = names.get(event.resource); if (place === undefined) names.set(event.resource, place = names.size); who[index] = place; break; } });
    if (names.size > 1) look(`“${table.names[step]}” by`, [...names.keys()], (index) => who[index]);
  }
  const sure = found.filter(({ chance }) => chance <= CHANCE / looked).sort((x, y) => x.chance - y.chance);
  return (echo ? sure.slice(0, MOST_ECHOES).find(({ holds, column, often: { value } }) => !echo(holds, column, value)) : sure[0])?.often ?? null;
}

/** A period's cases the rule is for, and those that break it; `open`: those still running that may yet do either. */
export interface BrokenPeriod { name: string; from: string; cases: number; broken: number; open?: number; }

/** By when the cases started; and since when (its place) more or fewer of them break it, null where nothing changed. */
export interface BrokenOverTime { periods: readonly BrokenPeriod[]; since: number | null; /** Round LM-C337: the periods without the cases that are older than the log's own time, by which `since` is told; where there are such. */ own?: readonly BrokenPeriod[]; }

export function* brokenOverTimeSlices({ met }: Pick<RuleResult, "met">, table: FlatCases, clock: LogClock): Slices<BrokenOverTime | null> {
  const spans = yield* caseSpanSlices(table, () => 0), grouping = yield* startGroupingSlices(spans, clock, null), groups = grouping ? everyGroup(grouping) : [];
  if (groups.length < 2 || groups.length > 60 || onlyOpen()) return null;
  yield;
  // Round LM-C337: a clinic's list chosen by the day of the appointment has of September's bookings only those made for a month later: "8.4% of the cases started
  // since the week of 15 Sep take far longer between two steps than usual, 80% before" was told of nothing. Nor do those tell since when a rule is broken more.
  const carried = new Set((yield* carriedOverSlices(yield* caseSpanSlices(table, calendarSeconds), table))?.cases);
  const periods: BrokenPeriod[] = [], own: BrokenPeriod[] = [];
  for (const group of groups) {
    let cases = 0, broken = 0, open = 0;
    const less = { cases: 0, broken: 0, open: 0 };
    for (let index = 0; index < met.length; index++) {
      const how = met[index];
      if (how !== MET && how !== MISSED && how !== OPEN || !group.holds(index)) continue;
      if (how === OPEN) open++; else { cases++; if (how === MISSED) broken++; }
      if (carried.has(index)) if (how === OPEN) less.open++; else { less.cases++; if (how === MISSED) less.broken++; }
    }
    if (cases || open) {
      const period = { name: group.name.short, from: group.from ?? "" };
      periods.push({ ...period, cases, broken, ...(open ? { open } : {}) });
      own.push({ ...period, cases: cases - less.cases, broken: broken - less.broken, ...(open - less.open ? { open: open - less.open } : {}) });
    }
    yield;
  }
  return periods.length < 2 ? null : { periods, since: brokenSince(own), ...(carried.size ? { own } : {}) };
}

/** Cases of some periods, at least so many of them that break it (`broken`) and at most (`most`), as those still running may do either. */
const partOf = (periods: readonly Pick<BrokenPeriod, "cases" | "broken" | "open">[], from: number, to: number) => periods.slice(from, to).reduce<{ cases: number; broken: number; most: number }>((sum, { cases, broken, open = 0 }) => ({ cases: sum.cases + cases + open, broken: sum.broken + broken, most: sum.most + broken + open }), { cases: 0, broken: 0, most: 0 });

/**
 * The split of the periods that chance explains least, where it hardly explains it at all.
 * Round QM: more or fewer of them only where that holds whatever becomes of the cases still running. Of those started in the last weeks
 * the ones that took far longer than usual were not over yet: "2.7% of those started since November, 12% before".
 */
export function brokenSince(periods: readonly Pick<BrokenPeriod, "cases" | "broken" | "open">[]): number | null {
  const all = partOf(periods, 0, periods.length);
  let best: number | null = null, least = CHANCE / 10 / Math.max(1, periods.length);
  if (all.broken < 2 * FEWEST) return null;
  for (let at = 2; at <= periods.length - 2; at++) {
    const before = partOf(periods, 0, at), after = partOf(periods, at, periods.length), rise = after.broken / after.cases >= before.most / before.cases;
    const [more, fewer] = rise ? [after, before] : [before, after];
    if (more.broken < FEWEST || more.broken / more.cases < TIMES * fewer.most / fewer.cases) continue;
    const chance = atLeastByChance(more.broken, more.broken + fewer.most, more.cases / all.cases);
    if (chance < least) { least = chance; best = at; }
  }
  return best;
}

/** The shares before and since it changed, in words. Where cases still running may yet move the later one it is told as far as it is certain: "at least 20%", "at most 3%". */
export function sinceShares({ periods: all, own: periods = all, since }: BrokenOverTime): { more: boolean; before: string; after: string } | null {
  if (since === null) return null;
  const before = partOf(periods, 0, since), after = partOf(periods, since, periods.length), more = after.broken / after.cases >= before.most / before.cases, open = (after.most - after.broken) / after.cases >= SOME_OPEN;
  return { more, before: smallShare(before.broken, before.cases), after: open ? more ? `at least ${smallShare(after.broken, after.cases)}` : after.most ? `at most ${smallShare(after.most, after.cases)}` : "none" : smallShare(after.broken, after.cases) };
}
/** From this part of the later cases on, those still running are worth a word. */
const SOME_OPEN = 0.02;

/** A small share with its first decimal: "1.4%", "0.05%"; "12%" from ten on. */
export function smallShare(part: number, whole: number): string {
  if (!(whole > 0) || part <= 0) return "none";
  const percent = 100 * part / whole;
  return percent >= 99.95 && part < whole ? "over 99.9%" : percent < 0.01 ? "under 0.01%" : `${percent >= 10 ? Math.round(percent) : percent >= 0.1 ? Number(percent.toFixed(1)) : Number(percent.toFixed(2))}%`;
}

/** Who and since when, in sentences. */
export function brokenSentences(result: RuleResult, often: OftenBroken | null, over: BrokenOverTime | null): ComparisonText[][] {
  const lines: ComparisonText[][] = [], order = orderSentence(result);
  if (order) lines.push(order);
  // The value has the most of them, or it stands out though others have some too.
  if (often) lines.push(["Most often ", { b: often.label.startsWith("“") ? `${often.label} ${often.value}` : `with ${often.label} “${often.value}”` }, `: ${count(often.broken)} of ${count(often.of)} cases (${smallShare(often.broken, often.of)}); of the others ${often.others.broken ? `${count(often.others.broken)} of ${count(often.others.of)} (${smallShare(often.others.broken, often.others.of)})` : "none"}.`]);
  const shares = over && sinceShares(over);
  if (shares) lines.push([{ b: `${shares.more ? "More" : "Fewer"} since ${over!.periods[over!.since!].name}` }, `: ${shares.after} of the cases started since then, ${shares.before} before.`]);
  return lines;
}

/** How a rule is kept, in a sentence for the report and its row. */
export function ruleSentence({ rule, kept, missing }: RuleResult): ComparisonText[] | null {
  const all = kept.met + kept.missed;
  if (missing !== null || !all) return null;
  return kept.missed ? [{ b: `${count(kept.missed)} of ${count(all)} cases (${smallShare(kept.missed, all)})` }, ` ${kept.missed === 1 ? "breaks" : "break"} the rule ${ruleWords(rule)}.`] : [`All ${count(all)} cases keep the rule ${ruleWords(rule)}.`];
}

/** Round LM-C156: "In 66 of 1,178 cases (5.6%) the same person did “Entered” and “Approved”, all of them with Plant “Ulm”." */
export function ownApprovalSentence({ rule, kept }: RuleResult, often: OftenBroken | null): ComparisonText[] {
  const all = kept.met + kept.missed;
  return ["In ", { b: `${count(kept.missed)} of ${count(all)} cases (${smallShare(kept.missed, all)})` }, ` the same person did “${rule.a}” and “${rule.b}”`,
    ...mostOfThem(kept.missed, often), "."];
}

/** Round LM-C300: "In 45 of 2,600 cases (1.7%) “Payment sent” came before “Approved”, 30 of them with Department “Marketing”." */
export function earlySentence({ result: { rule, kept }, never }: EarlyFinding, often: OftenBroken | null): ComparisonText[] {
  const all = kept.met + kept.missed;
  return [rule.when ? `${whenWords(rule.when).replace(/^./u, (first) => first.toUpperCase())}, in ` : "In ", { b: `${count(kept.missed)} of ${count(all)} cases (${smallShare(kept.missed, all)})` }, ` “${rule.b}” came ${never >= kept.missed ? "without" : "before"} “${rule.a}”${never && never < kept.missed ? ` or without it` : ""}`, ...mostOfThem(kept.missed, often), "."];
}

const mostOfThem = (broken: number, often: OftenBroken | null): ComparisonText[] =>
  often && often.broken >= 0.5 * broken ? [often.broken === broken ? ", all of them with " : `, ${count(often.broken)} of them with `, { b: `${often.label} “${often.value}”` }] : [];

/** The rules with their counts, and every case that breaks one, for a workbook. */
export function ruleTables(results: readonly RuleResult[], traces: readonly Trace[], table: FlatCases, clock: LogClock, duration: (seconds: number) => string, amount: ChosenAmount | null = null): SheetTable[] {
  const wall = (time: number): SheetCell => Number.isNaN(time) ? null : clockWall(clock, time).getTime(), people = traces.some((trace) => trace.events.some((event) => event.resource));
  const rows: SheetCell[][] = [];
  for (const result of results) for (const { index, what, at, who } of breaches(result, traces, table, duration))
    rows.push([ruleWords(result.rule), table.ids[index], what, wall(at), ...(people ? [who] : []), ...(amount ? [Number.isNaN(amount.values[index]) ? null : amount.values[index]] : [])]);
  return [
    { name: "Rules", columns: [{ header: "Rule" }, { header: "Cases it is for", kind: "count" }, { header: "Kept", kind: "count" }, { header: "Broken", kind: "count" }, { header: "Share broken", kind: "percent" }],
      rows: results.map(({ rule, kept: { met, missed } }) => [ruleWords(rule), met + missed, met, missed, met + missed ? missed / (met + missed) : null]) },
    ...(rows.length ? [{ name: "Cases that break a rule", columns: [{ header: "Rule" }, { header: "Case" }, { header: "What happened" }, { header: "When", kind: "date" as const }, ...(people ? [{ header: "Who" }] : []), ...(amount ? [{ header: amount.label, kind: "number" as const }] : [])], rows, size: rows.length }] : []),
  ];
}

/** The columns a rule can name: those whose value stays through (nearly) every case, by id, in the log's order. */
export function ruleColumns(traces: readonly Trace[]): { id: string; label: string }[] {
  const every = Math.max(1, Math.floor(traces.length / 300)), found = new Map<string, { cases: number; changes: number }>();
  for (let index = 0; index < traces.length; index += every) {
    const trace = traces[index], own = new Map<string, string>(), changed = new Set<string>();
    for (const [key, value] of Object.entries(trace.attributes ?? {})) if (value && key !== "concept:name") own.set(`case:${key}`, value);
    for (const event of trace.events) for (const [key, value] of Object.entries(event.attributes ?? {})) if (value) { const id = `event:${key}`, before = own.get(id); if (before === undefined) own.set(id, value); else if (before !== value) changed.add(id); }
    for (const id of own.keys()) { const column = found.get(id) ?? { cases: 0, changes: 0 }; column.cases++; if (changed.has(id)) column.changes++; found.set(id, column); }
  }
  return [...found].filter(([, { cases, changes }]) => changes <= 0.1 * cases).map(([id]) => ({ id, label: id.slice(id.indexOf(":") + 1) }));
}
