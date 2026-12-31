// Round LM-C326: where the cause of a wait comes from.
//
// Of a port's customs declarations those sent to the red lane wait two days for their release, the others five hours: "Circuit “Rouge”" was
// named, and there it ended. That 41% of the goods from one country go to the red lane, 12% of the others', was said nowhere, as a
// lane is no step and no result, though it is what to ask about next. So a value that is told as what makes cases take or wait longer is held
// against the other columns, and the one it goes with most often is said beside it.
import { saysNothing } from "./attribute-breakdown";
import { kindColumns, NO_VALUE, saysDelay, saysInTime, saysOutcome, saysWhen, type CaseColumn } from "./case-columns";
import { beyondLuck, errorsAmong, fewestOf } from "./chance";
import type { FlatCases } from "./flat-cases";
import { shareText } from "./share-words";
import type { Slices } from "./slices";

/** Of `cases` with a value of another column `held` have the value told of, of the `others` `othersHeld`. */
export interface ValueOrigin { label: string; value: string; held: number; cases: number; othersHeld: number; others: number }
/** By the column and value told of, as `originKey` writes them. */
export type ValueOrigins = ReadonlyMap<string, ValueOrigin>;
export const originKey = (key: string, value: string): string => `${key}\u0000${value}`;

/** How much more often, and how many times as often. */
const GAP = 0.2, TIMES = 2.5;
/** Where (nearly) all cases with a value have the other one, the one is a part of the other: a town lies in its region. */
const PART_OF = 0.95;
/** Two that nearly always come together say one thing twice: the queue "Sales" and the "1" pressed for it. */
const TOGETHER = 0.8;
/** Values asked about at most, and those of a column that is asked. */
const ASKED = 8, MOST_VALUES = 40;

const sameText = (one: string, other: string) => one.trim().toLowerCase() === other.trim().toLowerCase();
const numbers = (values: readonly string[]) => values.every((value) => /^[\s\d.,+-]+$/.test(value));
const itsOwn = ({ label, late, changes }: CaseColumn) => !late && !changes && !saysOutcome(label) && !saysWhen(label) && !saysInTime(label) && !saysDelay(label);

/** For each of the values told of, the value of another column it goes with; a value of a column that says how a case came out is not asked about. */
export function* valueOriginSlices(table: FlatCases, told: readonly { key: string; value: string }[]): Slices<ValueOrigins> {
  const size = table.ids.length, fewest = fewestOf(size), origins = new Map<string, ValueOrigin>(), columns = kindColumns(table.columns, table.people?.names ?? []).filter(itsOwn);
  const asked = [...new Map(told.map((item) => [originKey(item.key, item.value), item])).entries()].slice(0, ASKED);
  for (const [name, { key, value }] of asked) {
    const column = columns.find(({ label }) => label === key), own = column?.values.indexOf(value) ?? -1;
    if (!column || own < 0) continue;
    const found: (ValueOrigin & { weight: number })[] = [];
    let looked = 0;
    for (const other of columns) {
      yield;
      if (other === column || other.values.length > MOST_VALUES || numbers(other.values)) continue;
      const wide = column.values.length, both = new Int32Array(other.values.length * wide), cases = new Int32Array(other.values.length), all = new Int32Array(wide);
      let counted = 0;
      for (let index = 0; index < size; index++) { const has = other.of[index], is = column.of[index]; if (has === NO_VALUE || is === NO_VALUE) continue; both[has * wide + is]++; cases[has]++; all[is]++; counted++; }
      if (!all[own] || partOf(both, cases, all)) continue;
      for (const [has, times] of cases.entries()) {
        const held = both[has * wide + own], others = counted - times, rest = all[own] - held;
        if (times < fewest || others < fewest || saysNothing(other.values[has]) || sameText(other.values[has], value)) continue;
        looked++;
        const share = held / times, beside = rest / others;
        if (share - beside >= GAP && share >= TIMES * beside && share < PART_OF && held < PART_OF * all[own] && !(share >= TOGETHER && held >= TOGETHER * all[own])) found.push({ label: other.label, value: other.values[has], held, cases: times, othersHeld: rest, others, weight: (share - beside) * Math.sqrt(times) });
      }
    }
    const errors = errorsAmong(looked), first = found.sort((a, b) => b.weight - a.weight).find((item) => beyondLuck(item.held, item.cases, item.othersHeld, item.others, errors));
    if (first) { const { weight: _, ...origin } = first; origins.set(name, origin); }
  }
  return origins;
}

/** Whether one of two columns only parts the other further: each of its values lies (nearly) whole in one of the other's. */
function partOf(both: Int32Array, cases: Int32Array, all: Int32Array): boolean {
  const wide = all.length, mostOf = Array.from(cases, () => 0), mostIn = Array.from(all, () => 0);
  for (let place = 0; place < both.length; place++) { const has = Math.floor(place / wide), is = place % wide; mostOf[has] = Math.max(mostOf[has], both[place]); mostIn[is] = Math.max(mostIn[is], both[place]); }
  const sum = (values: ArrayLike<number>) => Array.from(values).reduce((total, value) => total + value, 0), counted = sum(all);
  // One value for nearly all cases says nothing of either.
  return Math.max(...cases) < PART_OF * counted && sum(mostOf) >= PART_OF * counted && Math.max(...all) < PART_OF * counted || sum(mostIn) >= PART_OF * counted && Math.max(...cases) < PART_OF * counted;
}

/** " 41% of the cases with Pays “Chine” are such cases, 12% of the others."; empty where there is none. */
export function originWords(origins: ValueOrigins | undefined, key: string, value: string): string {
  const found = origins?.get(originKey(key, value));
  return found ? ` ${shareText(found.held, found.cases)} of the cases with ${found.label} “${found.value}” have ${key} “${value}”, ${found.othersHeld ? shareText(found.othersHeld, found.others) : "none"} of the others.` : "";
}
