// Round RP: steps a procedure asks of every case, and only some cases have.
//
// "The lab prepares the sample, measures the metals and counts the germs": written down as if each sample went that way, and half of
// them never needed the last. Read word for word, no case does what the procedure says, and what is really wrong drowns in it. Whether
// a step is only needed for some, or left out, nobody but the reader can say; so they are asked while the steps are still being written.
import { isStep } from "./bpmn-file";
import type { OwnModel } from "./own-model";

/** "Not in every case: Germs counted, CT report" in a list: these are optional wherever they stand. */
export const SOME_CASES_LINE = "Not in every case:";
const SAYS_SOME = /^(?:not (?:(?:in|for) )?every case|only (?:in|for) some(?: cases)?|nicht in jedem fall|nur in manchen fällen|nur manchmal)\s*:\s*(\S.*)$/iu;
export const someCasesIn = (text: string): string | null => SAYS_SOME.exec(text.trim())?.[1] ?? null;
/** Such a line with one step more, or behind the text as a new one. */
export function withSomeCases(text: string, steps: readonly string[]): string {
  const lines = text.trimEnd().split("\n"), at = lines.findIndex((line) => someCasesIn(line) !== null), said = steps.join(steps.some((step) => step.includes(",")) ? "; " : ", ");
  if (at < 0) return `${lines.join("\n")}\n${SOME_CASES_LINE} ${said}`;
  lines[at] = `${lines[at].trimEnd()}${steps.some((step) => step.includes(",")) || lines[at].includes(";") ? ";" : ","} ${said}`;
  return lines.join("\n");
}

export interface PathSteps { steps: Int32Array; count: number; }
/** Each path's different steps, once for all that is typed. */
export const pathSteps = (paths: readonly { activities: readonly number[]; count: number }[]): PathSteps[] => paths.map(({ activities, count }) => ({ steps: Int32Array.from(new Set(activities)), count }));
export interface AskedOfAll { step: string; have: number; of: number; }
/** Below this share of the cases that go on past a step it is asked whether every case needs it. */
const FEW = 0.8;

/**
 * The steps no case gets past in the drawing and fewer than eight in ten of those that got further have, the rarest first. A case that
 * ended early, or still runs, did not come past them.
 */
export function notInEvery(own: Pick<OwnModel, "bpmn" | "process" | "match" | "any">, paths: readonly PathSteps[], names: readonly string[]): AskedOfAll[] {
  if (!own.bpmn || !paths.length) return [];
  const file = own.bpmn, nodes = file.nodes.filter(({ process, within }) => process === own.process && within === null), place = new Map(nodes.map(({ id }, at) => [id, at])), numbers = new Map(names.map((name, at) => [name, at]));
  const from: number[][] = nodes.map(() => []);
  for (const flow of file.flows) { const a = place.get(flow.from), b = place.get(flow.to); if (a !== undefined && b !== undefined) from[b].push(a); }
  nodes.forEach(({ on }, at) => { const held = on ? place.get(on) : undefined; if (held !== undefined) from[at].push(held); });
  const steps = nodes.map((node) => isStep(node, file) ? (own.match.get(node.name) ?? []).flatMap((name) => own.any?.has(name) ? [] : numbers.get(name) ?? []) : []);
  /** What is come to where these places are closed. Of steps side by side each has to be done before it goes on. */
  const come = (closed: (at: number) => boolean): Uint8Array => {
    const to = new Uint8Array(nodes.length);
    for (let more = true; more;) {
      more = false;
      for (let at = 0; at < nodes.length; at++) {
        if (to[at] || closed(at)) continue;
        const open = (other: number) => to[other] === 1;
        if (!from[at].length || (nodes[at].kind === "parallel" ? from[at].every(open) : from[at].some(open))) { to[at] = 1; more = true; }
      }
    }
    return to;
  };
  const all = come(() => false), found: AskedOfAll[] = [], asked = new Set<string>();
  for (const [at, own_] of steps.entries()) {
    const key = own_.join();
    if (!own_.length || !all[at] || asked.has(key)) continue;
    asked.add(key);
    const with_ = new Set(own_), open = come((other) => steps[other].some((step) => with_.has(step))), before = new Set<number>(own_), past = new Set<number>();
    steps.forEach((others, other) => { if (open[other]) for (const step of others) before.add(step); });
    steps.forEach((others, other) => { if (all[other] && !open[other]) for (const step of others) if (!before.has(step)) past.add(step); });
    if (!past.size) continue;
    let have = 0, lack = 0;
    for (const path of paths) { let has = false, on = false; for (const step of path.steps) { if (with_.has(step)) has = true; if (past.has(step)) on = true; } if (on) { if (has) have += path.count; else lack += path.count; } }
    if (have && have < FEW * (have + lack)) found.push({ step: names[own_[0]], have, of: have + lack });
  }
  return found.sort((a, b) => a.have / a.of - b.have / b.of);
}
