import { TARGET_UNITS, targetAmount, type TargetSetting, type TargetUnit } from "../case-target";

/** Round LM-C68: the time cases should finish within, the same on Timing and Compare; the report holds it too. */
export function TargetControl({ setting, onChange, working }: { setting: TargetSetting; onChange: (next: TargetSetting) => void; /** Working hours are counted: a day is a working day. */ working: boolean }) {
  const wrong = setting.amount.trim() !== "" && targetAmount(setting.amount) === null;
  return <div className="timing-working-hours target-control">
    <label htmlFor="case-target">Cases should finish within</label>
    <input id="case-target" type="text" inputMode="decimal" className="target-amount" value={setting.amount} placeholder="no target" aria-invalid={wrong || undefined} onChange={(event) => onChange({ ...setting, amount: event.target.value })} />
    <select aria-label="Unit of the target" value={setting.unit} onChange={(event) => onChange({ ...setting, unit: event.target.value as TargetUnit })}>
      {TARGET_UNITS.map((unit) => <option key={unit} value={unit}>{working ? "working " : ""}{unit}</option>)}</select>
    {setting.amount !== "" && <button type="button" className="link-button" onClick={() => onChange({ ...setting, amount: "" })}>No target</button>}
    {wrong && <small className="business-hours-note timing-working-error" role="alert">Write the time as a number, such as 5 or 1.5.</small>}
  </div>;
}
