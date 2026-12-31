// Round RS: what a procedure allows.
//
// "Emergency changes may be implemented before the CAB has approved them" is no rule but leave to do otherwise. It was read as its
// opposite, "“Change implemented” before “CAB approval”", and all other changes were told to break it. It is what conformance calls
// fine (model-fine.ts), for these cases or for all, and is taken as such with the model.
import { saidValues, stepWords, type NamedColumn } from "./for-whom";
import type { FineFor } from "./fine-for-some";
import { fineKey } from "./model-fine";
import type { OwnModel } from "./own-model";
import { ALLOWED_LINE, isAllowedLine } from "./said-rules";

/** "Allowed: “Change implemented” before “CAB approval”, for emergency changes". */
export const allowedLine = (first: string, then: string, whom: string | null): string => `${ALLOWED_LINE} “${first}” before “${then}”${whom ? `, for ${whom}` : ""}`;
interface Allowed { first: string; then: string; whom: string | null; }
function allowedIn(line: string): Allowed | null { const found = /^Allowed: “(.+?)” before “(.+?)”(?:, for (.+))?$/u.exec(line.trim()); return found ? { first: found[1], then: found[2], whom: found[3] ?? null } : null; }

/** Whether a model just opened says so. */
export const saysAllowed = (own: OwnModel): boolean => !own.settled && !!own.bpmn?.notes.some(({ text }) => text.split("\n").some(isAllowedLine));
/** A model just opened, with what its remarks allow taken as fine. For cases the log does not tell apart nothing is. */
export function withAllowed(own: OwnModel, names: readonly string[], columns: readonly NamedColumn[]): OwnModel {
  const all = (own.bpmn?.notes ?? []).flatMap(({ text }) => text.split("\n")).flatMap((line) => allowedIn(line) ?? []), has = new Set(names);
  const fine = new Set(own.fine), some: FineFor[] = [...own.fineFor ?? []];
  let more = false;
  for (const { first, then, whom } of all) {
    const steps = [first, then].filter((step) => has.has(step));
    if (steps.length < 2) continue;
    if (whom === null) { for (const step of steps) fine.add(fineKey({ kind: "order", step })); more = true; continue; }
    const of = saidValues(whom, columns, stepWords(names))[0];
    if (!of) continue;
    for (const step of steps) if (!some.some((one) => one.kind === "order" && one.step === step && one.of.column === of.id)) some.push({ kind: "order", step, of: { column: of.id, label: of.label, values: of.values } });
    more = true;
  }
  return { ...own, settled: true, ...(more && fine.size ? { fine } : {}), ...(more && some.length ? { fineFor: some } : {}) };
}
