// Round LM-C114: neighbouring ranges of an amount told together.
//
// The robot approves invoices below 500 since April: "cases with Amount in 16.18 – 266.32 take 3.5 days shorter" and
// "cases with Amount in 266.39 – 487.94 take 3.5 days shorter" are one thing that happened, cut in two by where the
// ranges happen to end.
import type { CaseGroup } from "./case-groups";
import type { LogPart } from "./log-parts";
import type { PartChange } from "./part-changes";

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
        periods: change.periods.map((period, at) => ({ ...period, cases: period.cases + a.periods[at].cases, mean: weighed(a.periods[at].mean, a.periods[at].cases, period.mean, period.cases), usable: period.usable && a.periods[at].usable })) },
    };
  }
  return out;
}

/** The two parts as one, where they are ranges of the same column with none between them. */
function beside(a: LogPart, b: LogPart, all: readonly LogPart[]): CaseGroup | null {
  const [low, high] = [a.group, b.group].sort((x, y) => (x.band?.min ?? 0) - (y.band?.min ?? 0));
  if (a.by !== b.by || !low.band || !high.band || all.some(({ by, group }) => by === a.by && group.band && group.band.min > low.band!.max && group.band.max < high.band!.min)) return null;
  // "16.18 – 266.32" and "266.39 – 487.94": from the one's first number to the other's last.
  const label = `${low.name.short.split(" – ")[0]} – ${high.name.short.split(" – ").at(-1)}`;
  return { id: `${low.id}|${high.id}`, name: { ...low.name, short: label, words: low.name.words.replace(low.name.short, label) }, band: { min: low.band.min, max: high.band.max },
    holds: (index) => low.holds(index) || high.holds(index), ...(low.cases !== undefined && high.cases !== undefined ? { cases: low.cases + high.cases } : {}) };
}
