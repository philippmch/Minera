// Round LM-C255: the cases that wait longer because one person does the step on certain days only.
//
// "Cases with Filiale “Köln” or “Bonn” typically wait 7 days from “Unterlagen geprüft” to “Objekt bewertet”, the others 3 days"
// and, further down, "R. Stein does “Objekt bewertet” on Wednesdays only: those cases typically wait 7 days for it": the two
// branches are the ones R. Stein goes to. One finding, and the second line is the reason of the first: it is told with it.
import type { WaitStandOut } from "./attribute-breakdown";
import { kindColumns } from "./case-columns";
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";
import { ownDaysWords, type WeekFinding } from "./week-times";

/** The wait (its label and the step waited for) that is this finding about somebody's own days. */
export interface DaysGroup { label: string; step: number; days: WeekFinding & { kind: "days" }; /** Round SF: the same of each of the values, where it is told of these. */ all?: readonly WeekFinding[]; }

/** The part of the cases of either, which come to the step, that are of both. */
const THE_SAME = 0.85;

/**
 * Round SF: "Cases with location “Manila” or “Pune” typically wait 4.7 days from “Part ordered” to “Part received”, the others 2 days" and, lines further down, "With location “Manila”,
 * “Part received” is done on Tuesdays only": the days of the places themselves are as much the reason as those of one person. Of several values, where each has the same days.
 */
function placesGroups(places: readonly (WeekFinding & { kind: "days" })[], waiting: readonly WaitStandOut[]): DaysGroup[] {
  const same = (one: WeekFinding & { kind: "days" }, other: WeekFinding & { kind: "days" }) => one.step === other.step && ownDaysWords(one) === ownDaysWords(other);
  return waiting.flatMap((item) => {
    const { key, label, value, row, median, othersMedian } = item;
    if (median <= othersMedian || row.band || row.period || row.item || row.picked) return [];
    const all = (row.values ?? [value]).map((one) => places.find(({ step, where }) => step === waitedFor(item) && where!.label === key && where!.value === one)), [first] = all;
    return first && all.every((one) => one && same(one, first)) ? [{ label, step: first.step, days: first, all: all.flatMap((one) => one ?? []) }] : [];
  });
}

/** The step a finding's cases wait for; null where it is not one and the same. */
const waitedFor = ({ direction, step, neighbour }: WaitStandOut): number | null => direction === "before" ? step : neighbour;

export function* daysGroupSlices({ ids, offsets, steps, people, columns }: FlatCases, week: readonly WeekFinding[], waiting: readonly WaitStandOut[]): Slices<DaysGroup[]> {
  const days = week.filter((item): item is WeekFinding & { kind: "days" } => item.kind === "days"), theirs = days.filter(({ by }) => by !== undefined), out = placesGroups(days.filter(({ where }) => where !== undefined), waiting);
  if (!people || !theirs.length || !waiting.length) return out;
  const kinds = kindColumns(columns, people.names);
  for (const days of theirs) {
    const name = days.by!.name.trim().toLowerCase(), who = people.names.findIndex((own) => own.trim().toLowerCase() === name);
    if (who < 0) continue;
    for (const { key, label, value, row, median, othersMedian, ...item } of waiting) {
      if (median <= othersMedian || waitedFor({ key, label, value, row, median, othersMedian, ...item }) !== days.step || row.band || row.period || row.item || row.picked) continue;
      const column = kinds.find((kind) => kind.label === key), values = row.values ?? [value], own = new Set(values.map((one) => column?.values.indexOf(one) ?? -1));
      if (!column || own.has(-1)) continue;
      let both = 0, either = 0;
      yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
        let at = offsets[index];
        while (at < offsets[index + 1] && steps[at] !== days.step) at++;
        if (at === offsets[index + 1]) continue;
        const there = own.has(column.of[index]), by = people.of[at] === who;
        if (there || by) either++;
        if (there && by) both++;
      } });
      if (both > 0 && both >= THE_SAME * either) { out.push({ label, step: days.step, days }); break; }
    }
  }
  return out;
}
