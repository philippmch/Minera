import { useEffect, useState } from "react";
import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { doubledRows, repeatsEventSlices, worthSaying } from "../csv-doubled-rows";
import { SLICED_EVENTS } from "../slices";
import { useSliced } from "./useSliced";

/** Round LM-C79: an export that holds rows twice counts their steps twice; one click reads each row once. */
export function DoubledRowsNotice({ data, file, onApply }: { data: MineraExport; file: File; onApply: () => void }) {
  const traces = loadedTraces(useTraces(data, true)), repeats = useSliced(() => repeatsEventSlices(traces), [traces], data.event_count < SLICED_EVENTS);
  const [found, setFound] = useState<{ again: number; rows: number } | null>(null);
  useEffect(() => {
    if (!repeats) return;
    let live = true;
    void doubledRows(file).then((counted) => { if (live) setFound(counted); }, () => undefined);
    return () => { live = false; };
  }, [repeats, file]);
  if (!found || !worthSaying(found)) return null;
  return (
    <div className="lifecycle-steps-notice" role="status">
      <p>
        <strong>{found.again.toLocaleString("en-US")} of {found.rows.toLocaleString("en-US")} rows are in the file twice.</strong> They say the same as an earlier row, word for word,
        so their steps are counted twice and seem to loop to themselves.
      </p>
      <button type="button" className="lifecycle-steps-action" onClick={onApply}>Read each row once</button>
    </div>
  );
}
