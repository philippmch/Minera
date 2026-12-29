import { useState } from "react";
import type { AllAtOnce } from "../all-at-once";
import { dayWords } from "../case-groups";
import { cutName } from "../display-label";
import { numberFormat } from "../types";

/** Round LM-C277: a step all cases had on one day, whatever they had come to (a price rise, a move to a new system), above the Event log, with one click to leave it out. */
export function AllAtOnceNote({ found, name, onDropSteps, busy = false }: { found: AllAtOnce; name: string; onDropSteps: (names: readonly string[]) => void; busy?: boolean }) {
  const [dismissed, setDismissed] = useState("");
  if (dismissed === name) return null;
  return (
    <div className="lifecycle-steps-notice open-cases-note reveal" role="note" aria-label="A step done to many cases at once">
      <p>
        <strong>“{cutName(name)}” came to {numberFormat.format(found.cases)} cases on one day, {dayWords(found.day)}</strong>, at whatever step they were.
        {" "}It says when something was done to all of them, not how a case goes: with it, cases seem to end or to take a path of their own that do not.
      </p>
      <span className="carried-filters-actions">
        <button type="button" className="lifecycle-steps-action" disabled={busy} onClick={() => onDropSteps([name])}
          title={`Leaves “${name}” out of every case, on every view; the cases stay. The filter shows among the others and can be removed`}>Leave this step out</button>
        <button type="button" className="btn-ghost" onClick={() => setDismissed(name)}>Not now</button>
      </span>
    </div>
  );
}
