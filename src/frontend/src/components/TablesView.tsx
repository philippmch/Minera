import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { shareText } from "../share-words";
import { crossChart, mainText } from "../cross-chart";
import { changeText, changeWords, periodsBack, periodsIn } from "../cross-change";
import { drawnBars, drawnFigures } from "../cross-nest";
import type { PickedCell } from "../compared-cell";
import { crossBars } from "../cross-bars";
import { hoursColumn } from "../booked-hours";
import { firstStepTable, stepCaseWords, stepFigureChoices, stepMask, stepNumberChoices } from "../cross-steps";
import { cellText, countsCases, crossSheets, dimensionName, fewIn, foldedRows, figureAt, figureChoices, figureColumns, figuresOf, figureSteps, numberChoices, valueDimensions, firstTable, isAll, isOther, lowerFirst, MOST_FIGURES, readsShort, rowsHead, shades, showsAll, startTables, tableNotes, tableTitle, type CrossTable, type Dimension, type FigureSpec, type TableSpec } from "../cross-table";
import type { FlatCases } from "../flat-cases";
import { axisName } from "../period-chart";
import { exportBaseName, type LogColumnNames } from "../log-csv";
import { shownLogName } from "../opened-log-file";
import { loadedTraces, useTraces } from "../mine-traces";
import { keepLastTable, lastTable, MOST_TABLES, sameTable, tableKey, useOwnTables } from "../own-tables";
import { askTables, useTableAsk } from "../table-asks";
import type { WordsKnown } from "../table-words";
import type { MineraExport } from "../types";
import { withUnits } from "../unit-words";
import { useWorkingHours } from "../working-hours";
import { AmountSelect } from "./AmountSelect";
import { CrossBars } from "./CrossBars";
import { CrossChart } from "./CrossChart";
import { TableExport } from "./TableExport";
import { dueTargetOffered, TargetControl } from "./TargetControl";
import { TableWords, useWordsRead } from "./TableWords";
import { TraceLoadNote } from "./TraceLoadNote";
import { AddColumnButton } from "./AddedColumns";
import { useCrossTables, useTables } from "./useTables";
import { WorkingHoursControl } from "./WorkingHoursControl";

const count = (value: number) => value.toLocaleString("en-US"), counted = (value: number) => `${count(value)} case${value === 1 ? "" : "s"}`;
/** The questions whose table was shown, by log: coming back to the page does not take back what was changed since. */
const ANSWERED = new Map<string, number>(), isAnswered = (log: string, turn: number) => turn === 0 || ANSWERED.get(log) === turn, markAnswered = (log: string, turn: number) => { ANSWERED.set(log, turn); };
const HOURS_FIRST: TableSpec = { count: "steps", rows: "", columns: null, show: "booked" };
/** Rows of the table before "Show all". */
const SHOWN = 40;

/** The things rows or columns can stand for, under what they come from. */
function Dimensions({ dimensions: all, leaveOut = [], within = false }: { dimensions: readonly Dimension[]; leaveOut?: readonly (string | null | undefined)[]; within?: boolean }) {
  // A case open at the end of June was open at that of other weeks too: one row or column of that kind is enough.
  const open = within || all.some(({ id, open: own }) => leaveOut.includes(id) && own), dimensions = open ? all.filter((item) => !item.open) : all;
  const heads = [...new Set(dimensions.map(({ head }) => head))];
  return <>{heads.map((head) => <optgroup key={head} label={head}>{dimensions.filter((item) => item.head === head && !leaveOut.includes(item.id)).map((item) => <option key={item.id} value={item.id}>{item.label}{item.inOrder ? ` (${count(item.groups.length)})` : ""}</option>)}</optgroup>)}</>;
}

/** Round LM-C230: the cases counted by any two things at once, with the figure asked for: a pivot table that knows what cases are. Round LM-C231: or their steps counted, or several figures side by side. */
export function TablesView({ data, filtered, wholeId, names, busy = false, onFilterCases, onCompareCases, onShowReport }: {
  data: MineraExport; filtered: boolean; wholeId?: string; names?: LogColumnNames | null; busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  onCompareCases?: (cell: PickedCell) => void;
  onShowReport?: () => void;
}) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready";
  const [working, setWorking] = useWorkingHours();
  const name = shownLogName(data.dataset), [picked, setPicked] = useState<TableSpec | null>(() => lastTable(name) ?? null), [kept, setKept] = useOwnTables(name);
  // Round LM-C270: of a time sheet the hours of each person come first, not how many matters were begun.
  const sheet = useMemo(() => Boolean(hoursColumn(traces)?.sheet), [traces]);
  const wanted = picked ?? kept[0] ?? (sheet ? HOURS_FIRST : undefined), bySteps = wanted?.count === "steps";
  // Round LM-C374: a question in words can be about the steps as well as the cases.
  const ask = useTableAsk(name), [asking, setAsking] = useState(false), worded = asking || ask !== undefined;
  const state = useTables({ data, traces, ready, filtered, wholeId, needed: true, steps: bySteps || worded }), { facts, duration, flat, amount, stepSides } = state, dimensions = bySteps ? stepSides?.dimensions ?? null : state.dimensions;
  const firstOf = useCallback((from: readonly Dimension[]) => bySteps ? firstStepTable(from, wanted?.show) : firstTable(from), [bySteps, wanted?.show]);
  // Steps to be counted, and by what is not said yet: `rows` is empty.
  const spec = useMemo(() => wanted?.rows ? wanted : dimensions && firstOf(dimensions), [wanted, dimensions, firstOf]);
  // Where the cases are all alike by both, as after keeping those of one cell, the figure is told by what still tells them apart.
  const instead = useMemo(() => { const first = spec && dimensions && [spec.rows, spec.columns].every((id) => !dimensions.some((item) => item.id === id)) ? firstOf(dimensions) : null; return first && { ...spec!, rows: first.rows, columns: spec!.more ? null : first.columns }; }, [spec, dimensions, firstOf]);
  const answers = useCrossTables(state, spec ? instead ? [spec, instead] : [spec] : []), answer = answers && spec ? { ...answers[0], cross: answers[0].cross ?? answers[1]?.cross ?? null } : null;
  const starts = useMemo(() => state.dimensions ? startTables(state.dimensions, { people: (data.resources?.resources.length ?? 0) > 0, steps: data.activities.length }) : [], [state.dimensions, data]);
  /** The table of cases while steps are counted, and the other way round, to go back to. */
  const others = useRef<readonly TableSpec[]>([]);
  const path = useMemo(() => (data.variants[0]?.activities ?? []).map((id) => data.activities[id].name), [data]);
  const due = useMemo(() => facts ? dueTargetOffered(facts.table, state.targetSettings) : null, [facts?.table, state.targetSettings]); // eslint-disable-line react-hooks/exhaustive-deps
  const words = useMemo((): WordsKnown | null => {
    if (!facts || !state.dimensions) return null;
    const flatOf = (groups: readonly { items: readonly { id: string; label: string }[] }[]) => groups.flatMap(({ items }) => items), sides = stepSides?.dimensions ?? [];
    return { dimensions: state.dimensions, stepDimensions: sides, steps: data.activities.map((activity) => activity.name), first: path[0], figures: flatOf(figureChoices(facts, false, state.dimensions)), stepFigures: flatOf(stepFigureChoices(facts, false, sides)),
      numbers: numberChoices(facts.table.amounts), stepNumbers: stepNumberChoices(facts.table), called: { case: names?.case_id, who: names?.resource }, due: due?.label };
    // `facts` is made anew each time the page is drawn; what it is made of is not.
  }, [facts?.table, facts?.targets, facts?.rules, facts?.phases, amount?.label, state.dimensions, stepSides, data.activities, path, names, due]); // eslint-disable-line react-hooks/exhaustive-deps
  const read = useWordsRead(ask?.text, stepSides ? words : null);
  // The table of a question is shown once; what is then changed in the menus stays.
  const answered = useRef(0);
  useEffect(() => { if (!ask || !read || read.needsTarget || answered.current === ask.turn) return; answered.current = ask.turn; if (read.spec && !isAnswered(name, ask.turn)) { keepLastTable(name, read.spec); setPicked(read.spec); } markAnswered(name, ask.turn); }, [ask, read, name]);
  if (!ready) return <TraceLoadNote load={load} cases={data.trace_count} />;
  const show = (next: TableSpec) => { if (spec && spec.count !== next.count) others.current = [spec]; keepLastTable(name, next); setPicked(next); };
  const change = (part: Partial<TableSpec>) => {
    if (!spec) return;
    const { within, change, only, ...next } = { ...spec, ...part }, inside = within && within !== next.rows && within !== next.columns ? within : undefined;
    // A share of the row it is under is one of all where it is under none; what is not over time has not changed since.
    const timed = dimensions?.some(({ id, period }) => period && [next.rows, inside, next.columns].includes(id));
    show({ ...next, ...(!inside && next.show === "ofGroup" ? { show: "ofColumn" } : {}), ...(inside ? { within: inside } : {}), ...(change && timed ? { change } : {}), ...(only ? { only } : {}) });
  };
  const steps = data.activities.map((activity) => activity.name);
  const list = spec ? figuresOf(spec) : [], setFigures = ([first, ...more]: readonly FigureSpec[], part: Partial<TableSpec> = {}) => {
    if (!spec) return;
    const { rows, columns, count: counts, within, change, only } = { ...spec, ...part };
    show({ rows, columns, ...first, ...(columns === null && more.length ? { more } : {}), ...(counts ? { count: counts } : {}), ...(within ? { within } : {}), ...(change ? { change } : {}), ...(only ? { only } : {}) });
  };
  // Round LM-C242: a column for a figure of its own: numbers to add up, or one of whose values the share is.
  const numbersFor = (figure: string) => (flat ? bySteps ? stepNumberChoices(flat) : numberChoices(flat.amounts) : []).filter(({ sums }) => figure !== "sum" || sums);
  const valued = valueDimensions(dimensions ?? []);
  /** A column whose values are not the rows or columns already, with few of them, and the value fewest have: how many are refused, not how many are not. */
  const valueFor = (id?: string, value?: string): Pick<FigureSpec, "of" | "value"> => {
    const other = valued.filter((item) => ![spec?.rows, spec?.columns, spec?.within].includes(item.id)), pool = other.length ? other : valued;
    const own = valued.find((item) => item.id === id) ?? pool.find(({ id: end }) => end === "end") ?? pool.find(({ groups, head }) => head === "Columns of the log" && groups.length <= 8) ?? pool[0];
    if (!own) return {};
    return { of: own.id, value: own.groups.some((group) => group.id === value) ? value : [...own.groups].sort((a, b) => (a.cases ?? 0) - (b.cases ?? 0))[own.groups.length > 8 ? own.groups.length - 1 : 0].id };
  };
  // A figure about a step opens with one that tells cases apart, so there is something to see at once.
  const figureFor = (figure: string, now?: FigureSpec): FigureSpec => {
    const wants = bySteps ? null : figureSteps(figure), path = (data.variants[0]?.activities ?? []).map((id) => steps[id]);
    const telling = () => { const half = traces.length / 2, through = dimensions?.find(({ id }) => id === "step")?.groups ?? []; return [...through].sort((a, b) => Math.abs((a.cases ?? 0) - half) - Math.abs((b.cases ?? 0) - half))[0]?.id.replace(/^through:/, "") ?? steps[0]; };
    const asks = figureColumns(figure), numbers = numbersFor(figure);
    if (asks === "numbers") return { show: figure, of: numbers.find(({ id }) => id === now?.of)?.id ?? (numbers.find(({ id, likely }) => likely && !list.some((own) => own.show === figure && own.of === id)) ?? numbers.find(({ id }) => !list.some((own) => own.show === figure && own.of === id)) ?? numbers[0])?.id };
    if (asks === "value") return { show: figure, ...valueFor(now?.of ?? undefined, now?.value) };
    return { show: figure, ...(wants === "one" ? { step: now?.step ?? telling() } : wants === "two" ? { step: now?.step ?? path[0] ?? steps[0], to: now?.to ?? [...path].reverse().find((step) => step !== (now?.step ?? path[0])) ?? steps[1] } : {}) };
  };
  const figures = !facts ? [] : bySteps ? stepFigureChoices(facts, Boolean(spec?.within), dimensions ?? []) : figureChoices(facts, Boolean(spec?.within), dimensions ?? []), offered = figures.flatMap(({ items }) => items.map(({ id }) => id));
  // What is asked for most often beside the figures there are.
  const next = [...(bySteps ? ["steps", "inCases", "people", "wait", "worked", "work", "perCase"] : ["cases", "median", ...offered.filter((id) => id.startsWith("target:")), "total", ...offered.filter((id) => id.startsWith("rule:")), "steps", "mean", "again"])].find((id) => offered.includes(id) && !list.some((figure) => figure.show === id)) ?? offered[0];
  const countBy = (steps: boolean) => { const known = [...others.current].find((table) => (table.count === "steps") === steps); show(known ?? { rows: "", columns: null, show: steps ? "steps" : "cases", ...(steps ? { count: "steps" as const } : {}) }); };
  const alike = answer?.alike.length ? `The cases shown are all alike by ${answer.alike.map((id) => dimensionName(id, dimensions ?? [])).join(" and by ")}.` : null;
  const isKept = spec !== null && kept.some((table) => sameTable(table, spec));
  const known = (id: string) => dimensions?.some((item) => item.id === id);
  const stepSelect = (label: string, value: string | undefined, pick: (step: string) => void, any?: string) => <label className="filters-field"><span className="filters-label">{label}</span>
    <select value={value ?? ""} onChange={(event) => pick(event.target.value)}>{any && <option value="">{any}</option>}{value && !steps.includes(value) && <option value={value}>{value} (not among these cases)</option>}{steps.map((step) => <option key={step} value={step}>{step}</option>)}</select></label>;
  const valuesOf = (id: string | undefined) => valued.find((item) => item.id === id)?.groups ?? [];
  const found = (id: string | null | undefined) => dimensions?.find((item) => item.id === id), periods = spec && periodsIn(found(spec.rows), found(spec.within), found(spec.columns)), changes = (["before", "year"] as const).filter((own) => periods && (spec?.change === own || periodsBack(periods, own) && !(own === "year" && periods.period!.unit === "year")));
  /** Only the steps of one name: they are not told apart by it. */
  const pickOnly = (only: string) => { if (!spec) return; const other = [spec.columns, "step:who", ...(dimensions ?? []).map(({ id }) => id)].find((id) => id && id !== "step:name" && known(id))!; change({ only: only || undefined, ...(only ? { ...(spec.rows === "step:name" ? { rows: other } : {}), ...(spec.columns === "step:name" || spec.rows === "step:name" && spec.columns === other ? { columns: null } : {}), ...(spec.within === "step:name" ? { within: undefined } : {}) } : {}) }); };
  const named = bySteps && spec?.only ? ["step:name"] : [];
  const gone = (id: string | null) => id !== null && !known(id) && dimensions ? <option value={id}>{dimensionName(id, dimensions)} (one for all these cases)</option> : null;
  return (
    <>
      <section className="panel compare-controls reveal" aria-label="What the table shows">
        <TableWords asked={ask?.text ?? ""} onAsk={(text) => askTables(name, text)} known={words} waiting={ask !== undefined && !read} read={read && (!read.spec || spec !== null && sameTable(read.spec, spec)) ? read : null} path={path} ids={flat?.ids ?? []} busy={busy} onFocus={() => setAsking(true)} onFilterCases={onFilterCases} onHold={due && ask ? () => { state.setTargets(due.add()); askTables(name, ask.text); } : undefined} />
        {starts.length > 1 && <p className="filters-hint cross-kept">Often asked: {starts.map(({ label, spec: own }) => <button key={label} type="button" className="link-button" aria-current={spec !== null && sameTable(own, spec) || undefined} onClick={() => show(own)}>{label}</button>)}</p>}
        <div className="compare-pick">
          <label className="filters-field"><span className="filters-label">What is counted</span>
            <select value={bySteps ? "steps" : "cases"} disabled={!facts} onChange={(event) => countBy(event.target.value === "steps")}>
              <option value="cases">The cases</option><option value="steps">The steps, one by one</option></select></label>
          {bySteps && spec && stepSelect("Which steps", spec.only, pickOnly, "all steps")}
          <label className="filters-field"><span className="filters-label">A row for each</span>
            <select value={spec?.rows ?? ""} disabled={!dimensions} onChange={(event) => { const rows = event.target.value, open = (id: string | null) => dimensions?.some((item) => item.id === id && item.open); if (spec) change({ rows, ...(rows === spec.columns ? { columns: spec.rows } : open(rows) && open(spec.columns) ? { columns: null } : {}) }); }}>
              {!spec && <option value="">…</option>}{spec && gone(spec.rows)}{dimensions && <Dimensions dimensions={dimensions} leaveOut={named} />}</select></label>
          <label className="filters-field"><span className="filters-label">And under it for each</span>
            <select value={spec?.within ?? ""} disabled={!dimensions} onChange={(event) => change({ within: event.target.value || undefined })}>
              <option value="">nothing (one level of rows)</option>{spec?.within && gone(spec.within)}{dimensions && <Dimensions dimensions={dimensions} leaveOut={[spec?.rows, spec?.columns, ...named]} within />}</select></label>
          <button type="button" className="btn-ghost cross-swap" disabled={!spec?.columns} title="Rows as columns and columns as rows" aria-label="Swap rows and columns" onClick={() => spec?.columns && change({ rows: spec.columns, columns: spec.rows, show: spec.show === "ofRow" ? "ofColumn" : spec.show === "ofColumn" ? "ofRow" : spec.show })}>⇄</button>
          <label className="filters-field"><span className="filters-label">A column for each</span>
            <select value={spec?.columns ?? ""} disabled={!dimensions} onChange={(event) => change({ columns: event.target.value || null })}>
              <option value="">nothing (figures only)</option>{spec && gone(spec.columns)}{dimensions && <Dimensions dimensions={dimensions} leaveOut={[spec?.rows, spec?.within, ...named]} />}</select></label>
          {(list.length ? list : [null]).map((figure, at) => { const asks = figure && !bySteps && figureSteps(figure.show), picks = figure && figureColumns(figure.show), set = (own: FigureSpec) => setFigures(list.map((other, place) => place === at ? own : other)); return <Fragment key={at}>
            <label className="filters-field"><span className="filters-label">{list.length > 1 ? `Figure ${at + 1}` : "In each cell"}</span>
              <select value={figure?.show ?? ""} disabled={!facts} onChange={(event) => set(figureFor(event.target.value, figure ?? undefined))}>
                {!figure && <option value="">…</option>}
                {figure && facts && !offered.includes(figure.show) && <option value={figure.show}>(no longer in the log)</option>}
                {figures.map(({ head, items }) => <optgroup key={head} label={head}>{items.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</optgroup>)}</select></label>
            {figure && asks === "two" && stepSelect("From", figure.step, (step) => set({ ...figure, step }))}
            {figure && asks === "two" && stepSelect("To", figure.to, (to) => set({ ...figure, to }))}
            {figure && asks && asks !== "two" && stepSelect("Step", figure.step, (step) => { const { step: _, ...rest } = figure; set(step ? { ...rest, step } : rest); }, asks === "any" ? "any step" : undefined)}
            {figure && picks === "numbers" && <label className="filters-field"><span className="filters-label">Of the column</span>
              <select value={figure.of ?? ""} onChange={(event) => set({ ...figure, of: event.target.value })}>{!numbersFor(figure.show).some(({ id }) => id === figure.of) && <option value={figure.of ?? ""}>(no longer in the log)</option>}{numbersFor(figure.show).map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</select></label>}
            {figure && picks === "value" && <><label className="filters-field"><span className="filters-label">Of the column</span>
              <select value={figure.of ?? ""} onChange={(event) => set({ show: figure.show, ...valueFor(event.target.value) })}>{!valued.some(({ id }) => id === figure.of) && <option value={figure.of ?? ""}>{dimensionName(figure.of ?? "", dimensions ?? [])} (one for all these cases)</option>}<Dimensions dimensions={valued} /></select></label>
              <label className="filters-field"><span className="filters-label">With the value</span>
              <select value={figure.value ?? ""} onChange={(event) => set({ ...figure, value: event.target.value })}>{valuesOf(figure.of).every(({ id }) => id !== figure.value) && <option value={figure.value ?? ""}>{figure.value} (not among these cases)</option>}{valuesOf(figure.of).map(({ id, name: { short } }) => <option key={id} value={id}>{short}</option>)}</select></label></>}
            {list.length > 1 && <button type="button" className="btn-ghost cross-swap" title="Take this figure out of the table" aria-label={`Take out figure ${at + 1}`} onClick={() => setFigures(list.filter((_, place) => place !== at))}>×</button>}
          </Fragment>; })}
          {spec && facts && list.length < MOST_FIGURES && <button type="button" className="btn-ghost cross-swap" title={spec.columns === null ? "Another figure of the same rows, in a column beside it" : `Figures side by side for each row, such as the number and how long they take, instead of the columns`} onClick={() => setFigures([...(list.length === 1 && list[0].show === "ofRow" ? [figureFor(bySteps ? "steps" : "cases")] : list), figureFor(next)], { columns: null })}>Add a figure</button>}
        </div>
        {filtered && <p className="filters-hint">Of the {counted(traces.length)} the filters keep.</p>}
        <div className="view-settings">
          {spec && changes.length > 0 && periods && <label className="cross-against">With the change against{" "}
            <select value={spec.change ?? ""} onChange={(event) => change({ change: (event.target.value || undefined) as TableSpec["change"] })}>
              <option value="">nothing</option>{changes.map((own) => <option key={own} value={own}>{changeWords(periods.period!.unit, own)}</option>)}</select></label>}
          <WorkingHoursControl working={working} setWorking={setWorking} schedule={state.schedule} clock={state.clock} />
          {!bySteps && <TargetControl settings={state.targetSettings} onChange={state.setTargets} working={state.schedule !== null} steps={data.activities} columns={flat?.columns} table={flat ?? undefined} />}
          {!bySteps && <AmountSelect amounts={flat?.amounts} amount={amount} />}
        </div>
        {spec && <div className="query-actions">
          {isKept ? <button type="button" className="btn-ghost" onClick={() => setKept(kept.filter((table) => !sameTable(table, spec)))}>Take it out of the report</button>
            : <button type="button" className="btn-ghost" disabled={!answer?.cross || kept.length >= MOST_TABLES} title={kept.length >= MOST_TABLES ? `The report holds ${MOST_TABLES} tables at most` : "Adds this table, and its chart, to the report on this log. It is worked out anew each time, also for next month's export"} onClick={() => { keepLastTable(name, spec); setPicked(spec); setKept([...kept, spec]); }}>Keep it in the report</button>}
          <AddColumnButton />
          {kept.length > 0 && onShowReport && <button type="button" className="btn-ghost" onClick={onShowReport}>Show the report</button>}
          {answer?.cross && <TableExport label="this table" shows={`${tableTitle(answer.cross)}.`} file={`${exportBaseName(data.dataset, false)} - table`} tables={() => crossSheets(answer.cross!, state.schedule !== null)} />}
        </div>}
        {kept.length > 0 && <p className="filters-hint cross-kept">In the report: {kept.map((table) => { const own = spec !== null && sameTable(table, spec); return <button key={tableKey(table)} type="button" className="link-button" aria-current={own || undefined} onClick={() => show(table)}>{keptName(table, (table.count ? stepSides?.dimensions : state.dimensions) ?? [], facts ? table.count ? stepFigureChoices(facts) : figureChoices(facts) : [])}</button>; })}</p>}
      </section>
      {!dimensions || spec && !answer ? <p className="empty-note" role="status">Counting the cases…</p>
        : !spec || !answer ? <p className="empty-note" role="status">There is nothing in this log to tell its cases apart by.</p>
        : answer.cross ? <>
          {alike && <p className="empty-note" role="status">{alike}</p>}
          <CrossPanel key={tableKey(spec)} cross={answer.cross} ids={flat!.ids} caseOf={bySteps ? stepSides!.caseOf : undefined} steps={flat!} duration={duration} busy={busy} onFilterCases={onFilterCases} onCompareCases={onCompareCases} /></>
        : <p className="empty-note" role="status">{!answer.alike.length ? list.some((figure) => figureSteps(figure.show)) && !bySteps ? "Pick the step the figure is about." : spec.show === "total" || spec.show === "each" ? "Pick what to add up, above." : "The figure of this table is of a target or a rule that is no longer set, or of a step these cases do not have. Pick another."
          : `${alike} Pick something else${filtered ? ", or take a filter off" : ""}.`}</p>}
    </>
  );
}

function keptName(table: TableSpec, dimensions: readonly Dimension[], figures: ReturnType<typeof figureChoices>): string {
  const named = figuresOf(table).map(({ show, step, to, of, value }) => {
    const asks = figureColumns(show), column = of?.replace(/^(?:last|added|in|out) /, "").replace(/^(?:case|event|step):/, "") ?? "";
    if (asks === "numbers") return `${show === "sum" ? "Total" : show === "avg" ? "Average" : "Middle value"} of ${column}`;
    if (asks === "value") return `Share with ${dimensionName(of ?? "", dimensions)} “${dimensions.find(({ id }) => id === of)?.groups.find(({ id }) => id === value)?.name.short ?? value}”`;
 const label = figures.flatMap(({ items }) => items).find(({ id }) => id === show)?.label.replace("…", "").replace(/ \(.*\)$/, "") ?? "Table"; return `${label}${step ? ` (${step}${to ? ` to ${to}` : ""})` : ""}`; });
  const by = [table.rows, table.within, table.columns].filter((id) => typeof id === "string").map((id) => dimensionName(id, dimensions));
  return `${named.length > 2 ? `${named[0]} and ${named.length - 1} more figures` : [named[0], ...named.slice(1).map(lowerFirst)].join(" and ")}${table.only ? `, “${table.only}” only,` : ""} by ${by.length > 2 ? `${by.slice(0, -1).join(", ")} and ${by.at(-1)}` : by.join(" and ")}${table.change ? ", with the change" : ""}`;
}

type Sort = { column: number; up: boolean } | null;

/** The table itself, its chart where it is over time, and what can be done with a cell. */
function CrossPanel({ cross, ids, caseOf, steps, duration, busy, onFilterCases, onCompareCases }: { cross: CrossTable; ids: readonly string[]; /** Of a table of steps, the case of each. */ caseOf?: Int32Array; steps: FlatCases; duration: (seconds: number) => string; busy: boolean; onFilterCases?: (ids: string[], keep: boolean, text: string) => void; onCompareCases?: (cell: PickedCell) => void }) {
  const { figure, figures, rows, columns, cells, inOrder, names, change } = cross, body = rows.length - 1, sum = showsAll(cross, 0);
  const counted = (value: number) => caseOf ? `${count(value)} step${value === 1 ? "" : "s"}` : `${count(value)} case${value === 1 ? "" : "s"}`;
  const [sort, setSort] = useState<Sort>(null), [every, setEvery] = useState(false), [whole, setWhole] = useState(false), [cell, setCell] = useState<readonly [row: number, column: number] | null>(null);
  const shade = useMemo(() => shades(cross), [cross]), charts = useMemo(() => drawnFigures(cross).flatMap((own) => { const chart = crossChart(own.cross, whole); return chart ? [{ own, chart, column: own.column, title: figures ? own.figure.label : tableTitle(cross) }] : []; }), [cross, figures, whole]), drawn = useMemo(() => charts.length ? null : drawnBars(cross), [cross, charts]), bars = useMemo(() => drawn && crossBars(drawn.cross, duration), [drawn, duration]), notes = useMemo(() => tableNotes(cross), [cross]), main = charts[0]?.chart.main;
  const order = useMemo(() => {
    const places = [...rows.keys()].slice(0, -1);
    if (!sort) return places;
    // Cells without a figure come last either way, "Others" stay where they are, rows within a row below it.
    const value = (row: number) => cells[row][sort.column].value, inside = new Map<number, number[]>();
    for (const row of places) { const { inside: under } = rows[row]; if (under !== undefined) inside.set(under, [...inside.get(under) ?? [], row]); }
    const sorted = (own: readonly number[]): number[] => [...own.filter((row) => !isOther(rows[row])).sort((a, b) => Number(Number.isNaN(value(a))) - Number(Number.isNaN(value(b))) || (sort.up ? value(a) - value(b) : value(b) - value(a)) || a - b), ...own.filter((row) => isOther(rows[row]))].flatMap((row) => [row, ...sorted(inside.get(row) ?? [])]);
    return sorted(places.filter((row) => rows[row].inside === undefined));
  }, [sort, rows, cells]);
  const listed = sort ? order : foldedRows(cross, order), shown = every || listed.length <= SHOWN + 5 ? listed : listed.slice(0, SHOWN), single = names[1] === null;
  const text = (row: number, column: number) => cellText(figureAt(cross, column), cells[row][column], duration);
  const say = (row: number, column: number) => { const own = cells[row][column], figure = figureAt(cross, column); return figure.how === "different" || figure.how === "perCase" ? counted(own.cases) : figure.how === "share" ? `${count(Math.round(own.value * own.of) || 0)} of ${counted(own.of)}` : figure.how !== "cases" && countsCases(figure) ? `${count(own.cases)} of ${counted(own.of)}` : own.of !== own.cases && figure.how !== "cases" ? `${counted(own.of)} of ${count(own.cases)}` : counted(own.cases); };
  const button = (row: number, column: number, words: ReactNode, title: string) => cells[row][column].cases ? <button type="button" className="cross-cell" title={title} aria-pressed={cell?.[0] === row && cell[1] === column} onClick={() => setCell(cell?.[0] === row && cell[1] === column ? null : [row, column])}>{words}</button> : words;
  const last = columns.length - 1, across = columns.map((line, column) => ({ line, column })).filter(({ line }) => showsAll(cross, 1) || !isAll(line));
  const shares = (figures ?? [figure]).some(countsCases);
  return (
    <section className="panel compare-table cross-table reveal" aria-label="Table">
      <div className="panel-head"><h2>{withUnits(tableTitle(cross))}</h2><span className="panel-meta">{counted(cells[body][last].cases)}</span></div>
      {charts.length > 0 && <div className={charts.length > 1 ? "cross-charts" : undefined}>{charts.map(({ own, chart, column, title }) => <div key={column}>{figures && <p className="cross-head">{title}</p>}
        <CrossChart chart={chart} figure={own.figure} title={title} narrow={charts.length > 1} duration={duration} onPick={(period, line) => { const { rows, columns, inOrder } = own.cross; setCell(inOrder[0] ? own.at(period, line < 0 ? columns.length - 1 : line) : own.at(line < 0 ? rows.length - 1 : line, period)); }} /></div>)}</div>}
      {main && <p className="work-readout far-dates-line">{mainText(main, Boolean(caseOf))}{" "}<button type="button" className="link-button" onClick={() => setWhole(!whole)}>{whole ? "Draw only that time" : "Draw all of it"}</button></p>}
      {bars && <CrossBars chart={bars} title={tableTitle(cross)} duration={duration} onPick={(row, column) => setCell(drawn!.at(row, column < 0 ? drawn!.cross.columns.length - 1 : column))} />}
      <div className="activity-table-scroll cross-scroll"><table className="activity-table compare-every">
        <thead><tr><th>{sort ? <button type="button" className="cross-sort" title="Back to the order of the rows" onClick={() => setSort(null)}>{rowsHead(cross)}</button> : rowsHead(cross)}</th>
          {across.map(({ line, column }) => <th key={line.id} className={`num compare-time${readsShort(cross, 1, column) ? " period-unfinished" : ""}`} aria-sort={sort?.column === column ? sort.up ? "ascending" : "descending" : undefined}>
            <button type="button" className="cross-sort" title={`Sort the rows by ${single ? "it" : `“${line.name}”`}`} onClick={() => setSort(sort?.column !== column ? { column, up: false } : sort.up ? null : { column, up: true })}>{single ? figureAt(cross, column).label : inOrder[1] ? axisName(line.name, column) : line.name}{sort?.column === column ? sort.up ? " ↑" : " ↓" : ""}</button></th>)}
          {single && !shares && <th className="num">{caseOf ? "Steps" : "Cases"}</th>}</tr></thead>
        <tbody>
          {[...shown, ...(sum ? [body] : [])].map((row) => typeof row !== "number" ? <tr key={rows[row[0]].id} className="cross-empty"><td className="compare-label" colSpan={1 + across.length + (single && !shares ? 1 : 0)}>{rows[row[0]].name} to {rows[row[1]].name}: none</td></tr> : <tr key={rows[row].id} className={isAll(rows[row]) ? "compare-total" : [readsShort(cross, 0, row) && "period-unfinished", cross.nest && (rows[row].inside === undefined ? "cross-outer" : "cross-inner")].filter(Boolean).join(" ") || undefined}>
            <td className="compare-label">{button(row, last, rows[row].name, `The ${counted(cells[row][last].cases)} of this row`)}</td>
            {across.map(({ line, column }) => { const own = cells[row][column], depth = row < body && (column < last || single) ? shade[row][column] : 0, muted = fewIn(figureAt(cross, column), own), since = change ? changeText(figureAt(cross, column), change.cells[row][column]) : "";
              return <td key={line.id} className={`num${muted ? " cross-few" : ""}${column === last && !single ? " cross-all" : ""}${row < body && readsShort(cross, 1, column) ? " period-unfinished" : ""}`} style={depth > 0 ? { background: `color-mix(in srgb, var(--copper) ${Math.round(4 + depth * 34)}%, transparent)` } : undefined}>{button(row, column, since ? <>{text(row, column)}<small className="cross-change">{since}</small></> : text(row, column), `${say(row, column)}${muted ? ": too few to say much" : ""}${since ? `; ${since} against ${change!.words}` : ""}`)}</td>; })}
            {single && !shares && <td className="num">{count(cells[row][0].cases)}</td>}</tr>)}
        </tbody></table></div>
      {shown.length < listed.length && <p><button type="button" className="link-button" onClick={() => setEvery(true)}>Show all {count(order.length)} rows</button></p>}
      {notes.map((note) => <p key={note} className="filters-hint">{note}</p>)}
      {cell && cells[cell[0]]?.[cell[1]] && <CellBar cross={cross} cell={cell} text={text(...cell)} say={say(...cell)} counted={counted} ids={ids} caseOf={caseOf} steps={steps} busy={busy} onFilterCases={onFilterCases} onCompareCases={onCompareCases} onClose={() => setCell(null)} />}
    </section>
  );
}

/** Round LM-C359: "open cases with Supplier “Siemens”" of a table of these alone. */
const openWords = ({ among }: CrossTable, words: string) => among ? words.replace(/^(all |the )?cases\b/, "$1open cases") : words;

/** The cases of a cell, in words, and to look at them alone or beside the others. */
function CellBar({ cross, cell: [row, column], text, say, counted, ids, caseOf, steps, busy, onFilterCases, onCompareCases, onClose }: { cross: CrossTable; cell: readonly [number, number]; text: string; say: string; counted: (value: number) => string; ids: readonly string[]; caseOf?: Int32Array; steps: FlatCases; busy: boolean; onFilterCases?: (ids: string[], keep: boolean, text: string) => void; onCompareCases?: (cell: PickedCell) => void; onClose: () => void }) {
  const { rows, columns, cells } = cross, figure = figureAt(cross, column), lines = [rows[row], columns[column]].filter((line) => !isAll(line)), said = [...lines.flatMap((line) => line.parts ?? [line.words]), ...(cross.only === undefined ? [] : [`“${cross.only}”`])], own = cells[row][column], all = cells[rows.length - 1][columns.length - 1].cases, then = cross.open?.side ? cells[rows.length - 1][column] : cells[rows[row].inside ?? row][columns.length - 1];
  const words = openWords(cross, !lines.length ? caseOf ? "all steps" : "all cases" : caseOf ? stepCaseWords(said) : said.map((line, index) => index ? line.replace(/^(?:the )?cases (?:that |with )?/, (start) => start.endsWith("with ") ? "with " : start.endsWith("that ") ? "that " : "") : line).join(", "));
  const inside = useMemo(() => {
    const { among } = cross, holds = (index: number) => lines.every((line) => line.holds(index)) && (!among || among[index] === 1);
    if (!caseOf) return ids.filter((_, index) => holds(index));
    const found = new Uint8Array(ids.length), counted = cross.only === undefined || !steps ? null : stepMask(steps, cross.only);
    for (let index = 0; index < caseOf.length; index++) if (!found[caseOf[index]] && (!counted || counted[index]) && holds(index)) found[caseOf[index]] = 1;
    return ids.filter((_, index) => found[index]);
  }, [cross, row, column, ids, caseOf]); // eslint-disable-line react-hooks/exhaustive-deps
  // What the cell was picked by: a row, the one it is under, a column.
  const inner = rows[row].inside, picked = ([[cross.by[0], rows[inner ?? row]], [cross.nest?.id ?? null, inner === undefined ? undefined : rows[row]], [cross.by[1], columns[column]]] as const).flatMap(([id, line]) => id !== null && line && !isAll(line) ? [{ id, line: line.own ?? line.id, other: isOther(line) }] : []);
  const pickedStep = cross.only ?? picked.flatMap(({ id, line, other }) => other ? [] : id === "step:name" ? [line] : id === "step" ? [line.replace(/^through:/, "")] : [])[0];
  const some = (lines.length > 0 || cross.among !== undefined) && inside.length > 0, whole = inside.length === ids.length;
  return (
    <div className="cross-bar" role="status">
      <p><strong>{words.charAt(0).toUpperCase() + words.slice(1)}</strong>: {figure.how === "cases" ? cross.open ? `${counted(own.cases)}${own.cases < then.cases ? `, ${shareText(own.cases, then.cases)} of the ${count(then.cases)} open then` : ""}` : `${counted(own.cases)}, ${shareText(own.cases, all)} of all` : `${figure.label.charAt(0).toLowerCase() + figure.label.slice(1)} ${text}, ${say}`}{caseOf && lines.length > 0 ? `, in ${count(inside.length)} case${inside.length === 1 ? "" : "s"}` : ""}.</p>
      <span className="query-actions">
        {onFilterCases && some && !whole && <button type="button" className="btn-open" disabled={busy} title="Filter the log to these cases, on every view" onClick={() => onFilterCases(inside, true, words)}>Keep only {inside.length === 1 ? "this case" : `these ${count(inside.length)} cases`}</button>}
        {onCompareCases && some && !whole && <button type="button" className="btn-ghost" title="What sets these cases apart: their steps, times and values beside those of all the other cases" onClick={() => onCompareCases({ ids: inside, words, by: picked.map(({ id }) => id), step: pickedStep })}>Compare with the others</button>}
        <button type="button" className="btn-ghost" onClick={onClose}>Close</button></span>
    </div>
  );
}
