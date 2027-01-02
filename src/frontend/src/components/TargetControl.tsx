import { useMemo, useState } from "react";
import type { CaseColumn, CaseColumns } from "../case-columns";
import { stepOfDate } from "../case-dates";
import { onlyOfOpen } from "../csv-deals";
import { columnLabel, MOST_TARGETS, NO_TARGET, TARGET_UNITS, targetAmount, usualUnit, withDueTarget, type TargetSetting, type TargetUnit, type TimeLimit } from "../case-target";
import type { FlatCases } from "../flat-cases";

const count = (value: number) => value.toLocaleString("en-US");
const wrong = ({ amount }: TimeLimit) => amount.trim() !== "" && targetAmount(amount) === null;

/** An amount and its unit; `of` names what it is for. */
function LimitFields({ limit, onChange, working, of, placeholder, id }: { limit: TimeLimit; onChange: (next: TimeLimit) => void; working: boolean; of: string; placeholder: string; id?: string }) {
  return <>
    <input id={id} type="text" inputMode="decimal" className="target-amount" aria-label={`Target ${of}`} value={limit.amount} placeholder={placeholder} aria-invalid={wrong(limit) || undefined} onChange={(event) => onChange({ ...limit, amount: event.target.value })} />
    <select aria-label={`Unit of the target ${of}`} value={limit.unit} onChange={(event) => onChange({ ...limit, unit: event.target.value as TargetUnit })}>
      {TARGET_UNITS.map((unit) => <option key={unit} value={unit}>{working ? "working " : ""}{unit}</option>)}</select>
  </>;
}

/** Round LM-C69: a time of its own for each value of a column (a critical ticket within 4 hours, the others within 5 days). */
function OwnLimits({ setting, column, onChange, working }: { setting: TargetSetting; column: CaseColumn; onChange: (next: TargetSetting) => void; working: boolean }) {
  const cases = useMemo(() => { const counts = new Int32Array(256); for (const place of column.of) counts[place]++; return counts; }, [column]);
  const rest = targetAmount(setting.amount) === null ? "no target" : "as the others";
  return <div className="target-own" role="group" aria-label={`Targets by ${column.label}`}>{column.values.map((value, place) => <div key={value} className="target-own-value">
    <span className="target-own-name" title={value}>{value}<small>{count(cases[place])} {cases[place] === 1 ? "case" : "cases"}</small></span>
    <span><LimitFields limit={setting.own?.[value] ?? { amount: "", unit: setting.unit }} working={working} of={`for ${column.label} ${value}`} placeholder={rest}
      onChange={(limit) => { const { [value]: _, ...others } = setting.own ?? {}; onChange({ ...setting, own: limit.amount === "" && limit.unit === setting.unit ? others : { ...others, [value]: limit } }); }} /></span>
  </div>)}</div>;
}

/**
 * Round LM-C68: the time cases should finish within, the same on Timing and Compare; the report holds it too.
 * Round LM-C69: also from one step to another, and different by a column. Round LM-C70: or by a date of each case.
 */
/** The deadline a log names that no target is set by yet, and the targets with it. */
export function dueTargetOffered(table: FlatCases, settings: readonly TargetSetting[]): { label: string; add: () => readonly TargetSetting[] } | null {
  const found = settings.length < MOST_TARGETS ? [...table.dates ?? []].find(([id, date]) => !date.begins && date.named && !settings.some((setting) => setting.due === id) && !onlyOfOpen(date)) : undefined;
  return found ? { label: found[1].label, add: () => withDueTarget(settings, found[0], stepOfDate(found[1], table)) } : null;
}

export function TargetControl({ settings, onChange, working, steps, columns, table }: {
  /** The first is the whole case's. */
  settings: readonly TargetSetting[]; onChange: (next: readonly TargetSetting[]) => void;
  /** Working hours are counted: a day is a working day. */
  working: boolean;
  steps: readonly { name: string }[];
  columns?: CaseColumns;
  /** The cases shown, with their dates. */
  table?: FlatCases;
}) {
  const names = useMemo(() => [...new Set(steps.map((step) => step.name))].sort((a, b) => a.localeCompare(b)), [steps]);
  const change = (place: number, next: TargetSetting) => onChange(settings.map((setting, index) => index === place ? next : setting));
  const byField = (setting: TargetSetting, place: number) => {
    const known = [...columns ?? []].filter(([, column]) => column.tells);
    if (!known.length && !setting.by) return null;
    return <label className="target-by">{setting.by ? "different by" : "the same for"}{" "}<select value={setting.by ?? ""} onChange={(event) => { const { by: _by, own: _own, ...rest } = setting; change(place, event.target.value ? { ...rest, by: event.target.value, own: {} } : rest); }}>
      <option value="">{setting.by ? "(the same for all cases)" : "all cases"}</option>
      {setting.by && !columns?.get(setting.by)?.tells && <option value={setting.by}>{columnLabel(setting.by)}</option>}
      <optgroup label="Different by">{known.map(([id, column]) => <option key={id} value={id}>{column.label}</option>)}</optgroup></select></label>;
  };
  const below = (setting: TargetSetting, place: number) => {
    const column = setting.by ? columns?.get(setting.by) : undefined;
    return <>
      {column && <OwnLimits setting={setting} column={column} working={working} onChange={(next) => change(place, next)} />}
      {(wrong(setting) || Object.values(setting.own ?? {}).some(wrong)) && <small className="business-hours-note timing-working-error" role="alert">Write the time as a number, such as 5 or 1.5.</small>}
    </>;
  };
  // Round LM-C140: an order is delivered within half an hour, and the field asked for days. As long as nothing is set the
  // unit is the one the cases are told in.
  const [picked, setPicked] = useState(false), usual = useMemo(() => table ? usualUnit(table) : NO_TARGET.unit, [table]);
  const whole = !picked && settings[0].amount === "" && !settings[0].by && settings[0].unit === NO_TARGET.unit ? { ...settings[0], unit: usual } : settings[0];
  // The log's deadlines no target is set by yet: the first is offered by its name.
  const dates = [...table?.dates ?? []].filter(([id, { begins }]) => !begins || settings.some((setting) => setting.due === id)), offered = useMemo(() => table ? dueTargetOffered(table, settings) : null, [table, settings]);
  const dueRow = (setting: TargetSetting, place: number) => {
    const { step: held, ...ends } = setting, label = columnLabel(setting.due!);
    return <div key={place} className="timing-working-hours target-control" role="group" aria-label={`${held || "The end of the case"} by ${label}`}>
      <select className="target-step" aria-label={`Target ${place + 1}: what is due`} value={held ?? ""} onChange={(event) => change(place, event.target.value ? { ...ends, step: event.target.value } : ends)}>
        <option value="">Cases should finish</option>
        <optgroup label="Cases should get to">{held && !names.includes(held) && <option value={held}>{held} (not among these cases)</option>}{names.map((name) => <option key={name} value={name}>{name}</option>)}</optgroup></select>
      <span>by their</span>
      <select aria-label={`Target ${place + 1}: date`} value={setting.due} onChange={(event) => change(place, { ...setting, due: event.target.value })}>
        {!table?.dates?.has(setting.due!) && <option value={setting.due}>{label} (not in this log)</option>}
        {dates.map(([id, date]) => <option key={id} value={id}>{date.label}</option>)}</select>
      <button type="button" className="link-button" aria-label={`Remove the target by ${label}`} onClick={() => onChange(settings.filter((_, at) => at !== place))}>Remove</button>
    </div>;
  };
  return <div className="target-controls">
    <div className="timing-working-hours target-control">
      <label htmlFor="case-target">Cases should finish within</label>
      <LimitFields id="case-target" limit={whole} working={working} of="for the whole case" placeholder="no target" onChange={(limit) => { setPicked(true); change(0, { ...whole, ...limit }); }} />
      {(whole.amount !== "" || whole.by) && byField(whole, 0)}
      {(whole.amount !== "" || whole.by) && <button type="button" className="link-button" onClick={() => change(0, { ...NO_TARGET, unit: whole.unit })}>No target</button>}
      {below(whole, 0)}
    </div>
    {settings.slice(1).map((setting, index) => {
      if (setting.due !== undefined) return dueRow(setting, index + 1);
      const place = index + 1, [from, to] = setting.span ?? ["", ""], span = `from ${from || "a step"} to ${to || "another"}`;
      const step = (label: string, value: string, pick: (name: string) => void) => <select className="target-step" aria-label={label} value={value} onChange={(event) => pick(event.target.value)}>
        <option value="">pick a step</option>{value && !names.includes(value) && <option value={value}>{value} (not among these cases)</option>}{names.map((name) => <option key={name} value={name}>{name}</option>)}</select>;
      return <div key={place} className="timing-working-hours target-control" role="group" aria-label={`Time ${span}`}>
        <span>From</span>{step(`Target ${place + 1}: from step`, from, (name) => change(place, { ...setting, span: [name, to] }))}
        <span>to</span>{step(`Target ${place + 1}: to step`, to, (name) => change(place, { ...setting, span: [from, name] }))}
        <span>within</span><LimitFields limit={setting} working={working} of={span} placeholder="time" onChange={(limit) => change(place, { ...setting, ...limit })} />
        {byField(setting, place)}
        <button type="button" className="link-button" aria-label={`Remove the target ${span}`} onClick={() => onChange(settings.filter((_, at) => at !== place))}>Remove</button>
        {below(setting, place)}
      </div>;
    })}
    {offered && <button type="button" className="link-button target-add" title={`How many cases are done by their ${offered.label}, and how late the others are; also per month and group on Compare, and in the report`}
      onClick={() => onChange(offered.add())}>Hold cases to their “{offered.label}”</button>}
    {settings.length < MOST_TARGETS && names.length > 1 && <button type="button" className="link-button target-add" title="Such as a first reply within 4 hours: the time from the first time a case reaches one step to the first time it reaches another after it"
      onClick={() => onChange([...settings, { amount: "", unit: "hours", span: ["", ""] }])}>Add a target from one step to another</button>}
  </div>;
}
