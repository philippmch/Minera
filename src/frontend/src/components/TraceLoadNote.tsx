import { type TraceLoad, useCasesComing } from "../mine-traces";
import { numberFormat } from "../types";

/** The loading, error and unavailable states of a view whose cases are loaded on demand. */
export function TraceLoadNote({ load, cases }: { load: TraceLoad & { retry?: () => void }; cases?: number }) {
  const coming = useCasesComing();
  // Round NU: how far a big log is, which takes some seconds; not read out at every change.
  if (load.status === "loading")
    return <p className="empty-note trace-load" role="status">Loading {cases === undefined ? "the" : numberFormat.format(cases)} cases…{coming && cases ? <span aria-hidden="true"> {Math.floor(100 * coming.cases / cases)}%</span> : null}</p>;
  if (load.status === "error")
    return <div className="error-banner trace-load" role="alert">{load.error}{load.retry && !load.tooLarge && <> <button type="button" className="btn-ghost" onClick={load.retry}>Try again</button></>}</div>;
  if (load.status === "unavailable")
    return <p className="empty-note trace-load" role="status">This analysis was saved without its cases. Open the source log again to list or plot them.</p>;
  return null;
}
