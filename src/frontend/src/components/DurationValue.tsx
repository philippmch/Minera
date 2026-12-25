import { longDuration } from "../timing-overview";

// Exact seconds for the tooltip: durations arrive at up to nanosecond
// resolution, so the visible label rounds to a readable unit while the
// title keeps the value the backend computed.
const exactSeconds = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });

/** Readable duration label ("2.1 hours", "3.4 days"; round LM-C174: in words, as everywhere else), negative waits included. */
export function durationLabel(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "—";
  return seconds < 0 ? `-${longDuration(-seconds)}` : longDuration(seconds);
}

/** A duration shown in readable units with the exact seconds on hover. */
export function DurationValue({ seconds }: { seconds: number | null | undefined }) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return <>—</>;
  return <span title={`${exactSeconds.format(seconds)} s`}>{durationLabel(seconds)}</span>;
}
