import { type ReactNode, useMemo, useState } from "react";
import { durationCell } from "../timing-overview";
import { type MineraExport, numberFormat } from "../types";
import { cumulativeCoverage } from "../variant-insights";
import { TableExport } from "./TableExport";
import { oncePathTable, variantTable } from "../stat-tables";
import { loadedTraces, useTraces } from "../mine-traces";
import { logStartSource } from "../attribute-breakdown";
import { MapCaseList } from "./MapCaseList";
import { type PathDifference, pathDifference } from "../path-difference";
import { PathSteps } from "./PathSteps";
import { type OncePaths, pathsOnce, repeatedPaths } from "../step-runs";
import { mayHaveStartColumn, startVariantDurations } from "../start-durations";
import { toNewRows } from "../page-focus";

interface VariantListProps {
  data: MineraExport;
  selected: number | null;
  onSelect: (index: number | null) => void;
  /** Filters the log to (keep) or without (remove) the cases of a variant, or of several; absent where the log cannot be re-mined. */
  onFilter?: (paths: string[][], keep: boolean) => void;
  /** Round LM-C213: counts a step that comes several times in a row once; absent where that is no choice. */
  onCountOnce?: () => void;
  /** A re-mine is running: the filter buttons wait. */
  busy?: boolean;
  /** Round LM-C13: names the workbook of every variant ("orders - filtered"); no export without it. */
  fileBase?: string;
}

/** Variants rendered at first, and added by each "Show more". */
export const VARIANT_PAGE_SIZE = 100;

/** Round LM-C215: the ways of a path with its rounds shown below it, and the most that can be kept or left out at once. */
const WAYS_SHOWN = 20, WAYS_FILTERED = 1_000;

/** The largest variant count; a loop, since spreading tens of thousands of variants into Math.max overflows the stack. */
export function maxVariantCount(variants: readonly { count: number }[]): number {
  let max = 0;
  for (const variant of variants) if (variant.count > max) max = variant.count;
  return max;
}

const rankOf = (place: number) => String(place + 1).padStart(2, "0");
/** Round RY: how the path differs from the most common one. */
const DifferenceLine = ({ of }: { of: PathDifference | null | undefined }) => of ? <span className="variant-difference">{of.words}</span> : null;

export function VariantList({ data, selected, onSelect, onFilter, onCountOnce, busy = false, fileBase }: VariantListProps) {
  const maxCount = useMemo(() => maxVariantCount(data.variants), [data]);
  const repeated = useMemo(() => onCountOnce ? repeatedPaths(data.variants) : null, [data, !onCountOnce]);
  const once = useMemo(() => pathsOnce(data.variants), [data]);
  // Round LM-C215: shown with every round once, by the paths there are then; `open`: the one whose ways are shown.
  const [byRounds, setByRounds] = useState<{ data: MineraExport; open: number | null } | null>(null);
  const grouped = once && byRounds?.data === data ? once : null;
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
  const remaining = (grouped ? grouped.groups.length : data.variants.length) - limit;
  // Round RY: of a hundred steps in a block nobody sees the two that are others than in the block above.
  const listed: readonly { activities: readonly number[]; count: number }[] = grouped ? grouped.groups : data.variants;
  const differences = useMemo(() => listed.slice(0, limit).map((_, place) => pathDifference(listed, place, (id) => data.activities[id]?.name ?? "?", rankOf)), [listed, limit, data]);
  const pathOf = (place: number) => data.variants[place].activities.map((id) => data.activities[id].name);

  // The ways of a path with its rounds once stand below it, not below the most common one.
  const differenceOf = (index: number) => grouped ? null : differences[index];
  const variantItem = (index: number) => {
    const variant = data.variants[index];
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
              {rankOf(index)}
            </span>
            <span className="variant-count">
              {numberFormat.format(variant.count)}{" "}
              <small>{(share * 100).toFixed(1)}%</small>
            </span>
            {duration && duration.count > 0 && (
              <span className="variant-duration" title={startDurations?.[index] ? "median time from the first step's start to the last step's end" : "median throughput time"}>
                {durationCell(duration.median)}
              </span>
            )}
            <span className="variant-cumulative" title="cumulative share of cases">
              Σ {(coverage[index] * 100).toFixed(0)}%
            </span>
            <span className="variant-share" aria-hidden="true">
              <i style={{ width: `${((variant.count / maxCount) * 100).toFixed(1)}%` }} />
            </span>
          </span>
          <DifferenceLine of={differenceOf(index)} />
          <span className="variant-steps">
            <PathSteps count={variant.activities.length} nameOf={(i) => data.activities[variant.activities[i]].name} full={selected === index} marks={differenceOf(index)?.marks} />
          </span>
        </button>
        {/* Round LM-C98: which cases went this way, the longest or the largest first; "Keep" took the log apart to see them. */}
        {selected === index && <MapCaseList cases={{ data }} variant={variant.activities} name={`variant ${index + 1}`} place="" count={variant.count} starts={starts} />}
        {selected === index && onFilter && (
          <span className="variant-actions">
            <button type="button" className="btn-ghost" disabled={busy}
              onClick={() => onFilter([pathOf(index)], true)}>
              Keep only these {numberFormat.format(variant.count)} cases
            </button>
            <button type="button" className="btn-ghost" disabled={busy}
              onClick={() => onFilter([pathOf(index)], false)}>
              Remove these cases
            </button>
          </span>
        )}
      </li>
    );
  };

  return (
    <aside className="panel variants-panel reveal">
      <div className="panel-head">
        <h2>Variants</h2>
        <span className="panel-meta">
          {numberFormat.format(data.variants.length)} distinct paths
        </span>
        {fileBase !== undefined && data.variants.length > 0 && (
          <TableExport file={`${fileBase} - variants`} label="every variant with its cases, share and duration" tables={() => [variantTable(data, startDurations), ...(once ? [oncePathTable(data, once)] : [])]} />
        )}
      </div>
      {repeated && !once && (
        <p className="variants-repeated">
          {numberFormat.format(repeated.cases)} cases have a step several times in a row, most often “{data.activities[repeated.step].name}”. If that counts once, {repeated.paths === 1 ? "one path is" : `${numberFormat.format(repeated.paths)} paths are`} left.{" "}
          <button type="button" className="btn-ghost" disabled={busy} onClick={onCountOnce}>Count it once</button>
        </p>
      )}
      {once && (
        <p className="variants-repeated">
          {grouped
            ? <>Steps that go round, or come several times in a row, count once here: {numberFormat.format(once.groups.length)} {once.groups.length === 1 ? "path" : "paths"} for {numberFormat.format(data.variants.length)}.{" "}</>
            : <>{numberFormat.format(once.cases)} cases go through some steps again and again. If every round counts once, {once.groups.length === 1 ? "one path is" : `${numberFormat.format(once.groups.length)} paths are`} left.{" "}</>}
          <button type="button" className="btn-ghost" onClick={() => setByRounds(grouped ? null : { data, open: null })}>{grouped ? "Show every path" : "Show each round once"}</button>
        </p>
      )}
      <ol className="variant-list">
        {grouped
          ? grouped.groups.slice(0, limit).map((group, place) => <PathGroupItem key={place} data={data} difference={differences[place]} once={grouped} place={place} open={byRounds!.open === place}
            onToggle={() => setByRounds({ data, open: byRounds!.open === place ? null : place })} item={variantItem} busy={busy}
            onFilter={onFilter && group.members.length <= WAYS_FILTERED ? (keep) => onFilter(group.members.map(pathOf), keep) : undefined} />)
          : data.variants.slice(0, limit).map((_, index) => variantItem(index))}
      </ol>
      {remaining > 0 && (
        <button
          type="button"
          className="btn-ghost case-more"
          onClick={(event) => { toNewRows(event); setShown({ data, limit: limit + VARIANT_PAGE_SIZE }); }}
        >
          Show more · {numberFormat.format(remaining)} remaining
        </button>
      )}
    </aside>
  );
}

/** Round LM-C215: a path with its rounds once, and below it the ways its cases took, by how often they went round. */
function PathGroupItem({ data, difference, once, place, open, onToggle, item, onFilter, busy }: { data: MineraExport; difference: PathDifference | null; once: OncePaths; place: number; open: boolean; onToggle: () => void; item: (index: number) => ReactNode; onFilter?: (keep: boolean) => void; busy: boolean }) {
  const { activities, count, members } = once.groups[place], covered = once.groups.slice(0, place + 1).reduce((sum, group) => sum + group.count, 0);
  return (
    <li className={open ? "variant variant-group open" : "variant variant-group"}>
      <button type="button" className="variant-select" aria-expanded={open} onClick={onToggle}>
        <span className="variant-top">
          <span className="variant-rank">{rankOf(place)}</span>
          <span className="variant-count">{numberFormat.format(count)} <small>{(count / data.trace_count * 100).toFixed(1)}%</small></span>
          <span className="variant-duration">{members.length === 1 ? "one way" : `${numberFormat.format(members.length)} ways`}</span>
          <span className="variant-cumulative" title="cumulative share of cases">Σ {(covered / data.trace_count * 100).toFixed(0)}%</span>
          <span className="variant-share" aria-hidden="true"><i style={{ width: `${(count / once.groups[0].count * 100).toFixed(1)}%` }} /></span>
        </span>
        <DifferenceLine of={difference} />
        <span className="variant-steps"><PathSteps count={activities.length} nameOf={(at) => data.activities[activities[at]].name} full={open} marks={difference?.marks} /></span>
      </button>
      {open && onFilter && (
        <span className="variant-actions">
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(true)}>Keep only these {numberFormat.format(count)} cases</button>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(false)}>Remove these cases</button>
        </span>
      )}
      {open && <ol className="variant-list variant-ways">{members.slice(0, WAYS_SHOWN).map(item)}</ol>}
      {open && members.length > WAYS_SHOWN && <p className="variants-repeated variant-ways-more">and {numberFormat.format(members.length - WAYS_SHOWN)} more ways, each of fewer cases</p>}
    </li>
  );
}
