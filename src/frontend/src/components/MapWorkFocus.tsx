import { useMemo } from "react";
import { longDuration } from "../timing-overview";
import { type MineraExport, numberFormat } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { workOnMap, type MapFocusRequest, type WorkOnMap } from "../work-on-map";
import { TraceLoadNote } from "./TraceLoadNote";

const EMPTY = { activities: [], edges: [], variants: [] } as unknown as MineraExport;

/** XES's standard group and role keys read as words ("org:group" as "Staff group"), as the groups panel names them. */
export const whoColumnLabel = (key: string) => key === "org:group" ? "Staff group" : key === "org:role" ? "Role" : key;

/** Round LM-C52: a person's or group's work read on the cases for the Process map (the cases load only when asked for). */
export function useWorkOnMap(data: MineraExport | null, focus: MapFocusRequest | null, hidden: ReadonlySet<number> | undefined) {
  const load = useTraces(data ?? EMPTY, Boolean(data && focus));
  const traces = loadedTraces(load);
  const work = useMemo(() => focus && traces.length ? workOnMap(traces, focus.who, focus.value, hidden) : null, [traces, focus, hidden]);
  return { load, work, traces };
}

/** Round LM-C52: what the lit part of the Process map stands for, with Keep and Clear. */
export function MapWorkNote({ focus, work, load, stepNames, onKeep, onClear, busy = false }: {
  focus: MapFocusRequest; work: WorkOnMap | null; load: Parameters<typeof TraceLoadNote>[0]["load"];
  stepNames: readonly string[];
  /** Keep or leave out the cases they worked on. */
  onKeep?: (keep: boolean) => void;
  onClear: () => void;
  busy?: boolean;
}) {
  const name = focus.who.kind === "resource" ? <strong>{focus.value}</strong> : <>{whoColumnLabel(focus.who.key)} <strong>{focus.value}</strong></>;
  const count = (n: number) => numberFormat.format(n);
  const clear = <button type="button" className="btn-ghost" onClick={onClear}>Clear</button>;
  if (!work) return <div className="map-focus" role="status">{load.status === "ready" ? <span>Showing the work of {name}…</span> : <TraceLoadNote load={load} />} {clear}</div>;
  if (!work.events) return <div className="map-focus" role="status"><span>{name} did none of the steps of the cases shown (the filters may leave their cases out).</span> {clear}</div>;
  const hiddenNote = work.nodes.size < work.steps.length;
  return (
    <div className="map-focus" role="status">
      <p>
        Lit: where {name} works ({count(work.events)} steps in {count(work.cases)} of {count(work.total)} cases) and the paths into and out of their steps; the lit numbers count theirs only.{" "}
        {work.steps.slice(0, 4).map((step, index) => <span key={step.activity} className="map-focus-step">{index > 0 ? " · " : ""}{stepNames[step.activity] ?? `Activity ${step.activity}`} {count(step.events)}{step.events < step.all ? <> of {count(step.all)}</> : <> (all)</>}</span>)}
        {work.steps.length > 4 ? <> and {count(work.steps.length - 4)} more step{work.steps.length === 5 ? "" : "s"}</> : null}.
        {work.pickup && <> Work handed to them typically waited <strong>{longDuration(work.pickup.median)}</strong> for their next step ({count(work.pickup.count)} times).</>}
        {hiddenNote && <> Some of their steps are hidden at this activity detail.</>}
      </p>
      <span className="map-focus-actions">
        {onKeep && <>
          <button type="button" className="btn-ghost" disabled={busy || work.cases >= work.total} title={work.cases >= work.total ? "Every case is in it" : "Keep only the cases they worked on"} onClick={() => onKeep(true)}>Keep their cases</button>
          <button type="button" className="btn-ghost" disabled={busy || work.cases >= work.total} title={work.cases >= work.total ? "Every case is in it" : "Leave out the cases they worked on"} onClick={() => onKeep(false)}>Leave them out</button>
        </>}
        {clear}
      </span>
    </div>
  );
}
