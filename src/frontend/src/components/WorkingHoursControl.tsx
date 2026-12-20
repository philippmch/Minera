import { businessHoursField } from "../business-hours";
import type { LogClock } from "../log-clock";
import { DEFAULT_WORKING_HOURS, type WorkingSchedule, type WorkingSetting } from "../working-hours";

/** "Count working hours only" and its schedule (round LM-C8 in Timing; LM-C9 shared with the Process map). */
export function WorkingHoursControl({ working, setWorking, schedule, clock }: {
  working: WorkingSetting; setWorking: (next: WorkingSetting) => void; schedule: WorkingSchedule | null; clock: LogClock;
}) {
  const field = working.on ? businessHoursField(working.text) : null;
  return <div className="timing-working-hours">
    <label className="checkbox-field"><input type="checkbox" checked={working.on} onChange={event => setWorking({ ...working, on: event.target.checked })} /> Count working hours only</label>
    {working.on && <>
      <input type="text" aria-label="Working hours" value={working.text} placeholder={DEFAULT_WORKING_HOURS} onChange={event => setWorking({ ...working, text: event.target.value })} />
      <small className={field?.error ? "business-hours-note timing-working-error" : "business-hours-note"} role={field?.error ? "alert" : undefined}>
        {field?.error ?? `${field?.words ?? ""}${clock.utc ? "" : `, on the log's clock (${clock.label})`}. Nights, weekends and other hours off count as 0${schedule ? `; a working day is ${Math.round(schedule.dayHours * 10) / 10} h` : ""}.`}
      </small>
    </>}
  </div>;
}
