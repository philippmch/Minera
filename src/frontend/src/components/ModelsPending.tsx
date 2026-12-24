import { useEffect } from "react";
import { loadModels, useModelsLoad } from "../pending-models";
import type { MineraExport } from "../types";

/** Stands in for a big log's models while they are being worked out, or where they could not be. */
export default function ModelsPending({ data }: { data: MineraExport }) {
  const load = useModelsLoad(data), asked = load.status === "pending";
  // Round NH: they may still be waiting for the findings of the Event log: not where they are looked at.
  useEffect(() => { if (asked) void loadModels(data).catch(() => {}); }, [data, asked]);
  if (load.status === "ready") return null;
  return (
    <section className="panel" aria-label="Models of this log">
      <div className="panel-head"><h2>{load.status === "error" ? "No models yet" : "Working out the models…"}</h2></div>
      {load.status === "error" ? (
        <>
          <p role="alert">The models of this log could not be worked out: {load.error.replace(/\.$/, "")}. The other views are not affected.</p>
          <button type="button" className="btn-ghost" onClick={() => void loadModels(data).catch(() => {})}>Try again</button>
        </>
      ) : <p role="status">This log is large, so it opened before its models were ready. They appear here by themselves; the other views can be used meanwhile.</p>}
    </section>
  );
}
