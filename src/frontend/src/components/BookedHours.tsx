import { useMemo, useState } from "react";
import { bookedSheets, bookedSlices, bookedSpec, bookedText, bookedValue, budgetsTitle, GAPS_TITLE, hoursColumn, measureTitle, sheetSentences, type Booked } from "../booked-hours";
import { budgetPart, dayName, gapWords } from "../time-sheets";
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
  const { measures, periods, entries, unit, column, billable } = booked, shown = measures.find(({ label }) => label === picked) ?? measures[0], value = (who: number | null, period: number | null) => bookedValue(shown, who, period), title = measureTitle(booked, shown), said = sheetSentences(booked);
  const most = shown.part ? 1 : shown.cells.reduce((largest, own) => Math.max(largest, own), 0), shade = (value: number) => value > 0 && most > 0 ? { background: `color-mix(in srgb, var(--copper) ${Math.round(4 + value / most * 34)}%, transparent)` } : undefined;
  return <>
    <section className="panel compare-table cross-table reveal resources-wide" aria-label={title}>
      <div className="panel-head"><h2>{title}</h2><span className="panel-meta">{bookedText(shown, value(null, null))} {shown.part ? "of all hours" : "in all"}</span>
        {fileBase !== undefined && <TableExport file={`${fileBase} - hours`} label={`${measures.map(({ label }) => label).join(" and ")} by person and ${unit}`} tables={(only) => { const sheets = bookedSheets(booked); return only ? [sheets[measures.indexOf(shown)]] : sheets.slice(0, measures.length); }} />}</div>
      {said.billable && <p className="booked-said">{said.billable.map(run)}</p>}
      {measures.length > 1 && <div className="view-settings"><label>{shown.part ? "Show" : "Add up"} <select value={shown.label} onChange={(event) => setPicked(event.target.value)}>{measures.map(({ label }) => <option key={label} value={label}>{label}</option>)}</select></label></div>}
      {rows.find}
      <div className="activity-table-scroll cross-scroll"><table className="activity-table compare-every">
        <thead><tr><th>Person</th><th className="num">Entries</th><th className="num">All</th>{periods.map((name) => <th key={name} className="num compare-time">{name}</th>)}</tr></thead>
        <tbody>
          {rows.shown.map(({ name, at }) => <tr key={name}><td className="compare-label">{name}</td><td className="num">{entries[at].toLocaleString("en-US")}</td><td className="num cross-all">{bookedText(shown, value(at, null))}</td>
            {periods.map((period, place) => { const own = value(at, place); return <td key={period} className="num" style={shade(own)}>{bookedText(shown, own)}</td>; })}</tr>)}
          <tr className="compare-total"><td className="compare-label">All</td><td className="num">{entries.reduce((sum, count) => sum + count, 0).toLocaleString("en-US")}</td><td className="num cross-all">{bookedText(shown, value(null, null))}</td>
            {periods.map((period, place) => <td key={period} className="num">{bookedText(shown, value(null, place))}</td>)}</tr>
        </tbody></table></div>
      {rows.more}
      <p className="filters-hint">{shown.hours && column === null ? `From the start to the end of each step${schedule ? ", in working hours" : ""}, in the ${unit} it ended.` : shown.part || shown.billable ? `The hours “${billable!.column}” says can be billed${shown.part ? ", of all that were booked" : ""}, in the ${unit} they are dated.` : `As “${shown.label}” of each entry says, in the ${unit} it is dated.`}{" "}
        <a href="#/view/tables" title="The same table in Tables, where another column can take the place of the people or the time" onClick={() => keepLastTable(shownLogName(data.dataset), bookedSpec(booked, shown))}>Split it by something else in Tables</a></p>
    </section>
    {booked.budgets && <BudgetTable budgets={booked.budgets} said={said.budgets} fileBase={fileBase} sheets={() => bookedSheets(booked)} />}
    {booked.gaps?.some(({ weeks }) => weeks.length) && <GapTable gaps={booked.gaps} said={said.gaps} fileBase={fileBase} sheets={() => bookedSheets(booked)} />}
  </>;
}

const run = (part: string | { b: string }, at: number) => typeof part === "string" ? part : <strong key={at}>{part.b}</strong>;
type Said = ReturnType<typeof sheetSentences>["gaps"];

/** Round LM-C271: what each project has used of its budget. */
function BudgetTable({ budgets, said, fileBase, sheets }: { budgets: NonNullable<Booked["budgets"]>; said: Said; fileBase?: string; sheets: () => ReturnType<typeof bookedSheets> }) {
  const { label, of, hours, lines } = budgets, title = budgetsTitle(budgets), rows = useRowsShown(lines, SHOWN, { noun: "rows", text: ({ name }) => name }), text = (value: number) => bookedText({ hours }, value);
  return (
    <section className="panel compare-table reveal resources-wide" aria-label={title}>
      <div className="panel-head"><h2>{title}</h2>{fileBase !== undefined && <TableExport file={`${fileBase} - budgets`} label={title} tables={() => sheets().filter(({ name }) => name === `Against ${label}`)} />}</div>
      {said && <p className="booked-said">{said.map(run)}</p>}
      {rows.find}
      <div className="activity-table-scroll"><table className="activity-table compare-every">
        <thead><tr><th>{of ?? "Case"}</th><th className="num">Booked</th><th className="num">{label}</th><th className="num">Used</th><th>Over since</th><th>Last entry</th></tr></thead>
        <tbody>{rows.shown.map((line) => <tr key={line.name}><td className="compare-label">{line.name}</td><td className="num">{text(line.spent)}</td><td className="num">{text(line.budget)}</td>
          <td className="num" style={line.since === null ? undefined : { background: "color-mix(in srgb, var(--copper) 24%, transparent)" }}>{budgetPart(line)}</td><td>{line.since === null ? "–" : dayName(line.since)}</td><td>{dayName(line.last)}</td></tr>)}</tbody>
      </table></div>
      {rows.more}
      <p className="filters-hint">{of === null ? "Each case has its own" : `Each “${of}” has one`}, as “{label}” of its entries says; where that changed, the latest counts.</p>
    </section>
  );
}

/** And who has weeks without an entry. */
function GapTable({ gaps, said, fileBase, sheets }: { gaps: NonNullable<Booked["gaps"]>; said: Said; fileBase?: string; sheets: () => ReturnType<typeof bookedSheets> }) {
  const own = useMemo(() => gaps.filter(({ weeks }) => weeks.length), [gaps]), rows = useRowsShown(own, SHOWN, { noun: "people", text: ({ name }) => name });
  return (
    <section className="panel compare-table reveal resources-wide" aria-label={GAPS_TITLE}>
      <div className="panel-head"><h2>{GAPS_TITLE}</h2>{fileBase !== undefined && <TableExport file={`${fileBase} - weeks without entries`} label={GAPS_TITLE} tables={() => sheets().filter(({ name }) => name === GAPS_TITLE)} />}</div>
      {said && <p className="booked-said">{said.map(run)}</p>}
      {rows.find}
      <div className="activity-table-scroll"><table className="activity-table compare-every">
        <thead><tr><th>Person</th><th className="num">Weeks</th><th>Which</th><th className="num">Working days without an entry</th></tr></thead>
        <tbody>{rows.shown.map(({ name, weeks, days }) => <tr key={name}><td className="compare-label">{name}</td><td className="num">{weeks.length}</td><td>{gapWords(weeks, 6)}</td><td className="num">{days ?? "–"}</td></tr>)}</tbody>
      </table></div>
      {rows.more}
      <p className="filters-hint">Weeks in which most of the others have entries and these people have none: a holiday, or not written down. Before their first and after their last entry nothing is counted.</p>
    </section>
  );
}
