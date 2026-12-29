// Round PN: which cases waited between two steps, and when
// (GET /api/waiting-work). The page had every wait of the log and counted them
// itself: 1.4 million of them stopped it for seconds, and a log whose times are
// whole minutes got none ("TypeError"). Now the backend keeps the waits and
// answers for the moment asked: how many cases, for what, and 25 of them.
import { backendFetch } from "./backend-fetch";
import { serverCsvBlob } from "./download";

export interface WaitingCase { caseId: string; from: string; to: string; since: number; until: number }
export interface WaitingHandOff { from: string; to: string; cases: number }
export interface WaitingWorkAnswer {
  sourceId: string;
  waits: number;
  /** Events without a step or a readable time. */
  leftOut: number;
  /** The first wait's begin and the last one's end, in seconds since 1970. */
  from: number;
  to: number;
  /** The most cases waiting at once in each of equal parts of that time. */
  open: number[];
  peak: { moment: number; cases: number };
  moment: number;
  /** Cases waiting at the moment; `cases` are those from `skip` on, the longest waiting first. */
  caseCount: number;
  handOffCount: number;
  handOffs: WaitingHandOff[];
  skip: number;
  cases: WaitingCase[];
}

export const WAITING_PAGE = 25;

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const amount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const time = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const text = (value: unknown): value is string => typeof value === "string";

/** The answer read, or null where it is none. */
export function readWaitingWork(value: unknown): WaitingWorkAnswer | null {
  if (!record(value) || value.family !== "WAITING_WORK" || !text(value.source_id) || !record(value.peak)) return null;
  const { peak, open, hand_offs: handOffs, cases } = value;
  if (![value.wait_count, value.events_left_out, value.case_count, value.hand_off_count, value.skip, peak.cases].every(amount) || ![value.from, value.to, value.moment, peak.moment].every(time)
    || !Array.isArray(open) || !open.every(amount) || !Array.isArray(handOffs) || !Array.isArray(cases)
    || !handOffs.every((row) => Array.isArray(row) && text(row[0]) && text(row[1]) && amount(row[2]))
    || !cases.every((row) => Array.isArray(row) && text(row[0]) && text(row[1]) && text(row[2]) && time(row[3]) && time(row[4]))) return null;
  return {
    sourceId: value.source_id, waits: value.wait_count as number, leftOut: value.events_left_out as number, from: value.from as number, to: value.to as number, open,
    peak: { moment: peak.moment as number, cases: peak.cases as number }, moment: value.moment as number, caseCount: value.case_count as number, handOffCount: value.hand_off_count as number,
    handOffs: handOffs.map(([from, to, count]) => ({ from, to, cases: count })), skip: value.skip as number,
    cases: cases.map(([caseId, from, to, since, until]) => ({ caseId, from, to, since, until })),
  };
}

const refusal = (raw: string, status: number): Error => {
  try { const value: unknown = JSON.parse(raw); if (record(value) && text(value.error)) return new Error(value.error); } catch { /* not JSON */ }
  return new Error(`The waits could not be read (HTTP ${status}).`);
};

/** The waits of the open log at a moment (seconds since 1970; the busiest one when none is given), from the case at `skip` on. */
export async function requestWaitingWork(sourceId: string, moment?: number, skip = 0, signal?: AbortSignal): Promise<WaitingWorkAnswer> {
  const query = new URLSearchParams({ source_id: sourceId, skip: String(skip), limit: String(WAITING_PAGE), ...(moment === undefined ? {} : { moment: moment.toFixed(6) }) });
  const response = await backendFetch(`/api/waiting-work?${query}`, signal ? { signal } : {});
  const raw = await response.text();
  if (!response.ok) throw refusal(raw, response.status);
  let value: unknown;
  try { value = JSON.parse(raw); } catch { value = null; }
  const answer = readWaitingWork(value);
  if (!answer) throw new Error("The backend returned an answer about the waits that cannot be read.");
  return answer;
}

/** Every wait of the log as a CSV file. */
export async function requestEveryWait(sourceId: string, signal?: AbortSignal): Promise<Blob> {
  const response = await backendFetch(`/api/waiting-work?${new URLSearchParams({ source_id: sourceId, list: "csv" })}`, signal ? { signal } : {});
  if (!response.ok) throw refusal(await response.text(), response.status);
  return serverCsvBlob(await response.blob());
}
