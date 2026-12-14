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

const NAMES: Record<string, string> = { alpha: "Alpha Miner", heuristic: "Heuristic Miner", inductive: "Inductive Miner", powl: "POWL", imported: "Imported model" };
export function modelName(id: string): string { return NAMES[id] ?? id; }

/** Rows in a stable, familiar order: Inductive, Heuristic, POWL, Alpha, then the rest. */
export function comparisonOrder(ids: readonly string[]): string[] {
  const rank = ["inductive", "heuristic", "powl", "alpha", "imported"];
  return [...ids].sort((a, b) => (rank.indexOf(a) + 1 || 99) - (rank.indexOf(b) + 1 || 99) || a.localeCompare(b));
}
