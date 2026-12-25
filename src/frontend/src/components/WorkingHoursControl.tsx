import { businessHoursField, businessHoursText, parseBusinessHours } from "../business-hours";
import type { LogClock } from "../log-clock";
import { daysOffWords } from "../work-calendar";
import { DEFAULT_WORKING_HOURS, useWorkCalendar, type WorkingNow, type WorkingSchedule, type WorkingSetting } from "../working-hours";

/** Days off named beside the box; the rest stand in its title. */
const NAMED = 90;

/** Two ways to write the same hours. */
const sameHours = (a: string, b: string) => { const [x, y] = [a, b].map(parseBusinessHours); return !("error" in x) && !("error" in y) && JSON.stringify(x.slots) === JSON.stringify(y.slots); };

/**
 * "Count working hours only" and its schedule (round LM-C8 in Timing; LM-C9 shared with the Process map). Round LM-C128:
 * ticked with the hours never changed, it takes those the log is worked in, and its days off count as such.
 */
export function WorkingHoursControl({ working, setWorking, schedule, clock }: {
  working: WorkingNow; setWorking: (next: WorkingSetting) => void; schedule: WorkingSchedule | null; clock: LogClock;
}) {
  const calendar = useWorkCalendar(), field = working.on ? businessHoursField(working.text) : null;
  const own = calendar.hours !== null && !sameHours(calendar.hours, working.text) ? calendar.hours : null, words = daysOffWords(calendar.daysOff), days = calendar.daysOff.length;
  return <div className={working.on ? "timing-working-hours on" : "timing-working-hours"}>
    <label className="checkbox-field"><input type="checkbox" checked={working.on} onChange={event => setWorking({ ...working, on: event.target.checked, ...(event.target.checked && own && working.text === DEFAULT_WORKING_HOURS ? { text: own } : {}) })} /> Count working hours only</label>
    {working.on && <>
      <input type="text" aria-label="Working hours" value={working.text} placeholder={DEFAULT_WORKING_HOURS} onChange={event => setWorking({ ...working, text: event.target.value })} />
      {own && <button type="button" className="btn-ghost" title={`Most of this log's work is done ${hoursWords(own)}`} onClick={() => setWorking({ ...working, text: own })}>Use this log's hours: {own}</button>}
      <small className={field?.error ? "business-hours-note timing-working-error" : "business-hours-note"} role={field?.error ? "alert" : undefined}>
        {field?.error ?? `${field?.words ?? ""}${clock.utc ? "" : `, on the log's clock (${clock.label})`}. Nights, weekends and other hours off count as 0${schedule ? `; a working day is ${Math.round(schedule.dayHours * 10) / 10} h` : ""}.`}
        {calendar.always && !field?.error && " This log is worked on around the clock, so its waits at night are waits too."}
      </small>
      {days > 0 && <label className="checkbox-field working-days-off" title={`Working days on which nothing was done: ${words}`}><input type="checkbox" checked={!working.everyDay} onChange={event => setWorking({ ...working, everyDay: !event.target.checked })} />
        <span>Leave out the {days === 1 ? "day" : `${days} days`} nobody worked: {words.length > NAMED ? `${words.slice(0, words.lastIndexOf(", ", NAMED))}, …` : words}</span></label>}
    </>}
  </div>;
}

const hoursWords = (text: string) => { const parsed = parseBusinessHours(text); return "error" in parsed ? text : businessHoursText(parsed.slots).replace(/ \([^)]*\)$/, ""); };
