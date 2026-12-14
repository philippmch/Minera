import type { DeclareModel, MineraExport } from "./types";
import { DECLARE_TEMPLATES } from "./types";

const quote = (name: string) => `“${name}”`;

/** One Declare rule in plain words, with pm4py's reading of each template (first = A, second = B). */
export function declareRuleSentence(template: string, first: string, second = ""): string {
  const a = quote(first), b = quote(second);
  switch (template) {
    case "existence": return `${a} occurs in every case`;
    case "exactly_one": return `${a} occurs exactly once`;
    case "init": return `Every case starts with ${a}`;
    case "absence": return `${a} never occurs`;
    case "responded_existence": return `If ${a} occurs, ${b} occurs too`;
    case "coexistence": return `${a} and ${b} occur together or not at all`;
    case "response": return `Every ${a} is followed later by ${b}`;
    case "precedence": return `${b} only occurs after ${a}`;
    case "succession": return `Every ${a} is followed by ${b}, and ${b} only after ${a}`;
    case "altresponse": return `After each ${a}, ${b} follows before the next ${a}`;
    case "altprecedence": return `Each ${b} has its own ${a} before it`;
    case "altsuccession": return `${a} and ${b} alternate`;
    case "chainresponse": return `${a} is directly followed by ${b}`;
    case "chainprecedence": return `${b} is directly preceded by ${a}`;
    case "chainsuccession": return `${a} and ${b} always occur directly one after the other`;
    case "noncoexistence": return `${a} and ${b} never occur in the same case`;
    case "nonsuccession": return `${b} never follows ${a}`;
    case "nonchainsuccession": return `${b} never directly follows ${a}`;
    default: return second ? `${template}(${a}, ${b})` : `${template}(${a})`;
  }
}

/**
 * A discovered Declare model in the exact JSON the Declare check takes:
 * {"rules": {template: [{first, second, binary, support, confidence}]}}, with
 * activity names instead of indexes, so the file can be checked against
 * another log.
 */
export function declareModelJson(model: DeclareModel, data: Pick<MineraExport, "activities">): string {
  const name = (id: number) => data.activities[id]?.name ?? String(id);
  const rules: Record<string, unknown[]> = {};
  for (const template of DECLARE_TEMPLATES) {
    const list = model[template];
    if (!Array.isArray(list)) continue;
    rules[template] = list.map((rule) => "source" in rule
      ? { first: name(rule.source), second: name(rule.target), binary: true, support: rule.support, confidence: rule.confidence }
      : { first: name(rule.activity), second: "", binary: false, support: rule.support, confidence: rule.confidence });
  }
  return JSON.stringify({ rules }, null, 2);
}

export interface DeclareCheckCase { deviations: { template_name: string; first: string; second: string; binary: boolean }[]; no_constr_total: number; is_fit: boolean; dev_fitness: number }
export interface DeclareBrokenRule { template: string; first: string; second: string; sentence: string; cases: number }
export interface DeclareCheckSummary { cases: number; fitting: number; rules: number; broken: DeclareBrokenRule[]; meanFitness: number }

/** How many cases keep every rule, and which rules break most often. */
export function declareCheckSummary(vector: readonly DeclareCheckCase[]): DeclareCheckSummary {
  const broken = new Map<string, DeclareBrokenRule>();
  for (const trace of vector) {
    const seen = new Set<string>();
    for (const deviation of trace.deviations) {
      const second = deviation.binary ? deviation.second : "";
      const key = JSON.stringify([deviation.template_name, deviation.first, second]);
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = broken.get(key) ?? { template: deviation.template_name, first: deviation.first, second, sentence: declareRuleSentence(deviation.template_name, deviation.first, second), cases: 0 };
      entry.cases += 1;
      broken.set(key, entry);
    }
  }
  const rules = vector.reduce((most, trace) => Math.max(most, trace.no_constr_total), 0);
  return {
    cases: vector.length,
    fitting: vector.filter((trace) => trace.is_fit).length,
    rules,
    broken: [...broken.values()].sort((x, y) => y.cases - x.cases || x.sentence.localeCompare(y.sentence)),
    meanFitness: vector.length ? vector.reduce((sum, trace) => sum + trace.dev_fitness, 0) / vector.length : 1,
  };
}
