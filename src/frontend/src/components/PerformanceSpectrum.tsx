import { useMemo, useState } from "react";
import { longDuration } from "../timing-overview";
import { type MineraExport, numberFormat } from "../types";
import { buildSpectrum, nearSpectrum, serverSpectrumToSpectrum, spectrumDates } from "../performance-spectrum";
import { loadedTraces, useTraces } from "../mine-traces";
import { clockText, dataClock, type LogClock } from "../log-clock";
import { stepsToDraw } from "../steps-to-draw";
import { TraceLoadNote } from "./TraceLoadNote";

const WIDTH = 880;
const BAND_H = 96; // vertical distance between two pattern steps
const PAD_X = 10;
const PAD_Y = 26;
const MAX_DRAWN_LINES = 2000;
/** Room for the dates under the last step, and what a letter of them takes. */
const DATES_H = 14, LETTER = 6.7;

interface PerformanceSpectrumViewProps {
  data: MineraExport;
  nativeOnly?: boolean;
  /** The clock of the log, where `data` holds only a result. */
  clock?: LogClock;
  /** The pattern to start from (activity ids); empty by default. */
  initialPattern?: number[];
}

// The performance spectrum: pick two or more activities as a pattern, and
// every case that performs them as an uninterrupted run draws one line from
// step to step, placed at the instants the steps actually happened. Where an
// averaged waiting time gives one number, the spectrum shows the flow times
// evolving over the log's lifetime — batching as line bundles, overtaking as
// crossings, slow cases as the flattest diagonals (colored by tercile).
export function PerformanceSpectrumView({ data,nativeOnly=false,initialPattern,clock:own }: PerformanceSpectrumViewProps) {
  const activities = data.activities;
  // The pattern under construction: activity ids, in order.
  // Round RF: kept by name, since a filter that leaves out a step numbers the others anew; and until steps are picked, those most
  // time is lost between (steps-to-draw.ts): the Timeline's picture began as an empty form.
  const [chosen, setChosen] = useState<string[] | null>(() => initialPattern?.map((id) => activities[id]?.name ?? "") ?? null);
  const suggested = useMemo(() => nativeOnly || data.performance_spectrum ? [] : stepsToDraw(data), [data, nativeOnly]);
  const pattern = useMemo(() => (chosen ?? suggested).map((name) => activities.findIndex((activity) => activity.name === name)).filter((id) => id >= 0), [chosen, suggested, activities]);
  // A client-side spectrum reads the cases; they load once a step is picked.
  const load = useTraces(data, !nativeOnly && pattern.length > 0);
  const traces = loadedTraces(load);

  const whole = useMemo(
    () => pattern.length > 0
      ? buildSpectrum(traces, pattern)
      : data.performance_spectrum
        ? serverSpectrumToSpectrum(data.performance_spectrum)
        : buildSpectrum(traces, pattern),
    [data, traces, pattern],
  );
  // Round LM-C66: drawn without the occurrences at a date far from all the others, until asked for.
  const [far, setFar] = useState(false);
  const left = useMemo(() => nearSpectrum(whole), [whole]);
  const spectrum = left && !far ? left.near : whole;
  const waiting = pattern.length >= 2 && (load.status === "loading" || load.status === "error" || (load.status === "unavailable" && !!data.trace_summary));
  const serverMode = pattern.length === 0 && Boolean(data.performance_spectrum);
  const serverActivities = spectrum.activities ?? [];
  const axisNames = serverMode
    ? serverActivities
    : pattern.map((activityId) => activities[activityId]?.name ?? "?");

  const setStep = (index: number, value: string) => {
    const next = [...pattern];
    if (value === "") next.splice(index, 1); // "remove this step"
    else next[index] = Number(value);
    setChosen(next.map((id) => activities[id].name));
  };

  const span = Math.max(1, spectrum.maxTime - spectrum.minTime);
  const plotW = WIDTH - 2 * PAD_X;
  const clock = own ?? dataClock(data, traces), dates = useMemo(() => spectrum.lines.length ? spectrumDates(spectrum, clock) : null, [spectrum, clock]);
  const foot = 2 * PAD_Y + BAND_H * Math.max(1, axisNames.length - 1), height = foot + (dates ? DATES_H : 0);
  const x = (time: number) =>
    PAD_X + ((time - spectrum.minTime) / span) * plotW;
  const y = (step: number) => PAD_Y + step * BAND_H;
  // Round LM-C107: of too many lines, some from all along the time axis: the first ones left half of it empty, as if no
  // case had come since.
  const total = spectrum.lines.length;
  const drawn = total > MAX_DRAWN_LINES ? Array.from({ length: MAX_DRAWN_LINES }, (_, index) => spectrum.lines[Math.floor(index * total / MAX_DRAWN_LINES)]) : spectrum.lines;

  return (
    <section className="panel reveal">
      <div className="panel-head">
        <h2>Each case from step to step</h2>
        {spectrum.lines.length > 0 && (
          <span className="panel-meta">
            {numberFormat.format(spectrum.lines.length)} line
            {spectrum.lines.length === 1 ? "" : "s"}
            {spectrum.lines.length > MAX_DRAWN_LINES
              ? ` (${numberFormat.format(MAX_DRAWN_LINES)} of them drawn, spread over the whole time)`
              : ""}
          </span>
        )}
      </div>

      {serverMode && spectrum.variant && !(nativeOnly && spectrum.variant === "log") && (
        <p className="panel-meta spectrum-server-note">
          {nativeOnly?`Native spectrum (${spectrum.variant}) from this completed discovery. Change the pattern in the discovery controls.`:`Server spectrum (${spectrum.variant}); choose activities below for an interactive client-side spectrum.`}
          {spectrum.variant.includes("disconnected") && " Partial lines are labeled by their contiguous subpattern."}
          {nativeOnly && !dates && " Returned timestamp values retain the selected adapter's scale."}
        </p>
      )}
      {!nativeOnly&&<div className="spectrum-pattern">
        <span className="spectrum-pattern-label">Steps</span>
        {[...pattern, -1].map((selected, index) => (
          <select
            key={index}
            aria-label={index < pattern.length ? `Spectrum step ${index + 1}` : "Add a spectrum step"}
            value={selected === -1 ? "" : String(selected)}
            onChange={(e) => setStep(index, e.target.value)}
          >
            <option value="">
              {index < pattern.length ? "remove step" : "add step…"}
            </option>
            {activities.map((activity, id) => (
              <option key={id} value={id}>
                {activity.name}
              </option>
            ))}
          </select>
        ))}
        {pattern.length > 0 && (
          <button className="btn-ghost" onClick={() => setChosen([])}>
            Clear
          </button>
        )}
      </div>}

      {!nativeOnly && !serverMode && !waiting && spectrum.lines.length > 0 && (
        <p className="spectrum-reading">Each line is a case, from one step down to the next: the further it runs to the right, the longer that took.{chosen === null && suggested.length > 0 && " These are the steps most time goes by between; pick others above."}</p>
      )}

      {!waiting && left && (
        <p className="work-readout far-dates-line">
          {numberFormat.format(left.left)} occurrence{left.left === 1 ? " has" : "s have"} a date far from all the others{far ? "" : ` and ${left.left === 1 ? "is" : "are"} left out of this chart`}.{" "}
          <button type="button" className="link-button" onClick={() => setFar(!far)}>{far ? "Leave them out" : "Draw them too"}</button>
        </p>
      )}

      {waiting ? (
        <TraceLoadNote load={load} />
      ) : !serverMode && pattern.length < 2 ? (
        <p className="empty-note">
          Pick two or more activities: each case that performs them in a row
          draws one line from step to step at the instants they happened.
        </p>
      ) : spectrum.lines.length === 0 ? (
        <p className="empty-note">
          No case performs these steps as an uninterrupted, timestamped run —
          try another order or fewer steps.
        </p>
      ) : (
        <div className="spectrum-wrap">
          <svg
            viewBox={`0 0 ${WIDTH} ${height}`}
            role="img"
            aria-label="Performance spectrum"
          >
            {axisNames.map((_name, step) => (
              <g key={step}>
                <line
                  className="spectrum-axis"
                  x1={PAD_X}
                  y1={y(step)}
                  x2={WIDTH - PAD_X}
                  y2={y(step)}
                />
              </g>
            ))}
            {dates && <g className="spectrum-dates">
              {dates.marks.map(({ at, label }) => {
                const middle = PAD_X + at * plotW, half = label.length * LETTER / 2 + 10;
                return <g key={at}><line className="spectrum-date-line" x1={middle} x2={middle} y1={PAD_Y} y2={foot - PAD_Y + 5} />
                  {middle - half > PAD_X + dates.ends[0].length * LETTER && middle + half < WIDTH - PAD_X - dates.ends[1].length * LETTER && <text className="spectrum-date" x={middle} y={foot - PAD_Y + 20} textAnchor="middle">{label}</text>}</g>;
              })}
              <text className="spectrum-date" x={PAD_X} y={foot - PAD_Y + 20}>{dates.ends[0]}</text>
              <text className="spectrum-date" x={WIDTH - PAD_X} y={foot - PAD_Y + 20} textAnchor="end">{dates.ends[1]}</text>
            </g>}
            {drawn.map((line, index) => (
              <polyline
                key={index}
                className={`spectrum-line speed-${line.speed}`}
                points={line.times
                  .map((time, step) => {
                    // Server disconnected observations carry an explicit
                    // offset; repeated activity labels must not be resolved
                    // by searching the axis names.
                    const axisStep = (line.patternOffset ?? 0) + step;
                    return `${x(time)},${y(axisStep)}`;
                  })
                  .join(" ")}
              >
                <title>{`${line.activityNames?.length ? `${line.activityNames.join(" → ")} · ` : ""}${nativeOnly && !dates ? `span ${line.duration / 1000} native timestamp units` : `flow time ${longDuration(line.duration / 1000)}`}${dates ? `, from ${clockText(clock, line.times[0], "minute")}${line.caseId ? ` · case ${line.caseId}` : ""}` : ""}`}</title>
              </polyline>
            ))}
            {/* Round LM-C14: the step names over the lines, on a halo, so a dense spectrum leaves them readable. */}
            {axisNames.map((name, step) => (
              <text key={step} className="spectrum-axis-label" x={PAD_X} y={y(step) - 6}>
                {name}
              </text>
            ))}
          </svg>
          <div className="spectrum-legend">
            <span>
              <i className="speed-0" /> fastest third
            </span>
            <span>
              <i className="speed-1" /> middle
            </span>
            <span>
              <i className="speed-2" /> slowest third
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
