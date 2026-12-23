import { Fragment } from "react";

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

/** The steps of a path in order, a long one with its middle left out ("… 13,195 more steps …"). */
export function PathSteps({ count, nameOf, full = false }: { count: number; nameOf: (index: number) => string; full?: boolean }) {
  const { first, last, hidden } = pathStepsShown(count, full);
  const step = (index: number) => {
    const name = nameOf(index);
    return (
      <Fragment key={index}>
        {index > 0 && <span className="variant-arrow">→</span>}
        <span className="variant-step" title={name}>{name}</span>
      </Fragment>
    );
  };
  return (
    <>
      {Array.from({ length: first }, (_, index) => step(index))}
      {hidden > 0 && (
        <>
          <span className="variant-arrow">→</span>
          <span className="variant-more">… {hidden.toLocaleString("en-US")} more {hidden === 1 ? "step" : "steps"} …</span>
        </>
      )}
      {Array.from({ length: last }, (_, index) => step(count - last + index))}
    </>
  );
}
