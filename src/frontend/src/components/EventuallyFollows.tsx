import { useMemo, useState } from "react";
import { type MineraExport, numberFormat } from "../types";
import { buildEfgMatrix, EFG_STEP, efgShown } from "../eventually-follows";

// An activity's name on a matrix axis; a long one is cut, its full name stays
// in the tooltips. Round LM-C77: a column's name wraps instead of being cut at
// 14 letters, where "Create Purchase Requisition" and "Create Purchase Order"
// read the same.
const short = (name: string, most = 40) =>
  name.length > most ? `${name.slice(0, most - 1)}…` : name;

/**
 * The eventually-follows matrix: how often each activity (row) is followed —
 * directly or transitively — by each other activity (column) later in the
 * same case. Complements the directly-follows map with long-range order:
 * a bright cell far from the diagonal is a dependency the map's local edges
 * never show, and an empty cell means the pair never co-occurs in that order.
 */
export function EventuallyFollows({ data }: { data: MineraExport }) {
  const edges = data.eventually_follows;
  const [limit, setLimit] = useState(EFG_STEP);
  // As many as efgShown may show at most.
  const matrix = useMemo(
    () => buildEfgMatrix(data.activities, edges ?? [], limit + EFG_STEP),
    [data.activities, edges, limit],
  );
  const shown = efgShown(matrix.order, limit), left = matrix.order.length - shown.length;

  if (data.eventually_follows_error) {
    return (
      <section className="panel efg-panel reveal">
        <div className="panel-head">
          <h2>Eventually Follows</h2>
        </div>
        <div className="model-empty">
          The eventually-follows graph could not be computed:{" "}
          {data.eventually_follows_error}
        </div>
      </section>
    );
  }

  if (!edges) {
    return (
      <section className="panel efg-panel reveal">
        <div className="panel-head">
          <h2>Eventually Follows</h2>
        </div>
        <div className="model-empty">
          No eventually-follows data. This export predates the
          eventually-follows graph — re-open the event log to compute it.
        </div>
      </section>
    );
  }

  return (
    <section className="panel efg-panel reveal">
      <div className="panel-head">
        <h2>Eventually Follows</h2>
        <span className="panel-meta">
          row ↝ column · {numberFormat.format(edges.length)} observed pairs
        </span>
      </div>
      <div className="efg-scroll">
        <table className="efg-table">
          <thead>
            <tr>
              <th className="efg-corner">from ╲ to</th>
              {shown.map((id) => (
                <th key={id} title={data.activities[id].name}>
                  {short(data.activities[id].name)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((rowId, row) => (
              <tr key={rowId}>
                <th title={data.activities[rowId].name}>
                  {short(data.activities[rowId].name)}
                </th>
                {shown.map((colId, col) => {
                  const count = matrix.counts[row][col];
                  return (
                    <td
                      key={colId}
                      className={count ? "efg-cell" : "efg-cell empty"}
                      title={`${data.activities[rowId].name} ↝ ${
                        data.activities[colId].name
                      }: ${numberFormat.format(count)}`}
                      style={
                        count
                          ? { "--efg": count / matrix.max } as React.CSSProperties
                          : undefined
                      }
                    >
                      {count ? numberFormat.format(count) : "·"}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {left > 0 && (
        <p className="efg-more">
          The {numberFormat.format(shown.length)} most frequent of {numberFormat.format(matrix.order.length)} activities.{" "}
          <button type="button" className="btn-ghost" onClick={() => setLimit(shown.length + EFG_STEP)}>
            Show {numberFormat.format(Math.min(left, EFG_STEP))} more
          </button>
        </p>
      )}
    </section>
  );
}
