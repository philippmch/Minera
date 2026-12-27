import type { MineraExport } from "../types";
import { CommonStepsOffer } from "./CommonStepsOffer";

/** Round OP: why no more is said of a log with too many different steps (`tooManySteps`), and what helps. */
export const tooManyStepsText = (steps: number): string =>
  `This log has ${steps.toLocaleString("en-US")} different steps, too many to hold each beside the others. If they contain numbers or names, choose a column that says what kind of step it is, or keep the most common ones.`;

/** In place of what holds each step of the log beside each other one: with tens of thousands of them the browser tab ran out of memory. */
export function TooManySteps({ data }: { data: MineraExport }) {
  return <>
    <p className="empty-note">{tooManyStepsText(data.activities.length)}</p>
    <CommonStepsOffer data={data} />
  </>;
}
