import { useEffect, useRef, useState } from "react";

/**
 * Downloads that fetch a run's complete response again (round LE): one at a
 * time, cancellable, with their error shown beside the buttons.
 */
export function useCompleteDownloads() {
  const [fetching, setFetching] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const start = (label: string, work: (signal: AbortSignal) => Promise<void>) => async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setFetching(label);
    setError(null);
    try {
      await work(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (request.current === controller) {
        request.current = null;
        setFetching(null);
      }
    }
  };
  const cancel = () => request.current?.abort();
  return { fetching, error, start, cancel };
}

/** The note, progress and error of a run whose response left the cases out. */
export function CompleteDownloadsStatus({ casesLeftOut, state }: { casesLeftOut: boolean; state: ReturnType<typeof useCompleteDownloads> }) {
  return <>
    {casesLeftOut && <p className="conf-inline-note">This result was computed without sending the cases to the browser. The JSON and report files that hold every case are prepared when you download them, which repeats the run.</p>}
    {state.fetching && <p role="status">Preparing {state.fetching} with every case… <button className="btn-ghost" onClick={state.cancel}>Cancel</button></p>}
    {state.error && <div className="error-banner" role="alert">{state.error}</div>}
  </>;
}
