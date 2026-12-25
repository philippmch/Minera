// Round LM-C69: the value each case has in the log's columns that tell cases
// apart (priority, customer group, region), as small arrays beside the flat
// cases (flat-cases.ts): a target can differ by them, also for the cases a
// filter leaves out and for a log opened earlier, whose own rows are gone.

import { onlyOffsets } from "./zoned-times";
import { restatesDuration } from "./attribute-breakdown";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

export interface CaseColumn {
  /** The column's name ("Priority"). */
  label: string;
  values: readonly string[];
  /** Each case's place in `values`, NO_VALUE without one. */
  of: Uint8Array;
  /** The cases shown differ by it, (nearly) all keep one value, and it is not how long they took: a time can be promised by it. */
  tells: boolean;
}

/** By "case:Priority" (a case attribute) or "event:Priority" (a column of the rows), as the breakdowns name them. */
export type CaseColumns = ReadonlyMap<string, CaseColumn>;

export const NO_VALUE = 255;
/** A column of more values is no class of cases a time is promised to. */
const MOST_VALUES = 20;
/** A column that changes within more of the cases than this describes their steps. */
const CHANGING = 0.1;

const OUTCOME = /(^|[^a-z])(outcome|result|resultat|ergebnis|esito|resultado|wynik|status|state|stato|statut|estado|decision|entscheid(ung)?|verdict|disposition|resolution|final)([^a-z]|$)/i;
/** Round LM-C162: "Accepted: true" by itself is one, "Approved by" and "Approved amount" are not. */
const CAME_OF_IT = /^(case:)?(is[ _]?)?(accepted|approved|rejected|refused|declined|cancell?ed|selected|withdrawn|granted|denied|won|lost)\??$/i;
/** Round LM-C117: what came of a case is no kind of it: among the rejected ones nobody rejects more than another. */
export const saysOutcome = (label: string): boolean => OUTCOME.test(label) || CAME_OF_IT.test(label.trim());

/**
 * Round LM-C140: the columns that say what kind of case each is: not what came of it, and not in whose hands it is
 * ("Recruiter"): held against others with the same recruiter nobody has anyone beside them. `people`: in small letters.
 */
export function kindColumns(columns: CaseColumns | undefined, people: readonly string[]): CaseColumn[] {
  const known = new Set(people);
  return [...columns?.values() ?? []].filter(({ label, values }) => values.length > 1 && !saysOutcome(label) && 2 * values.filter((value) => known.has(value.trim().toLowerCase())).length < values.length);
}

const plain = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * The columns with up to 20 values. The value is that of the case's last row, as the case stands now, or of its first one
 * where only that is filled. A target set by a column holds on when a filter leaves one of its values only.
 */
export function* caseColumnSlices(traces: readonly Trace[]): Slices<CaseColumns> {
  const size = traces.length;
  interface Found { label: string; values: Map<string, number>; of: Uint8Array; changing: number; }
  const found = new Map<string, Found | null>();
  // Round NK: by the column's name alone: an id put together for every value of every case took a second.
  const byKey = { case: new Map<string, Found | null>(), event: new Map<string, Found | null>() };
  const put = (level: "case" | "event", key: string, value: string | null | undefined, index: number, over: boolean) => {
    if (value === null || value === undefined || value === "" || (level === "case" && key === "concept:name")) return;
    let column = byKey[level].get(key);
    if (column === null) return;
    if (!column) {
      byKey[level].set(key, column = { label: key, values: new Map(), of: new Uint8Array(size).fill(NO_VALUE), changing: 0 });
      found.set(`${level}:${key}`, column);
    }
    let place = column.values.get(value);
    if (place === undefined) {
      if (column.values.size === MOST_VALUES) { byKey[level].set(key, null); found.set(`${level}:${key}`, null); return; }
      column.values.set(value, place = column.values.size);
    }
    if (column.of[index] !== NO_VALUE && column.of[index] !== place) column.changing++;
    if (over || column.of[index] === NO_VALUE) column.of[index] = place;
  };
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      const { attributes, events } = traces[index];
      if (attributes) for (const key in attributes) put("case", key, attributes[key], index, true);
      const first = events[0]?.attributes, last = events.length > 1 ? events[events.length - 1].attributes : null;
      if (first) for (const key in first) put("event", key, first[key], index, false);
      if (last) for (const key in last) put("event", key, last[key], index, true);
    }
  });
  const columns = new Map<string, CaseColumn>();
  for (const [id, column] of found) {
    if (!column) continue;
    const names = [...column.values.keys()];
    // Round LM-C160: "+02:00" in place of "+01:00" is summer in Berlin, not another kind of case.
    if (onlyOffsets(names)) continue;
    const order = names.map((_, place) => place).sort((a, b) => plain.compare(names[a], names[b]));
    const moved = new Uint8Array(names.length);
    order.forEach((place, at) => { moved[place] = at; });
    columns.set(id, { label: column.label, values: order.map((place) => names[place]), of: column.of.map((place) => place === NO_VALUE ? NO_VALUE : moved[place]), tells: names.length > 1 && column.changing <= CHANGING * size && !(numbers(names) && restatesDuration(traces, lastValue(id))) });
  }
  return columns;
}

const numbers = (names: readonly string[]) => names.length >= 5 && names.every((name) => name.trim() !== "" && Number.isFinite(Number(name)));

/** A case's value in the column `id` as the columns above read it: that of its last row, else of its first. */
const lastValue = (id: string) => {
  const level = id.slice(0, id.indexOf(":")), key = id.slice(id.indexOf(":") + 1);
  return (trace: Trace) => level === "case" ? trace.attributes?.[key] : trace.events[trace.events.length - 1]?.attributes?.[key] || trace.events[0]?.attributes?.[key];
};

/** Two logs' columns as one, the second log's cases after the first's: those both have. */
export function joinColumns(a: CaseColumns | undefined, b: CaseColumns | undefined): CaseColumns {
  const joined = new Map<string, CaseColumn>();
  for (const [id, first] of a ?? []) {
    const second = b?.get(id);
    if (!second) continue;
    const values = [...first.values], place = second.values.map((value) => { const at = values.indexOf(value); return at >= 0 ? at : values.push(value) - 1; });
    if (values.length >= NO_VALUE) continue;
    const of = new Uint8Array(first.of.length + second.of.length);
    of.set(first.of);
    second.of.forEach((value, index) => { of[first.of.length + index] = value === NO_VALUE ? NO_VALUE : place[value]; });
    joined.set(id, { label: first.label, values, of, tells: first.tells });
  }
  return joined;
}
