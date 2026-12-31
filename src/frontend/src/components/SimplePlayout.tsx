// Round RD: a log made out of a model, without knowing the thirteen calls of the playout workbench below it.
import { useEffect, useRef, useState } from "react";
import { downloadQueryBlob } from "../log-query";
import { modelNet } from "../model-to-net";
import { DRAWING_FILES } from "../drawing-file";
import { defaultPlayoutForm, playoutGeneratedXesFile, playoutLogOverview, playoutSummary, runPlayoutWorkbench, type PlayoutForm, type PlayoutRun } from "../playout-workbench";
import { numberFormat } from "../types";

export type PlayoutWay = "random" | "every";
/** Longest way through the model that "every way once" looks for, in steps. */
export const LONGEST_WAY = 40;

/** The request behind the two ways. A case that never reaches the model's end is left out of the random ones. */
export function simplePlayoutForm(way: PlayoutWay, cases: string, start: number): PlayoutForm {
  const count = Number(cases);
  if (!cases.trim() || !Number.isInteger(count) || count < 1 || count > 100_000) throw new Error(`${way === "random" ? "Cases" : "At most this many ways"} must be a whole number from 1 to 100,000.`);
  const options = way === "random" ? { traces: count, start, add_only_if_fm_is_reached: true } : { max_traces: count, max_length: LONGEST_WAY, start };
  return { ...defaultPlayoutForm(way === "random" ? "petri_basic_log" : "petri_extensive_log"), optionsJson: JSON.stringify(options), exportGeneratedXes: true };
}

/** Steps of a way that are written out; a loop can go round a hundred times. */
const STEPS_SHOWN = 30;

const casesText = (count: number) => `${numberFormat.format(count)} ${count === 1 ? "case" : "cases"}`;

export function SimplePlayout({ onOpenLog }: { onOpenLog?: (file: File) => void }) {
  const [model, setModel] = useState<File | null>(null), [way, setWay] = useState<PlayoutWay>("random"), [cases, setCases] = useState("100");
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null), [made, setMade] = useState<{ run: PlayoutRun; way: PlayoutWay; asked: number; file: File } | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const reset = () => { controller.current?.abort(); controller.current = null; setPending(false); setMade(null); setError(null); };
  const make = async () => {
    if (!model) return;
    reset();
    const abort = new AbortController();
    controller.current = abort;
    setPending(true);
    try {
      const form = simplePlayoutForm(way, cases, Math.floor(Date.now() / 86_400_000) * 86_400);
      const run = await runPlayoutWorkbench(await modelNet(model, abort.signal, "play out"), null, form, abort.signal);
      if (run.value.error) throw new Error(playoutSummary(run.value));
      const file = await playoutGeneratedXesFile(run);
      if (controller.current === abort) setMade({ run, way, asked: Number(cases), file: new File([file], `${model.name.replace(/\.[^.]+$/, "") || "model"}-playout.xes`, { type: "application/xml" }) });
    } catch (cause) {
      if (controller.current === abort && !abort.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (controller.current === abort) { controller.current = null; setPending(false); }
    }
  };
  const overview = made ? playoutLogOverview(made.run.value) : null;
  return <section className="panel simple-tool" aria-label="Make a log from a model">
    <div className="panel-head"><h2>Make a log from a model</h2><span className="panel-meta">No event log needed</span></div>
    <p>Open a BPMN diagram, a PNML net, a PTML tree or a DFG file. Minera walks through it case by case and writes an event log of what the model allows. The times in it are made up; for real ones use Monte Carlo simulation.</p>
    <fieldset className="query-fields" disabled={pending}>
      <div className="query-options">
        <label className="filters-field"><span>Model</span><input type="file" accept={`.pnml,.bpmn,.ptml,.dfg,.xml,${DRAWING_FILES}`} aria-label="Model to play out" onChange={(event) => { reset(); setModel(event.target.files?.[0] ?? null); }} /><small>{model?.name ?? "BPMN, PNML, PTML, DFG or a drawing (draw.io, Visio, PowerPoint, Mermaid)"}</small></label>
        <label className="filters-field"><span>Which cases</span><select aria-label="Which cases to make" value={way} onChange={(event) => { reset(); setWay(event.target.value as PlayoutWay); }}>
          <option value="random">Cases at random</option>
          <option value="every">Every way once</option>
        </select><small>{way === "random" ? "Each choice is equally likely" : "Short ones first"}</small></label>
        <label className="filters-field"><span>{way === "random" ? "Cases" : "At most this many ways"}</span><input inputMode="numeric" value={cases} onChange={(event) => { reset(); setCases(event.target.value); }} /></label>
      </div>
      <button className="btn-open" disabled={!model} onClick={() => void make()}>Make the log</button>
    </fieldset>
    {pending && <p role="status">Playing out the model… <button className="btn-ghost" onClick={reset}>Cancel</button></p>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    {made && overview && <div className="simple-tool-outcome" role="status">
      {overview.cases === 0 ? <p><strong>No case came to the end of the model.</strong> {made.way === "every" ? `No way through it is ${LONGEST_WAY} steps long or shorter.` : "The soundness check says whether it has an end that can be reached."}</p> : <>
        <p><strong>{casesText(overview.cases)} · {numberFormat.format(overview.events)} events · {numberFormat.format(overview.variantCount)} different {overview.variantCount === 1 ? "way" : "ways"}</strong></p>
        {made.way === "random" && overview.cases < made.asked && <p>{casesText(made.asked - overview.cases)} did not come to the end of the model and {made.asked - overview.cases === 1 ? "is" : "are"} left out.</p>}
        {made.way === "every" && <p>{overview.cases >= made.asked ? "The model may allow more: raise the number to see them." : `Minera looked for ways of up to ${LONGEST_WAY} steps. A model with loops may allow longer ones.`}</p>}
        <div className="query-actions">
          {onOpenLog && <button className="btn-open" onClick={() => onOpenLog(made.file)}>Open this log</button>}
          <button className="btn-ghost" onClick={() => downloadQueryBlob(made.file, made.file.name)}>Download as XES</button>
        </div>
        <h3>{made.way === "random" ? "Most frequent ways" : "The first ways"}</h3>
        <ol className="variant-list">{overview.variants.map((variant, index) => <li className="variant" key={index}>
          {made.way === "random" && <div className="variant-top"><span className="variant-count">{casesText(variant.count)}</span></div>}
          <div className="align-moves">{variant.activities.slice(0, STEPS_SHOWN).map((name, step) => <span className="align-move sync" key={step}>{name}</span>)}{variant.activities.length > STEPS_SHOWN && <span>and {numberFormat.format(variant.activities.length - STEPS_SHOWN)} more steps</span>}</div>
        </li>)}</ol>
      </>}
    </div>}
  </section>;
}
