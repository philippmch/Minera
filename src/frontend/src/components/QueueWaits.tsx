import { useState } from "react";
import { clockDay, clockText, type LogClock } from "../log-clock";
import type { LogCases } from "../over-time";
import { growingCasesWords, growingSentence, growingWorkWords, type GrowingWait } from "../growing-waits";
import { onPlanCases, onPlanSentence, toldPlans, type OnPlan } from "../on-plan";
import { heldUpCases, heldUpSentence, type HeldUp } from "../held-up";
import { overdueCases, overdueSentence, type Overdue } from "../overdue";
import { queueCasesWords, queueCourseSlices, queueMostWords, queueSentence, queueWhose, type QueueCourse, type QueueFinding } from "../queue-waits";
import { newStepCases, newStepSentence, type NewStep } from "../new-steps";
import { itsDaySentence, type ItsDay } from "../before-date";
import { setDaysSentence, type SetDays } from "../set-days";
import { standstillCases, standstillSentence, type Standstill } from "../standstills";
import { fileSafe } from "../download";
import type { SheetTable } from "../sheet-export";
import type { Slices } from "../slices";
import { WorkListButton } from "./StandingCases";
import { useSliced } from "./useSliced";
import { withUnits } from "../unit-words";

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
    <ul>{items.map((item) => <li key={`${item.step}:${item.by ?? ""}:${queueWhose(item)}`}><div className="queue-wait">
      <p>{queueSentence(item, names, duration).map((run, index) => typeof run === "string" ? withUnits(run) : <strong key={index}>{withUnits(run.b)}</strong>)}
        {onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${queueCasesWords(item, names)}, on every view`} onClick={() => onFilterCases(Array.from(item.ids, (index) => cases.table.ids[index]), true, queueCasesWords(item, names))}>Keep only those {count(item.ids.length)}</button>}</p>
      <QueueChart item={item} cases={cases} name={names[item.step]} clock={clock} small={small} />
    </div></li>)}</ul>
    <p className="query-intro">Compared with waits of the same months, hours and weekdays that began behind fewer cases. What helps then is more hands for the step or fewer cases sent there at once.</p>
  </div>;
}

/** Round LM-C268: the steps that have a planned time, and how many come later. */
export function OnPlanTimes({ items, cases, names, busy, onFilterCases }: {
  items: readonly OnPlan[]; cases: LogCases; names: readonly string[]; busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
}) {
  // Round LM-C269: those hardly any case is late for stand in the Excel file only.
  const told = toldPlans(items);
  if (!told.length) return null;
  return <div className="what-changed queue-waits">
    <h3>Planned and real times</h3>
    <ul>{told.map((item) => <li key={`${item.label}:${item.step}`}><div className="queue-wait">
      <p>{onPlanSentence(item, names).map((run, index) => typeof run === "string" ? withUnits(run) : <strong key={index}>{withUnits(run.b)}</strong>)}
        {onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${onPlanCases(item, names)}, on every view`} onClick={() => onFilterCases(Array.from(item.late, (index) => cases.table.ids[index]), true, onPlanCases(item, names))}>Keep only those {count(item.late.length)}</button>}</p>
    </div></li>)}</ul>
    <p className="query-intro">{told.some(({ own }) => own) ? "Each step is held against the time planned on its own row, the first time a case comes to it." : "Each planned time is held against the step that usually comes nearest to it."}</p>
  </div>;
}

/** Round LM-C273: the cases whose day has passed without what was due. */
export function OverdueCases({ items, cases, busy, onFilterCases, fileBase, list }: {
  items: readonly Overdue[]; cases: LogCases; busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  fileBase?: string;
  /** The cases at these places as a list to work through. */
  list?: (places: Int32Array) => Slices<SheetTable[]>;
}) {
  if (!items.length) return null;
  return <div className="what-changed queue-waits">
    <h3>Overdue as the log ends</h3>
    <ul>{items.map((item) => <li key={`${item.label}:${item.step ?? ""}`}><div className="queue-wait">
      <p>{overdueSentence(item).map((run, index) => typeof run === "string" ? withUnits(run) : <strong key={index}>{withUnits(run.b)}</strong>)}
        {onFilterCases && item.ids.length < cases.table.ids.length && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${overdueCases(item)}, on every view`} onClick={() => onFilterCases(Array.from(item.ids, (index) => cases.table.ids[index]), true, overdueCases(item))}>Keep only those {count(item.ids.length)}</button>}
        {fileBase !== undefined && list && <>{" "}<WorkListButton file={`${fileBase} - overdue for ${fileSafe(item.step ?? item.label)}`} label={`the ${count(item.ids.length)} ${overdueCases(item)}`} tables={() => list(item.ids)} /></>}</p>
    </div></li>)}</ul>
  </div>;
}

/** Round LM-C274: the cases of one kind that are still at a step others of their time have gone on from. */
export function HeldUpCases({ items, cases, names, duration, busy, onFilterCases, fileBase, list }: {
  items: readonly HeldUp[]; cases: LogCases; names: readonly string[]; duration: (seconds: number) => string; busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  fileBase?: string;
  list?: (places: Int32Array) => Slices<SheetTable[]>;
}) {
  if (!items.length) return null;
  return <div className="what-changed queue-waits">
    <h3>Held up as the log ends</h3>
    <ul>{items.map((item) => <li key={`${item.step}:${item.label}:${item.value}`}><div className="queue-wait">
      <p>{heldUpSentence(item, names, duration).map((run, index) => typeof run === "string" ? withUnits(run) : <strong key={index}>{withUnits(run.b)}</strong>)}
        {onFilterCases && item.ids.length < cases.table.ids.length && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${heldUpCases(item, names)}, on every view`} onClick={() => onFilterCases(Array.from(item.ids, (index) => cases.table.ids[index]), true, heldUpCases(item, names))}>Keep only those {count(item.ids.length)}</button>}
        {fileBase !== undefined && list && <>{" "}<WorkListButton file={`${fileBase} - still at ${fileSafe(names[item.step])}`} label={`the ${count(item.ids.length)} ${heldUpCases(item, names)}`} tables={() => list(item.ids)} /></>}</p>
    </div></li>)}</ul>
  </div>;
}

/** Round LM-C274: the steps all cases take on a few set days. */
export function SetDaySteps({ items, names, duration }: { items: readonly SetDays[]; names: readonly string[]; duration: (seconds: number) => string }) {
  if (!items.length) return null;
  return <div className="what-changed queue-waits">
    <h3>Steps on a few set days</h3>
    <ul>{items.map((item) => <li key={item.step}><p>{setDaysSentence(item, names, duration).map((run, index) => typeof run === "string" ? withUnits(run) : <strong key={index}>{withUnits(run.b)}</strong>)}</p></li>)}</ul>
    <p className="query-intro">That cases which come later wait less for the same day is no change, and is not told as one.</p>
  </div>;
}

/** Round LM-C282: the steps that are done on the day a case names, and not before, however early all else is. */
export function ItsDaySteps({ items, names, duration }: { items: readonly ItsDay[]; names: readonly string[]; duration: (seconds: number) => string }) {
  const own = items.filter(({ every }) => !every), rounds = items.filter(({ every }) => every);
  return <>{own.length > 0 && <ItsDayList head="Steps that wait for their day" note="Nobody holds these cases up: how long they wait goes by how far ahead they began of that day." {...{ items: own, names, duration }} />}
    {rounds.length > 0 && <ItsDayList head="Steps that come on a rhythm" note="Nobody holds these cases up: however quickly all else is done, the next one comes in its time. The tables below leave the time up to it out." {...{ items: rounds, names, duration }} />}</>;
}
function ItsDayList({ head, note, items, names, duration }: { head: string; note: string; items: readonly ItsDay[]; names: readonly string[]; duration: (seconds: number) => string }) {
  return <div className="what-changed queue-waits">
    <h3>{head}</h3>
    <ul>{items.map((item) => <li key={item.step}><p>{itsDaySentence(item, names, duration).map((run, index) => typeof run === "string" ? withUnits(run) : <strong key={index}>{withUnits(run.b)}</strong>)}</p></li>)}</ul>
    <p className="query-intro">{note}</p>
  </div>;
}

/** Round LM-C250: the steps nobody did for some time, and the cases that waited for them. */
export function Standstills({ items, cases, names, clock, duration, busy, onFilterCases, fileBase, list }: {
  items: readonly Standstill[]; cases: LogCases; names: readonly string[]; clock: LogClock;
  duration: (seconds: number) => string;
  busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
  fileBase?: string;
  /** Round LM-C253: the cases at these places as a list to work through. */
  list?: (places: Int32Array) => Slices<SheetTable[]>;
}) {
  if (!items.length) return null;
  return <div className="what-changed queue-waits">
    <h3>When a step stood still</h3>
    <ul>{items.map((item) => <li key={`${item.step}:${item.where ?? ""}:${item.whose?.label ?? ""}:${item.whose?.value ?? ""}`}><div className="queue-wait">
      <p>{standstillSentence(item, names, clock, duration).map((run, index) => typeof run === "string" ? withUnits(run) : <strong key={index}>{withUnits(run.b)}</strong>)}
        {onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${standstillCases(item, names, clock)}, on every view`} onClick={() => onFilterCases(Array.from(item.ids, (index) => cases.table.ids[index]), true, standstillCases(item, names, clock))}>Keep only those {count(item.ids.length)}</button>}
        {/* Round LM-C253: whoever stands in needs to know which ones. */}
        {item.still && fileBase !== undefined && list && <>{" "}<WorkListButton file={`${fileBase} - waiting for ${fileSafe(item.name ?? names[item.step])}`} label={`the ${count(item.ids.length)} ${standstillCases(item, names, clock)}`} tables={() => list(item.ids)} /></>}</p>
    </div></li>)}</ul>
    <p className="query-intro">Told of working days in a row on which a step was not done, though it usually is several times by then and the other steps went on; also by one person or with one machine, while the others went on. Someone to stand in keeps such cases moving.</p>
  </div>;
}

/** Round LM-C262: the steps that came in while the log went on. */
export function NewSteps({ items, cases, names, clock, busy, onFilterCases }: {
  items: readonly NewStep[]; cases: LogCases; names: readonly string[]; clock: LogClock;
  busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
}) {
  if (!items.length) return null;
  return <div className="what-changed queue-waits">
    <h3>Steps that are new</h3>
    <ul>{items.map((item) => <li key={item.step}><div className="queue-wait">
      <p>{newStepSentence(item, names, clock).map((run, index) => typeof run === "string" ? run : <strong key={index}>{run.b}</strong>)}
        {onFilterCases && item.ids.length < cases.table.ids.length && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${newStepCases(item, names)}, on every view`} onClick={() => onFilterCases(Array.from(item.ids, (index) => cases.table.ids[index]), true, newStepCases(item, names))}>Keep only those {count(item.ids.length)}</button>}</p>
    </div></li>)}</ul>
    <p className="query-intro">Told of steps nobody did before that day, though the log goes back further.</p>
  </div>;
}

/** Round LM-C158: the steps ever more cases wait for, as more come to them than get done. */
export function GrowingWaits({ items, cases, names, clock, duration, busy, onFilterCases }: {
  items: readonly GrowingWait[]; cases: LogCases; names: readonly string[]; clock: LogClock;
  duration: (seconds: number) => string;
  busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void;
}) {
  if (!items.length) return null;
  return <div className="what-changed queue-waits">
    <h3>Where ever more cases wait</h3>
    <ul>{items.map((item) => <li key={item.step}><div className="queue-wait">
      <p>{growingSentence(item, names, clock, duration).map((run, index) => typeof run === "string" ? withUnits(run) : <strong key={index}>{withUnits(run.b)}</strong>)}
        {onFilterCases && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${growingCasesWords(item, names)}, on every view`} onClick={() => onFilterCases(Array.from(item.ids, (index) => cases.table.ids[index]), true, growingCasesWords(item, names))}>Keep only those {count(item.ids.length)}</button>}</p>
      <CourseChart course={item.course} clock={clock} label={`Cases waiting for “${names[item.step]}”`} caption={growingWorkWords(item, duration)} />
    </div></li>)}</ul>
    <p className="query-intro">Cases that came as far as the step before and no further are counted as waiting for it. More hands for the step or fewer cases sent there make them fewer.</p>
  </div>;
}

/** How many cases wait for the step over the log's time, with the line above which they are many. */
function QueueChart({ item, cases, name, clock, small }: { item: QueueFinding; cases: LogCases; name: string; clock: LogClock; small: boolean }) {
  const course = useSliced(() => queueCourseSlices(cases.table, item), [cases, item], small);
  return course && <CourseChart course={course} cut={item.cut} clock={clock} label={`Cases ${queueWhose(item)}waiting for “${name}”${item.by ? ` with ${item.by}` : ""}`} caption={`Cases waiting for it; the line is at ${count(item.cut)}. ${queueMostWords(item, clock)}`} />;
}

function CourseChart({ course: { from, to, counts }, cut, clock, label, caption }: { course: QueueCourse; cut?: number; clock: LogClock; label: string; caption: string }) {
  const [over, setOver] = useState<number | null>(null);
  const top = Math.max(1, ...counts), wide = WIDTH / counts.length, y = (value: number) => HEIGHT - value / top * (HEIGHT - 4), timeOf = (part: number) => from + (to - from) * part / counts.length;
  const line = Array.from(counts, (value, part) => `H${(part * wide).toFixed(1)}V${y(value).toFixed(1)}`).join("");
  const day = (time: number) => clockDay(clock, time), brief = (to - from) / counts.length < 86_400_000 / 2, moment = (time: number) => brief ? clockText(clock, time, "minute") : day(time);
  const first = over === null ? "" : moment(timeOf(over)), last = over === null ? "" : moment(timeOf(over + 1) - 1);
  return <figure className="queue-chart">
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={`${label} from ${day(from)} to ${day(to)}, at most ${count(top)}`}
      onPointerMove={(event) => { const box = event.currentTarget.getBoundingClientRect(); setOver(Math.max(0, Math.min(counts.length - 1, Math.floor((event.clientX - box.left) / box.width * counts.length)))); }} onPointerLeave={() => setOver(null)}>
      <path className="queue-area" d={`M0 ${HEIGHT}${line}H${WIDTH}V${HEIGHT}Z`} />
      {cut !== undefined && <line className="queue-cut" x1={0} x2={WIDTH} y1={y(cut)} y2={y(cut)} />}
      {over !== null && <rect className="queue-over" x={over * wide} width={wide} y={0} height={HEIGHT} />}
    </svg>
    <div className="queue-axis"><span>{day(from)}</span><span>{day(from + (to - from) / 2)}</span><span>{day(to)}</span></div>
    <figcaption>{over === null ? caption : `${first}${first === last ? "" : ` to ${last}`}: up to ${count(counts[over])} waiting`}</figcaption>
  </figure>;
}
