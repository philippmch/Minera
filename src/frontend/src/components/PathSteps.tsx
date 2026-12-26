import { Fragment } from "react";
import { stepRuns } from "../step-runs";

/** Round MU: a path longer than this shows its first and last steps with how many lie between. */
export const PATH_STEPS_SHOWN = 60;
const FIRST_STEPS = 48;
const LAST_STEPS = 8;
/** The steps a path drawn in full shows at most: one of 13,000 steps took the page seconds. */
export const PATH_STEPS_FULL = 2_000;

/** The steps a path of `count` steps shows: `first` from its start, `last` from its end, `hidden` between them. */
export function pathStepsShown(count: number, full = false): { first: number; last: number; hidden: number } {
  const most = full ? PATH_STEPS_FULL : PATH_STEPS_SHOWN;
  if (count <= most) return { first: count, last: 0, hidden: 0 };
  const first = full ? PATH_STEPS_FULL - LAST_STEPS : FIRST_STEPS;
  return { first, last: LAST_STEPS, hidden: count - first - LAST_STEPS };
}

/**
 * The steps of a path in order, a long one with its middle left out ("… 13,195 more steps …").
 * Round LM-C213: a step that comes several times in a row stands there once, with how often ("Saved ×4").
 */
export function PathSteps({ count, nameOf, full = false }: { count: number; nameOf: (index: number) => string; full?: boolean }) {
  const names = Array.from({ length: count }, (_, index) => nameOf(index));
  const runs = stepRuns(count, (one, other) => names[one] === names[other]);
  const { first, last, hidden } = pathStepsShown(runs.length, full);
  const hiddenSteps = hidden > 0 ? runs[runs.length - last].at - runs[first].at : 0;
  const step = ({ at, times }: { at: number; times: number }) => {
    const name = names[at], often = times.toLocaleString("en-US");
    return (
      <Fragment key={at}>
        {at > 0 && <span className="variant-arrow">→</span>}
        <span className="variant-step" title={times > 1 ? `${name}, ${often} times in a row` : name}>{name}</span>
        {times > 1 && <span className="variant-times">×{often}</span>}
      </Fragment>
    );
  };
  return (
    <>
      {runs.slice(0, first).map(step)}
      {hidden > 0 && (
        <>
          <span className="variant-arrow">→</span>
          <span className="variant-more">… {hiddenSteps.toLocaleString("en-US")} more {hiddenSteps === 1 ? "step" : "steps"} …</span>
        </>
      )}
      {runs.slice(runs.length - last).map(step)}
    </>
  );
}
