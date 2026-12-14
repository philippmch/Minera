import { useEffect, useRef, useState } from "react";
import { miningSourceFormFromDescriptor, type ActiveMiningSourceDescriptor } from "../active-mining-source";
import { defaultOriginalDeclareForm, originalDeclareSummary, runOriginalDeclareWorkbench, type OriginalDeclareForm, type OriginalDeclareRun } from "../original-declare-workbench";
import { declareCheckSummary, type DeclareCheckCase, type DeclareCheckSummary } from "../declare-rules";
import { learnedLogSetup } from "../log-setup";
import { percent } from "./Conformance";
import { RawJsonDetails } from "./RawJsonDetails";

type LogChoice = "open-log" | "log-file";

/**
 * Checks a log against a Declare model file (as Process models' Declare
 * discovery downloads it) and says in words how many cases keep every rule
 * and which rules break most often.
 */
export function DeclareCheck({ initialModel = null, file: original = null, source = null }: { initialModel?: File | null; file?: File | null; source?: ActiveMiningSourceDescriptor | null }) {
  const [model, setModel] = useState<File | null>(initialModel), [choice, setChoice] = useState<LogChoice>(original ? "open-log" : "log-file"), [logFile, setLogFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ summary: DeclareCheckSummary; run: OriginalDeclareRun; log: string } | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => { if (!original && choice === "open-log") setChoice("log-file"); }, [original, choice]);
  const reset = () => { controller.current?.abort(); controller.current = null; setPending(false); setError(null); setOutcome(null); };
  const check = async () => {
    const log = choice === "open-log" ? original : logFile;
    if (!model || !log) return;
    reset(); const abort = new AbortController(); controller.current = abort; setPending(true);
    try {
      let form: OriginalDeclareForm = { ...defaultOriginalDeclareForm("conformance"), includeDiagnostics: true };
      if (choice === "open-log" && source) {
        const mapped = miningSourceFormFromDescriptor(source);
        form = { ...form, inputFormat: mapped.format, inputShape: mapped.shape, selectors: mapped.selectors, suppliedSelectors: mapped.supplied, importFields: mapped.importFields };
      }
      const setup = await learnedLogSetup(log, form.importFields);
      form = { ...form, importFields: setup.importFields, conformanceJson: setup.keys.activity_key ? JSON.stringify({ activity_key: setup.keys.activity_key }) : "{}" };
      const run = await runOriginalDeclareWorkbench(model, log, form, abort.signal, true);
      if (controller.current !== abort) return;
      const result = run.value.result as { type?: string; value?: unknown } | null;
      if (run.value.error || !result || !Array.isArray(result.value)) { setError(originalDeclareSummary(run.value)); return; }
      setOutcome({ summary: declareCheckSummary(result.value as DeclareCheckCase[]), run, log: log.name });
    } catch (cause) {
      if (controller.current === abort && !abort.signal.aborted) {
        const message = cause instanceof Error ? cause.message : String(cause);
        setError(/JSON|rules/i.test(message) ? `${message} The model must be a Declare rules file as Process models › Declare downloads it ("Download rules").` : message);
      }
    } finally { if (controller.current === abort) { controller.current = null; setPending(false); } }
  };
  const summary = outcome?.summary;
  return <section className="panel declare-check" aria-label="Check a log against Declare rules">
    <div className="panel-head"><h2>Check a log against Declare rules</h2><span className="panel-meta">Declarative conformance</span></div>
    <p>Discover rules in Process models › Declare and download them, or use a rules file from a colleague. Minera checks every case of a log against them and names the rules that break most often.</p>
    <fieldset className="query-fields" disabled={pending}>
      <div className="query-options">
        <label className="filters-field"><span>Declare rules</span><input type="file" accept=".json" aria-label="Declare rules file" onChange={(event) => { reset(); setModel(event.target.files?.[0] ?? null); }} /><small>{model ? model.name : "A rules file (JSON) from Minera's Declare discovery"}</small></label>
        <label className="filters-field"><span>Log to check</span><select aria-label="Log to check" value={choice} onChange={(event) => { reset(); setChoice(event.target.value as LogChoice); }}>
          {original && <option value="open-log">The open log ({original.name})</option>}
          <option value="log-file">Another log file</option>
        </select></label>
        {choice === "log-file" && <label className="filters-field"><span>Log file</span><input type="file" accept=".csv,.tsv,.xes,.gz" aria-label="Log file to check" onChange={(event) => { reset(); setLogFile(event.target.files?.[0] ?? null); }} /><small>{logFile?.name ?? "CSV or XES"}</small></label>}
      </div>
      <button className="btn-open" disabled={!model || (choice === "open-log" ? !original : !logFile)} onClick={() => void check()}>Check the log</button>
    </fieldset>
    {pending && <p role="status">Checking every case… <button className="btn-ghost" onClick={reset}>Cancel</button></p>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    {summary && outcome && <div className="declare-check-outcome" role="status">
      <p><strong>{summary.fitting.toLocaleString("en-US")} of {summary.cases.toLocaleString("en-US")} cases ({percent(summary.cases ? summary.fitting / summary.cases : 1)}) keep all {summary.rules.toLocaleString("en-US")} rules</strong> in {outcome.log}.{summary.fitting < summary.cases ? ` On average a case keeps ${percent(summary.meanFitness)} of the rules.` : ""}</p>
      {summary.broken.length > 0 && <>
        <h3>Rules that break most often</h3>
        <table className="declare-broken-rules"><thead><tr><th>Rule</th><th>Cases breaking it</th></tr></thead><tbody>
          {summary.broken.slice(0, 25).map((rule) => <tr key={`${rule.template}|${rule.first}|${rule.second}`}><td>{rule.sentence} <small className="muted">({rule.template})</small></td><td>{rule.cases.toLocaleString("en-US")} · {percent(rule.cases / summary.cases)}</td></tr>)}
        </tbody></table>
        {summary.broken.length > 25 && <p className="muted">{summary.broken.length - 25} more rules break in fewer cases; the full result below lists them.</p>}
      </>}
      <RawJsonDetails summary="Full Declare result" text={outcome.run.raw} />
    </div>}
  </section>;
}
