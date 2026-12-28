// Round LM-C255: the cases that wait longer because one person does the step on certain days only.
//
// "Cases with Filiale “Köln” or “Bonn” typically wait 7 days from “Unterlagen geprüft” to “Objekt bewertet”, the others 3 days"
// and, further down, "R. Stein does “Objekt bewertet” on Wednesdays only: those cases typically wait 7 days for it": the two
// branches are the ones R. Stein goes to. One finding, and the second line is the reason of the first: it is told with it.
import type { WaitStandOut } from "./attribute-breakdown";
import { kindColumns } from "./case-columns";
import type { FlatCases } from "./flat-cases";
import { inChunks, type Slices } from "./slices";
import type { WeekFinding } from "./week-times";

/** The wait (its label and the step waited for) that is this finding about somebody's own days. */
export interface DaysGroup { label: string; step: number; days: WeekFinding & { kind: "days" }; }

/** The part of the cases of either, which come to the step, that are of both. */
const THE_SAME = 0.85;

/** The step a finding's cases wait for; null where it is not one and the same. */
const waitedFor = ({ direction, step, neighbour }: WaitStandOut): number | null => direction === "before" ? step : neighbour;

export function* daysGroupSlices({ ids, offsets, steps, people, columns }: FlatCases, week: readonly WeekFinding[], waiting: readonly WaitStandOut[]): Slices<DaysGroup[]> {
  const out: DaysGroup[] = [], theirs = week.filter((item): item is WeekFinding & { kind: "days" } => item.kind === "days" && item.by !== undefined);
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
