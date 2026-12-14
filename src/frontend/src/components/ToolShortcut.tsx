import { useState, type ReactNode } from "react";

type LogChoice = "open-log" | "log-file";

/**
 * The everyday way into a tool whose page below is the reference API: pick
 * the log (the open one or another file) and, where it helps, a model, and
 * Minera opens the view that answers the question with them.
 */
export function ToolShortcut({ title, children, file, model = "none", action, onOpen }: {
  title: string;
  children: ReactNode;
  /** The open log's file, if one is open. */
  file: File | null;
  /** Whether the shortcut takes a model file: not at all, or optionally. */
  model?: "none" | "optional";
  /** The button's words, "Open in Behavior". */
  action: string;
  onOpen: (log: File | null, model: File | null) => void;
}) {
  const [choice, setChoice] = useState<LogChoice>(file ? "open-log" : "log-file"), [logFile, setLogFile] = useState<File | null>(null), [modelFile, setModelFile] = useState<File | null>(null);
  const useOpen = choice === "open-log" && !!file;
  const ready = useOpen || !!logFile;
  return <section className="panel tool-shortcut" aria-label={title}>
    <div className="panel-head"><h2>{title}</h2><span className="panel-meta">With your log</span></div>
    <p>{children}</p>
    <div className="query-options">
      {file && <label className="filters-field"><span>Log</span><select aria-label="Log for this tool" value={choice} onChange={(event) => setChoice(event.target.value as LogChoice)}>
        <option value="open-log">The open log ({file.name})</option>
        <option value="log-file">Another log file</option>
      </select></label>}
      {!useOpen && <label className="filters-field"><span>Log file</span><input type="file" accept=".csv,.tsv,.xes,.gz" aria-label="Log file for this tool" onChange={(event) => setLogFile(event.target.files?.[0] ?? null)} /><small>{logFile?.name ?? "CSV or XES"}</small></label>}
      {model === "optional" && <label className="filters-field"><span>Model (optional)</span><input type="file" accept=".pnml,.bpmn,.ptml,.xml" aria-label="Model file for this tool" onChange={(event) => setModelFile(event.target.files?.[0] ?? null)} /><small>{modelFile?.name ?? "PNML, BPMN or PTML; without one, Minera discovers a model from the log"}</small></label>}
    </div>
    <button className="btn-open" disabled={!ready} onClick={() => onOpen(useOpen ? null : logFile, modelFile)}>{action}</button>
  </section>;
}
