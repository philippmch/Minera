import { Fragment, useMemo, useState } from "react";
import { type MineraExport, formatDuration, numberFormat } from "../types";
import { cumulativeCoverage } from "../variant-insights";
import { TableExport } from "./TableExport";
import { variantTable } from "../stat-tables";
import { loadedTraces, useTraces } from "../mine-traces";
import { logStartSource } from "../attribute-breakdown";
import { MapCaseList } from "./MapCaseList";
import { mayHaveStartColumn, startVariantDurations } from "../start-durations";

interface VariantListProps {
  data: MineraExport;
  selected: number | null;
  onSelect: (index: number | null) => void;
  /** Filters the log to (keep) or without (remove) the cases of a variant; absent where the log cannot be re-mined. */
  onFilter?: (activities: string[], keep: boolean) => void;
  /** A re-mine is running: the filter buttons wait. */
  busy?: boolean;
  /** Round LM-C13: names the workbook of every variant ("orders - filtered"); no export without it. */
  fileBase?: string;
}

/** Variants rendered at first, and added by each "Show more". */
export const VARIANT_PAGE_SIZE = 100;

/** The largest variant count; a loop, since spreading tens of thousands of variants into Math.max overflows the stack. */
export function maxVariantCount(variants: readonly { count: number }[]): number {
  let max = 0;
  for (const variant of variants) if (variant.count > max) max = variant.count;
  return max;
}

export function VariantList({ data, selected, onSelect, onFilter, busy = false, fileBase }: VariantListProps) {
  const maxCount = useMemo(() => maxVariantCount(data.variants), [data]);
  const coverage = useMemo(() => cumulativeCoverage(data.variants, data.trace_count), [data]);
  // Round LM-C42: on a log with a step-start column ("Beginn", "Start Time") a variant's cases take from their first
  // step's start, as Timing, the overview and the Event log measure them (the server's figure runs from the first end).
  const named = useMemo(() => mayHaveStartColumn((data.event_attributes ?? []).map((attribute) => attribute.key)), [data]);
  const traces = loadedTraces(useTraces(data, named));
  const starts = useMemo(() => { const found = named && traces.length ? logStartSource(traces) : null; return found?.kind === "column" ? found : null; }, [named, traces]);
  const startDurations = useMemo(() => starts ? startVariantDurations(traces, starts, data.variants) : null, [starts, traces, data]);
  // A log with many distinct paths would otherwise render every one of them
  // (hundreds of thousands of nodes); the list grows a page at a time, and
  // starts over for another analysis.
  const [shown, setShown] = useState({ data, limit: VARIANT_PAGE_SIZE });
  const limit = shown.data === data ? Math.max(shown.limit, selected === null ? 0 : selected + 1) : VARIANT_PAGE_SIZE;
  const remaining = data.variants.length - limit;

  return (
    <aside className="panel variants-panel reveal">
      <div className="panel-head">
        <h2>Variants</h2>
        <span className="panel-meta">
          {numberFormat.format(data.variants.length)} distinct paths
        </span>
        {fileBase !== undefined && data.variants.length > 0 && (
          <TableExport file={`${fileBase} - variants`} label="every variant with its cases, share and duration" tables={() => [variantTable(data, startDurations)]} />
        )}
      </div>
      <ol className="variant-list">
        {data.variants.slice(0, limit).map((variant, index) => {
          const share = variant.count / data.trace_count;
          const duration = startDurations?.[index] ?? variant.duration;
          return (
            <li className={selected === index ? "variant active" : "variant"} key={index}>
              {/* A button, so the highlight can be toggled from the keyboard too. */}
              <button
                type="button"
                className="variant-select"
                aria-pressed={selected === index}
                onClick={() => onSelect(selected === index ? null : index)}
              >
                <span className="variant-top">
                  <span className="variant-rank">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="variant-count">
                    {numberFormat.format(variant.count)}{" "}
                    <small>{(share * 100).toFixed(1)}%</small>
                  </span>
                  {duration && duration.count > 0 && (
                    <span className="variant-duration" title={startDurations?.[index] ? "median time from the first step's start to the last step's end" : "median throughput time"}>
                      {formatDuration(duration.median)}
                    </span>
                  )}
                  <span className="variant-cumulative" title="cumulative share of cases">
                    Σ {(coverage[index] * 100).toFixed(0)}%
                  </span>
                  <span className="variant-share" aria-hidden="true">
                    <i style={{ width: `${((variant.count / maxCount) * 100).toFixed(1)}%` }} />
                  </span>
                </span>
                <span className="variant-steps">
                  {variant.activities.map((activityId, i) => {
                    const name = data.activities[activityId].name;
                    return (
                      <Fragment key={i}>
                        {i > 0 && <span className="variant-arrow">→</span>}
                        <span className="variant-step" title={name}>
                          {name}
                        </span>
                      </Fragment>
                    );
                  })}
                </span>
              </button>
              {/* Round LM-C98: which cases went this way, the longest or the largest first; "Keep" took the log apart to see them. */}
              {selected === index && <MapCaseList cases={{ data }} variant={variant.activities} name={`variant ${index + 1}`} place="" count={variant.count} starts={starts} />}
              {selected === index && onFilter && (
                <span className="variant-actions">
                  <button type="button" className="btn-ghost" disabled={busy}
                    onClick={() => onFilter(variant.activities.map((id) => data.activities[id].name), true)}>
                    Keep only these {numberFormat.format(variant.count)} cases
                  </button>
                  <button type="button" className="btn-ghost" disabled={busy}
                    onClick={() => onFilter(variant.activities.map((id) => data.activities[id].name), false)}>
                    Remove these cases
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {remaining > 0 && (
        <button
          type="button"
          className="btn-ghost case-more"
          onClick={() => setShown({ data, limit: limit + VARIANT_PAGE_SIZE })}
        >
          Show more · {numberFormat.format(remaining)} remaining
        </button>
      )}
    </aside>
  );
}
