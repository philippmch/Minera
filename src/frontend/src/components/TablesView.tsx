import { useMemo, useState, type ReactNode } from "react";
import { shareText } from "../share-words";
import { crossChart } from "../cross-chart";
import { ALL_LINE, cellText, crossSheets, dimensionName, fewIn, figureChoices, figureSteps, firstTable, OTHER_LINE, readsShort, rowsHead, shades, tableNotes, tableTitle, type CrossTable, type Dimension, type TableSpec } from "../cross-table";
import { axisName } from "../period-chart";
import { exportBaseName } from "../log-csv";
import { loadedTraces, useTraces } from "../mine-traces";
import { keepLastTable, lastTable, MOST_TABLES, sameTable, tableKey, useOwnTables } from "../own-tables";
import type { MineraExport } from "../types";
import { withUnits } from "../unit-words";
import { useWorkingHours } from "../working-hours";
import { AmountSelect } from "./AmountSelect";
import { CrossChart } from "./CrossChart";
import { TableExport } from "./TableExport";
import { TargetControl } from "./TargetControl";
import { TraceLoadNote } from "./TraceLoadNote";
import { useCrossTables, useTables } from "./useTables";
import { WorkingHoursControl } from "./WorkingHoursControl";

const count = (value: number) => value.toLocaleString("en-US"), counted = (value: number) => `${count(value)} case${value === 1 ? "" : "s"}`;
/** Rows of the table before "Show all". */
const SHOWN = 40;

/** The things rows or columns can stand for, under what they come from. */
function Dimensions({ dimensions, leaveOut }: { dimensions: readonly Dimension[]; leaveOut?: string | null }) {
  const heads = [...new Set(dimensions.map(({ head }) => head))];
  return <>{heads.map((head) => <optgroup key={head} label={head}>{dimensions.filter((item) => item.head === head && item.id !== leaveOut).map((item) => <option key={item.id} value={item.id}>{item.label}{item.inOrder ? ` (${count(item.groups.length)})` : ""}</option>)}</optgroup>)}</>;
}

/** Round LM-C230: the cases counted by any two things at once, with the figure asked for: a pivot table that knows what cases are. */
export function TablesView({ data, filtered, wholeId, busy = false, onFilterCases, onShowReport }: {
  data: MineraExport; filtered: boolean; wholeId?: string; busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  onShowReport?: () => void;
}) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready";
  const [working, setWorking] = useWorkingHours();
  const state = useTables({ data, traces, ready, filtered, wholeId, needed: true }), { dimensions, facts, duration, name, flat, amount } = state;
  const [picked, setPicked] = useState<TableSpec | null>(() => lastTable(name) ?? null), [kept, setKept] = useOwnTables(name);
  const spec = useMemo(() => picked ?? kept[0] ?? (dimensions && firstTable(dimensions)), [picked, kept, dimensions]);
  // Where the cases are all alike by both, as after keeping those of one cell, the figure is told by what still tells them apart.
  const instead = useMemo(() => { const first = spec && dimensions && [spec.rows, spec.columns].every((id) => !dimensions.some((item) => item.id === id)) ? firstTable(dimensions) : null; return first && { ...spec!, rows: first.rows, columns: first.columns }; }, [spec, dimensions]);
  const answers = useCrossTables(state, spec ? instead ? [spec, instead] : [spec] : []), answer = answers && spec ? { ...answers[0], cross: answers[0].cross ?? answers[1]?.cross ?? null } : null;
  if (!ready) return <TraceLoadNote load={load} cases={data.trace_count} />;
  const show = (next: TableSpec) => { keepLastTable(name, next); setPicked(next); };
  const change = (part: Partial<TableSpec>) => { if (spec) show({ ...spec, ...part }); };
  const steps = data.activities.map((activity) => activity.name), asks = spec && figureSteps(spec.show);
  // A figure about a step opens with one that tells cases apart, so there is something to see at once.
  const pickFigure = (figure: string) => {
    const wants = figureSteps(figure), path = (data.variants[0]?.activities ?? []).map((id) => steps[id]);
    const telling = () => { const half = traces.length / 2, through = dimensions?.find(({ id }) => id === "step")?.groups ?? []; return [...through].sort((a, b) => Math.abs((a.cases ?? 0) - half) - Math.abs((b.cases ?? 0) - half))[0]?.id.replace(/^through:/, "") ?? steps[0]; };
    if (!spec) return;
    const { rows, columns } = spec;
    show({ rows, columns, show: figure, ...(wants === "one" ? { step: spec.step ?? telling() } : wants === "two" ? { step: spec.step ?? path[0] ?? steps[0], to: spec.to ?? [...path].reverse().find((step) => step !== (spec.step ?? path[0])) ?? steps[1] } : {}) });
  };
  const alike = answer?.alike.length ? `The cases shown are all alike by ${answer.alike.map((id) => dimensionName(id, dimensions ?? [])).join(" and by ")}.` : null;
  const isKept = spec !== null && kept.some((table) => sameTable(table, spec));
  const figures = facts ? figureChoices(facts) : [], known = (id: string) => dimensions?.some((item) => item.id === id);
  const stepSelect = (label: string, value: string | undefined, pick: (step: string) => void, any = false) => <label className="filters-field"><span className="filters-label">{label}</span>
    <select value={value ?? ""} onChange={(event) => pick(event.target.value)}>{any && <option value="">any step</option>}{value && !steps.includes(value) && <option value={value}>{value} (not among these cases)</option>}{steps.map((step) => <option key={step} value={step}>{step}</option>)}</select></label>;
  const gone = (id: string | null) => id !== null && !known(id) && dimensions ? <option value={id}>{dimensionName(id, dimensions)} (one for all these cases)</option> : null;
  return (
    <>
      <section className="panel compare-controls reveal" aria-label="What the table shows">
        <div className="compare-pick">
          <label className="filters-field"><span className="filters-label">A row for each</span>
            <select value={spec?.rows ?? ""} disabled={!dimensions} onChange={(event) => { const rows = event.target.value; change({ rows, ...(rows === spec?.columns ? { columns: spec.rows } : {}) }); }}>
              {!spec && <option value="">…</option>}{spec && gone(spec.rows)}{dimensions && <Dimensions dimensions={dimensions} />}</select></label>
          <button type="button" className="btn-ghost cross-swap" disabled={!spec?.columns} title="Rows as columns and columns as rows" aria-label="Swap rows and columns" onClick={() => spec?.columns && change({ rows: spec.columns, columns: spec.rows, show: spec.show === "ofRow" ? "ofColumn" : spec.show === "ofColumn" ? "ofRow" : spec.show })}>⇄</button>
          <label className="filters-field"><span className="filters-label">A column for each</span>
            <select value={spec?.columns ?? ""} disabled={!dimensions} onChange={(event) => change({ columns: event.target.value || null })}>
              <option value="">nothing (one column)</option>{spec && gone(spec.columns)}{dimensions && <Dimensions dimensions={dimensions} leaveOut={spec?.rows} />}</select></label>
          <label className="filters-field"><span className="filters-label">In each cell</span>
            <select value={spec?.show ?? ""} disabled={!facts} onChange={(event) => pickFigure(event.target.value)}>
              {!spec && <option value="">…</option>}
              {spec && facts && !figures.some(({ items }) => items.some(({ id }) => id === spec.show)) && <option value={spec.show}>(no longer in the log)</option>}
              {figures.map(({ head, items }) => <optgroup key={head} label={head}>{items.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</optgroup>)}</select></label>
          {spec && asks === "two" && stepSelect("From", spec.step, (step) => change({ step }))}
          {spec && asks === "two" && stepSelect("To", spec.to, (to) => change({ to }))}
          {spec && asks && asks !== "two" && stepSelect("Step", spec.step, (step) => { const { step: _, ...rest } = spec; show(step ? { ...rest, step } : rest); }, asks === "any")}
        </div>
        {filtered && <p className="filters-hint">Of the {counted(traces.length)} the filters keep.</p>}
        <div className="view-settings">
          <WorkingHoursControl working={working} setWorking={setWorking} schedule={state.schedule} clock={state.clock} />
          <TargetControl settings={state.targetSettings} onChange={state.setTargets} working={state.schedule !== null} steps={data.activities} columns={flat?.columns} table={flat ?? undefined} />
          <AmountSelect amounts={flat?.amounts} amount={amount} />
        </div>
        {spec && <div className="query-actions">
          {isKept ? <button type="button" className="btn-ghost" onClick={() => setKept(kept.filter((table) => !sameTable(table, spec)))}>Take it out of the report</button>
            : <button type="button" className="btn-ghost" disabled={!answer?.cross || kept.length >= MOST_TABLES} title={kept.length >= MOST_TABLES ? `The report holds ${MOST_TABLES} tables at most` : "Adds this table, and its chart, to the report on this log. It is worked out anew each time, also for next month's export"} onClick={() => { keepLastTable(name, spec); setPicked(spec); setKept([...kept, spec]); }}>Keep it in the report</button>}
          {kept.length > 0 && onShowReport && <button type="button" className="btn-ghost" onClick={onShowReport}>Show the report</button>}
          {answer?.cross && <TableExport label="this table" file={`${exportBaseName(data.dataset, false)} - table`} tables={() => crossSheets(answer.cross!, state.schedule !== null)} />}
        </div>}
        {kept.length > 0 && <p className="filters-hint cross-kept">In the report: {kept.map((table) => { const own = spec !== null && sameTable(table, spec); return <button key={tableKey(table)} type="button" className="link-button" aria-current={own || undefined} onClick={() => show(table)}>{keptName(table, dimensions ?? [], figures)}</button>; })}</p>}
      </section>
      {!dimensions || spec && !answer ? <p className="empty-note" role="status">Counting the cases…</p>
        : !spec || !answer ? <p className="empty-note" role="status">There is nothing in this log to tell its cases apart by.</p>
        : answer.cross ? <>
          {alike && <p className="empty-note" role="status">{alike}</p>}
          <CrossPanel key={tableKey(spec)} cross={answer.cross} ids={flat!.ids} duration={duration} busy={busy} onFilterCases={onFilterCases} /></>
        : <p className="empty-note" role="status">{!answer.alike.length ? asks ? "Pick the step the figure is about." : spec.show === "total" || spec.show === "each" ? "Pick what to add up, above." : "The figure of this table is of a target or a rule that is no longer set, or of a step these cases do not have. Pick another."
          : `${alike} Pick something else${filtered ? ", or take a filter off" : ""}.`}</p>}
    </>
  );
}

function keptName(table: TableSpec, dimensions: readonly Dimension[], figures: ReturnType<typeof figureChoices>): string {
  const label = figures.flatMap(({ items }) => items).find(({ id }) => id === table.show)?.label.replace("…", "") ?? "Table";
  return `${label}${table.step ? ` (${table.step}${table.to ? ` to ${table.to}` : ""})` : ""} by ${dimensionName(table.rows, dimensions)}${table.columns ? ` and ${dimensionName(table.columns, dimensions)}` : ""}`;
}

type Sort = { column: number; up: boolean } | null;

/** The table itself, its chart where it is over time, and what can be done with a cell. */
function CrossPanel({ cross, ids, duration, busy, onFilterCases }: { cross: CrossTable; ids: readonly string[]; duration: (seconds: number) => string; busy: boolean; onFilterCases?: (ids: string[], keep: boolean, text: string) => void }) {
  const { figure, rows, columns, cells, inOrder, names } = cross, body = rows.length - 1;
  const [sort, setSort] = useState<Sort>(null), [every, setEvery] = useState(false), [cell, setCell] = useState<readonly [row: number, column: number] | null>(null);
  const shade = useMemo(() => shades(cross), [cross]), chart = useMemo(() => crossChart(cross), [cross]), notes = useMemo(() => tableNotes(cross), [cross]);
  const order = useMemo(() => {
    const places = [...rows.keys()].slice(0, -1);
    if (!sort) return places;
    // Cells without a figure come last either way, "Others" stay where they are.
    const value = (row: number) => cells[row][sort.column].value, others = places.filter((row) => rows[row].id === OTHER_LINE);
    return [...places.filter((row) => rows[row].id !== OTHER_LINE).sort((a, b) => Number(Number.isNaN(value(a))) - Number(Number.isNaN(value(b))) || (sort.up ? value(a) - value(b) : value(b) - value(a)) || a - b), ...others];
  }, [sort, rows, cells]);
  const shown = every || order.length <= SHOWN + 5 ? order : order.slice(0, SHOWN), single = names[1] === null;
  const text = (row: number, column: number) => cellText(figure, cells[row][column], duration);
  const say = (row: number, column: number) => { const own = cells[row][column]; return figure.how === "share" ? `${count(Math.round(own.value * own.of) || 0)} of ${counted(own.of)}` : figure.how === "ofRow" || figure.how === "ofColumn" ? `${count(own.cases)} of ${counted(own.of)}` : own.of !== own.cases && figure.how !== "cases" ? `${counted(own.of)} of ${count(own.cases)}` : counted(own.cases); };
  const button = (row: number, column: number, words: ReactNode, title: string) => cells[row][column].cases ? <button type="button" className="cross-cell" title={title} aria-pressed={cell?.[0] === row && cell[1] === column} onClick={() => setCell(cell?.[0] === row && cell[1] === column ? null : [row, column])}>{words}</button> : words;
  const last = columns.length - 1;
  const shares = figure.how === "cases" || figure.how === "ofRow" || figure.how === "ofColumn";
  return (
    <section className="panel compare-table cross-table reveal" aria-label="Table">
      <div className="panel-head"><h2>{withUnits(tableTitle(cross))}</h2><span className="panel-meta">{counted(cells[body][last].cases)}</span></div>
      {chart && <CrossChart chart={chart} figure={figure} title={tableTitle(cross)} duration={duration} onPick={(period, line) => setCell(inOrder[0] ? [period, line < 0 ? last : line] : [line < 0 ? body : line, period])} />}
      <div className="activity-table-scroll cross-scroll"><table className="activity-table compare-every">
        <thead><tr><th>{sort ? <button type="button" className="cross-sort" title="Back to the order of the rows" onClick={() => setSort(null)}>{rowsHead(cross)}</button> : rowsHead(cross)}</th>
          {columns.map((line, column) => <th key={line.id} className={`num compare-time${readsShort(cross, 1, column) ? " period-unfinished" : ""}`} aria-sort={sort?.column === column ? sort.up ? "ascending" : "descending" : undefined}>
            <button type="button" className="cross-sort" title={`Sort the rows by ${single ? "it" : `“${line.name}”`}`} onClick={() => setSort(sort?.column !== column ? { column, up: false } : sort.up ? null : { column, up: true })}>{single ? figure.label : inOrder[1] ? axisName(line.name, column) : line.name}{sort?.column === column ? sort.up ? " ↑" : " ↓" : ""}</button></th>)}
          {single && !shares && <th className="num">Cases</th>}</tr></thead>
        <tbody>
          {[...shown, body].map((row) => <tr key={rows[row].id} className={rows[row].id === ALL_LINE ? "compare-total" : readsShort(cross, 0, row) ? "period-unfinished" : undefined}>
            <td className="compare-label">{button(row, last, rows[row].name, `The ${counted(cells[row][last].cases)} of this row`)}</td>
            {columns.map((line, column) => { const own = cells[row][column], depth = row < body && (column < last || single) ? shade[row][column] : 0, muted = fewIn(figure, own);
              return <td key={line.id} className={`num${muted ? " cross-few" : ""}${column === last && !single ? " cross-all" : ""}${row < body && readsShort(cross, 1, column) ? " period-unfinished" : ""}`} style={depth > 0 ? { background: `color-mix(in srgb, var(--copper) ${Math.round(4 + depth * 34)}%, transparent)` } : undefined}>{button(row, column, text(row, column), `${say(row, column)}${muted ? ": too few to say much" : ""}`)}</td>; })}
            {single && !shares && <td className="num">{count(cells[row][0].cases)}</td>}</tr>)}
        </tbody></table></div>
      {shown.length < order.length && <p><button type="button" className="link-button" onClick={() => setEvery(true)}>Show all {count(order.length)} rows</button></p>}
      {notes.map((note) => <p key={note} className="filters-hint">{note}</p>)}
      {cell && cells[cell[0]]?.[cell[1]] && <CellBar cross={cross} cell={cell} text={text(...cell)} say={say(...cell)} ids={ids} busy={busy} onFilterCases={onFilterCases} onClose={() => setCell(null)} />}
    </section>
  );
}

/** The cases of a cell, in words, and to look at them alone. */
function CellBar({ cross: { rows, columns, cells, figure }, cell: [row, column], text, say, ids, busy, onFilterCases, onClose }: { cross: CrossTable; cell: readonly [number, number]; text: string; say: string; ids: readonly string[]; busy: boolean; onFilterCases?: (ids: string[], keep: boolean, text: string) => void; onClose: () => void }) {
  const lines = [rows[row], columns[column]].filter(({ id }) => id !== ALL_LINE), own = cells[row][column], all = cells[rows.length - 1][columns.length - 1].cases;
  const words = lines.length ? lines.map((line, index) => index ? line.words.replace(/^(?:the )?cases (?:that |with )?/, (start) => start.endsWith("with ") ? "with " : start.endsWith("that ") ? "that " : "") : line.words).join(", ") : "all cases";
  return (
    <div className="cross-bar" role="status">
      <p><strong>{words.charAt(0).toUpperCase() + words.slice(1)}</strong>: {figure.how === "cases" ? `${counted(own.cases)}, ${shareText(own.cases, all)} of all` : `${figure.label.charAt(0).toLowerCase() + figure.label.slice(1)} ${text}, ${say}`}.</p>
      <span className="query-actions">
        {onFilterCases && lines.length > 0 && <button type="button" className="btn-open" disabled={busy || !own.cases} title="Filter the log to these cases, on every view" onClick={() => onFilterCases(ids.filter((_, index) => lines.every((line) => line.holds(index))), true, words)}>Keep only {own.cases === 1 ? "this case" : `these ${counted(own.cases)}`}</button>}
        <button type="button" className="btn-ghost" onClick={onClose}>Close</button></span>
    </div>
  );
}
