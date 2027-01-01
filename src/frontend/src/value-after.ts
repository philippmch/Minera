// Round SR: a part of the cases told by a value they only got after the step something is told of.
//
// Since June a paint shop's housings come back, so more of the cases with pieces scrapped are housings: "since June 65% of the cases with Scrap in
// 10 – 999 go through “Milling”, 20% before" stood below it. What is scrapped is counted at the inspection, long after the milling.
import { NO_CASE_EVENT, type Deeds } from "./share-changes";
import { kindColumns, NO_VALUE } from "./case-columns";
import type { CasePeriods, LogPart } from "./log-parts";

/** Cases looked at, those needed, and the part of them that had done it before they had the value. */
const SAMPLED = 400, FEWEST = 10, BEFORE = 0.8;

/** Whether most of the cases of a column's value that do what is asked had begun it in a row before the first one with the value. */
export function hadBegunBefore({ group: { inEvent }, cases }: LogPart, first: NonNullable<Deeds["firstAt"]>, deed: number): boolean {
  if (!inEvent) return false;
  const every = Math.max(1, Math.floor(cases.length / SAMPLED));
  let both = 0, before = 0;
  // Of a rare thing all cases are looked at, until there are enough.
  for (let turn = 0; turn < every && both < SAMPLED / 4; turn++) for (let place = turn; place < cases.length; place += every) {
    const index = cases[place], at = first(deed, index);
    if (at === NO_CASE_EVENT) continue;
    both++;
    let had = false;
    for (let event = 0; event <= at && !had; event++) had = inEvent(index, event);
    if (!had) before++;
  }
  return both >= FEWEST && before >= BEFORE * both;
}

/** The part of a change that must come from other kinds of cases for it to be only that. */
const BY_KIND = 0.75;
/**
 * Whether the cases that have got a value on their way do something more or less often only as they are other ones since then: with the housings that come back
 * most cases with scrap are housings, which are never measured, and "17% of the cases with Scrap in 10 – 999 do “Measuring” more than once, 48% before".
 */
export function onlyOtherKinds({ by, cases, group: { inEvent } }: LogPart, { deed, before, after, gap }: { deed: number; before: readonly number[]; after: readonly number[]; gap: number }, { visit, soon, counts }: Deeds, { of }: CasePeriods): boolean {
  const { columns, people } = soon?.table ?? {};
  if (!inEvent || !columns?.size) return false;
  const kinds = kindColumns(columns, people?.names ?? []).filter((column) => column.tells && !column.late && columns.get(by) !== column), sides = new Map([...before.map((at) => [at, 0] as const), ...after.map((at) => [at, 1] as const)]);
  const tallies = kinds.map(({ values }) => ({ all: [0, 1].map(() => new Float64Array(values.length)), held: [0, 1].map(() => new Float64Array(values.length)) }));
  if (!tallies.length) return false;
  for (const index of cases) {
    const side = sides.get(of[index]);
    if (side === undefined || !counts(index)) continue;
    let does = 0;
    visit(index, (one) => { if (one === deed) does = 1; });
    for (const [place, { all, held }] of tallies.entries()) { const value = kinds[place].of[index]; if (value !== NO_VALUE) { all[side][value]++; held[side][value] += does; } }
  }
  return tallies.some(({ all, held }) => {
    const [cases, since] = all.map((counts) => counts.reduce((one, other) => one + other, 0));
    if (!cases || !since) return false;
    // What would be so with the kinds there are since then if each did as before.
    const usual = held[0].reduce((one, other) => one + other, 0) / cases, as = all[1].reduce((sum, count, value) => sum + count * (all[0][value] ? held[0][value] / all[0][value] : usual), 0) / since;
    return (as - usual) * Math.sign(gap) >= BY_KIND * Math.abs(gap);
  });
}
