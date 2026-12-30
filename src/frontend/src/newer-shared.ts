// Round QU: what many of the newer cases on a list have in common. "Newer events against this log" named 17 payouts that take far
// longer and 40 invoices paid before their approval, and left it to the reader to open them one by one to see that eleven of the
// 17 go to Poland and that one clerk had paid 36 of the 40.
import { amountsOfLogSlices } from "./case-amounts";
import { caseColumnSlices, MOST_VALUES } from "./case-columns";
import { farDateSlices } from "./far-dates";
import { flatCaseSlices, type FlatCases } from "./flat-cases";
import type { Deed, NewerJoined } from "./newer-kept";
import { sharesApart } from "./compare";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { holdsSlices, SHARED_PART, SHARED_TIMES, sharedAmongSlices, type SlowShared } from "./slow-where";
import type { Trace } from "./types";

/** Cases looked through for the columns that tell cases apart, spread over the log, and so many columns are read of the newer file at most. */
const SAMPLED = 400, COLUMNS = 20;
/** A column that changes within more of the cases tells of their steps. */
const CHANGING = 0.1;
const NUMBER = /^[-+]?[^\p{L}\d]{0,3}\d[\d.,'\s]*[^\p{L}\d]{0,3}$/u;

/** The columns of the open log ("case:Site", "event:Amount") that a newer case is told apart by: of a few values each, or of numbers. Which of them do is asked of the newer cases then. */
export function tellingColumns(traces: readonly Trace[]): string[] {
  interface Found { values: Set<string>; cases: number; changing: number; numbers: number }
  const found = new Map<string, Found>(), every = Math.max(1, Math.ceil(traces.length / SAMPLED));
  const put = (id: string, first: string | null | undefined, last: string | null | undefined) => {
    if (!first && !last) return;
    let own = found.get(id);
    if (!own) found.set(id, own = { values: new Set(), cases: 0, changing: 0, numbers: 0 });
    own.cases++;
    if (first && last && first !== last) own.changing++;
    if (NUMBER.test(last || first!)) own.numbers++;
    own.values.add(last || first!);
  };
  for (let index = 0; index < traces.length; index += every) {
    const { attributes, events } = traces[index];
    for (const [key, value] of Object.entries(attributes ?? {})) if (key !== "concept:name") put(`case:${key}`, value, value);
    if (!events.length) continue;
    const first = events[0].attributes ?? {}, last = events[events.length - 1].attributes ?? {};
    for (const key of new Set([...Object.keys(first), ...Object.keys(last)])) put(`event:${key}`, first[key], last[key]);
  }
  const few = ({ values }: Found) => values.size <= MOST_VALUES;
  return [...found].filter(([, own]) => own.values.size > 1 && own.changing <= CHANGING * own.cases && (few(own) || own.numbers >= 0.9 * own.cases))
    .sort(([, a], [, b]) => Number(few(b)) - Number(few(a))).slice(0, COLUMNS).map(([id]) => id);
}

/** The newer cases alone, each with what the open log has of it; `at`: where each is in `all`. */
export interface NewerFlat { table: FlatCases; at: readonly number[]; }
const flatOf = sharedSlices<NewerFlat>(), tellingOf = sharedSlices<Pick<FlatCases, "ids" | "columns" | "amounts">>();
/** Only the newer cases, each once: reading all of both again took five seconds on 160,000 cases. */
export const newerFlatSlices = (joined: NewerJoined): Slices<NewerFlat> => flatOf(joined, [], function* () {
  const at = [...new Set(joined.own)], held = at.map((place) => joined.all[place]);
  yield;
  return { at, table: yield* flatCaseSlices(held, joined.activities, (yield* farDateSlices(held))?.within) };
});
const newerTellingSlices = (joined: NewerJoined): Slices<Pick<FlatCases, "ids" | "columns" | "amounts">> => tellingOf(joined, [], function* () {
  const { table, at } = yield* newerFlatSlices(joined), held = at.map((place) => joined.all[place]);
  return { ids: table.ids, columns: yield* caseColumnSlices(held), amounts: yield* amountsOfLogSlices(held, joined.activities) };
});

/** Newer cases on one list. `beside`: the cases they are held against, all other newer ones where it is left out. `deed`: what they did that was new, by whom is asked too.
 * Round QV: `there`: the open log's cases that would be on that list (1) and beside it (0), -1 for the others. */
export interface NewerGroup { ids: Iterable<string>; beside?: Iterable<string>; deed?: Deed; there?: Int8Array | null; }
/**
 * Round QV: how it was in the open log. "same": what it is now was so there; "new": it was not; "none": no case there has it at all; null: neither for sure.
 * What a list of newer cases shares is news only if the same cases of the open log did not share it: Poland was as slow before.
 */
export interface SharedBefore { how: "same" | "new" | "none" | null; share: number; otherwise: number; }
/** `by`: it says who did the deed. */
export type NewerShare = SlowShared & { by: boolean; before?: SharedBefore };
/** Fewer cases are looked at one by one. */
const FEWEST = 5;

/** What many of the cases of each group share and few of the others do; null where nothing stands out beyond chance. `open`: the cases of the open log, held against them where a group says which of those would be on its list. */
export function* newerSharedSlices(joined: NewerJoined, groups: readonly NewerGroup[], open?: () => Slices<FlatCases>): Slices<(NewerShare | null)[]> {
  const out: (NewerShare | null)[] = [];
  let places: Map<string, number> | null = null;
  for (const { ids, beside, deed, there } of groups) {
    const own = [...ids];
    if (own.length < FEWEST) { out.push(null); continue; }
    const { table } = yield* newerFlatSlices(joined), telling = yield* newerTellingSlices(joined), size = table.ids.length;
    places ??= new Map(table.ids.map((id, index) => [id, index]));
    const sides = new Float64Array(size).fill(beside ? NaN : 0);
    const put = (id: string, side: number) => { const place = places!.get(id); if (place !== undefined) sides[place] = side; };
    if (beside) for (const id of beside) put(id, 0);
    for (const id of own) put(id, 1);
    const who = deed && table.people ? { words: table.people.spelled ?? table.people.names, of: yield* whoDid(table, sides, deed) } : null;
    const best = yield* sharedAmongSlices(telling, sides, null, who);
    if (!best) { out.push(null); continue; }
    const by = !!who?.words.includes(best.words), share: NewerShare = { words: best.words, share: best.share, otherwise: best.otherwise, by };
    if (open && there) {
      const old = yield* open();
      let holds: Int8Array | null = null;
      if (best.has) holds = yield* holdsSlices(old, best.has);
      else if (by && old.people) { const did = yield* whoDid(old, there, deed!), name = old.people.names.indexOf(table.people!.names[who!.words.indexOf(best.words)]); holds = Int8Array.from(did, (one) => one < 0 ? -1 : Number(one === name)); }
      const before = holds && (yield* beforeSlices(holds, there, best, own.length));
      if (before) share.before = before;
    }
    out.push(share);
  }
  return out;
}

/** How it was among the open log's cases of the list (1 in `there`) and beside it; null where too few were on it. */
function* beforeSlices(holds: Int8Array, there: Int8Array, { share: now }: SlowShared, many: number): Slices<SharedBefore | null> {
  const held = [0, 0], of = [0, 0];
  let any = false;
  yield* inChunks(holds.length, (start, stop) => { for (let index = start; index < stop; index++) { any ||= holds[index] === 1; const side = there[index]; if (side < 0 || holds[index] < 0) continue; of[side]++; held[side] += holds[index]; } });
  if (!any) return { how: "none", share: 0, otherwise: 0 };
  if (of[1] < FEWEST || !of[0]) return null;
  const share = held[1] / of[1], otherwise = held[0] / of[0], apart = share >= SHARED_TIMES * otherwise && sharesApart(held[1], of[1], held[0], of[0]);
  // Of a few slow ones there a value of every fourth may have been missed by luck: "new" is said only where the two shares are apart too.
  const how = apart && share >= SHARED_PART ? "same" : !apart && now >= SHARED_TIMES * share && sharesApart(Math.round(now * many), many, held[1], of[1]) ? "new" : null;
  return { how, share, otherwise };
}

/** Who did the step that was new in the cases of side 1, and who did that step first in the others; -1 for nobody. */
function* whoDid({ names, offsets, steps, people }: Pick<FlatCases, "names" | "offsets" | "steps" | "people">, sides: ArrayLike<number>, deed: Deed): Slices<Int32Array> {
  const step = names.indexOf(deed.step), from = deed.kind === "next" ? names.indexOf(deed.from) : -1, of = new Int32Array(sides.length).fill(-1);
  if (deed.kind !== "start") yield* inChunks(sides.length, (start, stop) => {
    for (let index = start; index < stop; index++) for (let at = offsets[index], times = 0; at < offsets[index + 1]; at++) if (steps[at] === step && (sides[index] !== 1 || (from < 0 || at > offsets[index] && steps[at - 1] === from) && ++times > Number(deed.kind === "again"))) { of[index] = people!.of[at]; break; }
  });
  return of;
}

/** Behind what they share: "Country “PL”" ": 65% of these, 14% of the other newer cases"; or behind who did it. `step`: what that is; `beside`: whom they are held against. */
export const shareRest = ({ share, otherwise, by }: NewerShare, step?: string, beside = "the other newer cases", these = "these"): string => {
  const own = shareText(share, 1), others = `${otherwise > 0 ? shareText(otherwise, 1) : "none"} of ${beside}`;
  return by ? ` did ${own} of ${these}, and ${step ? `“${step}”` : "that step"} in ${others}` : `: ${own} of ${these}, ${others}`;
};

/** Round QV: behind that: "It was so before: 66% and 10% in old.csv." */
export function beforeWords({ before }: NewerShare, own: string): string {
  if (!before) return "";
  const { how, share, otherwise } = before, shares = `${share > 0 ? shareText(share, 1) : "none"} and ${otherwise > 0 ? shareText(otherwise, 1) : "none"}`;
  return how === "none" ? `No case of ${own} has it` : how === "same" ? `It was so before: ${shares} in ${own}` : how === "new" ? `That is new: ${shares} in ${own}` : `In ${own} ${shares}`;
}

export interface SharedLine { what: string; cases: number; shared: NewerShare }
/** What the lists share, a line each; with what it was in the open log (`own`), where that is known of one of them. */
export const sharedTables = (lines: readonly SharedLine[], own = "the open log"): SheetTable[] => {
  if (!lines.length) return [];
  const known = lines.some(({ shared }) => shared.before);
  return [{ name: "What they share",
    columns: [{ header: "These cases" }, { header: "Cases", kind: "count" }, { header: "What many of them have" }, { header: "Of these", kind: "percent" }, { header: "Of the others", kind: "percent" },
      ...known ? [{ header: `Of such cases in ${own}`, kind: "percent" as const }, { header: `Of the others in ${own}`, kind: "percent" as const }] : []],
    rows: lines.map(({ what, cases, shared: { words, share, otherwise, by, before } }) => [what, cases, by ? `Done by ${words}` : words, share, otherwise, ...known ? [before?.share ?? null, before?.otherwise ?? null] : []]) }];
};

/** The columns of the newer file that are read, beside those its rules, targets and starts need. */
export const withTelling = (columns: readonly string[], traces: readonly Trace[]): string[] => [...new Set([...columns, ...tellingColumns(traces)])];
