// Round OH: the app shows one object-centric log and asks the backend about it with every click. The file went up again
// each time (440 MB for 665,000 events, seconds of copying and reading on both sides). The backend now keeps the log it
// read under a name (kept_ocel.hpp), and the requests that follow name it. Where it no longer has it (it was restarted,
// or read another log since) it answers 410, and the file goes up again.

import { uploadPart } from "./upload-part";

/** Smaller files are sent as they are: the backend reads them again faster than it could be asked. */
const NAMED_FROM_BYTES = 2 ** 20;
const KEPT_LOG_HEADER = "X-Minera-Kept-Log";

const names = new WeakMap<Blob, string>();
const logs = new WeakMap<FormData, { field: string; log: Blob }>();

/** Adds an object-centric log to a request, for backendFetch to name instead where the backend holds it already. */
export function appendOcelLog(form: FormData, log: Blob, name?: string, field = "log"): void {
  if (name === undefined) form.append(field, log); else form.append(field, uploadPart(log), name);
  if (log.size >= NAMED_FROM_BYTES) logs.set(form, { field, log });
}

const KEPT_OUTPUT_HEADER = "X-Minera-Kept-Output";

/** Whether the backend has read the log it answers with (round PV): then the file made of the answer goes by that name. */
export function nameAnsweredOcelLog(log: Blob, response: Response): void {
  const kept = response.headers?.get(KEPT_OUTPUT_HEADER);
  if (kept) names.set(log, kept);
}

/** Sends a request, by the name of its object-centric log where it has one. `send` sends the body it is given. */
export async function sendNamingOcelLog(body: unknown, send: (body?: FormData) => Promise<Response>): Promise<Response> {
  const entry = typeof FormData !== "undefined" && body instanceof FormData ? logs.get(body) : undefined;
  if (!entry) return send();
  const { field, log } = entry;
  const others = () => {
    const form = new FormData();
    for (const [key, value] of (body as FormData).entries())
      if (key !== field) { if (typeof value === "string") form.append(key, value); else form.append(key, value, value.name); }
    return form;
  };
  const name = names.get(log);
  if (name !== undefined) {
    const named = others();
    named.append("kept_log", name);
    const response = await send(named);
    if (response.status !== 410) return response;
    if (names.get(log) === name) names.delete(log);
  }
  const whole = others();
  whole.append(field, (body as FormData).get(field)!);
  whole.append("keep_log", "true");
  const response = await send(whole);
  const kept = response.headers?.get(KEPT_LOG_HEADER);
  if (kept) names.set(log, kept);
  return response;
}
