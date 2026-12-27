import { useEffect, useState } from "react";
import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { doubledRows, repeatsEventSlices, worthSaying } from "../csv-doubled-rows";
import { areStepLines, stepLines, type StepLines, type StepRoles } from "../csv-step-lines";
import { helpedByCases } from "../finding-help";
import { SLICED_EVENTS } from "../slices";
import { useSliced } from "./useSliced";

/**
 * Round LM-C79: an export that holds rows twice counts their steps twice; one click reads each row once. Round LM-C132: or
 * it has a row for each amount or item of a step, which one click reads as one event (`lines`: the log's columns, or null).
 */
export function DoubledRowsNotice({ data, file, lines, onApply, onTogether }: { data: MineraExport; file: File; lines: { delimiter: string; roles: StepRoles } | null; onApply: () => void; onTogether: () => void }) {
  const traces = loadedTraces(useTraces(data, true)), repeats = useSliced(() => helpedByCases("repeats", traces, () => repeatsEventSlices(traces)), [traces], data.event_count < SLICED_EVENTS);
  const [found, setFound] = useState<{ again: number; rows: number } | null>(null), [several, setSeveral] = useState<StepLines | null>(null);
  const columns = lines && JSON.stringify(lines);
  useEffect(() => {
    if (!repeats) return;
    let live = true;
    void doubledRows(file).then(async (counted) => {
      if (live) setFound(counted);
      if (!live || worthSaying(counted) || !columns) return;
      const { delimiter, roles } = JSON.parse(columns) as NonNullable<typeof lines>, rows = await stepLines(file, delimiter, roles);
      if (live) setSeveral(rows);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [repeats, file, columns]);
  if (several && areStepLines(several)) return (
    <div className="lifecycle-steps-notice" role="status">
      <p>
        <strong>{several.again.toLocaleString("en-US")} of {several.rows.toLocaleString("en-US")} rows tell of a step that another row tells of already</strong>, in the same case
        and {several.days ? "on the same day" : "at the same moment"}, as the amounts of a booking, the items of an order or the violations of an inspection do. Each counts as a step, so steps seem to loop to themselves.
      </p>
      <button type="button" className="lifecycle-steps-action" onClick={onTogether}>Read them as one step</button>
    </div>
  );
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
