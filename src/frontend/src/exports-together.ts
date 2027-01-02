// Round LM-C153: exports of one process put together from the page. Quarter by quarter they could be set side by side on
// Compare, but one log of all of them, each case once, came only of picking their files again, together, on the start page.
import { startSteps } from "./begun-beside";
import { combinedStandIn, type CombinedLog } from "./combined-log";
import { flatSpan, otherLogs, wholeFlatCases, type FlatCases } from "./flat-cases";
import { readEarlierLogs, readKeptLog, type LastLogFile, type LastLogStore } from "./last-log";
import { fileWithPick, shownLogName } from "./opened-log-file";
import { SAMPLED_NOTE } from "./log-sample";

/** The file a log was opened from, as it was before its steps, rows or ids were read together: the next file is read so, too. */
export const fileBefore = ({ file, pick, apart, table }: Pick<LastLogFile, "file" | "pick" | "apart" | "table">): File =>
  table?.file ?? (apart ? fileWithPick(apart.file, apart.pick) : fileWithPick(file, pick));

/** The logs opened before whose files this browser still has, by the name shown; not those of which only a part was opened. */
export async function keptExports(store: LastLogStore): Promise<Map<string, File>> {
  const found = new Map<string, File>();
  for (const { id, name } of await readEarlierLogs(store)) {
    const record = await readKeptLog(store, id);
    if (record && !found.has(shownLogName(name)) && !record.made?.some((note) => SAMPLED_NOTE.test(note))) found.set(shownLogName(name), fileBefore(record));
  }
  return found;
}

/** Of the smaller log's cases, those that may bear an id of the other and yet have no step in common with it. */
const STRANGERS = 0.5;

/** Whether an id names one case in both logs: exports that number their cases from 1 on hold others under the same ids. */
export function sameIds(first: FlatCases, second: FlatCases): boolean {
  const [small, large] = first.ids.length <= second.ids.length ? [first, second] : [second, first];
  const places = new Map(large.ids.map((id, index) => [id, index]));
  let strangers = 0;
  // Round QV: an export of what happened since the last one has the rest of its cases, and no step of theirs twice: a stranger starts as cases do.
  const starting = (log: FlatCases) => { let names: Set<string> | null = null; return (step: string) => (names ??= new Set([...startSteps(log, 0, log.ids.length)].map((at) => log.names[at]))).has(step); };
  const startsSmall = starting(small), startsLarge = starting(large), firstOf = (log: FlatCases, at: number) => log.names[log.steps[log.offsets[at]]];
  small.ids.forEach((id, index) => {
    const other = places.get(id);
    if (other === undefined) return;
    const theirs = large.ends.subarray(large.offsets[other], large.offsets[other + 1]), own = small.ends.subarray(small.offsets[index], small.offsets[index + 1]), times = new Set(theirs);
    if (own.some((time) => times.has(time))) return;
    if (own[0] > theirs[theirs.length - 1] ? startsLarge(firstOf(small, index)) : theirs[0] > own[own.length - 1] ? startsSmall(firstOf(large, other)) : true) strangers++;
  });
  return strangers < 5 || strangers < small.ids.length * STRANGERS;
}

/** The logs of `names` that can be put together with the open one (`id`), or null where one of them cannot: its file is gone, it is in the open log already, or its ids name other cases. */
export function exportsBeside(names: readonly string[], kept: ReadonlyMap<string, File>, id: string | undefined, combined?: CombinedLog): File[] | null {
  const own = wholeFlatCases(id), files: File[] = [];
  for (const name of names) {
    const file = kept.get(name), table = otherLogs(id).find((log) => log.name === name)?.table;
    if (!file || !own || table && !sameIds(own, table) || combined?.files.some((part) => shownLogName(part.name) === name)) return null;
    files.push(file);
  }
  return files.length ? files : null;
}

/** The files as one log, to open. */
export const exportsTogether = (own: File, others: readonly File[]): File => { const files = combinedStandIn([...others, own]); added.add(files); return files; };
const added = new WeakSet<File>();
/** Round LM-C372: whether files to open as one were put to the open log, not picked together. */
export const addedToOpen = (file: File): boolean => added.has(file);

/** Times this far apart (ms) are one: a workbook keeps the seconds the other file left out. */
const SAME_TIME = 60_000;
/**
 * Round QU: which of the open log (`id`) and the one opened before as `name` is the later export of the process, whose cases can be held against
 * the other one's; null where neither goes on where the other ends, or where their ids name other cases.
 */
export function laterExport(name: string, id: string | undefined): "open" | "other" | null {
  const own = wholeFlatCases(id), other = otherLogs(id).find((log) => log.name === name && !log.filtered)?.table, spans = own && other ? [flatSpan(own), flatSpan(other)] : [];
  const [mine, theirs] = spans;
  if (!own || !other || !mine || !theirs || !sameIds(own, other)) return null;
  const after = (a: readonly [number, number], b: readonly [number, number]) => a[1] > b[1] + SAME_TIME && a[0] >= b[0] - SAME_TIME;
  return after(mine, theirs) ? "open" : after(theirs, mine) ? "other" : null;
}
