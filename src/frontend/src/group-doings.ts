// Round SL: what the groups of cases side by side do differently: the steps one goes through, or does more than once, more or
// less often than the others. Compare told of every group how long its cases take and how they end; that 28% of the
// orders for spare parts have their payment blocked, 5% of the others, was only to be seen by picking each in turn.

import { NO_VALUE_GROUP, type CaseGroup } from "./case-groups";
import { RUNNING } from "./case-target";
import { errorsAmong } from "./chance";
import { sharesApart, type ComparisonText, type GroupName } from "./compare";
import type { FlatCases } from "./flat-cases";
import type { SheetTable } from "./sheet-export";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";

/** A step gone through, or (`again`) done more than once. */
export interface Doing { step: number; again: boolean; /** Steps the same cases of every group go through (or repeat). */ with?: readonly number[]; }
/** Of the cases that are over, those that do each of some things. */
export interface DoingCounts { over: number; cases: readonly number[]; }
export interface GroupDoings { doings: readonly Doing[]; all: DoingCounts; /** By the group's id: and whether that is more or less often than the other cases beyond chance. */ rows: ReadonlyMap<string, DoingCounts & { apart: readonly boolean[] }>; }

/** Things shown and told, and how alike two of them are (shares of the cases) for one to stand for the other. */
const SHOWN = 6, TOLD = 3, ALIKE = 0.03, SAME = 0.01;

/**
 * `unfinished`: the groups too many cases of which still run to tell. Null where the groups are told apart by what they do
 * (a step, who did one) or nothing sets them apart. `besides`: steps told elsewhere (how far cases get).
 */
export function* groupDoingsSlices({ names, offsets, steps }: Pick<FlatCases, "names" | "offsets" | "steps">, running: Uint8Array | null, groups: readonly CaseGroup[], unfinished: readonly boolean[], besides: ReadonlySet<number>, only?: (index: number) => boolean): Slices<GroupDoings | null> {
  if (groups.length < 2 || groups.some(({ given, inEvent }) => given !== undefined || inEvent)) return null;
  const size = offsets.length - 1, count = names.length, every = groups.length, width = 2 * count, sums = new Int32Array((every + 1) * width), over = new Int32Array(every + 1), times = new Uint8Array(count), met: number[] = [], inside: number[] = [];
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      if (only && !only(index) || running?.[index] === RUNNING || offsets[index] === offsets[index + 1]) continue;
      for (let at = offsets[index]; at < offsets[index + 1]; at++) { const step = steps[at]; if (!times[step]) met.push(step); if (times[step] < 2) times[step]++; }
      inside.length = 0;
      for (let group = 0; group < every; group++) if (groups[group].holds(index)) inside.push(group);
      inside.push(every);
      for (const group of inside) {
        over[group]++;
        for (const step of met) { sums[group * width + step]++; if (times[step] > 1) sums[group * width + count + step]++; }
      }
      for (const step of met) times[step] = 0;
      met.length = 0;
    }
  });
  yield;
  const asked = [...Array(width).keys()].filter((place) => { const cases = sums[every * width + place]; return cases > 0 && cases < over[every] && !(place < count && besides.has(place)); });
  const errors = errorsAmong(asked.length * every);
  const apartAt = (group: number, place: number) => {
    const cases = sums[group * width + place], rest = sums[every * width + place] - cases, others = over[every] - over[group];
    return !unfinished[group] && over[group] > 0 && others > 0 && sharesApart(cases, over[group], rest, others, errors);
  };
  const telling = asked.filter((place) => groups.some((_, group) => apartAt(group, place))).map((place) => {
    const share = sums[every * width + place] / over[every];
    let weight = 0;
    for (let group = 0; group < every; group++) weight += Math.abs(sums[group * width + place] - share * over[group]);
    return { place, weight };
  }).sort((a, b) => b.weight - a.weight || a.place - b.place).slice(0, 100).map(({ place }) => place);
  if (!telling.length) return null;
  // A block set, its price changed and the block removed are one thing the same cases do.
  const own = new Map<number, number[]>(), same = (one: number, other: number) => one < count === other < count && groups.every((_, group) => Math.abs(sums[group * width + one] - sums[group * width + other]) <= SAME * over[group]);
  for (const place of telling) { const first = [...own.keys()].find((other) => same(other, place)); if (first === undefined) own.set(place, []); else own.get(first)!.push(place % count); }
  const shown = [...own.keys()].slice(0, SHOWN);
  const counts = (group: number): DoingCounts => ({ over: over[group], cases: shown.map((place) => sums[group * width + place]) });
  return { doings: shown.map((place) => ({ step: place % count, again: place >= count, ...(own.get(place)!.length ? { with: own.get(place)! } : {}) })), all: counts(every),
    rows: new Map(groups.map((group, at) => [group.id, { ...counts(at), apart: shown.map((place) => apartAt(at, place)) }])) };
}

/** "Payment block set", "Goods received more than once". */
export const doingHead = ({ step, again, with: others = [] }: Doing, names: readonly string[]): string => {
  const all = [step, ...others].map((own) => names[own]), text = all.length > 3 ? `${all.slice(0, 2).join(", ")} and ${all.length - 2} more steps` : all.join(", ").replace(/, (?=[^,]*$)/, all.length > 1 ? " and " : ", ");
  return again ? `${text} more than once` : text;
};
const doingWords = ({ step, again }: Doing, names: readonly string[]): string => again ? `do “${names[step]}” more than once` : `go through “${names[step]}”`;

/** "Spare parts: 28% of its cases go through “Payment block set”, 5% of the others." `said`: steps told of already. */
export function doingSentences({ doings, all, rows }: GroupDoings, groups: readonly { id: string; name: GroupName }[], names: readonly string[], said: ReadonlySet<number>): ComparisonText[][] {
  const found = doings.flatMap((doing, place) => {
    if (said.has(doing.step)) return [];
    const [most] = groups.flatMap(({ id, name }) => {
      const own = rows.get(id);
      // Those without a value mostly have not come to the step that brings it.
      if (!own?.apart[place] || id === NO_VALUE_GROUP) return [];
      const others = all.cases[place] - own.cases[place], rest = all.over - own.over;
      return [{ id, name, cases: own.cases[place], over: own.over, others, rest, gap: own.cases[place] / own.over - others / rest }];
    }).sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
    return most ? [{ ...most, doing }] : [];
  }).sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
  // A block that is set and the same one removed: the one said stands for the other.
  const told: typeof found = [];
  for (const one of found) if (told.length < TOLD && !told.some((other) => other.id === one.id && Math.abs(other.cases - one.cases) <= ALIKE * other.over && Math.abs(other.others - one.others) <= ALIKE * other.rest)) told.push(one);
  return told.map(({ name, cases, over, others, rest, doing }) => [{ b: name.short }, `: `, { b: shareText(cases, over) }, ` of its cases ${doingWords(doing, names)}, ${shareText(others, rest)} of the others.`]);
}

export const doingTable = ({ doings, all, rows }: GroupDoings, groups: readonly { id: string; name: GroupName }[], names: readonly string[], label: string): SheetTable => ({
  name: "Steps by group", columns: [{ header: label }, { header: "Step" }, { header: "Cases", kind: "count" }, { header: "Share of those over", kind: "percent" }, { header: "Beyond chance" }],
  rows: doings.flatMap((doing, place) => [...groups.flatMap(({ id, name }) => { const own = rows.get(id); return own ? [[name.short, doingHead(doing, names), own.cases[place], own.over ? own.cases[place] / own.over : null, own.apart[place] ? "yes" : "no"]] : []; }),
    ["All cases", doingHead(doing, names), all.cases[place], all.cases[place] / all.over, ""]]),
});
