// Round QN: the columns of a table of numbers in words. "event:concept:name@Refund paid" and "succession:concept:name@Label sent#Label
// expired" are what the file has, so that a program finds them again; whoever looks at the table on the page reads "Refund paid" and
// "Label sent, then Label expired".
import { longDuration } from "./timing-overview";

const TIMES: Record<string, (step: string) => string> = {
  startToFirstOcc: (step) => `Start to first “${step}” (seconds)`, firstOccToEnd: (step) => `First “${step}” to end (seconds)`,
  startToLastOcc: (step) => `Start to last “${step}” (seconds)`, lastOccToEnd: (step) => `Last “${step}” to end (seconds)`,
  firstIndexAct: (step) => `Place of the first “${step}”`, lastIndexAct: (step) => `Place of the last “${step}”`,
};
const WHOLE: Record<string, string> = {
  "@@caseDuration": "How long it took (seconds)", "@@work_in_progress": "Cases under way at the same time", "@@max_concurrent_activities_general": "Most steps at the same time",
  unique_resources: "People at work", unique_activities: "Different steps", num_events: "Events", average_arrival_rate: "Time between new cases (seconds)", average_finish_rate: "Time between finished cases (seconds)",
  average_waiting_time: "Waiting, on average (seconds)", average_sojourn_time: "Waiting and work, on average (seconds)", average_service_time: "Work, on average (seconds)",
  "@@next_time": "Time to the next step (seconds)", "@@remaining_time": "Time left (seconds)",
  "event:@@index": "Row of the last event", "event:@@case_index": "Number of the case",
};
const ATTRIBUTES: Record<string, string> = { "org:resource": "By", "concept:name": "", "lifecycle:transition": "State" };
const AT_ONCE = "@@max_concurrent_activities_like_";

/** What a column of a feature table holds, in words; the name itself where it is none that is known. */
export function featureWords(name: string, activity = "concept:name"): string {
  if (WHOLE[name]) return WHOLE[name];
  if (name.startsWith(AT_ONCE)) return `Most “${name.slice(AT_ONCE.length)}” at the same time`;
  const time = /^(\w+)@@([^]*)$/.exec(name);
  if (time && TIMES[time[1]]) return TIMES[time[1]](time[2]);
  const pair = /^(direct|indirect)PathPerformanceLastOcc@@([^]*)##([^]*)$/.exec(name);
  if (pair) return `Last “${pair[2]}” to “${pair[3]}”${pair[1] === "direct" ? " right after it" : ""} (seconds)`;
  const kind = /^(event|trace|succession):([^]*)$/.exec(name);
  if (!kind) return name;
  const steps = kind[2].startsWith(`${activity}@`) ? kind[2].slice(activity.length + 1) : null;
  if (kind[1] === "succession") {
    const [first, then, more] = (steps ?? kind[2].slice(kind[2].indexOf("@") + 1)).split("#");
    return then === undefined || more !== undefined ? name : `${first}, then ${then}`;
  }
  if (steps !== null) return steps;
  const at = kind[2].indexOf("@", 1), attribute = at < 0 ? kind[2] : kind[2].slice(0, at), shown = (ATTRIBUTES[attribute] || attribute).replace(/^case:/, "");
  return at < 0 ? shown : `${shown}: ${kind[2].slice(at + 1)}`;
}

const PLACES: Record<string, string> = {
  source_case_position: "No.", source_case_id: "Case", result_case_id: "Case in the table", event_position: "Event", row_kind: "Row", bucket_position: "No.",
  timestamp_epoch_seconds: "From",
};
/** The columns that say which case or stretch of time a row is of; upTo: weeks, months and quarters are named by their last day. */
export const placeWords = (name: string, upTo = false): string => upTo && name === "timestamp_epoch_seconds" ? "Up to" : PLACES[name] ?? name.replaceAll("_", " ");
/** Whether a table's rows are weeks, months, quarters or years, which the backend names by their last day. */
export const namedByEnd = (request: string | undefined): boolean => /[?&]features_grouper_freq=\d*(W|ME|QE|YE)\b/.test(request ?? "");

/** What stands in such a column: counted from 1, and a time as a date; the files keep the numbers. */
export function placeText(name: string, value: unknown): unknown {
  if (typeof value !== "number") return value;
  if (name === "timestamp_epoch_seconds") return Number.isFinite(value) ? new Date(value * 1000).toISOString().slice(0, 16).replace("T", " ").replace(/ 00:00$/, "") : "";
  return PLACES[name] === "No." || name === "event_position" ? value + 1 : value;
}
/** The same moment once more, in the files only. */
export const placeShown = (name: string): boolean => name !== "timestamp_epoch_nanoseconds";

const SECONDS = " (seconds)";
/** A column as the page shows it: its heading, and its values, seconds as "13.6 days" and other numbers with at most three decimals. */
export function shownColumn(name: string, activity?: string): { heading: string; shown: (value: unknown) => unknown } {
  const words = featureWords(name, activity), seconds = words !== name && words.endsWith(SECONDS);
  return {
    heading: seconds ? words.slice(0, -SECONDS.length) : words,
    shown: (value) => typeof value !== "number" ? value : seconds && value >= 0 ? longDuration(value) : Math.round(value * 1000) / 1000,
  };
}
