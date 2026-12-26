// Round LM-C169: a number that parts the times is told from that number on.
//
// Bills from 20,000 on are paid after 20 days, the others after 9: "Fee estimate in 10,000 – 19,999: typically 9 days, the
// others 14" was one range of the quicker side, held against both. And that loans of 15,000 to 24,999 are quicker than the
// others was only the other side of the second assessment there is from 25,000 on. Where a column has such a number
// (step-limits.ts), all its ranges on either side of it are asked, and where they differ (nearly) as much as the range
// does, the side that takes longer is told.
import type { AttributeBreakdown, AttributeValueRow } from "./attribute-breakdown";
import { bandLabel, bandWords, type NumberBand } from "./number-bands";

/** All of a column's ranges from a number on (or below it) as one, as a Keep sends it. */
export function limitRow({ values }: AttributeBreakdown, from: number, above: boolean): AttributeValueRow | null {
  const rows = values.filter(({ band }) => band && (above ? band.min >= from : band.max < from)), whole = rows.every(({ band }) => Number.isInteger(band!.min) && Number.isInteger(band!.max));
  if (!rows.length) return null;
  if (rows.length === 1) return rows[0];
  const min = Math.min(...rows.map(({ band }) => band!.min)), max = Math.max(...rows.map(({ band }) => band!.max)), band: NumberBand = { min, max, ...(above ? { from } : { below: from }), ...(rows[0].band!.years ? { years: true as const } : {}), ...(rows[0].band!.unset ? { unset: true as const } : {}) };
  return { label: bandLabel(band, whole, !above, above), value: `${min}..${max}`, band, cases: rows.reduce((sum, { cases }) => sum + cases, 0), events: rows.reduce((sum, { events }) => sum + events, 0), median: null, mean: null };
}

/** How much of a range's difference must be left between the two sides. */
const AS_FAR = 0.8;
interface Found { key: string; level: "case" | "event"; label: string; value: string; cases: number; median: number; others: number; othersMedian: number; row: AttributeValueRow; also?: string[]; }

/**
 * `found` (of one step, or of the whole case), a column's ranges as the side of its number that takes longer where that says
 * as much. `timesOf` gives the times of the cases in some of a column's ranges, `compared` holds them against the others.
 */
export function fromTheNumber<T extends Found>(found: readonly T[], breakdowns: readonly AttributeBreakdown[], timesOf: (entry: AttributeBreakdown, rows: readonly number[]) => Float64Array, compared: (times: Float64Array, item: T) => Pick<Found, "cases" | "median" | "others" | "othersMedian"> | null, told?: (row: AttributeValueRow, times: Float64Array) => void): T[] {
  let out = [...found];
  for (const entry of breakdowns) {
    const from = entry.jump ?? entry.limits?.find(({ since }) => since === undefined)?.from;
    if (from === undefined || !entry.values[0]?.band) continue;
    const own = out.filter((item) => item.key === entry.key && item.level === entry.level && item.row.band), gap = ({ median, othersMedian }: Pick<Found, "median" | "othersMedian">) => median - othersMedian;
    const first = own.reduce<T | undefined>((most, item) => most && Math.abs(gap(most)) >= Math.abs(gap(item)) ? most : item, undefined);
    if (!first) continue;
    const { band } = first.row, side = (above: boolean) => entry.values.flatMap((row, at) => row.band && row.band.min >= from === above ? [at] : []);
    // The one range on its side of the number, or all of them already, is what there is to say.
    if (band!.min < from && band!.max >= from || side(band!.min >= from).every((at) => { const other = entry.values[at].band!; return other.min >= band!.min && other.max <= band!.max; })) continue;
    const sides = [true, false].flatMap((above) => {
      const row = limitRow(entry, from, above), rows = side(above), times = rows.length ? timesOf(entry, rows) : null, beside = times && row && compared(times, first);
      return beside && gap(beside) > 0 && gap(beside) >= AS_FAR * Math.abs(gap(first)) ? [{ row: row!, times: times!, beside }] : [];
    }), [longer] = sides;
    if (!longer) continue;
    const row = { ...longer.row, median: longer.beside.median, mean: longer.times.reduce((sum, time) => sum + time, 0) / longer.times.length };
    told?.(row, longer.times);
    const item = { ...first, ...longer.beside, row, value: row.label, label: `${entry.key} ${bandWords(row.label)}`, also: undefined };
    out = out.flatMap((other) => other === first ? [item] : own.includes(other) ? [] : [other]);
  }
  return out;
}
