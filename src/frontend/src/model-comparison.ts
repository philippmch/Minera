// Side-by-side quality of the mined models, so choosing which model to
// check is a decision with numbers behind it (round KP).
import type { ModelEvaluation } from "./types";

export interface ModelQualityRow {
  id: string;
  fitness: number | null;
  precision: number | null;
  generalization: number | null;
  simplicity: number | null;
  /** Harmonic mean of fitness and precision. */
  fscore: number | null;
  error?: string;
}

const finite = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;

/** Reads the four scores and the F-score of one composite evaluation. */
export function qualityRow(id: string, evaluation: ModelEvaluation): ModelQualityRow {
  const composite = evaluation.composite;
  if (!composite) return { id, fitness: null, precision: null, generalization: null, simplicity: null, fscore: null, error: "No quality scores returned." };
  const fitness = finite(composite.fitness_score) ?? finite(composite.fitness);
  const row: ModelQualityRow = { id, fitness, precision: finite(composite.precision), generalization: finite(composite.generalization), simplicity: finite(composite.simplicity), fscore: finite(composite.fscore) };
  if (!composite.computed && composite.error) row.error = composite.error;
  return row;
}

/** The model with the best balance of fitness and precision, if any scored. */
export function bestBalanced(rows: readonly ModelQualityRow[]): string | null {
  let best: ModelQualityRow | null = null;
  for (const row of rows) if (row.fscore !== null && (!best || row.fscore > (best.fscore ?? -1))) best = row;
  return best?.id ?? null;
}

/** Round QL: what fitness and precision come to for one model, in a sentence: "Precision 16.7%" told most people nothing. */
export function qualityWords({ fitness, precision }: Pick<ModelQualityRow, "fitness" | "precision">): string | null {
  if (fitness === null) return null;
  const holds = fitness >= 0.95 ? "Nearly everything the cases do fits it" : fitness >= 0.8 ? "Most of what the cases do fits it" : fitness >= 0.6 ? "Part of what the cases do does not fit it" : "Much of what the cases do does not fit it";
  if (precision === null) return `${holds}.`;
  const but = fitness >= 0.8;
  return `${holds}, ${precision >= 0.8 ? "and it allows little else" : `${but ? "but" : "and"} it also allows ${precision >= 0.5 ? "some" : "much"} that no case did`}.`;
}

const NAMES: Record<string, string> = { alpha: "Alpha Miner", heuristic: "Heuristic Miner", inductive: "Inductive Miner", powl: "POWL", imported: "Imported model" };
export function modelName(id: string): string { return NAMES[id] ?? id; }

/** Rows in a stable, familiar order: Inductive, Heuristic, POWL, Alpha, then the rest. */
export function comparisonOrder(ids: readonly string[]): string[] {
  const rank = ["inductive", "heuristic", "powl", "alpha", "imported"];
  return [...ids].sort((a, b) => (rank.indexOf(a) + 1 || 99) - (rank.indexOf(b) + 1 || 99) || a.localeCompare(b));
}

/**
 * The rows the opened log already holds: every mined model's token replay
 * (fitness, precision, generalization, simplicity) is computed when the log
 * opens, and the composite evaluation returns the same four scores. Null
 * when a model lacks them (an older export, a failed check), so the
 * comparison is asked for instead.
 */
export function precomputedQualityRows(ids: readonly string[], conformance: Record<string, {token_replay?: {fitness: number; precision: number | null; generalization?: number; simplicity?: number} | null} | undefined> | undefined): ModelQualityRow[] | null {
  if (!conformance || ids.length === 0) return null;
  const rows: ModelQualityRow[] = [];
  for (const id of comparisonOrder(ids)) {
    const replay = conformance[id]?.token_replay;
    if (!replay) return null;
    const fitness = finite(replay.fitness), precision = finite(replay.precision);
    const generalization = finite(replay.generalization), simplicity = finite(replay.simplicity);
    if (fitness === null || generalization === null || simplicity === null) return null;
    const fscore = precision === null ? null : fitness + precision > 0 ? 2 * fitness * precision / (fitness + precision) : 0;
    rows.push({ id, fitness, precision, generalization, simplicity, fscore });
  }
  return rows;
}
