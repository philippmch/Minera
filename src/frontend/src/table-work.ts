// Round NF: a table gone through by several threads.
//
// A pass over a table (its amounts written plainly, its texts read without their values, its times rewritten) takes a
// piece of a few megabytes at a time and needs nothing but the piece and a plan. The page did one after another on its
// own thread: 1.1 million tickets in sentences or a German export of 860,000 claims kept it busy for 2-4 s before the
// columns were shown. Helpers (Web Workers, table-worker.ts) now take the pieces; the page cuts them and puts the
// answers together in the file's order. Without helpers (a small file, two cores, a browser that refuses them) the same
// functions run here, a piece at a time as before.
import { forEachPieceOf } from "./csv-date-time";
import { keepText } from "./file-text";
import { markUtf8 } from "./opened-log-file";
import { ownPart, toldOf, type Answered, type Asked, type TableJob, type Told, type Written } from "./table-jobs";

/** The part of a Worker used here. */
export interface HelperThread {
  postMessage(message: unknown, handedOver?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
}

/** A smaller file is done before a helper has started. */
const FEWEST_BYTES = 12 << 20;
/** More helpers wait for the page, which cuts the pieces. */
const MOST_HELPERS = 4;
/** How long helpers without work are kept: the passes over one table follow each other. */
const IDLE_MS = 4_000;

let start: (() => HelperThread) | null = null, cores = 1, fewest = FEWEST_BYTES;
/** Set once by the page (main.tsx): how a helper is started. */
export function useHelpers(starter: (() => HelperThread) | null, available = typeof navigator === "undefined" ? 1 : navigator.hardwareConcurrency ?? 1, fewestBytes = FEWEST_BYTES): void {
  letGo();
  start = starter;
  cores = available;
  fewest = fewestBytes;
}

interface Helper { thread: HelperThread; asked: Map<string, (answer: Answered["answer"]) => void> }
let helpers: Helper[] = [], working = 0, passes = 0, idle: ReturnType<typeof setTimeout> | undefined;

/** Ends the helpers; what they were asked is left to the page. */
function letGo(): void {
  clearTimeout(idle);
  const ended = helpers;
  helpers = [];
  for (const { thread, asked } of ended) { thread.terminate(); for (const answer of asked.values()) answer(undefined); }
}

/** Whether helpers will read the file: a second pass that only tells how to share the work is worth it then. `all`: how much there is to read, of a file that is one of several. */
export const helped = (file: Blob, all = file.size): boolean => start !== null && Math.min(MOST_HELPERS, cores - 1) > 1 && all >= fewest;

/** The helpers for a file, started where there are none; none for a small file or where they would only take turns with the page. */
function hired(file: Blob, all?: number): readonly Helper[] {
  if (!helped(file, all)) return [];
  const count = Math.min(MOST_HELPERS, cores - 1);
  clearTimeout(idle);
  try {
    while (helpers.length < count) {
      const thread = start!(), helper: Helper = { thread, asked: new Map() };
      thread.onmessage = ({ data }: MessageEvent) => {
        const { pass, at, answer } = data as Answered, key = `${pass}/${at}`, take = helper.asked.get(key);
        helper.asked.delete(key);
        take?.(answer);
      };
      // It did not load, or ran out of memory: the page goes on alone, for this file and the next.
      thread.onerror = thread.onmessageerror = (event: Event) => {
        event.preventDefault();
        console.warn("Large tables are read without helper threads:", (event as ErrorEvent).message ?? event.type);
        start = null;
        letGo();
      };
      helpers.push(helper);
    }
  } catch { start = null; letGo(); }
  return helpers;
}

/** Hands every piece to `begin`'s job and the answers to `take`, in the file's order; `take` ends the pass by answering false. */
async function answersOf<Plan, Answer>(file: File, job: TableJob<Plan, Answer>, plan: Plan, writes: boolean, take: (answer: { value: Answer } | Written, at: number, piece: string | Blob) => unknown, all?: number, pieces: (visit: (piece: string | Blob) => unknown) => Promise<void> = (visit) => forEachPieceOf(file, visit)): Promise<void> {
  let own: ((piece: string, at: number) => Answer) | undefined;
  const here = async (piece: string | Blob, at: number) => (own ??= job.begin(plan))(typeof piece === "string" ? piece : await piece.text(), at);
  const crew = hired(file, all);
  if (!crew.length) { let at = 0; await pieces(async (piece) => take({ value: await here(piece, at) }, at++, piece)); return; }
  const pass = ++passes, asked: { piece: string | Blob; answer: Promise<Answered["answer"]> }[] = [];
  let handed = 0, taken = 0, goes = true;
  const ask = (at: number, piece: string | Blob) => new Promise<Answered["answer"]>((resolve) => {
    // The one with the least to do; one let go in the meantime answers nothing.
    const helper = crew.reduce((least, other) => other.asked.size < least.asked.size ? other : least);
    if (!helpers.includes(helper)) { resolve(undefined); return; }
    helper.asked.set(`${pass}/${at}`, resolve);
    helper.thread.postMessage({ pass, at, piece, writes } satisfies Asked);
  });
  const takeNext = async () => {
    const { piece, answer } = asked.shift()!, found = await answer;
    goes = await take(found as { value: Answer } | Written | undefined ?? { value: await here(piece, taken) }, taken++, piece) !== false;
  };
  working++;
  try {
    for (const { thread } of crew) thread.postMessage({ pass, job: job.name, plan } satisfies Asked);
    await pieces(async (piece) => {
      asked.push({ piece, answer: ask(handed++, piece) });
      // Two pieces for each: one in hand and one waiting.
      while (goes && asked.length >= crew.length * 2) await takeNext();
      return goes;
    });
    while (goes && asked.length) await takeNext();
  } finally {
    for (const { thread } of helpers) thread.postMessage({ over: pass } satisfies Asked);
    if (--working === 0) { clearTimeout(idle); idle = setTimeout(letGo, IDLE_MS); }
  }
}

/** What `job` finds in each piece of the file, in order; `take` ends the pass by answering false. `all` as for `helped`. */
export const eachPieceBy = <Plan, Answer>(file: File, job: TableJob<Plan, Answer>, plan: Plan, take: (answer: Answer) => unknown, all?: number): Promise<void> =>
  answersOf(file, job, plan, false, (answer) => take((answer as { value: Answer }).value), all);

/** Round OT: the same for pieces that are parts of a file, which the helpers read themselves; the page never holds their text. */
export const eachPartBy = <Plan, Answer>(file: File, parts: Iterable<Blob> | AsyncIterable<Blob>, job: TableJob<Plan, Answer>, plan: Plan, take: (answer: Answer, part: Blob) => unknown): Promise<void> =>
  answersOf(file, job, plan, false, (answer, _, part) => take((answer as { value: Answer }).value, part as Blob), undefined, async (visit) => {
    for await (const part of parts) if (await visit(part) === false) return;
  });

/** Round PI: the same for a file whose pieces of `size` bytes the helpers find by their places; what no helper looked at is null. */
export const eachPlaceBy = <Plan, Answer>(file: File, size: number, job: TableJob<Plan, Answer>, plan: Plan, take: (answer: Answer) => unknown): Promise<void> =>
  answersOf(file, job, plan, false, (answer) => take((answer as { value: Answer }).value), undefined, async (visit) => {
    for (let at = 0; at < file.size; at += size) if (await visit("") === false) return;
  });

/** The file as `job` writes each of its pieces; the header it writes is kept once (as fileRewrittenInPieces does). `tell`: the number told of each. */
export async function fileRewrittenBy<Plan>(file: File, job: TableJob<Plan, string> | TableJob<Plan, Told>, plan: Plan, name = file.name, tell?: (told: number) => void): Promise<File> {
  const parts: Blob[] = [], texts: string[] = [];
  await answersOf<Plan, string | Told>(file, job, plan, true, (answer, at) => {
    const { text: written, told } = "text" in answer ? answer : toldOf(answer.value), text = "text" in answer ? written : ownPart(written, at === 0);
    tell?.(told);
    parts.push(new Blob(["bytes" in answer ? answer.bytes : text]));
    texts.push(text);
  });
  return writtenFile(file, name, parts, texts);
}

/** Round OO: the file as the page puts together (`join`) what `job` finds in each of its pieces, each under the header. */
export async function fileJoinedBy<Plan, Answer>(file: File, job: TableJob<Plan, Answer>, plan: Plan, join: (answer: Answer) => string, name = file.name): Promise<File> {
  const parts: Blob[] = [], texts: string[] = [];
  await eachPieceBy(file, job, plan, (answer) => {
    const text = ownPart(join(answer), !texts.length);
    parts.push(new Blob([text]));
    texts.push(text);
  });
  return writtenFile(file, name, parts, texts);
}

/** The file made of `file`'s rewritten parts; their text is kept for whoever reads it next. */
export function writtenFile(file: File, name: string, parts: Blob[], texts: string[]): File {
  const result = markUtf8(new File(parts, name, { type: file.type || "text/csv", lastModified: file.lastModified }));
  keepText(result, texts);
  return result;
}
