import { type MineraExport, formatDuration, numberFormat } from "../types";

export function Kpis({ data }: { data: MineraExport }) {
  const items: [string, string, string?][] = [
    ["cases", numberFormat.format(data.trace_count)],
    ["events", numberFormat.format(data.event_count)],
    ["activities", numberFormat.format(data.activities.length)],
    ["variants", numberFormat.format(data.variants.length)],
    ["transitions", numberFormat.format(data.edges.length)],
  ];
  // How long a case takes, the figure most questions about a process start
  // from (round LM-C: it was computed with every log but shown nowhere).
  const duration = data.performance?.case_duration;
  if (duration && duration.count > 0)
    items.push(["median case duration", formatDuration(duration.median),
      `Mean ${formatDuration(duration.mean)} · shortest ${formatDuration(duration.min)} · longest ${formatDuration(duration.max)}, over ${numberFormat.format(duration.count)} cases with two or more timestamps`]);
  return (
    <section className="kpis reveal" aria-label="Log statistics">
      {items.map(([label, value, title]) => (
        <div className="kpi" key={label} title={title}>
          <div className="kpi-value">{value}</div>
          <div className="kpi-label">{label}</div>
        </div>
      ))}
    </section>
  );
}
