import { useEffect, useRef, useState } from "react";
import type { EvaluationOptions, ModelEvaluation } from "../types";
import { bestBalanced, comparisonOrder, modelName, qualityRow, type ModelQualityRow } from "../model-comparison";

import { percent } from "./Conformance";

const pct = (value: number | null) => value === null ? "—" : percent(value);

/** Compares fitness, precision, generalization and simplicity of every mined model. */
export function ModelComparison({ models, onRequestEvaluation, onCheck, initialRows = null }: {
  models: string[];
  onRequestEvaluation?: (miner: string, options?: EvaluationOptions) => Promise<ModelEvaluation>;
  onCheck: (id: string) => void;
  /** Scores the opened log already holds (precomputedQualityRows): shown at once, no request. */
  initialRows?: ModelQualityRow[] | null;
}) {
  const [rows, setRows] = useState<ModelQualityRow[] | null>(initialRows);
  const [busy, setBusy] = useState(false);
  const run = useRef(0);
  const key = models.join("|");
  const ready = initialRows !== null;
  useEffect(() => { run.current++; setRows(initialRows); setBusy(false); }, [key]);
  if (models.length < 2 || (!onRequestEvaluation && !ready)) return null;
  const compare = async () => {
    if (!onRequestEvaluation) return;
    const id = ++run.current; setBusy(true); setRows([]);
    const done: ModelQualityRow[] = [];
    for (const model of comparisonOrder(models)) {
      let row: ModelQualityRow;
      try { row = qualityRow(model, await onRequestEvaluation(model, { evaluation_family: "composite" })); }
      catch (cause) { row = { id: model, fitness: null, precision: null, generalization: null, simplicity: null, fscore: null, error: cause instanceof Error ? cause.message : String(cause) }; }
      if (run.current !== id) return;
      done.push(row); setRows([...done]);
    }
    setBusy(false);
  };
  const best = rows && !busy ? bestBalanced(rows) : null;
  return <section className="model-comparison" aria-label="Compare the models">
    <div className="model-comparison-head"><h3>{ready ? "How well each model fits the log" : "Not sure which model to check?"}</h3>
      {!ready && <button type="button" className={rows ? "btn-ghost" : "btn-open"} disabled={busy} onClick={() => void compare()}>{busy ? "Comparing…" : rows ? "Compare again" : "Compare the models"}</button>}</div>
    {!rows && <p className="query-intro">Scores each model on how much of the log it replays (fitness), how little extra behaviour it allows (precision), how well it generalizes and how simple it is.</p>}
    {rows && rows.length > 0 && <div className="query-table-wrap"><table className="activity-table model-comparison-table">
      <thead><tr><th>Model</th><th title="Share of the log the model can replay (token replay)">Fitness</th><th title="How little behaviour the model allows beyond the log">Precision</th><th>Generalization</th><th>Simplicity</th><th title="Balance of fitness and precision">Balance</th><th /></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id} className={row.id === best ? "best" : undefined}>
        <td>{modelName(row.id)}{row.id === best && <span className="model-comparison-best"> best balance</span>}</td>
        {row.error && row.fitness === null ? <td colSpan={5}>{row.error}</td> : <><td>{pct(row.fitness)}</td><td>{pct(row.precision)}</td><td>{pct(row.generalization)}</td><td>{pct(row.simplicity)}</td><td>{pct(row.fscore)}</td></>}
        <td><button type="button" className="btn-ghost" onClick={() => onCheck(row.id)}>Check this model</button></td></tr>)}</tbody>
    </table></div>}
    {best && <p className="query-intro">"Balance" weighs fitness and precision equally. A model with high fitness but low precision accepts almost any order; one with high precision but low fitness rejects much of the log. These scores replay tokens, which is quick and forgiving; the alignments behind "Check this model" price every deviation and can score a model lower.</p>}
  </section>;
}
