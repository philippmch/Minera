// Round RJ: who does the steps of a drawn process, held against its lanes.
//
// The lanes of a drawing say whose work a step is: the second vote is the back office's. The log names who did it. Where it holds
// roles or teams called like the lanes, each step can be asked whether it was done in its lane. Where it names people, no list says
// who belongs where, but one thing shows all the same: that one person did steps of two lanes in the same case, where the drawing
// has two for a reason.
import type { FlatCases } from "./flat-cases";
import { lanesOf } from "./model-flow";
import { sameStep } from "./model-steps";
import type { OwnModel } from "./own-model";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { stepColumnSlices } from "./step-columns";
import type { Trace } from "./types";

export interface LaneWork { lane: string; /** The log's steps drawn in it. */ steps: readonly string[]; /** Who does them, the one who does most first. */ who: readonly { name: string; times: number }[]; times: number; nobody: number; }
/** A step done by another lane's people, where the log names these. */
export interface WrongLane { step: string; lane: string; by: string; times: number; of: number; cases: readonly number[]; }
/** Cases in which one person did steps of two lanes. */
export interface SamePerson { lanes: readonly [string, string]; /** The two steps it is most often. */ steps: readonly [string, string]; cases: readonly number[]; /** Cases with steps done by people in both. */ of: number; }
export interface ModelHands { lanes: readonly LaneWork[]; /** The column whose values are called like the lanes: null for the one that says who did it. */ roles: { label: string | null } | null; wrong: readonly WrongLane[]; same: readonly SamePerson[]; /** Cases with work of people in several lanes, where one of them could have done both; 0 where that is not asked. */ able: number; }

/** From this share of the cases on is one person in both lanes how the log names people (a case's owner on every row), and no finding. */
const ALWAYS = 0.95;
const plain = (text: string) => text.trim().toLowerCase();
/** Which lane each of these names is called like; -1 for none. */
const lanesNamed = (values: readonly string[], lanes: readonly string[]): number[] => values.map((value) => { const exact = lanes.findIndex((lane) => plain(lane) === plain(value)); if (exact >= 0) return exact; const like = lanes.map((lane) => sameStep(lane, value)), best = Math.max(0, ...like); return best >= 0.8 ? like.indexOf(best) : -1; });

/** `person`: whether a name is one of the staff, and not a system or somebody outside. */
export function* modelHandsSlices(own: OwnModel, table: FlatCases, person: (name: string) => boolean): Slices<ModelHands | null> {
  const { names, offsets, steps, people } = table, file = own.bpmn;
  if (!file || !people) return null;
  const drawn = lanesOf(file, own.process), laneNames = new Map(file.lanes.map(({ id, name }) => [id, name])), place = new Map(names.map((name, step) => [name, step]));
  const lanes: string[] = [], laneOf = new Int32Array(names.length).fill(-1);
  for (const node of file.nodes) {
    const lane = drawn.get(node.id), name = lane === undefined ? undefined : laneNames.get(lane);
    if (!name || node.process !== own.process) continue;
    for (const to of own.match.get(node.name) ?? []) {
      const step = place.get(to);
      if (step === undefined) continue;
      let at = lanes.indexOf(name);
      if (at < 0) at = lanes.push(name) - 1;
      // A step drawn in two lanes is either's.
      laneOf[step] = laneOf[step] === -1 || laneOf[step] === at ? at : -2;
    }
  }
  if (!lanes.length) return null;
  const spelled = people.spelled ?? people.names, size = offsets.length - 1, wide = spelled.length;
  const done = new Float64Array(lanes.length * wide), nobody = new Int32Array(lanes.length);
  yield* inChunks(size, (from, to) => { for (let at = offsets[from]; at < offsets[to]; at++) { const lane = laneOf[steps[at]]; if (lane >= 0) if (people.of[at] >= 0) done[lane * wide + people.of[at]]++; else nobody[lane]++; } });
  const work = lanes.map((lane, at): LaneWork => {
    const who = spelled.map((name, one) => ({ name, times: done[at * wide + one] })).filter(({ times }) => times).sort((a, b) => b.times - a.times);
    return { lane, steps: names.filter((_, step) => laneOf[step] === at), who, nobody: nobody[at], times: who.reduce((sum, { times }) => sum + times, nobody[at]) };
  }).filter(({ steps: any }) => any.length);
  // Roles: the names of those who did it, or a column that changes along the way, with two lanes at least among its values.
  const several = (values: readonly string[]) => { const of = lanesNamed(values, lanes); return new Set(of.filter((lane) => lane >= 0)).size > 1 ? of : null; };
  let role = several(spelled), of: ArrayLike<number> = people.of, label: string | null = null, values: readonly string[] = spelled;
  if (!role) for (const column of yield* stepColumnSlices(table, true)) if (!column.outcome && (role = several(column.values))) { ({ of, label, values } = column); break; }
  if (role) {
    const wrong = new Map<string, { step: number; by: number; times: number; cases: number[] }>(), known = new Int32Array(names.length);
    yield* inChunks(size, (from, to) => {
      for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
        const step = steps[at], lane = laneOf[step], by = of[at] >= 0 ? role![of[at]] ?? -1 : -1;
        if (lane < 0 || by < 0) continue;
        known[step]++;
        if (by === lane) continue;
        const key = `${step} ${of[at]}`, held = wrong.get(key);
        if (!held) wrong.set(key, { step, by: of[at], times: 1, cases: [index] });
        else { held.times++; if (held.cases[held.cases.length - 1] !== index) held.cases.push(index); }
      }
    });
    return { lanes: work, roles: { label }, able: 0, same: [], wrong: [...wrong.values()].sort((a, b) => b.cases.length - a.cases.length).map(({ step, by, times, cases }) => ({ step: names[step], lane: lanes[laneOf[step]], by: values[by], times, of: known[step], cases })) };
  }
  if (work.length < 2) return { lanes: work, roles: null, wrong: [], same: [], able: 0 };
  const staff = spelled.map(person), many = lanes.length, both = new Map<number, { of: number; cases: number[]; steps: Map<string, number> }>();
  let shared = 0, able = 0;
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      /** Who worked in each lane of the case, and the step each of them did there first. */
      const did: Map<number, number>[] = [];
      for (let at = offsets[index]; at < offsets[index + 1]; at++) { const who = people.of[at], lane = laneOf[steps[at]]; if (who >= 0 && lane >= 0 && staff[who]) { const held = did[lane] ??= new Map(); if (!held.has(who)) held.set(who, steps[at]); } }
      let any = false, one = false;
      for (let a = 0; a < many; a++) for (let b = a + 1; b < many; b++) {
        if (!did[a] || !did[b]) continue;
        any = true;
        const key = a * many + b;
        let held = both.get(key);
        if (!held) both.set(key, held = { of: 0, cases: [], steps: new Map() });
        held.of++;
        for (const [who, step] of did[a]) { const other = did[b].get(who); if (other === undefined) continue; const pair = `${step} ${other}`; held.steps.set(pair, (held.steps.get(pair) ?? 0) + 1); if (held.cases[held.cases.length - 1] !== index) held.cases.push(index); one = true; }
      }
      able += Number(any); shared += Number(one);
    }
  });
  const same = able && shared < ALWAYS * able ? [...both].flatMap(([key, { of: cases, cases: found, steps: pairs }]): SamePerson[] => {
    if (!found.length) return [];
    const [first, second] = [...pairs].sort((a, b) => b[1] - a[1])[0][0].split(" ").map(Number);
    return [{ lanes: [lanes[Math.floor(key / many)], lanes[key % many]], steps: [names[first], names[second]], cases: found, of: cases }];
  }).sort((a, b) => b.cases.length - a.cases.length) : [];
  return { lanes: work, roles: null, wrong: [], same, able: shared < ALWAYS * able ? able : 0 };
}

const count = (value: number) => value.toLocaleString("en-US");
const cases = (value: number) => `${count(value)} ${value === 1 ? "case" : "cases"}`;
/** "In 74 of 548 cases (14%) one person works in both “Front office” and “Back office”, most often on “Check papers” and “Second vote”." */
export const sameWords = ({ lanes: [a, b], steps, cases: found, of }: SamePerson): string => `In ${count(found.length)} of the ${cases(of)} with work of people in both “${a}” and “${b}” (${shareText(found.length, of)}) one person does steps of both, most often “${steps[0]}” and “${steps[1]}”`;
/** "“Second vote” stands in “Back office”; “Front office” does it in 12 cases, 2% of the times it is done". */
export const wrongWords = ({ step, lane, by, times, of, cases: found }: WrongLane): string => `“${step}” stands in the lane “${lane}”, but “${by}” does it in ${cases(found.length)}, ${shareText(times, of)} of the times it is done`;
export const handsPicked = (found: SamePerson | WrongLane): string => "lanes" in found ? `cases in which one person works in both “${found.lanes[0]}” and “${found.lanes[1]}”` : `cases in which “${found.by}” does “${found.step}”`;
/** "B. Kern 1,278, N. Wirth 1,241 and 3 more". */
export function whoWords({ who }: LaneWork, most = 4): string {
  const shown = who.slice(0, who.length === most + 1 ? most + 1 : most), more = who.length - shown.length;
  return `${shown.map(({ name, times }) => `${name} ${count(times)}`).join(", ")}${more ? ` and ${count(more)} more` : ""}`;
}
export function handsTables({ lanes, wrong, same }: ModelHands, traces: readonly Trace[]): SheetTable[] {
  const found = [...wrong.map((one) => ({ one, words: wrongWords(one) })), ...same.map((one) => ({ one, words: sameWords(one) }))];
  return [
    { name: "Who works in the lanes", columns: [{ header: "Lane" }, { header: "Who" }, { header: "Steps done", kind: "count" }, { header: "Share of the lane", kind: "percent" }], rows: lanes.flatMap(({ lane, who, times }) => who.map(({ name, times: own }) => [lane, name, own, own / times])) },
    ...(found.length ? [{ name: "Across lanes", columns: [{ header: "Case" }, { header: "What" }], rows: found.flatMap(({ one }) => one.cases.map((index) => [traces[index].case_id, handsPicked(one)])) }] : []),
  ];
}
