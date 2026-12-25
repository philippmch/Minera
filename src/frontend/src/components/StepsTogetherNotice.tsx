import { useMemo, type ReactNode } from "react";
import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { stepsNamedTwice } from "../csv-step-marks";
import { FoldingNote } from "./FoldingNote";

/**
 * Round LM-C78: a log whose steps are written as two, "Triage started" and "Triage completed", shows twice the steps,
 * and how long each takes only as the wait between them. One click reads the two as the start and end of one step.
 */
export function StepsTogetherNotice({ data, onApply }: { data: MineraExport; onApply: (steps: ReadonlyMap<string, readonly [string, string]>) => void }) {
  const names = useMemo(() => data.activities.map((activity) => activity.name), [data]), asked = names.length > 1;
  const traces = loadedTraces(useTraces(data, asked));
  const steps = useMemo(() => stepsNamedTwice(names, traces), [names, traces]);
  if (!steps) return null;
  const [step, [start, end]] = [...steps][0];
  const head = <strong>{steps.size === 1 ? "A step is written as two" : `${steps.size} steps are written as two each`}</strong>;
  return (
    <FoldingNote role="status" short={<>{head}: “{start}” and “{end}”.</>} actions={<button type="button" className="lifecycle-steps-action" onClick={() => onApply(steps)}>Read start and end together</button>}>
        {head}, one for its start and one for its end
        (“{start}” and “{end}”). Read together as “{step}”, the map shows each step once and Timing how long it takes.
    </FoldingNote>
  );
}

/** Once they are read together: which steps, and the way back. */
export function StepsApartNotice({ text, back, onApart, children }: { text: string; back?: string; onApart: () => void; children?: ReactNode }) {
  const action = <button type="button" className="lifecycle-steps-action" onClick={onApart}>{back ?? "Show every event"}</button>;
  // Round LM-C191: that they are read together is a line; how, stands behind it.
  const short = /^.*?\bread together(?=: | \()/su.exec(text)?.[0];
  return short && !children ? <FoldingNote role="status" short={`${short}.`} actions={action}>{text}</FoldingNote> : (
    <div className="lifecycle-steps-notice" role="status">
      <p>{text}</p>
      {children}
      {action}
    </div>
  );
}
