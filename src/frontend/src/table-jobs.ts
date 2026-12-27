// Round NF: what the helpers of table-work.ts do with a piece of a table, by name. Imports nothing, so that any module can name a job.

/** What is done with each piece (whole records under the header line). `begin` is given the plan once, what it returns each piece and its place in the file; plan and answers can be sent to another thread. */
export interface TableJob<Plan, Answer> { readonly name: string; readonly begin: (plan: Plan) => (piece: string, at: number) => Answer }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const jobs = new Map<string, TableJob<any, any>>();
/** A job the helpers know by its name: its module must be imported by table-worker.ts. */
export function tableJob<Plan, Answer>(name: string, begin: (plan: Plan) => (piece: string, at: number) => Answer): TableJob<Plan, Answer> {
  const job = { name, begin };
  jobs.set(name, job);
  return job;
}

export type Asked = { pass: number; job: string; plan: unknown } | { pass: number; at: number; piece: string | Blob; writes: boolean } | { over: number };
/** `text` and `bytes`: what a piece is written as, without the header but in the first one. No answer: the page does the piece itself. */
export type Answered = { pass: number; at: number; answer?: { value: unknown } | { text: string; bytes: ArrayBuffer; told: number } };
export type Written = Exclude<NonNullable<Answered["answer"]>, { value: unknown }>;
/** Round OR: a piece as a job writes it, with a number told of it: how many of its rows are left out. */
export interface Told { text: string; told: number; }

/** A piece as it goes into the new file: the header line is written once. */
export const ownPart = (written: string, first: boolean) => first ? written : written.slice(written.indexOf("\n") + 1);

export const toldOf = (written: string | Told): Told => typeof written === "string" ? { text: written, told: 0 } : written;

/** Round OT: the text of a piece given as a part of a file; a worker reads it at once. */
const readHere = (piece: string | Blob): string => typeof piece === "string" ? piece : new (globalThis as unknown as { FileReaderSync: new () => { readAsText(part: Blob): string } }).FileReaderSync().readAsText(piece);

/** What a helper does with each message: `reply` sends an answer back, with the buffers it hands over. */
export function helperAnswers(reply: (answer: Answered, handedOver: ArrayBuffer[]) => void): (asked: unknown) => void {
  const passes = new Map<number, (piece: string, at: number) => unknown>(), encoder = new TextEncoder();
  return (message) => {
    const asked = message as Asked;
    if ("over" in asked) { passes.delete(asked.over); return; }
    // A job that cannot begin leaves its pieces to the page, which says what is wrong.
    if ("job" in asked) { try { passes.set(asked.pass, jobs.get(asked.job)!.begin(asked.plan)); } catch { /* answered below */ } return; }
    const { pass, at, piece, writes } = asked;
    try {
      const value = passes.get(pass)!(readHere(piece), at);
      if (!writes) { reply({ pass, at, answer: { value } }, []); return; }
      const { text: written, told } = toldOf(value as string | Told), text = ownPart(written, at === 0), bytes = encoder.encode(text).buffer as ArrayBuffer;
      reply({ pass, at, answer: { text, bytes, told } }, [bytes]);
    } catch { reply({ pass, at }, []); }
  };
}
