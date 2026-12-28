import { useMemo, useState } from "react";
import { bookedSheets, bookedSlices, bookedSpec, bookedText, bookedTitle, hoursColumn } from "../booked-hours";
import { casesOfLogSlices } from "../flat-cases";
import { dataClock } from "../log-clock";
import { shownLogName } from "../opened-log-file";
import { keepLastTable } from "../own-tables";
import { SLICED_EVENTS } from "../slices";
import { calendarSeconds } from "../timing-overview";
import type { MineraExport, Trace } from "../types";
import { useWorkingHours, workingSchedule } from "../working-hours";
import { TableExport } from "./TableExport";
import { useRowsShown } from "./useRowsShown";
import { useSliced } from "./useSliced";

/** People listed before the rest are asked for. */
const SHOWN = 15;

/** Round LM-C270: how long each person worked in each month, and what it came to: the first thing on Resources for a time sheet (`sheet`), below the people for any other log that says how long steps take. */
export function BookedHours({ data, traces, fileBase, sheet = false }: { data: MineraExport; traces: readonly Trace[]; fileBase?: string; sheet?: boolean }) {
  const own = useMemo(() => Boolean(hoursColumn(traces)?.sheet) === sheet, [traces, sheet]);
  const clock = useMemo(() => dataClock(data, traces), [data, traces]), [working] = useWorkingHours(), schedule = useMemo(() => workingSchedule(working, clock), [working, clock]), measure = schedule?.measure ?? calendarSeconds;
  const booked = useSliced(function* () { return own && traces.length ? yield* bookedSlices(yield* casesOfLogSlices(traces, data.activities.map(({ name }) => name)), clock, measure) : null; }, [own, traces, clock, measure], !(data.event_count >= SLICED_EVENTS));
  const [picked, setPicked] = useState<string | null>(null), people = useMemo(() => (booked?.people ?? []).map((name, at) => ({ name, at })), [booked]);
  const rows = useRowsShown(people, SHOWN, { noun: "people", text: ({ name }) => name });
  if (!booked) return null;
  const { measures, periods, entries, unit, column } = booked, shown = measures.find(({ label }) => label === picked) ?? measures[0], wide = periods.length, title = shown.hours ? bookedTitle(booked) : `${shown.label} by person and ${unit}`;
  const most = shown.cells.reduce((largest, value) => Math.max(largest, value), 0), shade = (value: number) => value > 0 && most > 0 ? { background: `color-mix(in srgb, var(--copper) ${Math.round(4 + value / most * 34)}%, transparent)` } : undefined;
  return (
    <section className="panel compare-table cross-table reveal resources-wide" aria-label={title}>
      <div className="panel-head"><h2>{title}</h2><span className="panel-meta">{bookedText(shown, shown.total)} in all</span>
        {fileBase !== undefined && <TableExport file={`${fileBase} - hours`} label={`${measures.map(({ label }) => label).join(" and ")} by person and ${unit}`} tables={(only) => { const sheets = bookedSheets(booked); return only ? [sheets[measures.indexOf(shown)]] : sheets; }} />}</div>
      {measures.length > 1 && <div className="view-settings"><label>Add up <select value={shown.label} onChange={(event) => setPicked(event.target.value)}>{measures.map(({ label }) => <option key={label} value={label}>{label}</option>)}</select></label></div>}
      {rows.find}
      <div className="activity-table-scroll cross-scroll"><table className="activity-table compare-every">
        <thead><tr><th>Person</th><th className="num">Entries</th><th className="num">All</th>{periods.map((name) => <th key={name} className="num compare-time">{name}</th>)}</tr></thead>
        <tbody>
          {rows.shown.map(({ name, at }) => <tr key={name}><td className="compare-label">{name}</td><td className="num">{entries[at].toLocaleString("en-US")}</td><td className="num cross-all">{bookedText(shown, shown.byPerson[at])}</td>
            {periods.map((period, place) => { const value = shown.cells[at * wide + place]; return <td key={period} className="num" style={shade(value)}>{bookedText(shown, value)}</td>; })}</tr>)}
          <tr className="compare-total"><td className="compare-label">All</td><td className="num">{entries.reduce((sum, count) => sum + count, 0).toLocaleString("en-US")}</td><td className="num cross-all">{bookedText(shown, shown.total)}</td>
            {periods.map((period, place) => <td key={period} className="num">{bookedText(shown, shown.byPeriod[place])}</td>)}</tr>
        </tbody></table></div>
      {rows.more}
      <p className="filters-hint">{shown.hours && column === null ? `From the start to the end of each step${schedule ? ", in working hours" : ""}, in the ${unit} it ended.` : `As “${shown.label}” of each entry says, in the ${unit} it is dated.`}{" "}
        <a href="#/view/tables" title="The same table in Tables, where another column can take the place of the people or the time" onClick={() => keepLastTable(shownLogName(data.dataset), bookedSpec(booked, shown))}>Split it by something else in Tables</a></p>
    </section>
  );
}
