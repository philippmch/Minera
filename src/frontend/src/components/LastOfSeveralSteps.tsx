import { LAST_PART, lastOfSeveralSentence, lastOfSeveralTable, toldLast, type LastOfSeveral, type LastOne } from "../last-of-several";
import { shareText } from "../share-words";
import { withUnits } from "../unit-words";
import { TableExport } from "./TableExport";

const count = (n: number) => n.toLocaleString("en-US");

/** Round SV: which of the steps that go on side by side the next one waits for, and how much sooner it would come without that. */
export function LastOfSeveralSteps({ items, ids, names, duration, working, busy, onFilterCases, fileBase }: {
  items: readonly LastOfSeveral[]; ids: readonly string[]; names: readonly string[];
  duration: (seconds: number) => string; working: boolean; busy?: boolean;
  onFilterCases?: (ids: string[], keep: boolean, text: string) => void; fileBase?: string;
}) {
  const words = (to: number, step: number) => `cases in which “${names[step]}” is the last thing “${names[to]}” waits for`;
  const keep = (to: number, one: LastOne) => onFilterCases && one.ids.length > 0 && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the ${words(to, one.step)}, on every view`} aria-label={`Keep only the ${count(one.cases)} ${words(to, one.step)}`}
    onClick={() => onFilterCases(Array.from(one.ids, (index) => ids[index]), true, words(to, one.step))}>Keep</button>;
  return <div className="what-changed last-of-several">
    <div className="timing-table-head"><h3>{LAST_PART}</h3>{fileBase !== undefined && <TableExport excel={false} file={`${fileBase} - what a step waits for last`} label="what each step waits for" tables={() => [lastOfSeveralTable(items, names, working)]} />}</div>
    {toldLast(items).map((item) => <p key={item.to}>{lastOfSeveralSentence(item, names, duration).map((run, index) => typeof run === "string" ? withUnits(run) : <strong key={index}>{withUnits(run.b)}</strong>)}</p>)}
    <p className="query-intro">Steps that go on side by side before another one can begin. The last column of figures says how much sooner the cases that wait for more than one of them would go on, on average, if that one were there as soon as the others.</p>
    <div className="query-table-wrap"><table className="activity-table timing-waits"><thead><tr><th>Step</th><th>Waits for</th><th>Is the last in</th><th>Then later by, typically</th><th>Each case, on average</th><th><span className="visually-hidden">Keep these cases</span></th></tr></thead>
      <tbody>{items.flatMap(({ to, cases, from }) => from.map((one, at) => <tr key={`${to}-${one.step}`}><td>{at ? "" : names[to]}</td><td>{names[one.step]}</td><td title={`${count(one.cases)} of ${count(cases)} cases`}>{shareText(one.cases, cases)}</td><td>{one.cases ? duration(one.median) : "–"}</td><td>{one.cases ? duration(one.each) : "–"}</td><td>{keep(to, one)}</td></tr>))}</tbody></table></div>
  </div>;
}
