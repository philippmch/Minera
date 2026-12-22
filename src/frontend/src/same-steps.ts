// Round LM-C73: which steps of several logs are one under two names. With more than two logs side by side the names
// could only be matched by going to each pair of logs first; now each log's own steps are asked about in one place.
import { stepSpelling } from "./step-names";

export interface StepQuestion {
  /** A step only `log` has. */
  step: string;
  log: string;
  /** Steps that log lacks, the likeliest first. */
  others: readonly string[];
}

const words = (name: string) => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1).map((word) => stepSpelling(word));

/** How alike two names are: words they share, one beginning like the other counting half ("Pack", "Packing"). */
function likeness(a: string, b: string): number {
  const one = words(a), two = words(b);
  if (!one.length || !two.length) return 0;
  const found = one.reduce((sum, word) => sum + (two.includes(word) ? 1 : two.some((other) => word.length > 3 && other.length > 3 && other.slice(0, 4) === word.slice(0, 4)) ? 0.5 : 0), 0);
  return found / Math.max(one.length, two.length);
}

/** Names with those most like `step` first, the others in their order. */
export function likeliestFirst(step: string, names: readonly string[]): string[] {
  return names.map((name, at) => ({ name, at, like: likeness(step, name) })).sort((a, b) => b.like - a.like || a.at - b.at).map(({ name }) => name);
}

/**
 * The steps to ask about, for logs in their order: each step only one log has, against those it lacks. A step of the
 * first log is asked about only where no later log's question offers it already.
 */
export function sameStepQuestions(logs: readonly { name: string; only: readonly string[]; lacks: readonly string[] }[]): StepQuestion[] {
  const later = new Set(logs.slice(1).filter((log) => log.lacks.length).flatMap((log) => log.only));
  return logs.flatMap((log, place) => log.only.map((step) => ({ step, log: log.name, others: likeliestFirst(step, place ? log.lacks : log.lacks.filter((other) => !later.has(other))) }))).filter(({ others }) => others.length > 0);
}
