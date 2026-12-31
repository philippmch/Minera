import { Fragment } from "react";
import { stepRounds, type StepRun, stepRuns } from "../step-runs";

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
 * Round LM-C213: a step that comes several times in a row stands there once, with how often ("Saved ×4"). Round LM-C214: so do
 * steps that go round together: "(Proof uploaded → Comments sent) ×5".
 */
export function PathSteps({ count, nameOf, full = false, marks }: { count: number; nameOf: (index: number) => string; full?: boolean; /** Round RY: 1 for each step that sets the path apart from another one. */ marks?: Uint8Array }) {
  const names = Array.from({ length: count }, (_, index) => nameOf(index)), same = (one: number, other: number) => names[one] === names[other];
  const rounds = stepRounds(stepRuns(count, same), same);
  const { first, last, hidden } = pathStepsShown(rounds.length, full);
  const hiddenSteps = hidden > 0 ? rounds[rounds.length - last].runs[0].at - rounds[first].runs[0].at : 0;
  const often = (times: number) => times.toLocaleString("en-US"), arrow = <span className="variant-arrow">→</span>;
  const step = ({ at, times }: StepRun, place: number) => {
    const name = names[at], apart = marks?.subarray(at, at + times).includes(1);
    return (
      <Fragment key={at}>
        {place > 0 && arrow}
        <span className={apart ? "variant-step apart" : "variant-step"} title={times > 1 ? `${name}, ${often(times)} times in a row` : name}>{name}</span>
        {times > 1 && <span className="variant-times">×{often(times)}</span>}
      </Fragment>
    );
  };
  const round = ({ runs, times }: (typeof rounds)[number]) => (
    <Fragment key={runs[0].at}>
      {runs[0].at > 0 && arrow}
      {times === 1 ? runs.map(step) : (
        <span className="variant-round" title={`These ${runs.length} steps ${often(times)} times one after the other`}>
          {runs.map(step)}
          <span className="variant-times">×{often(times)}</span>
        </span>
      )}
    </Fragment>
  );
  return (
    <>
      {rounds.slice(0, first).map(round)}
      {hidden > 0 && (
        <>
          {arrow}
          <span className="variant-more">… {hiddenSteps.toLocaleString("en-US")} more {hiddenSteps === 1 ? "step" : "steps"} …</span>
        </>
      )}
      {rounds.slice(rounds.length - last).map(round)}
    </>
  );
}
