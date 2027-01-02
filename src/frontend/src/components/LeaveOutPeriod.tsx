// Round TG: "Without these 180 days cases would take 5.2 days on average instead of 185 days", and every duration, target and comparison of the log went on counting them. Where nothing comes after
// those days but the step that ends them (data deleted, a ticket closed by itself), the step left out of the log is all it takes: one click, and as any other filter it is named above the page and undone.
import { useContext } from "react";
import { KeepCommonStepsContext } from "./CommonStepsOffer";

/** Leaves the step that ends the days out of the log; nothing where it cannot be filtered. */
export function LeaveOutPeriod({ step, before, days }: { step: string; before: string; days: number }) {
  const offer = useContext(KeepCommonStepsContext);
  if (!offer?.drop) return null;
  return <button type="button" className="link-button in-short-keep" disabled={offer.busy} title={`Takes the step “${step}” out of the log: cases then end with “${before}” where they waited for nothing else, and durations, targets and comparisons on every view count the work without these days. Undo brings it back.`}
    onClick={() => offer.drop!([step])}>Leave out these {days} days</button>;
}
