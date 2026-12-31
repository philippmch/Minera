// Round LM-C340: steps somebody checked themselves, where the file names who did a step and who let it pass on one row.
//
//   APPLICATION_REF, STAGE,               MAKER_ID, MAKER_DT,             CHECKER_ID, CHECKER_DT
//   ACO2500031,      Sanctions screening, tnovak,   07-MAY-2025 09:12:40, tnovak,     07-MAY-2025 10:02:11
//
// Banks keep such registers so that nobody passes their own work. That the same person did two steps of a case is told since round LM-C156
// (rule-suggestions.ts); that both stand on one row was not, though it is the first thing an auditor looks for there.
import type { ComparisonText } from "./compare";
import { smallShare } from "./broken-rules";
import { inChunks, type Slices } from "./slices";
import { outsideNamed, systemNamed } from "./system-work";
import type { Trace } from "./types";

const count = (value: number) => value.toLocaleString("en-US");
/** Who lets a step pass: "CHECKER_ID", "AUTHORISER", "Approved by", "Geprüft von", "Second signature". Not the approver's role or team. */
const LETS_PASS = /^(?:checker|authori[sz]er|approver|verifier|reviewer|(?:counter|second)[ _-]?sign(?:er|atory|ature|ed(?: by)?)|(?:checked|approved|authori[sz]ed|verified|reviewed|released|geprüft|freigegeben|genehmigt)[ _-]?(?:by|von|durch))(?:[ _-]?(?:id|name|user|login))?$/iu;
/** Steps it must be of to be told, and the part of all from which on it is how they work. */
const FEWEST = 3, MOST = 0.1;

export interface OwnChecks { /** The column of who lets a step pass. */ column: string; steps: number; /** Steps with both named. */ of: number; /** Cases with such a step, by their places. */ cases: number[]; /** The one it was, where it was one alone. */ who?: string; /** The step, where it was at one alone. */ step?: number; }

const person = (name: string | null | undefined) => (name ?? "").trim().toLowerCase();

export function* ownCheckSlices(traces: readonly Trace[]): Slices<OwnChecks | null> {
  const columns = new Set<string>();
  // One case of three hundred or so tells the columns there are.
  for (let at = 0, every = Math.max(1, Math.floor(traces.length / 300)); at < traces.length; at += every) for (const { attributes } of traces[at].events) for (const key of Object.keys(attributes ?? {})) if (LETS_PASS.test(key.trim())) columns.add(key);
  for (const column of columns) {
    let steps = 0, both = 0;
    const cases: number[] = [], people = new Map<string, string>(), at = new Set<number>();
    yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) for (const { activity, resource, lifecycle, attributes } of traces[index].events) {
      if (lifecycle === "start") continue;
      const own = person(resource), checker = person(attributes?.[column]);
      if (!own || !checker || systemNamed(own) || outsideNamed(own)) continue;
      both++;
      if (own !== checker) continue;
      steps++; people.set(own, resource!.trim()); at.add(activity);
      if (cases[cases.length - 1] !== index) cases.push(index);
    } });
    if (steps >= FEWEST && steps <= MOST * both) return { column, steps, of: both, cases, ...(people.size === 1 ? { who: [...people.values()][0] } : {}), ...(at.size === 1 ? { step: [...at][0] } : {}) };
  }
  return null;
}

/** "In 23 of 3,200 steps (0.7%) who did it is also its “CHECKER_ID”, each time “tnovak”." */
export const ownCheckSentence = ({ column, steps, of, who, step }: OwnChecks, activities: readonly string[]): ComparisonText[] =>
  [{ b: `${count(steps)} of ${count(of)} steps (${smallShare(steps, of)})` }, ` were checked by the same person who did them (“${column}”)`, ...(who === undefined ? [] : [", each time ", { b: `“${who}”` }]), ...(step === undefined ? [] : [` at “${activities[step]}”`]), "."];
export const ownCheckCases = ({ column }: OwnChecks): string => `cases with a step whose “${column}” did it themselves`;
