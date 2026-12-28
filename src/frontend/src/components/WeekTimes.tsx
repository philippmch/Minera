import { useMemo, useState } from "react";
import type { SpanMeasure } from "../attribute-breakdown";
import type { LogClock } from "../log-clock";
import type { LogCases } from "../over-time";
import { shareText } from "../share-words";
import { known } from "../slices";
import { busyWeekWords, evenWeek, FEW_TIMES, weekCasesWords, weekCountSlices, WEEKDAYS, weekLengthSlices, weekSentence, weekShades, weekUnits, whoseWords, type WeekFinding } from "../week-times";
import { daysOffWords } from "../work-calendar";
import { useWorkCalendar } from "../working-hours";
import { useSliced } from "./useSliced";
import { withUnits } from "../unit-words";

const count = (n: number) => n.toLocaleString("en-US");
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

/** Round LM-C127: at which hours, on which weekdays and (round LM-C156) in which days of the month cases wait longer or end otherwise, and the week with what happens when. */
export function WeekTimes({ items, cases, names, clock, duration, measure, working, small, busy, onFilterCases }: {
  items: readonly WeekFinding[]; cases: LogCases; names: readonly string[]; clock: LogClock;
  duration: (seconds: number) => string;
  measure: SpanMeasure;
  /** `measure` counts working hours only. */
  working: boolean;
  /** Counted at once, not after the page shows. */
  small: boolean;
  busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
}) {
  const { ids } = cases.table, week = useMemo(() => weekUnits(cases.table, clock).length === 2, [cases, clock]);
  const { daysOff } = useWorkCalendar();
  if (!items.length && !week && !daysOff.length) return null;
  return <div className="what-changed week-times">
    <h3>When in the day, the week and the month</h3>
    {items.length > 0 && <><ul>{items.map((item) => <li key={`${item.kind}:${"step" in item ? item.step : "to" in item ? `${item.from}:${item.to}` : ""}:${item.kind === "wait" || item.kind === "work" || item.kind === "days" ? whoseWords(item) : item.kind === "step" ? item.at ?? (item.instead === undefined ? "" : `-${item.instead}`) : ""}:${item.window.unit}`}><p>
      {weekSentence(item, names, duration).map((run, index) => typeof run === "string" ? withUnits(run) : <strong key={index}>{withUnits(run.b)}</strong>)}
      {onFilterCases && item.ids.length > 0 && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${weekCasesWords(item, names)}, on every view`} onClick={() => onFilterCases(Array.from(item.ids, (index) => ids[index]), true, weekCasesWords(item, names))}>Keep only those {count(item.ids.length)}</button>}
    </p></li>)}</ul>
    {items.some(({ kind }) => kind !== "days") && <p className="query-intro">Compared with cases of the same kind and the same months at other times.</p>}</>}
    {week && <WeekGrid cases={cases} names={names} clock={clock} small={small} measure={measure} duration={duration} working={working} />}
    {daysOff.length > 0 && <p className="query-intro">Nobody worked on {daysOff.length === 1 ? "one working day" : `${daysOff.length} working days`}, as on public holidays: {daysOffWords(daysOff)}. “Count working hours only” leaves them out.</p>}
  </div>;
}

/** Seven days of 24 hours, the darker the more often or (round LM-C132) the longer it takes from then on. */
function WeekGrid({ cases, names, clock, small, measure, duration, working }: { cases: LogCases; names: readonly string[]; clock: LogClock; small: boolean; measure: SpanMeasure; duration: (seconds: number) => string; working: boolean }) {
  const [picked, setPicked] = useState(""), step = picked === "" || !names.includes(picked) ? null : names.indexOf(picked);
  const [long, setLong] = useState(false), [over, setOver] = useState<readonly [day: number, hour: number] | null>(null);
  const counts = useSliced(() => weekCountSlices(cases.table, clock, step), [cases, clock, step], small);
  const lengths = useSliced(() => long ? weekLengthSlices(cases, clock, step, measure) : known(null), [cases, clock, step, measure, long], small);
  const shown: readonly (readonly (number | null)[])[] | null = long ? lengths?.typical ?? null : counts;
  const most = useMemo(() => { let found: [number, number] = [0, 0]; shown?.forEach((hours, day) => hours.forEach((value, hour) => { if ((value ?? -1) > (shown[found[0]][found[1]] ?? -1)) found = [day, hour]; })); return found; }, [shown]);
  const all = counts?.flat().reduce((sum, times) => sum + times, 0) ?? 0, even = !long && evenWeek(counts ?? []), [day, hour] = over ?? most;
  // One hour of a few very long times would leave all others pale.
  // Round LM-C134: how long starts at the shortest, not at none: 4 days beside 5 looked alike.
  const [low, top] = useMemo(() => { const values = (shown?.flat() ?? []).filter((value): value is number => value !== null && value > 0).sort((a, b) => a - b); return !values.length ? [0, 0] : long ? weekShades(values) : [0, values[values.length - 1]]; }, [shown, long]);
  const when = `${WEEKDAYS[day]}s from ${hour}:00 to ${hour + 1}:00`;
  const lengthText = () => {
    const value = shown?.[day][hour] ?? null, times = lengths?.times[day][hour] ?? 0, what = step === null ? "cases that start then typically take" : `from “${picked}” to the next step it typically takes`;
    if (value !== null) return `${over ? when : `Longest on ${when}`}: ${what} ${duration(value)} (${count(times)} times${working ? ", working hours only" : ""}). Palest at ${duration(low)}, darkest from ${duration(top)}; hours with fewer than ${FEW_TIMES} are left blank.`;
    if (over) return `${when}: ${times ? `only ${count(times)}, too few to say how long` : "none"}.`;
    return lengths?.times.flat().some(Boolean) ? "Too few in each hour of the week to say how long it takes." : "Nothing comes after this step.";
  };
  return <div className="week-grid">
    <label>In each hour of the week: <select aria-label="What to show in each hour of the week" value={long ? "long" : "often"} onChange={(event) => { setLong(event.target.value === "long"); setOver(null); }}><option value="often">How often</option><option value="long">{step === null ? "How long from then on" : "How long to the next step"}</option></select></label>{" "}
    <select aria-label="Of which step" value={step === null ? "" : picked} onChange={(event) => { setPicked(event.target.value); setOver(null); }}><option value="">Cases start</option>{names.map((name) => <option key={name} value={name}>{name}</option>)}</select>
    {shown && <>
      <table onPointerLeave={() => setOver(null)}><caption className="visually-hidden">{long ? `How long ${step === null ? "cases take" : `it takes from “${picked}” to the next step`}, by the hour of the week` : `How often ${step === null ? "cases start" : `“${picked}” is done`} in each hour of the week`}</caption>
        <thead><tr><td />{HOURS.filter((at) => at % 3 === 0).map((at) => <th key={at} colSpan={3} scope="colgroup">{at}:00</th>)}</tr></thead>
        <tbody>{shown.map((hours, at) => <tr key={WEEKDAYS[at]}><th scope="row" title={WEEKDAYS[at]}>{WEEKDAYS[at].slice(0, 3)}</th>{hours.map((held, from) => <td key={from} className={over && over[0] === at && over[1] === from ? "over" : undefined}
          style={held ? { background: `color-mix(in srgb, var(--copper) ${Math.round(8 + 92 * Math.max(0, Math.min(1, (held - low) / (top - low))))}%, var(--paper))` } : undefined} onPointerEnter={() => setOver([at, from])} onPointerDown={() => setOver([at, from])}><span className="visually-hidden">{held === null ? "" : long ? duration(held) : held}</span></td>)}</tr>)}</tbody>
      </table>
      {long ? <p className="query-intro">{lengthText()}</p>
        : !over && even ? <p className="query-intro">Spread evenly over the week: no hour of it stands out.</p> : !over ? <p className="query-intro">{busyWeekWords(counts!, shareText)}</p> : <p className="query-intro">{when}: {count(counts![day][hour])} of {count(all)} ({shareText(counts![day][hour], all)})</p>}
    </>}
  </div>;
}
