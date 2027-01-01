import { useRef } from "react";

// Round LM-C351: the bars of a chart say their figures to who points at them and go somewhere on a click. A finger cannot
// point: its tap went there at once, and the figures were never seen.

/** With a finger the first tap on a bar shows its figures (`shown`, the bar that says them) and the next one on it does what a click does. */
export function useFirstTap(shown: number | null) {
  // What was shown as the finger came down: the tap itself changes it before the click arrives.
  const before = useRef<{ shown: number | null } | null>(null), finger = useRef(false);
  return {
    down: (event: { pointerType: string }) => { finger.current = event.pointerType === "touch"; before.current = finger.current ? { shown } : null; },
    /** Whether the pointer has left the chart: a finger that was lifted leaves the figures it asked for. */
    left: () => !finger.current,
    acts: (bar: number) => {
      const tapped = before.current;
      before.current = null;
      return !tapped || tapped.shown === bar;
    },
  };
}
