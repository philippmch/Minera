// Round LM-C114: neighbouring ranges of an amount told together.
//
// The robot approves invoices below 500 since April: "cases with Amount in 16.18 – 266.32 take 3.5 days shorter" and
// "cases with Amount in 266.39 – 487.94 take 3.5 days shorter" are one thing that happened, cut in two by where the
// ranges happen to end.
import { bandWords, joinedBandLabel } from "./number-bands";
import type { CaseGroup } from "./case-groups";
import type { LogPart } from "./log-parts";
import type { PartChange } from "./part-changes";
import type { ShareChange } from "./share-changes";

const weighed = (a: number, ofA: number, b: number, ofB: number) => ofA && ofB ? (a * ofA + b * ofB) / (ofA + ofB) : ofA ? a : b;

/** Changes with the cases they are told of: those of ranges beside each other, since the same day and the same way, as one. */
export function joinedParts(found: readonly { change: PartChange; part: LogPart }[], all: readonly LogPart[]): { change: PartChange; part: LogPart }[] {
  const out: { change: PartChange; part: LogPart }[] = [];
  for (const { change, part } of found) {
    // Only the one before: of its other cases this one's are part, and this one's others are neither's.
    const last = out.at(-1), a = last?.change, group = last && beside(last.part, part, all);
    const gaps = a && [a.mean[1] - a.mean[0], change.mean[1] - change.mean[0]];
    if (!last || !a || !group || a.at !== change.at || Math.sign(gaps![0]) !== Math.sign(gaps![1]) || Math.min(...gaps!.map(Math.abs)) < 0.5 * Math.max(...gaps!.map(Math.abs))) { out.push({ change, part }); continue; }
    const side = (at: 0 | 1) => weighed(a.mean[at], a.cases[at], change.mean[at], change.cases[at]);
    out[out.length - 1] = {
      part: { ...part, group, cases: Int32Array.from([...new Set([...last.part.cases, ...part.cases])]).sort() },
      change: { ...change, group, joined: [...a.joined ?? [a.group], change.group], cases: [a.cases[0] + change.cases[0], a.cases[1] + change.cases[1]], mean: [side(0), side(1)],
        periods: change.periods.map((period, at) => ({ ...period, cases: period.cases + a.periods[at].cases, mean: weighed(a.periods[at].mean, a.periods[at].cases, period.mean, period.cases), usable: period.usable && a.periods[at].usable, ...(period.odd || a.periods[at].odd ? { odd: true as const } : {}) })) },
    };
  }
  return out;
}

/**
 * Round LM-C115: the same of what cases do more or less often: "31% of the cases with Amount in 500 – 900 go through “Sent
 * back”" and the same of those in 900 – 2,400 are one finding. Told before what they take and come from is worked out.
 */
export function joinedShares(found: readonly ShareChange[], all: readonly LogPart[]): ShareChange[] {
  const out: ShareChange[] = [], partOf = ({ group }: ShareChange) => all.find((part) => part.group === group), sum = (a: readonly [number, number], b: readonly [number, number], sign = 1) => [a[0] + sign * b[0], a[1] + sign * b[1]] as const;
  const sameDeed = ({ deed: a }: ShareChange, { deed: b }: ShareChange) => a.kind === "target" ? b.kind === "target" && a.target === b.target : (a.kind === "through" || a.kind === "again" || a.kind === "ends") && a.kind === b.kind && a.step === (b as { step: number }).step && (a.kind !== "again" || a.times === (b as { times?: number }).times);
  const gap = ({ cases, held }: ShareChange) => held[1] / cases[1] - held[0] / cases[0];
  // Joined ones are parts themselves: a third range beside two is one with them.
  const parts = new Map<ShareChange, LogPart>();
  for (let change of found) {
    let part = partOf(change);
    for (let at = 0; part && at < out.length; at++) {
      const other: ShareChange = out[at], own = parts.get(other), both = own && sameDeed(other, change) && other.at === change.at && joinedPart(own, part, all);
      if (!both || !other.others || !change.others || Math.sign(gap(other)) !== Math.sign(gap(change)) || Math.min(Math.abs(gap(other)), Math.abs(gap(change))) < 0.5 * Math.max(Math.abs(gap(other)), Math.abs(gap(change)))) continue;
      const instead = other.instead && change.instead && other.instead.step === change.instead.step ? { step: change.instead.step, held: sum(other.instead.held, change.instead.held) } : null;
      part = both;
      change = { ...other, group: both.group, cases: sum(other.cases, change.cases), held: sum(other.held, change.held), instead, behind: Int32Array.from(new Set([...other.behind, ...change.behind])).sort(),
        others: { cases: sum(other.others.cases, change.cases, -1), held: sum(other.others.held, change.held, -1) }, periods: other.periods.map((period, place) => { const own = change.periods[place]; return { ...period, cases: period.cases + own.cases, held: period.held + own.held, usable: period.usable && own.usable, ...(period.odd || own.odd ? { odd: true as const } : {}) }; }) };
      parts.delete(other); out.splice(at, 1); at = -1;
    }
    out.push(change);
    if (part) parts.set(change, part);
  }
  return withParts(out, sameDeed, gap);
}

/** Round LM-C267: of a change of all cases, the part by which those outside the one it shows most in must have changed. */
const OTHERS_TOO = 0.5;
/**
 * Round LM-C267: "Since Jun 2025 12% of the cases go through “Hearing adjourned”, 4% before" and, two lines on, "Since Jul 2025 37% of the cases with
 * Practice area “Family” go through “Hearing adjourned”, 9% before": the courts adjourn more, which is one thing. The part it shows most in goes with it.
 */
function withParts(found: ShareChange[], sameDeed: (one: ShareChange, other: ShareChange) => boolean, gap: (change: ShareChange) => number): ShareChange[] {
  const out = [...found];
  // Where the other cases stay as they were it is the part's change, and told as that.
  const alsoOthers = ({ others }: ShareChange, whole: ShareChange) => Boolean(others) && (others!.held[1] / others!.cases[1] - others!.held[0] / others!.cases[0]) / gap(whole) >= OTHERS_TOO;
  for (const whole of found) {
    if (whole.group || whole.within || whole.limit || whole.deed.kind === "target") continue;
    const own = out.filter((part) => part.group && !part.limit && sameDeed(whole, part) && Math.abs(part.at - whole.at) <= 1 && gap(part) * gap(whole) > 0 && Math.abs(gap(part)) > Math.abs(gap(whole)) && alsoOthers(part, whole));
    if (!own.length) continue;
    const [{ group, cases, held }] = own, place = Math.min(out.indexOf(whole), out.indexOf(own[0]));
    out.splice(0, out.length, ...out.filter((change) => change !== whole && !own.includes(change)));
    out.splice(place, 0, { ...whole, above: { group: group!, shares: [held[0] / cases[0], held[1] / cases[1]] } });
  }
  return out;
}

/** Round LM-C115: the same for the cases themselves: the two parts as one, or null where they are not beside each other. */
export function joinedPart(a: LogPart, b: LogPart, all: readonly LogPart[]): LogPart | null {
  const group = beside(a, b, all);
  if (!group) return null;
  const cases = new Int32Array(a.cases.length + b.cases.length);
  cases.set(a.cases); cases.set(b.cases, a.cases.length); cases.sort();
  // A list's items share cases: each is there once.
  let held = 0;
  for (const index of cases) if (held === 0 || cases[held - 1] !== index) cases[held++] = index;
  return { ...a, group, cases: cases.slice(0, held) };
}

/** Ranges of one column put together at most: what holds for more of them holds for the log. */
const RUN = 3;
/**
 * Round LM-C115: the parts, and those that are ranges of one column with two or three beside each other as one. A robot that
 * approves what is below 500 ends the wait of the lowest two of five ranges: told of each, the others' waits are shorter
 * too, as the other range is among them.
 */
export function withRuns(parts: readonly LogPart[]): LogPart[] {
  const columns = new Map<string, LogPart[]>(), out = [...parts];
  for (const part of parts) if (part.group.band) columns.set(part.by, [...columns.get(part.by) ?? [], part]);
  for (const ranges of columns.values()) {
    ranges.sort((a, b) => a.group.band!.min - b.group.band!.min);
    ranges.forEach((_, from) => { for (let to = from + 1, run: LogPart | null = ranges[from]; run && to < ranges.length && to - from < Math.min(RUN, ranges.length - 1); to++) { run = joinedPart(run, ranges[to], ranges); if (run) out.push(run); } });
  }
  return out;
}

/** The two parts as one, where they are ranges of the same column with none between them. */
function beside(a: LogPart, b: LogPart, all: readonly LogPart[]): CaseGroup | null {
  const [low, high] = [a.group, b.group].sort((x, y) => (x.band?.min ?? 0) - (y.band?.min ?? 0));
  if (a.by !== b.by || !low.band || !high.band || all.some(({ by, group }) => by === a.by && group.band && group.band.min > low.band!.max && group.band.max < high.band!.min)) return null;
  return joinedGroup(low, high);
}

/** Round LM-C141: ranges of a column beside each other, from the lowest up, as one group. */
export function joinedGroup(...ranges: readonly CaseGroup[]): CaseGroup {
  return ranges.reduce((low, high) => {
    // "16.18 – 266.32" and "266.39 – 487.94": from the one's first number to the other's last.
    const label = joinedBandLabel(low.name.short, high.name.short, high.band!.below);
    return { id: `${low.id}|${high.id}`, name: { ...low.name, short: label, words: low.name.words.replace(bandWords(low.name.short), bandWords(label)) }, band: { min: low.band!.min, max: high.band!.max, from: low.band!.from, below: high.band!.below },
      holds: (index) => low.holds(index) || high.holds(index), ...(low.inEvent && high.inEvent ? { inEvent: (index: number, event: number) => low.inEvent!(index, event) || high.inEvent!(index, event) } : {}), ...(low.cases !== undefined && high.cases !== undefined ? { cases: low.cases + high.cases } : {}) };
  });
}
