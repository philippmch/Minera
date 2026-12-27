import { useMemo } from "react";
import { longDuration } from "../timing-overview";
import { type DurationStats, type MineraExport, numberFormat } from "../types";
import { TableExport } from "./TableExport";
import { useRowsShown, WHOLE_LIST } from "./useRowsShown";
import { activityTable, pathTable } from "../stat-tables";

/** `fileBase` names the workbook ("orders - filtered"); `workingWaits` adds the paths' working-hour waits when the map counts them. */
export function ActivityTable({ data, fileBase, workingWaits, waitUnit }: { data: MineraExport; fileBase?: string; workingWaits?: ReadonlyMap<string, DurationStats> | null; waitUnit?: string }) {
  const sorted = useMemo(() => [...data.activities].sort((a, b) => b.count - a.count), [data.activities]);
  // Round OP: a log of 77,000 different steps listed them all.
  const rows = useRowsShown(sorted, WHOLE_LIST, { noun: "activities", text: ({ name }) => name });
  const maxCount = sorted[0]?.count ?? 1;
  // Older exports don't carry the rework statistic; hide the column then.
  const hasRework = sorted.some((activity) => activity.rework_cases !== undefined);
  // Mean service time per activity name, from lifecycle start/complete pairs.
  // The column only appears when the log recorded any — atomic logs stay as is.
  const serviceTimes = new Map<string, number>(
    (data.performance?.activities ?? []).map(({ activity, stats }) => [
      data.activities[activity].name,
      stats.mean,
    ]),
  );

  return (
    <section className="panel activities-panel reveal">
      <div className="panel-head">
        <h2>Activities</h2>
        <span className="panel-meta">
          {numberFormat.format(data.activities.length)} distinct
        </span>
        {/* Round LM-C13: the activities (and, in the workbook, every path with its wait) out to a sheet. */}
        {fileBase !== undefined && data.activities.length > 0 && (
          <TableExport file={`${fileBase} - activities and paths`} label="the activities (the workbook also lists every path with its wait)"
            tables={() => [activityTable(data), pathTable(data, workingWaits, waitUnit)]} />
        )}
      </div>
      {rows.find}
      <div className="activity-table-scroll">
      <table className="activity-table">
        <thead>
          <tr>
            <th>Activity</th>
            <th className="num">Frequency</th>
            <th className="bar-col"></th>
            <th className="num">Starts</th>
            <th className="num">Ends</th>
            {hasRework && (
              <th className="num" title="Cases where this activity occurs more than once">
                Rework
              </th>
            )}
            {serviceTimes.size > 0 && (
              <th
                className="num"
                title="Mean time between an activity's lifecycle start and complete events"
              >
                Service time
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.shown.map((activity) => (
            <tr key={activity.name}>
              <td>
                {activity.name}
                {activity.start_count > 0 && <span className="tag start">entry</span>}
                {activity.end_count > 0 && <span className="tag end">exit</span>}
              </td>
              <td className="num">{numberFormat.format(activity.count)}</td>
              <td className="bar-col">
                <div className="freq-bar">
                  <i style={{ width: `${((activity.count / maxCount) * 100).toFixed(1)}%` }} />
                </div>
              </td>
              <td className="num">
                {activity.start_count > 0 ? numberFormat.format(activity.start_count) : "·"}
              </td>
              <td className="num">
                {activity.end_count > 0 ? numberFormat.format(activity.end_count) : "·"}
              </td>
              {hasRework && (
                <td className="num">
                  {(activity.rework_cases ?? 0) > 0
                    ? numberFormat.format(activity.rework_cases ?? 0)
                    : "·"}
                </td>
              )}
              {serviceTimes.size > 0 && (
                <td className="num">
                  {serviceTimes.has(activity.name)
                    ? longDuration(serviceTimes.get(activity.name) ?? 0)
                    : "·"}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {rows.more}
    </section>
  );
}
