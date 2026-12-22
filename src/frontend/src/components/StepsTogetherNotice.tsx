import { useMemo, type ReactNode } from "react";
import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { stepsNamedTwice } from "../csv-step-marks";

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
  return (
    <div className="lifecycle-steps-notice" role="status">
      <p>
        <strong>{steps.size === 1 ? "A step is written as two" : `${steps.size} steps are written as two each`}</strong>, one for its start and one for its end
        (“{start}” and “{end}”). Read together as “{step}”, the map shows each step once and Timing how long it takes.
      </p>
      <button type="button" className="lifecycle-steps-action" onClick={() => onApply(steps)}>Read start and end together</button>
    </div>
  );
}

/** Once they are read together: which steps, and the way back. */
export function StepsApartNotice({ text, back, onApart, children }: { text: string; back?: string; onApart: () => void; children?: ReactNode }) {
  return (
    <div className="lifecycle-steps-notice" role="status">
      <p>{text}</p>
      {children}
      <button type="button" className="lifecycle-steps-action" onClick={onApart}>{back ?? "Show every event"}</button>
    </div>
  );
}
