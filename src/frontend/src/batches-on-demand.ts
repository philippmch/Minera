// Round MJ: "Find batches" on the Timeline asks the backend for the batches of
// the log it holds, filters applied. It mined the whole log once more before
// (BPIC 2017: 22 s for an answer that takes 2 s to compute).
// Round PQ: the backend keeps them and answers with how many each pair of a
// step and a person has and the first of them; the rest as they are looked at
// (GET /api/batch-outline). All of them were 167 MB for 6.8 million events.
import { backendFetch } from "./backend-fetch";
import { serverCsvBlob } from "./download";
import type { MineraExport } from "./types";

/** A batch as the page lists it; times in seconds since 1970. */
export interface FoundBatch {
  start: number;
  complete: number;
  events: number;
  cases: number;
  /** Its first events, or all of them, in the order of their times. */
  listed: { caseId: string; time: number }[];
}
export interface FoundPair { activity: string; resource: string; batches: number; events: number }
export interface FoundBatches {
  sourceId: string;
  batches: number;
  events: number;
  /** Batches of events that name nobody, and events without a readable time. */
  nobodys: number;
  untimed: number;
  /** Batches left out for their time (`within`). */
  outside: number;
  /** The first and the last time of all batches, those left out too. */
  first: number;
  last: number;
  /** Only the batches between these two times were asked for. */
  within?: readonly [number, number];
  /** The most batched events first. */
  pairs: FoundPair[];
  /** The batches read so far, by the pair's place: the first ones of the first pairs come with the answer. */
  read: Map<number, FoundBatch[]>;
}

const kept = new WeakMap<MineraExport, FoundBatches>();
/** The batches found in the log on screen, if they were looked for. */
export const foundBatchesOf = (data: MineraExport): FoundBatches | undefined => kept.get(data);

/** Shown where no event of a batch names a person. */
export const NO_PEOPLE = "Batches are work one person does for several cases in one go, and this log does not say who did what.";

/** Why a batch analysis with settings of its own found none, in words. */
export function batchError(message: string): string {
  if (/missing resource attribute|^KeyError: ['"](org:)?resource['"]$/.test(message))
    return NO_PEOPLE;
  if (/invalid completion timestamp|missing timestamp attribute/.test(message))
    return "Some events of this log have no readable time, so batches cannot be told apart.";
  return message;
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const amount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const time = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const UNREADABLE = "The backend returned an answer about the batches that cannot be read.";

function readBatch(value: unknown): FoundBatch {
  if (!record(value) || !time(value.start) || !time(value.complete) || !amount(value.event_count) || !amount(value.case_count) || !Array.isArray(value.events)) throw new Error(UNREADABLE);
  const listed: FoundBatch["listed"] = [];
  for (let at = 0; at + 1 < value.events.length; at += 2) listed.push({ caseId: String(value.events[at]), time: Number(value.events[at + 1]) });
  return { start: value.start, complete: value.complete, events: value.event_count, cases: value.case_count, listed };
}
const readBatches = (value: unknown): FoundBatch[] => { if (!Array.isArray(value)) throw new Error(UNREADABLE); return value.map(readBatch); };

/** The backend's answer read. */
export function readFoundBatches(value: unknown, within?: readonly [number, number]): FoundBatches {
  if (!record(value) || value.family !== "BATCH_OUTLINE" || typeof value.source_id !== "string" || !time(value.first) || !time(value.last)
    || ![value.batch_count, value.event_count, value.nobodys, value.untimed, value.outside].every(amount)
    || !Array.isArray(value.names) || !Array.isArray(value.pairs) || !value.pairs.every(amount) || value.pairs.length % 4 || !Array.isArray(value.batches)) throw new Error(UNREADABLE);
  const names = value.names.map(String), numbers = value.pairs as number[], pairs: FoundPair[] = [];
  for (let at = 0; at < numbers.length; at += 4) pairs.push({ activity: names[numbers[at]] ?? "", resource: names[numbers[at + 1]] ?? "", batches: numbers[at + 2], events: numbers[at + 3] });
  return {
    sourceId: value.source_id, batches: value.batch_count as number, events: value.event_count as number, nobodys: value.nobodys as number, untimed: value.untimed as number, outside: value.outside as number,
    first: value.first, last: value.last, ...(within ? { within } : {}), pairs, read: new Map(value.batches.map((batches, place) => [place, readBatches(batches)])),
  };
}

const address = (sourceId: string, within: readonly [number, number] | undefined, more: Record<string, string | number> = {}) =>
  `/api/batch-outline?${new URLSearchParams({ source_id: sourceId, ...(within ? { from: String(within[0]), to: String(within[1]) } : {}), ...Object.fromEntries(Object.entries(more).map(([key, value]) => [key, String(value)])) })}`;

const refused = async (response: Response): Promise<Error> => {
  const answer: unknown = await response.json().catch(() => null);
  return new Error(record(answer) && typeof answer.error === "string" ? answer.error : `The batches could not be read (HTTP ${response.status}).`);
};
async function ask(url: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const response = await backendFetch(url, signal ? { signal } : {});
  if (!response.ok) throw await refused(response);
  const answer: unknown = await response.json().catch(() => null);
  if (!record(answer)) throw new Error(UNREADABLE);
  return answer;
}

/** Looks for the batches of the open log (those between two times) and keeps them with its analysis. */
export async function findBatches(data: MineraExport, sourceId: string, signal?: AbortSignal, within?: readonly [number, number]): Promise<FoundBatches> {
  const found = readFoundBatches(await ask(address(sourceId, within), signal), within);
  kept.set(data, found);
  return found;
}

/** The first `count` batches of a pair, those not read yet asked for. */
export async function batchesOfPair(found: FoundBatches, place: number, count: number, signal?: AbortSignal): Promise<FoundBatch[]> {
  let read = found.read.get(place) ?? [];
  while (read.length < Math.min(count, found.pairs[place].batches)) {
    const next = readBatches((await ask(address(found.sourceId, found.within, { pair: place, skip: read.length, limit: Math.min(1000, count - read.length) }), signal)).batches);
    if (!next.length) break;
    read = [...read, ...next];
    found.read.set(place, read);
  }
  return read;
}

/** One batch of a pair with all its events. */
export const wholeBatch = async (found: FoundBatches, place: number, batch: number, signal?: AbortSignal): Promise<FoundBatch> =>
  readBatch((await ask(address(found.sourceId, found.within, { pair: place, batch }), signal)).batch);

/** Every event of the batches as a CSV file. */
export async function everyBatch(found: FoundBatches): Promise<Blob> {
  const response = await backendFetch(address(found.sourceId, found.within, { list: "csv" }));
  if (!response.ok) throw await refused(response);
  return serverCsvBlob(await response.blob());
}
