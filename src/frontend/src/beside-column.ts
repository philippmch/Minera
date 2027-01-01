// Round LM-C347: the time between two dates, an age, or one number less another as a column of its own.
//
// "35% of the cases with an age of 75 or more (Date of Birth) go on to “Readmitted”" makes one ask for the ages themselves: in a table, on Compare, in the
// Excel file. A time between two moments could be put together by hand (AddColumnDialog.tsx), by whoever knew that and which two; an age only by dividing days.
import type { AddedColumn, ColumnTerm } from "./added-columns";
import { suggestedName } from "./column-drafts";
import type { CaseMoment } from "./case-conditions";
import { BORN, spaced, type Beside } from "./two-numbers";

const DAY = 86_400, UNITS = { minutes: 60, hours: 3600, days: DAY } as const;
/** From so many minutes on hours are told. */
const IN_HOURS = 120;

/** The column a finding is about, as the form opens with it; null where none can be worked out. `keyOf`: a column's name as the columns go by ("case:Region" for a case's own). */
export function besideColumn({ key, other, by, above, limit, unit, first, when, clock, since, again }: Beside, names: readonly string[], keyOf: (key: string) => string): AddedColumn | null {
  // Round LM-C348: how many cases the same customer had before, or how long since the last one.
  if (again) {
    // Round LM-C349: or whether the last one came to a step, what it had in a column.
    if (again.by === "step" || again.by === "value") {
      const last: AddedColumn = { name: "", kind: "previous", among: keyOf(key), ...(again.step !== undefined ? { step: again.step } : { key: keyOf(again.column!) }) };
      return { ...last, name: suggestedName(last) };
    }
    const { by: way, each = "day" } = again, unitName = each === "minute" ? "minutes" : each === "hour" ? "hours" : "days";
    // Round LM-C350: or how long the last one took, how many in a row came to a step.
    if (way === "took" || way === "streak") {
      const last: AddedColumn = { name: "", kind: "number", terms: [{ sign: "+", kind: way, key: keyOf(key), ...(way === "took" ? { unit: UNITS[unitName], unitName } : { step: again.step }) }] };
      return { ...last, name: suggestedName(last) };
    }
    const column: AddedColumn = { name: "", kind: "number", terms: [way === "ended" || way === "began" ? { sign: "+", kind: "since", key: keyOf(key), others: way, unit: UNITS[unitName], unitName } : { sign: "+", kind: "earlier", key: keyOf(key), others: way === "open" ? "open" : "any" }] };
    return { ...column, name: suggestedName(column) };
  }
  if (by === "times" || by === "back" || by === "changed" || clock || since !== undefined) return null;
  if (!unit) return other === undefined ? null : above ? less(key, other, keyOf) : less(other, key, keyOf);
  const own: CaseMoment = { kind: "column", name: keyOf(key) }, against: CaseMoment = when !== undefined ? { kind: "step", name: names[when] } : other !== undefined ? { kind: "column", name: keyOf(other) } : { kind: "start" };
  // From the earlier one to the later: of a date a step is held against the step is what is late.
  const [from, to] = above === (when === undefined) ? [against, own] : [own, against];
  const time = (unitName: keyof typeof UNITS): ColumnTerm => ({ sign: "+", kind: "time", from, to, unit: UNITS[unitName], unitName }), shown = (of: CaseMoment) => of === own ? key : of.kind === "column" ? other! : of.name ?? (first === undefined || first === null ? "the start" : names[first]);
  if (unit === "month" || unit === "year") {
    const months = unit === "month" && limit < 24, born = BORN.test(spaced(key)) && !above;
    return { name: born ? months ? "Age in months" : "Age" : `${months ? "Months" : "Years"} from ${shown(from)} to ${shown(to)}`, kind: "number", terms: [time("days"), { sign: "/", kind: "constant", number: months ? 30.4375 : 365.25 }] };
  }
  const unitName = unit === "minute" ? limit < IN_HOURS ? "minutes" : "hours" : unit === "hour" ? "hours" : "days";
  return { name: `${shown(from)} to ${shown(to)} (${unitName})`, kind: "number", terms: [time(unitName)] };
}
const less = (key: string, other: string, keyOf: (key: string) => string): AddedColumn => ({ name: `${key} less ${other}`, kind: "number", terms: [{ sign: "+", kind: "value", key: keyOf(key) }, { sign: "-", kind: "value", key: keyOf(other) }] });
