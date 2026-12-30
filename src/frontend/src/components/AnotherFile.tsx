import { useState } from "react";

/** Round QO: the open log and a file beside it as one log. "Merge two logs" asked for a third file that pairs their case IDs; the start page finds the number they share by itself, but only where both were dropped together. */
export function AnotherFile({ dataset, busy, onAdd }: { dataset: string; busy: boolean; /** None where the open log has no file of its own to add to. */ onAdd?: (files: File[]) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  return <section className="panel">
    <div className="panel-head"><h2>This log and another file as one</h2><span className="panel-meta">{dataset}</span></div>
    <div className="another-file">
      <p>Choose what belongs to it: invoices that name their order, the next month of the same export, or a list of customers. Minera looks for the number the files share and says what it did with them. A file whose rows are steps adds them to the cases; one that only describes something adds its columns.</p>
      {onAdd ? <div className="query-actions">
        <label className="btn-ghost stream-file"><input type="file" multiple aria-label="Files to add to the open log" disabled={busy} onChange={(event) => { setFiles([...event.target.files ?? []]); event.target.value = ""; }} />Choose files</label>
        <button type="button" className="btn-open" disabled={busy || !files.length} onClick={() => onAdd(files)}>Open {files.length ? `${dataset} and ${files.length === 1 ? files[0].name : `${files.length} files`}` : "them as one log"}</button>
      </div> : <p className="model-empty">Open the log from its file first: there is none here to add to.</p>}
      <p>The open log stays among the logs opened before.</p>
    </div>
  </section>;
}
