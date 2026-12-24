import { useState } from "react";
import { clockDay, clockText, type LogClock } from "../log-clock";
import type { LogCases } from "../over-time";
import { queueCasesWords, queueCourseSlices, queueMostWords, queueSentence, type QueueFinding } from "../queue-waits";
import { useSliced } from "./useSliced";

const count = (n: number) => n.toLocaleString("en-US");
const WIDTH = 1000, HEIGHT = 84;

/** Round LM-C157: the steps that keep cases waiting because many wait for them at once, and how many waited when. */
export function QueueWaits({ items, cases, names, clock, duration, small, busy, onFilterCases }: {
  items: readonly QueueFinding[]; cases: LogCases; names: readonly string[]; clock: LogClock;
  duration: (seconds: number) => string;
  /** Counted at once, not after the page shows. */
  small: boolean;
  busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
}) {
  if (!items.length) return null;
  return <div className="what-changed queue-waits">
    <h3>When many cases wait at once</h3>
    <ul>{items.map((item) => <li key={`${item.step}:${item.by ?? ""}`}><div className="queue-wait">
      <p>{queueSentence(item, names, duration).map((run, index) => typeof run === "string" ? run : <strong key={index}>{run.b}</strong>)}
        {onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${queueCasesWords(item, names)}, on every view`} onClick={() => onFilterCases(Array.from(item.ids, (index) => cases.table.ids[index]), true, queueCasesWords(item, names))}>Keep only those {count(item.ids.length)}</button>}</p>
      <QueueChart item={item} cases={cases} name={names[item.step]} clock={clock} small={small} />
    </div></li>)}</ul>
    <p className="query-intro">Compared with waits of the same months, hours and weekdays that began behind fewer cases. What helps then is more hands for the step or fewer cases sent there at once.</p>
  </div>;
}

/** How many cases wait for the step over the log's time, with the line above which they are many. */
function QueueChart({ item, cases, name, clock, small }: { item: QueueFinding; cases: LogCases; name: string; clock: LogClock; small: boolean }) {
  const course = useSliced(() => queueCourseSlices(cases.table, item), [cases, item], small), [over, setOver] = useState<number | null>(null);
  if (!course) return null;
  const { from, to, counts } = course, top = Math.max(...counts), wide = WIDTH / counts.length, y = (value: number) => HEIGHT - value / top * (HEIGHT - 4), timeOf = (part: number) => from + (to - from) * part / counts.length;
  const line = Array.from(counts, (value, part) => `H${(part * wide).toFixed(1)}V${y(value).toFixed(1)}`).join("");
  const day = (time: number) => clockDay(clock, time), brief = (to - from) / counts.length < 86_400_000 / 2, moment = (time: number) => brief ? clockText(clock, time, "minute") : day(time);
  const first = over === null ? "" : moment(timeOf(over)), last = over === null ? "" : moment(timeOf(over + 1) - 1);
  return <figure className="queue-chart">
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={`Cases waiting for “${name}”${item.by ? ` with ${item.by}` : ""} from ${day(from)} to ${day(to)}, at most ${count(top)}`}
      onPointerMove={(event) => { const box = event.currentTarget.getBoundingClientRect(); setOver(Math.max(0, Math.min(counts.length - 1, Math.floor((event.clientX - box.left) / box.width * counts.length)))); }} onPointerLeave={() => setOver(null)}>
      <path className="queue-area" d={`M0 ${HEIGHT}${line}H${WIDTH}V${HEIGHT}Z`} />
      <line className="queue-cut" x1={0} x2={WIDTH} y1={y(item.cut)} y2={y(item.cut)} />
      {over !== null && <rect className="queue-over" x={over * wide} width={wide} y={0} height={HEIGHT} />}
    </svg>
    <div className="queue-axis"><span>{day(from)}</span><span>{day(from + (to - from) / 2)}</span><span>{day(to)}</span></div>
    <figcaption>{over === null ? `Cases waiting for it; the line is at ${count(item.cut)}. ${queueMostWords(item, clock)}` : `${first}${first === last ? "" : ` to ${last}`}: up to ${count(counts[over])} waiting`}</figcaption>
  </figure>;
}
