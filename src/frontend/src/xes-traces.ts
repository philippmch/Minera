// Round PY: an XES log written anew trace by trace, on the helper threads of table-work.ts.
//
// Steps that only name a status, cases split at pauses or rounds, words of its own for a step's start and end: each of these
// passes read the whole log and wrote it again on the page's own thread, 2 to 6 s for 380 MB with the page standing still in
// between. A helper takes a part of whole traces at a time (xesParts), as xesWithLivedSteps has done since round PX.

import { markUtf8 } from "./opened-log-file";
import { tableJob, type TableJob } from "./table-jobs";
import { eachPartBy } from "./table-work";
import { unpackedXes, xesParts } from "./xes-text";

/** What a pass does with the traces of one part: each written anew, and what is told of them in the end. */
export interface TracePass<Told> {
  /** `place`: the number of the trace in the log, from 1 on, for a trace that has no name to go by. */
  rewrite: (trace: string, place: () => number) => string;
  told: () => Told;
}
interface Plan<P> { plan: P; /** Traces before each part, once a trace asked for its place. */ before?: readonly number[] }
interface Part<Told> { text: Blob; told: Told; lost: boolean }
export type TraceJob<P, Told> = TableJob<Plan<P>, Part<Told>>;

const TRACE = /<trace\b[^>]*>[\s\S]*?<\/trace>/g;

/** A job the helpers know by its name: its module must be imported by table-worker.ts. `begin` is called once with the plan, what it returns once for each part. */
export function traceJob<P, Told>(name: string, begin: (plan: P) => () => TracePass<Told>): TraceJob<P, Told> {
  return tableJob<Plan<P>, Part<Told>>(name, ({ plan, before }) => {
    const pass = begin(plan);
    return (piece, part) => {
      const { rewrite, told } = pass();
      let traces = before?.[part] ?? 0, lost = false;
      const place = () => { if (!before) lost = true; return traces; };
      const text = piece.replace(TRACE, (trace) => { traces++; return lost ? "" : rewrite(trace, place); });
      return { text: new Blob([text]), told: told(), lost };
    };
  });
}

const countJob = tableJob<null, number>("traces counted", () => (piece) => piece.match(TRACE)?.length ?? 0);

/** The log with every whole trace passed through the job, packed files unpacked, and what it told of each part, in order. */
export async function tracesRewritten<P, Told>(file: File, job: TraceJob<P, Told>, plan: P): Promise<{ log: File; told: Told[] }> {
  const plain = await unpackedXes(file);
  for (let before: number[] | undefined; ;) {
    const parts: Blob[] = [], told: Told[] = [];
    let lost = false;
    await eachPartBy(plain, xesParts(plain), job, before ? { plan, before } : { plan }, (part) => { parts.push(part.text); told.push(part.told); lost = part.lost; return !lost; });
    if (!lost) return { log: markUtf8(new File(parts, plain.name, { type: "application/xml", lastModified: file.lastModified })), told };
    const counts: number[] = [];
    let traces = 0;
    await eachPartBy(plain, xesParts(plain), countJob, null, (count) => { counts.push(traces); traces += count; });
    before = counts;
  }
}

/** What the job tells of each part, for a pass that only reads. */
export async function tracesRead<P, Answer>(file: File, job: TableJob<P, Answer>, plan: P): Promise<Answer[]> {
  const plain = await unpackedXes(file), answers: Answer[] = [];
  await eachPartBy(plain, xesParts(plain), job, plan, (answer) => { answers.push(answer); });
  return answers;
}
