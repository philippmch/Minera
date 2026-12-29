// Round LM-C236: the phases of a process (phases.ts): set in a dialog, and on Timing how long cases are in each.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { CaseCondition } from "../case-conditions";
import { columnLabel } from "../case-target";
import { OBJECT_TYPE_COLORS } from "../object-type-colors";
import { columnPhases, FEWEST_STEPS, MOST_PHASES, namePhases, notePhaseChange, phaseChangeBack, phaseSheets, readPhases, stepsOutside, usualOrder, type Phase, type PhaseStays } from "../phases";
import { phaseCondition, phaseSteps } from "../phase-conditions";
import type { LogCases } from "../over-time";
import { shareText } from "../share-words";
import type { Trace } from "../types";
import { CardRows } from "./CardRows";
import { TableExport } from "./TableExport";

const count = (value: number) => value.toLocaleString("en-US");
const counted = (value: number, thing: string) => `${count(value)} ${thing}${value === 1 ? "" : "s"}`;
export const phaseColor = (phase: number) => OBJECT_TYPE_COLORS[phase % OBJECT_TYPE_COLORS.length];

/** Which step is in which phase: ticked steps are put in one by its name, a new one or one there is. */
function PhasesDialog({ phases, cases, traces, columns, onDone, onCancel }: {
  phases: readonly Phase[]; cases: LogCases; traces: readonly Trace[];
  /** The columns of the log's events, to take the phases from. */
  columns: readonly string[];
  onDone: (phases: readonly Phase[], renamed: ReadonlyMap<string, string>) => void; onCancel: () => void;
}) {
  const order = useMemo(() => usualOrder(cases.table), [cases]);
  const offers = useMemo(() => [
    ...columnPhases(traces, columns, order, cases.table.names).slice(0, 4).map(({ key, phases: own }) => ({ label: `the column “${columnLabel(key)}”`, phases: own })),
    ...[namePhases(order)].filter((own) => own.length > 0).map((own) => ({ label: "the beginnings of their names", phases: own })),
  ], [traces, columns, order, cases]);
  const [draft, setDraft] = useState<readonly { name: string; was?: string; steps: readonly string[] }[]>(() => phases.map((phase) => ({ ...phase, was: phase.name })));
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set()), [name, setName] = useState(""), [wrong, setWrong] = useState<string | null>(null), lastTick = useRef<number | null>(null);
  const box = useRef<HTMLDivElement | null>(null), title = useId(), known = useId();
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    box.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  const phaseAt = new Map(draft.flatMap((phase, at) => phase.steps.map((step) => [step, at] as const)));
  // The steps of a phase that the log shown does not have (a filter left them out) stay in it, and are not listed.
  const tick = (at: number, on: boolean, range: boolean) => {
    const next = new Set(ticked), from = range && lastTick.current !== null ? lastTick.current : at;
    for (let place = Math.min(from, at); place <= Math.max(from, at); place++) if (on) next.add(order[place]); else next.delete(order[place]);
    lastTick.current = at;
    setTicked(next); setWrong(null);
  };
  const put = (steps: ReadonlySet<string>, to: string | null) => {
    const wanted = to?.trim() ?? null, without = draft.map((phase) => ({ ...phase, steps: phase.steps.filter((step) => !steps.has(step)) }));
    if (wanted === "") { setWrong("Give the phase a name, such as “Intake” or “Payment”."); return; }
    const into = wanted === null ? -1 : without.findIndex((phase) => phase.name.toLowerCase() === wanted.toLowerCase());
    if (wanted !== null && into < 0 && without.filter((phase) => phase.steps.length).length >= MOST_PHASES) { setWrong(`There can be ${MOST_PHASES} phases at most.`); return; }
    const place = new Map(order.map((step, at) => [step, at])), sorted = (own: readonly string[]) => [...own].sort((a, b) => (place.get(a) ?? Infinity) - (place.get(b) ?? Infinity) || 0);
    const next = wanted === null ? without : into < 0 ? [...without, { name: wanted, steps: sorted([...steps]) }] : without.map((phase, at) => at === into ? { ...phase, steps: sorted([...phase.steps, ...steps]) } : phase);
    // A new phase stands where its first step comes.
    const first = ({ steps: own }: { steps: readonly string[] }) => Math.min(...own.map((step) => place.get(step) ?? Infinity));
    const kept = next.filter((phase) => phase.steps.length);
    setDraft(wanted !== null && into < 0 ? kept.sort((a, b) => first(a) - first(b)) : kept);
    setTicked(new Set()); setName(""); setWrong(null); lastTick.current = null;
  };
  const rename = (at: number, next: string) => { setWrong(null); setDraft(draft.map((phase, place) => place === at ? { ...phase, name: next } : phase)); };
  const move = (at: number, by: number) => { const next = [...draft]; [next[at], next[at + by]] = [next[at + by], next[at]]; setDraft(next); };
  const finish = () => {
    const names = draft.map((phase) => phase.name.trim());
    if (names.includes("")) { setWrong("Each phase needs a name."); return; }
    if (new Set(names.map((own) => own.toLowerCase())).size < names.length) { setWrong("Two phases have the same name."); return; }
    onDone(readPhases(draft), new Map(draft.flatMap(({ was, name: now }) => was !== undefined && was !== now.trim() ? [[was, now.trim()] as const] : [])));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onCancel(); return; }
    if (event.key !== "Tab") return;
    const fields = Array.from(box.current?.querySelectorAll<HTMLElement>("button:not([disabled]), input") ?? []), first = fields[0], last = fields.at(-1);
    if (event.shiftKey && (document.activeElement === first || document.activeElement === box.current)) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };
  const outside = order.filter((step) => !phaseAt.has(step)).length;
  return (
    <div className="palette-veil confirm-veil" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <div ref={box} className="confirm-dialog phases-dialog" role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1} onKeyDown={onKeyDown}>
        <h2 id={title}>Phases of the process</h2>
        <p className="filters-hint">Tick the steps that belong together, name their phase and put them in it. With Shift, all steps between two ticks are ticked.</p>
        {offers.length > 0 && <p className="filters-hint phases-offers">Or take them from {offers.map((offer, at) => <span key={offer.label}>{at > 0 && ", "}<button type="button" className="link-button" title={offer.phases.map((phase) => phase.name).join(", ")} onClick={() => { setDraft(offer.phases); setTicked(new Set()); setWrong(null); }}>{offer.label}</button></span>)}.</p>}
        {draft.length > 0 && <ol className="phases-names">{draft.map((phase, at) => <li key={at}><i style={{ background: phaseColor(at) }} />
          <input type="text" aria-label={`Name of phase ${at + 1}`} value={phase.name} onChange={(event) => rename(at, event.target.value)} />
          <span className="filters-hint">{counted(phase.steps.length, "step")}</span>
          <button type="button" className="btn-ghost" disabled={at === 0} aria-label={`Move ${phase.name} up`} title="Earlier" onClick={() => move(at, -1)}>↑</button>
          <button type="button" className="btn-ghost" disabled={at === draft.length - 1} aria-label={`Move ${phase.name} down`} title="Later" onClick={() => move(at, 1)}>↓</button></li>)}</ol>}
        <ul className="phases-steps" aria-label="The steps, in the order they usually come in">{order.map((step, at) => { const phase = phaseAt.get(step); return <li key={step}>
          <label><input type="checkbox" checked={ticked.has(step)} onChange={(event) => tick(at, event.target.checked, (event.nativeEvent as MouseEvent).shiftKey)} /><span className="phases-step">{step}</span></label>
          {phase === undefined ? <span className="phases-none">no phase</span> : <span className="phases-tag"><i style={{ background: phaseColor(phase) }} />{draft[phase].name}</span>}</li>; })}</ul>
        <form className="phases-put" onSubmit={(event) => { event.preventDefault(); if (ticked.size) put(ticked, name); else setWrong("Tick the steps of the phase first."); }}>
          <label>{ticked.size ? `Put ${counted(ticked.size, "ticked step")} in` : "Put the ticked steps in"}{" "}<input type="text" list={known} placeholder="Name of the phase" aria-label="Name of the phase" value={name} onChange={(event) => { setName(event.target.value); setWrong(null); }} /></label>
          <datalist id={known}>{draft.map((phase) => <option key={phase.name} value={phase.name} />)}</datalist>
          <button type="submit" className="btn-ghost">Put in</button>
          {[...ticked].some((step) => phaseAt.has(step)) && <button type="button" className="btn-ghost" onClick={() => put(ticked, null)}>Take out</button>}
        </form>
        {wrong && <p className="add-column-wrong" role="alert">{wrong}</p>}
        {draft.length > 0 && outside > 0 && <p className="filters-hint">{counted(outside, "step")} in no phase: a case stays in the phase it is in when {outside === 1 ? "it comes" : "they come"}.</p>}
        <div className="confirm-actions">
          {phases.length > 0 && <button type="button" className="btn-ghost" onClick={() => onDone([], new Map())}>Remove the phases</button>}
          <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
          <button type="button" className="btn-open" disabled={!draft.length} onClick={finish}>Done</button>
        </div>
      </div>
    </div>
  );
}

/** Opens the dialog, for a log with enough steps to put together. */
export function PhasesButton({ phases, cases, traces, columns, onChange, className = "btn-ghost" }: {
  phases: readonly Phase[]; cases: LogCases | null; traces: readonly Trace[]; columns: readonly string[]; className?: string;
  onChange: (phases: readonly Phase[], renamed: ReadonlyMap<string, string>) => void;
}) {
  const [open, setOpen] = useState(false), back = phaseChangeBack(phases);
  const change = (next: readonly Phase[], renamed: ReadonlyMap<string, string>) => { notePhaseChange(phases, next, renamed); onChange(next, renamed); };
  if (!cases || (!phases.length && cases.table.names.length < FEWEST_STEPS)) return null;
  return <>
    <button type="button" className={className} title="Put the steps into phases, such as intake, check and payment, to see how long cases are in each and how many stand there" onClick={() => setOpen(true)}>{phases.length ? "Change the phases…" : "Group steps into phases…"}</button>
    {/* Outside the panel of the button, which the panels after it would lie over. */}
    {open && createPortal(<PhasesDialog phases={phases} cases={cases} traces={traces} columns={columns} onCancel={() => setOpen(false)} onDone={(next, renamed) => { setOpen(false); change(next, renamed); }} />, document.body)}
    {back && <button type="button" className="link-button phases-back" title={back.phases.length ? `Back to ${back.phases.map(({ name }) => name).join(", ")}` : "Back to no phases"} onClick={() => change(back.phases, back.renamed)}>Undo the change of the phases</button>}
  </>;
}

/** How long cases are in each phase, who comes back to one, and where the unfinished ones are. */
export function PhaseTimes({ phases, stays, cases, duration, working, busy, fileBase, onFilterCases, onCondition, onTable, button }: {
  phases: readonly Phase[]; stays: PhaseStays; cases: LogCases; duration: (seconds: number) => string; working: boolean; busy?: boolean; fileBase?: string;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  /** Round LM-C237: keeps the cases a condition is true of, which says the same of the next export. */
  onCondition?: (condition: CaseCondition) => void;
  /** Shows the time in a phase on Tables. */
  onTable?: (phase: string) => void;
  button: ReactNode;
}) {
  const { rows, before, none } = stays, { ids, names } = cases.table, all = rows.reduce((sum, row) => sum + row.total, 0), outside = stepsOutside(names, phases);
  const standing = rows.some((row) => row.standing.length > 0), back = rows.some((row) => row.again.length > 0);
  const keep = (which: readonly number[], text: string, label: string, condition?: CaseCondition) => (onFilterCases || (condition && onCondition)) && which.length < ids.length
    ? <button type="button" className="link-button" disabled={busy} title={`Keep only ${which.length === 1 ? "this case" : `these ${count(which.length)} cases`}, on every view`} aria-label={`${count(which.length)}: keep the ${label}`} onClick={() => condition && onCondition ? onCondition(condition) : onFilterCases?.(which.map((index) => ids[index]), true, text)}>{count(which.length)}</button> : count(which.length);
  return <section className="phase-times" aria-label="How long cases are in each phase">
    <div className="timing-table-head"><h3>How long cases are in each phase</h3>{button}{fileBase !== undefined && <TableExport excel={false} file={`${fileBase} - phases`} label="the phases" tables={() => phaseSheets(stays, ids, phases, working).slice(0, 1)} />}</div>
    <p className="query-intro">A case is in a phase from its first step there until it comes to a step of another one, waiting included.{none > 0 && ` ${counted(none, "case")} ${none === 1 ? "has" : "have"} no step of any phase.`}{before > 0.005 * (all + before) && ` ${shareText(before, all + before)} of the time lies before the first of them.`}</p>
    {all > 0 && <div className="phase-bar" role="img" aria-label={`Share of the time: ${rows.map((row) => `${row.name} ${shareText(row.share, 1)}`).join(", ")}`}>{rows.map((row, at) => row.share > 0 && <span key={row.name} style={{ flexGrow: row.share, background: phaseColor(at) }} title={`${row.name}: ${shareText(row.share, 1)} of the time`}>{row.share >= 0.12 ? `${row.name} ${shareText(row.share, 1)}` : ""}</span>)}</div>}
    <CardRows><table className="activity-table phase-table"><thead><tr><th>Phase</th><th>Cases</th><th title="Half of the cases that were in it and went on">Typical</th><th>Average</th><th>Longest</th><th>Share of the time</th>
      {back && <th title="Cases that left the phase for another one and came back to it">Came back</th>}{standing && <><th title="Unfinished cases in it when the log ends">In it now</th><th title="Half of the unfinished cases have been in it longer">There for</th></>}{onTable && <th><span className="visually-hidden">Its time by month</span></th>}</tr></thead>
      <tbody>{rows.map((row, at) => <tr key={row.name}><td title={phases[at].steps.join(", ")}><i className="phase-dot" style={{ background: phaseColor(at) }} />{row.name}</td><td>{count(row.cases)}</td>
        <td>{row.over ? duration(row.median) : "–"}</td><td>{row.over ? duration(row.mean) : "–"}</td><td>{row.over ? duration(row.max) : "–"}</td><td>{shareText(row.share, 1)}</td>
        {back && <td>{row.again.length ? <>{keep(row.again, `cases that came back to the phase “${row.name}”`, `cases that came back to “${row.name}”`, phaseCondition(phaseSteps(phases, row.name)!, "visits", { min: 2 }))} <span className="phase-from">{shareText(row.again.length, row.cases)}{row.from && `, mostly from ${row.from}`}</span></> : "–"}</td>}
        {standing && <><td>{row.standing.length ? keep(row.standing, `unfinished cases in the phase “${row.name}”`, `unfinished cases in “${row.name}”`) : "–"}</td><td>{row.standing.length ? row.since < 1 ? "just arrived" : duration(row.since) : "–"}</td></>}
        {onTable && <td><button type="button" className="btn-ghost" title={`The typical time in “${row.name}” by month, on Tables: there it can be told apart by any column too`} aria-label={`The time in “${row.name}” by month`} onClick={() => onTable(row.name)}>By month</button></td>}</tr>)}</tbody></table></CardRows>
    {outside.length > 0 && <p className="filters-hint">In no phase: {outside.slice(0, 6).map((step) => `“${step}”`).join(", ")}{outside.length > 6 && ` and ${count(outside.length - 6)} more steps`}. A case stays in the phase it is in when it comes to one of them.</p>}
  </section>;
}
