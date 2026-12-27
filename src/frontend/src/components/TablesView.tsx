import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import { shareText } from "../share-words";
import { crossChart } from "../cross-chart";
import type { PickedCell } from "../compared-cell";
import { crossBars } from "../cross-bars";
import { firstStepTable, stepCaseWords, stepFigureChoices } from "../cross-steps";
import { cellText, crossSheets, dimensionName, fewIn, figureAt, figureChoices, figuresOf, figureSteps, firstTable, isAll, lowerFirst, MOST_FIGURES, oneFigure, OTHER_LINE, readsShort, rowsHead, shades, showsAll, tableNotes, tableTitle, type CrossTable, type Dimension, type FigureSpec, type TableSpec } from "../cross-table";
import { axisName } from "../period-chart";
import { exportBaseName } from "../log-csv";
import { shownLogName } from "../opened-log-file";
import { loadedTraces, useTraces } from "../mine-traces";
import { keepLastTable, lastTable, MOST_TABLES, sameTable, tableKey, useOwnTables } from "../own-tables";
import type { MineraExport } from "../types";
import { withUnits } from "../unit-words";
import { useWorkingHours } from "../working-hours";
import { AmountSelect } from "./AmountSelect";
import { CrossBars } from "./CrossBars";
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
function Dimensions({ dimensions: all, leaveOut }: { dimensions: readonly Dimension[]; leaveOut?: string | null }) {
  // A case open at the end of June was open at that of other weeks too: one row or column of that kind is enough.
  const open = all.some(({ id, open: own }) => id === leaveOut && own), dimensions = open ? all.filter((item) => !item.open) : all;
  const heads = [...new Set(dimensions.map(({ head }) => head))];
  return <>{heads.map((head) => <optgroup key={head} label={head}>{dimensions.filter((item) => item.head === head && item.id !== leaveOut).map((item) => <option key={item.id} value={item.id}>{item.label}{item.inOrder ? ` (${count(item.groups.length)})` : ""}</option>)}</optgroup>)}</>;
}

/** Round LM-C230: the cases counted by any two things at once, with the figure asked for: a pivot table that knows what cases are. Round LM-C231: or their steps counted, or several figures side by side. */
export function TablesView({ data, filtered, wholeId, busy = false, onFilterCases, onCompareCases, onShowReport }: {
  data: MineraExport; filtered: boolean; wholeId?: string; busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  onCompareCases?: (cell: PickedCell) => void;
  onShowReport?: () => void;
}) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready";
  const [working, setWorking] = useWorkingHours();
  const name = shownLogName(data.dataset), [picked, setPicked] = useState<TableSpec | null>(() => lastTable(name) ?? null), [kept, setKept] = useOwnTables(name);
  const wanted = picked ?? kept[0], bySteps = wanted?.count === "steps";
  const state = useTables({ data, traces, ready, filtered, wholeId, needed: true, steps: bySteps }), { facts, duration, flat, amount, stepSides } = state, dimensions = bySteps ? stepSides?.dimensions ?? null : state.dimensions;
  const firstOf = bySteps ? firstStepTable : firstTable;
  // Steps to be counted, and by what is not said yet: `rows` is empty.
  const spec = useMemo(() => wanted?.rows ? wanted : dimensions && firstOf(dimensions), [wanted, dimensions, firstOf]);
  // Where the cases are all alike by both, as after keeping those of one cell, the figure is told by what still tells them apart.
  const instead = useMemo(() => { const first = spec && dimensions && [spec.rows, spec.columns].every((id) => !dimensions.some((item) => item.id === id)) ? firstOf(dimensions) : null; return first && { ...spec!, rows: first.rows, columns: spec!.more ? null : first.columns }; }, [spec, dimensions, firstOf]);
  const answers = useCrossTables(state, spec ? instead ? [spec, instead] : [spec] : []), answer = answers && spec ? { ...answers[0], cross: answers[0].cross ?? answers[1]?.cross ?? null } : null;
  /** The table of cases while steps are counted, and the other way round, to go back to. */
  const others = useRef<readonly TableSpec[]>([]);
  if (!ready) return <TraceLoadNote load={load} cases={data.trace_count} />;
  const show = (next: TableSpec) => { if (spec && spec.count !== next.count) others.current = [spec]; keepLastTable(name, next); setPicked(next); };
  const change = (part: Partial<TableSpec>) => { if (spec) show({ ...spec, ...part }); };
  const steps = data.activities.map((activity) => activity.name);
  const list = spec ? figuresOf(spec) : [], setFigures = ([first, ...more]: readonly FigureSpec[], part: Partial<TableSpec> = {}) => {
    if (!spec) return;
    const { rows, columns, count: counts } = { ...spec, ...part };
    show({ rows, columns, ...first, ...(columns === null && more.length ? { more } : {}), ...(counts ? { count: counts } : {}) });
  };
  // A figure about a step opens with one that tells cases apart, so there is something to see at once.
  const figureFor = (figure: string, now?: FigureSpec): FigureSpec => {
    const wants = bySteps ? null : figureSteps(figure), path = (data.variants[0]?.activities ?? []).map((id) => steps[id]);
    const telling = () => { const half = traces.length / 2, through = dimensions?.find(({ id }) => id === "step")?.groups ?? []; return [...through].sort((a, b) => Math.abs((a.cases ?? 0) - half) - Math.abs((b.cases ?? 0) - half))[0]?.id.replace(/^through:/, "") ?? steps[0]; };
    return { show: figure, ...(wants === "one" ? { step: now?.step ?? telling() } : wants === "two" ? { step: now?.step ?? path[0] ?? steps[0], to: now?.to ?? [...path].reverse().find((step) => step !== (now?.step ?? path[0])) ?? steps[1] } : {}) };
  };
  const figures = !facts ? [] : bySteps ? stepFigureChoices(facts) : figureChoices(facts), offered = figures.flatMap(({ items }) => items.map(({ id }) => id));
  // What is asked for most often beside the figures there are.
  const next = [...(bySteps ? ["steps", "inCases", "people", "wait", "worked", "work", "perCase"] : ["cases", "median", ...offered.filter((id) => id.startsWith("target:")), "total", ...offered.filter((id) => id.startsWith("rule:")), "steps", "mean", "again"])].find((id) => offered.includes(id) && !list.some((figure) => figure.show === id)) ?? offered[0];
  const countBy = (steps: boolean) => { const known = [...others.current].find((table) => (table.count === "steps") === steps); show(known ?? { rows: "", columns: null, show: steps ? "steps" : "cases", ...(steps ? { count: "steps" as const } : {}) }); };
  const alike = answer?.alike.length ? `The cases shown are all alike by ${answer.alike.map((id) => dimensionName(id, dimensions ?? [])).join(" and by ")}.` : null;
  const isKept = spec !== null && kept.some((table) => sameTable(table, spec));
  const known = (id: string) => dimensions?.some((item) => item.id === id);
  const stepSelect = (label: string, value: string | undefined, pick: (step: string) => void, any = false) => <label className="filters-field"><span className="filters-label">{label}</span>
    <select value={value ?? ""} onChange={(event) => pick(event.target.value)}>{any && <option value="">any step</option>}{value && !steps.includes(value) && <option value={value}>{value} (not among these cases)</option>}{steps.map((step) => <option key={step} value={step}>{step}</option>)}</select></label>;
  const gone = (id: string | null) => id !== null && !known(id) && dimensions ? <option value={id}>{dimensionName(id, dimensions)} (one for all these cases)</option> : null;
  return (
    <>
      <section className="panel compare-controls reveal" aria-label="What the table shows">
        <div className="compare-pick">
          <label className="filters-field"><span className="filters-label">What is counted</span>
            <select value={bySteps ? "steps" : "cases"} disabled={!facts} onChange={(event) => countBy(event.target.value === "steps")}>
              <option value="cases">The cases</option><option value="steps">The steps, one by one</option></select></label>
          <label className="filters-field"><span className="filters-label">A row for each</span>
            <select value={spec?.rows ?? ""} disabled={!dimensions} onChange={(event) => { const rows = event.target.value, open = (id: string | null) => dimensions?.some((item) => item.id === id && item.open); if (spec) change({ rows, ...(rows === spec.columns ? { columns: spec.rows } : open(rows) && open(spec.columns) ? { columns: null } : {}) }); }}>
              {!spec && <option value="">…</option>}{spec && gone(spec.rows)}{dimensions && <Dimensions dimensions={dimensions} />}</select></label>
          <button type="button" className="btn-ghost cross-swap" disabled={!spec?.columns} title="Rows as columns and columns as rows" aria-label="Swap rows and columns" onClick={() => spec?.columns && change({ rows: spec.columns, columns: spec.rows, show: spec.show === "ofRow" ? "ofColumn" : spec.show === "ofColumn" ? "ofRow" : spec.show })}>⇄</button>
          <label className="filters-field"><span className="filters-label">A column for each</span>
            <select value={spec?.columns ?? ""} disabled={!dimensions} onChange={(event) => change({ columns: event.target.value || null })}>
              <option value="">nothing (figures only)</option>{spec && gone(spec.columns)}{dimensions && <Dimensions dimensions={dimensions} leaveOut={spec?.rows} />}</select></label>
          {(list.length ? list : [null]).map((figure, at) => { const asks = figure && !bySteps && figureSteps(figure.show), set = (own: FigureSpec) => setFigures(list.map((other, place) => place === at ? own : other)); return <Fragment key={at}>
            <label className="filters-field"><span className="filters-label">{list.length > 1 ? `Figure ${at + 1}` : "In each cell"}</span>
              <select value={figure?.show ?? ""} disabled={!facts} onChange={(event) => set(figureFor(event.target.value, figure ?? undefined))}>
                {!figure && <option value="">…</option>}
                {figure && facts && !offered.includes(figure.show) && <option value={figure.show}>(no longer in the log)</option>}
                {figures.map(({ head, items }) => <optgroup key={head} label={head}>{items.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</optgroup>)}</select></label>
            {figure && asks === "two" && stepSelect("From", figure.step, (step) => set({ ...figure, step }))}
            {figure && asks === "two" && stepSelect("To", figure.to, (to) => set({ ...figure, to }))}
            {figure && asks && asks !== "two" && stepSelect("Step", figure.step, (step) => { const { step: _, ...rest } = figure; set(step ? { ...rest, step } : rest); }, asks === "any")}
            {list.length > 1 && <button type="button" className="btn-ghost cross-swap" title="Take this figure out of the table" aria-label={`Take out figure ${at + 1}`} onClick={() => setFigures(list.filter((_, place) => place !== at))}>×</button>}
          </Fragment>; })}
          {spec && facts && list.length < MOST_FIGURES && <button type="button" className="btn-ghost cross-swap" title={spec.columns === null ? "Another figure of the same rows, in a column beside it" : `Figures side by side for each row, such as the number and how long they take, instead of the columns`} onClick={() => setFigures([...(list.length === 1 && list[0].show === "ofRow" ? [figureFor(bySteps ? "steps" : "cases")] : list), figureFor(next)], { columns: null })}>Add a figure</button>}
        </div>
        {filtered && <p className="filters-hint">Of the {counted(traces.length)} the filters keep.</p>}
        <div className="view-settings">
          <WorkingHoursControl working={working} setWorking={setWorking} schedule={state.schedule} clock={state.clock} />
          {!bySteps && <TargetControl settings={state.targetSettings} onChange={state.setTargets} working={state.schedule !== null} steps={data.activities} columns={flat?.columns} table={flat ?? undefined} />}
          {!bySteps && <AmountSelect amounts={flat?.amounts} amount={amount} />}
        </div>
        {spec && <div className="query-actions">
          {isKept ? <button type="button" className="btn-ghost" onClick={() => setKept(kept.filter((table) => !sameTable(table, spec)))}>Take it out of the report</button>
            : <button type="button" className="btn-ghost" disabled={!answer?.cross || kept.length >= MOST_TABLES} title={kept.length >= MOST_TABLES ? `The report holds ${MOST_TABLES} tables at most` : "Adds this table, and its chart, to the report on this log. It is worked out anew each time, also for next month's export"} onClick={() => { keepLastTable(name, spec); setPicked(spec); setKept([...kept, spec]); }}>Keep it in the report</button>}
          {kept.length > 0 && onShowReport && <button type="button" className="btn-ghost" onClick={onShowReport}>Show the report</button>}
          {answer?.cross && <TableExport label="this table" file={`${exportBaseName(data.dataset, false)} - table`} tables={() => crossSheets(answer.cross!, state.schedule !== null)} />}
        </div>}
        {kept.length > 0 && <p className="filters-hint cross-kept">In the report: {kept.map((table) => { const own = spec !== null && sameTable(table, spec); return <button key={tableKey(table)} type="button" className="link-button" aria-current={own || undefined} onClick={() => show(table)}>{keptName(table, (table.count ? stepSides?.dimensions : state.dimensions) ?? [], facts ? table.count ? stepFigureChoices(facts) : figureChoices(facts) : [])}</button>; })}</p>}
      </section>
      {!dimensions || spec && !answer ? <p className="empty-note" role="status">Counting the cases…</p>
        : !spec || !answer ? <p className="empty-note" role="status">There is nothing in this log to tell its cases apart by.</p>
        : answer.cross ? <>
          {alike && <p className="empty-note" role="status">{alike}</p>}
          <CrossPanel key={tableKey(spec)} cross={answer.cross} ids={flat!.ids} caseOf={bySteps ? stepSides!.caseOf : undefined} duration={duration} busy={busy} onFilterCases={onFilterCases} onCompareCases={onCompareCases} /></>
        : <p className="empty-note" role="status">{!answer.alike.length ? list.some((figure) => figureSteps(figure.show)) && !bySteps ? "Pick the step the figure is about." : spec.show === "total" || spec.show === "each" ? "Pick what to add up, above." : "The figure of this table is of a target or a rule that is no longer set, or of a step these cases do not have. Pick another."
          : `${alike} Pick something else${filtered ? ", or take a filter off" : ""}.`}</p>}
    </>
  );
}

function keptName(table: TableSpec, dimensions: readonly Dimension[], figures: ReturnType<typeof figureChoices>): string {
  const named = figuresOf(table).map(({ show, step, to }) => { const label = figures.flatMap(({ items }) => items).find(({ id }) => id === show)?.label.replace("…", "").replace(/ \(.*\)$/, "") ?? "Table"; return `${label}${step ? ` (${step}${to ? ` to ${to}` : ""})` : ""}`; });
  return `${named.length > 2 ? `${named[0]} and ${named.length - 1} more figures` : [named[0], ...named.slice(1).map(lowerFirst)].join(" and ")} by ${dimensionName(table.rows, dimensions)}${table.columns ? ` and ${dimensionName(table.columns, dimensions)}` : ""}`;
}

type Sort = { column: number; up: boolean } | null;

/** The table itself, its chart where it is over time, and what can be done with a cell. */
function CrossPanel({ cross, ids, caseOf, duration, busy, onFilterCases, onCompareCases }: { cross: CrossTable; ids: readonly string[]; /** Of a table of steps, the case of each. */ caseOf?: Int32Array; duration: (seconds: number) => string; busy: boolean; onFilterCases?: (ids: string[], keep: boolean, text: string) => void; onCompareCases?: (cell: PickedCell) => void }) {
  const { figure, figures, rows, columns, cells, inOrder, names } = cross, body = rows.length - 1, sum = showsAll(cross, 0);
  const counted = (value: number) => caseOf ? `${count(value)} step${value === 1 ? "" : "s"}` : `${count(value)} case${value === 1 ? "" : "s"}`;
  const [sort, setSort] = useState<Sort>(null), [every, setEvery] = useState(false), [cell, setCell] = useState<readonly [row: number, column: number] | null>(null);
  const shade = useMemo(() => shades(cross), [cross]), charts = useMemo(() => (figures ?? [figure]).flatMap((own, column) => { const one = oneFigure(cross, column), chart = crossChart(one); return chart ? [{ own, chart, column, title: figures ? own.label : tableTitle(cross) }] : []; }), [cross, figure, figures]), bars = useMemo(() => charts.length ? null : crossBars(cross, duration), [cross, charts, duration]), notes = useMemo(() => tableNotes(cross), [cross]);
  const order = useMemo(() => {
    const places = [...rows.keys()].slice(0, -1);
    if (!sort) return places;
    // Cells without a figure come last either way, "Others" stay where they are.
    const value = (row: number) => cells[row][sort.column].value, others = places.filter((row) => rows[row].id === OTHER_LINE);
    return [...places.filter((row) => rows[row].id !== OTHER_LINE).sort((a, b) => Number(Number.isNaN(value(a))) - Number(Number.isNaN(value(b))) || (sort.up ? value(a) - value(b) : value(b) - value(a)) || a - b), ...others];
  }, [sort, rows, cells]);
  const shown = every || order.length <= SHOWN + 5 ? order : order.slice(0, SHOWN), single = names[1] === null;
  const text = (row: number, column: number) => cellText(figureAt(cross, column), cells[row][column], duration);
  const say = (row: number, column: number) => { const own = cells[row][column], figure = figureAt(cross, column); return figure.how === "different" || figure.how === "perCase" ? counted(own.cases) : figure.how === "share" ? `${count(Math.round(own.value * own.of) || 0)} of ${counted(own.of)}` : figure.how === "ofRow" || figure.how === "ofColumn" ? `${count(own.cases)} of ${counted(own.of)}` : own.of !== own.cases && figure.how !== "cases" ? `${counted(own.of)} of ${count(own.cases)}` : counted(own.cases); };
  const button = (row: number, column: number, words: ReactNode, title: string) => cells[row][column].cases ? <button type="button" className="cross-cell" title={title} aria-pressed={cell?.[0] === row && cell[1] === column} onClick={() => setCell(cell?.[0] === row && cell[1] === column ? null : [row, column])}>{words}</button> : words;
  const last = columns.length - 1, across = columns.map((line, column) => ({ line, column })).filter(({ line }) => showsAll(cross, 1) || !isAll(line));
  const shares = (figures ?? [figure]).some(({ how }) => how === "cases" || how === "ofRow" || how === "ofColumn");
  return (
    <section className="panel compare-table cross-table reveal" aria-label="Table">
      <div className="panel-head"><h2>{withUnits(tableTitle(cross))}</h2><span className="panel-meta">{counted(cells[body][last].cases)}</span></div>
      {charts.length > 0 && <div className={charts.length > 1 ? "cross-charts" : undefined}>{charts.map(({ own, chart, column, title }) => <div key={column}>{figures && <p className="cross-head">{title}</p>}
        <CrossChart chart={chart} figure={own} title={title} narrow={charts.length > 1} duration={duration} onPick={(period, line) => setCell(figures ? [period, column] : inOrder[0] ? [period, line < 0 ? last : line] : [line < 0 ? body : line, period])} /></div>)}</div>}
      {bars && <CrossBars chart={bars} title={tableTitle(cross)} duration={duration} onPick={(row, column) => setCell([row, column < 0 ? last : column])} />}
      <div className="activity-table-scroll cross-scroll"><table className="activity-table compare-every">
        <thead><tr><th>{sort ? <button type="button" className="cross-sort" title="Back to the order of the rows" onClick={() => setSort(null)}>{rowsHead(cross)}</button> : rowsHead(cross)}</th>
          {across.map(({ line, column }) => <th key={line.id} className={`num compare-time${readsShort(cross, 1, column) ? " period-unfinished" : ""}`} aria-sort={sort?.column === column ? sort.up ? "ascending" : "descending" : undefined}>
            <button type="button" className="cross-sort" title={`Sort the rows by ${single ? "it" : `“${line.name}”`}`} onClick={() => setSort(sort?.column !== column ? { column, up: false } : sort.up ? null : { column, up: true })}>{single ? figureAt(cross, column).label : inOrder[1] ? axisName(line.name, column) : line.name}{sort?.column === column ? sort.up ? " ↑" : " ↓" : ""}</button></th>)}
          {single && !shares && <th className="num">{caseOf ? "Steps" : "Cases"}</th>}</tr></thead>
        <tbody>
          {[...shown, ...(sum ? [body] : [])].map((row) => <tr key={rows[row].id} className={isAll(rows[row]) ? "compare-total" : readsShort(cross, 0, row) ? "period-unfinished" : undefined}>
            <td className="compare-label">{button(row, last, rows[row].name, `The ${counted(cells[row][last].cases)} of this row`)}</td>
            {across.map(({ line, column }) => { const own = cells[row][column], depth = row < body && (column < last || single) ? shade[row][column] : 0, muted = fewIn(figureAt(cross, column), own);
              return <td key={line.id} className={`num${muted ? " cross-few" : ""}${column === last && !single ? " cross-all" : ""}${row < body && readsShort(cross, 1, column) ? " period-unfinished" : ""}`} style={depth > 0 ? { background: `color-mix(in srgb, var(--copper) ${Math.round(4 + depth * 34)}%, transparent)` } : undefined}>{button(row, column, text(row, column), `${say(row, column)}${muted ? ": too few to say much" : ""}`)}</td>; })}
            {single && !shares && <td className="num">{count(cells[row][0].cases)}</td>}</tr>)}
        </tbody></table></div>
      {shown.length < order.length && <p><button type="button" className="link-button" onClick={() => setEvery(true)}>Show all {count(order.length)} rows</button></p>}
      {notes.map((note) => <p key={note} className="filters-hint">{note}</p>)}
      {cell && cells[cell[0]]?.[cell[1]] && <CellBar cross={cross} cell={cell} text={text(...cell)} say={say(...cell)} counted={counted} ids={ids} caseOf={caseOf} busy={busy} onFilterCases={onFilterCases} onCompareCases={onCompareCases} onClose={() => setCell(null)} />}
    </section>
  );
}

/** The cases of a cell, in words, and to look at them alone or beside the others. */
function CellBar({ cross, cell: [row, column], text, say, counted, ids, caseOf, busy, onFilterCases, onCompareCases, onClose }: { cross: CrossTable; cell: readonly [number, number]; text: string; say: string; counted: (value: number) => string; ids: readonly string[]; caseOf?: Int32Array; busy: boolean; onFilterCases?: (ids: string[], keep: boolean, text: string) => void; onCompareCases?: (cell: PickedCell) => void; onClose: () => void }) {
  const { rows, columns, cells } = cross, figure = figureAt(cross, column), lines = [rows[row], columns[column]].filter((line) => !isAll(line)), own = cells[row][column], all = cells[rows.length - 1][columns.length - 1].cases, then = cross.open?.side ? cells[rows.length - 1][column] : cells[row][columns.length - 1];
  const words = !lines.length ? caseOf ? "all steps" : "all cases" : caseOf ? stepCaseWords(lines.map((line) => line.words)) : lines.map((line, index) => index ? line.words.replace(/^(?:the )?cases (?:that |with )?/, (start) => start.endsWith("with ") ? "with " : start.endsWith("that ") ? "that " : "") : line.words).join(", ");
  const inside = useMemo(() => {
    const holds = (index: number) => lines.every((line) => line.holds(index));
    if (!caseOf) return ids.filter((_, index) => holds(index));
    const found = new Uint8Array(ids.length);
    for (let index = 0; index < caseOf.length; index++) if (!found[caseOf[index]] && holds(index)) found[caseOf[index]] = 1;
    return ids.filter((_, index) => found[index]);
  }, [cross, row, column, ids, caseOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickedStep = cross.by.flatMap((id, side) => { const line = side ? columns[column] : rows[row]; return isAll(line) || line.id === OTHER_LINE ? [] : id === "step:name" ? [line.id] : id === "step" ? [line.id.replace(/^through:/, "")] : []; })[0];
  const some = lines.length > 0 && inside.length > 0, whole = inside.length === ids.length;
  return (
    <div className="cross-bar" role="status">
      <p><strong>{words.charAt(0).toUpperCase() + words.slice(1)}</strong>: {figure.how === "cases" ? cross.open ? `${counted(own.cases)}${own.cases < then.cases ? `, ${shareText(own.cases, then.cases)} of the ${count(then.cases)} open then` : ""}` : `${counted(own.cases)}, ${shareText(own.cases, all)} of all` : `${figure.label.charAt(0).toLowerCase() + figure.label.slice(1)} ${text}, ${say}`}{caseOf && lines.length > 0 ? `, in ${count(inside.length)} case${inside.length === 1 ? "" : "s"}` : ""}.</p>
      <span className="query-actions">
        {onFilterCases && some && !whole && <button type="button" className="btn-open" disabled={busy} title="Filter the log to these cases, on every view" onClick={() => onFilterCases(inside, true, words)}>Keep only {inside.length === 1 ? "this case" : `these ${count(inside.length)} cases`}</button>}
        {onCompareCases && some && !whole && <button type="button" className="btn-ghost" title="What sets these cases apart: their steps, times and values beside those of all the other cases" onClick={() => onCompareCases({ ids: inside, words, by: cross.by.filter((id, side): id is string => id !== null && !isAll(side ? columns[column] : rows[row])), step: pickedStep })}>Compare with the others</button>}
        <button type="button" className="btn-ghost" onClick={onClose}>Close</button></span>
    </div>
  );
}
