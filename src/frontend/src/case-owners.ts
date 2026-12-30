// Round LM-C318: whose cases they are, as one more column of the cases, for what
// asks which cases are late most often. A landlord's repairs name the contractor
// as who did the work: "With Trade “Damp & Mould” 36% are late, with the others
// 18%" was told of 160 late ones, and not that one contractor has 41% of its
// jobs late and the others 14%.

import { NO_VALUE, type CaseColumn, type CaseColumns } from "./case-columns";
import type { FlatCases } from "./flat-cases";
import { OWNER_KEY } from "./owner-key";
import { inChunks, type Slices } from "./slices";

/** People at most, the part of the cases that may pass through several hands, and events a case must have on average. */
const MOST_OWNERS = 100, HANDED_ON = 0.02, EVENTS = 2;
const kept = new WeakMap<FlatCases, { key: string; columns: CaseColumns | undefined }>();

/** The columns of the cases, with their owners where each case is one person's from its first step to its last. A column that names the same people comes first, and is what is told. */
export function* columnsWithOwners(table: FlatCases): Slices<CaseColumns | undefined> {
  const { columns, people, offsets } = table, size = table.ids.length, known = kept.get(table);
  if (known?.key === OWNER_KEY) return known.columns;
  const keep = (all: CaseColumns | undefined) => { kept.set(table, { key: OWNER_KEY, columns: all }); return all; };
  if (!people || people.names.length < 2 || people.names.length > MOST_OWNERS || 2 * people.names.length > size || offsets[size] < EVENTS * size || [...columns?.values() ?? []].some(({ label }) => label === OWNER_KEY)) return keep(columns);
  const of = new Uint8Array(size).fill(NO_VALUE);
  let several = 0, named = 0;
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const who = people.of[at];
      if (who < 0 || who === of[index]) continue;
      if (of[index] !== NO_VALUE) { several++; of[index] = NO_VALUE; break; }
      of[index] = who;
    }
  });
  for (const who of of) if (who !== NO_VALUE) named++;
  const own: CaseColumn = { label: OWNER_KEY, values: people.spelled ?? people.names, of, tells: true };
  if (several > HANDED_ON * size || 2 * named < size) return keep(columns);
  return keep(new Map([...columns ?? [], [`owner:${OWNER_KEY}`, own]]));
}
