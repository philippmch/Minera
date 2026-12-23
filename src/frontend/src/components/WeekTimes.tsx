import { useMemo, useState } from "react";
import type { LogClock } from "../log-clock";
import type { LogCases } from "../over-time";
import { shareText } from "../share-words";
import { evenWeek, weekCasesWords, weekCountSlices, WEEKDAYS, weekSentence, weekUnits, type WeekFinding } from "../week-times";
import { daysOffWords } from "../work-calendar";
import { useWorkCalendar } from "../working-hours";
import { useSliced } from "./useSliced";

const count = (n: number) => n.toLocaleString("en-US");
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

/** Round LM-C127: at which hours and on which weekdays cases wait longer or end otherwise, and the week with what happens when. */
export function WeekTimes({ items, cases, names, clock, duration, small, busy, onFilterCases }: {
  items: readonly WeekFinding[]; cases: LogCases; names: readonly string[]; clock: LogClock;
  duration: (seconds: number) => string;
  /** Counted at once, not after the page shows. */
  small: boolean;
  busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
}) {
  const { ids } = cases.table, week = useMemo(() => weekUnits(cases.table, clock).length === 2, [cases, clock]);
  const { daysOff } = useWorkCalendar();
  if (!items.length && !week && !daysOff.length) return null;
  return <div className="what-changed week-times">
    <h3>When in the day and the week</h3>
    {items.length > 0 && <><ul>{items.map((item) => <li key={`${item.kind}:${"step" in item ? item.step : "to" in item ? `${item.from}:${item.to}` : ""}:${item.window.unit}`}><p>
      {weekSentence(item, names, duration).map((run, index) => typeof run === "string" ? run : <strong key={index}>{run.b}</strong>)}
      {onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${weekCasesWords(item, names)}, on every view`} onClick={() => onFilterCases(Array.from(item.ids, (index) => ids[index]), true, weekCasesWords(item, names))}>Keep only those {count(item.ids.length)}</button>}
    </p></li>)}</ul>
    <p className="query-intro">Compared with cases of the same kind and the same months at other times.</p></>}
    {week && <WeekGrid cases={cases} names={names} clock={clock} small={small} />}
    {daysOff.length > 0 && <p className="query-intro">Nobody worked on {daysOff.length === 1 ? "one working day" : `${daysOff.length} working days`}, as on public holidays: {daysOffWords(daysOff)}. “Count working hours only” leaves them out.</p>}
  </div>;
}

/** Seven days of 24 hours, the darker the more often. */
function WeekGrid({ cases, names, clock, small }: { cases: LogCases; names: readonly string[]; clock: LogClock; small: boolean }) {
  const [picked, setPicked] = useState(""), step = picked === "" || !names.includes(picked) ? null : names.indexOf(picked);
  const [over, setOver] = useState<readonly [day: number, hour: number] | null>(null);
  const counts = useSliced(() => weekCountSlices(cases.table, clock, step), [cases, clock, step], small);
  const most = useMemo(() => { let found: [number, number] = [0, 0]; counts?.forEach((hours, day) => hours.forEach((times, hour) => { if (times > counts[found[0]][found[1]]) found = [day, hour]; })); return found; }, [counts]);
  const all = counts?.flat().reduce((sum, times) => sum + times, 0) ?? 0, top = counts ? counts[most[0]][most[1]] : 0, even = evenWeek(counts ?? []), [day, hour] = over ?? most;
  return <div className="week-grid">
    <label>How often in each hour of the week: <select value={step === null ? "" : picked} onChange={(event) => { setPicked(event.target.value); setOver(null); }}><option value="">Cases start</option>{names.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
    {counts && <>
      <table onPointerLeave={() => setOver(null)}><caption className="visually-hidden">How often {step === null ? "cases start" : `“${picked}” is done`} in each hour of the week</caption>
        <thead><tr><td />{HOURS.filter((at) => at % 3 === 0).map((at) => <th key={at} colSpan={3} scope="colgroup">{at}:00</th>)}</tr></thead>
        <tbody>{counts.map((hours, at) => <tr key={WEEKDAYS[at]}><th scope="row" title={WEEKDAYS[at]}>{WEEKDAYS[at].slice(0, 3)}</th>{hours.map((times, from) => <td key={from} className={over && over[0] === at && over[1] === from ? "over" : undefined}
          style={times ? { background: `color-mix(in srgb, var(--copper) ${Math.round(8 + 92 * times / top)}%, var(--paper))` } : undefined} onPointerEnter={() => setOver([at, from])} onPointerDown={() => setOver([at, from])}><span className="visually-hidden">{times}</span></td>)}</tr>)}</tbody>
      </table>
      {!over && even ? <p className="query-intro">Spread evenly over the week: no hour of it stands out.</p> : <p className="query-intro">{over ? "" : "Most often on "}{WEEKDAYS[day]}s from {hour}:00 to {hour + 1}:00: {count(counts[day][hour])} of {count(all)} ({shareText(counts[day][hour], all)})</p>}
    </>}
  </div>;
}
