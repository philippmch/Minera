import { useMemo, useState, type ReactNode } from "react";
import type { LogClock } from "../log-clock";
import { brokenAt, brokenWords, choiceName, choiceRule, choiceTables, keptWords, waysWords, wayWords, type ChoiceTaken } from "../model-choices";
import { handsPicked, handsTables, sameWords, whoWords, wrongWords, type ModelHands } from "../model-hands";
import type { LogCases } from "../over-time";
import type { Trace } from "../types";
import { CaseLink } from "./CaseLink";
import type { CheckedLog } from "./CheckedCases";
import { PickActions, WhoseLines } from "./PickedCases";
import { TableExport } from "./TableExport";

const count = (value: number) => value.toLocaleString("en-US");
const SHOWN = 10, MORE = 40, LINES = 4;

interface OfLog { cases: LogCases; traces: readonly Trace[]; log: CheckedLog; clock: LogClock; small: boolean; }

/** Cases a finding is about: what can be done with them, and the first of them. */
function Cases({ words, found, of: { traces, log }, header, says, children }: { words: string; found: readonly number[]; of: OfLog; header: string; says: (index: number) => string; children?: ReactNode }) {
  const [shown, setShown] = useState(SHOWN);
  return <div className="rule-cases">
    {children}
    <div className="query-actions"><PickActions words={words} cases={found} of={traces.length} traces={traces} log={log} from="Conformance" what={found.length === 1 ? "this case" : `these ${count(found.length)}`} /></div>
    <div className="query-table-wrap"><table className="activity-table" aria-label={`The ${words}`}>
      <thead><tr><th>Case</th><th>{header}</th></tr></thead>
      <tbody>{found.slice(0, shown).map((index) => <tr key={index}><td><CaseLink id={traces[index].case_id} from={`the ${words}, on Conformance`} /></td><td>{says(index)}</td></tr>)}</tbody>
    </table></div>
    {found.length > shown && <p className="filters-hint">and {count(found.length - shown)} more <button type="button" className="link-button" onClick={() => setShown(shown + MORE)}>Show more</button></p>}
  </div>;
}

/** Round RJ: which way the cases go at each choice of the model, and whether it is the one the model says. */
export function ModelChoices({ taken, of, busy, onColumn }: { taken: readonly ChoiceTaken[]; of: OfLog; busy: boolean; onColumn: (choice: string, column: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!taken.length) return null;
  const { traces, cases: { table, running }, clock, small, log } = of, asked = taken.filter(({ kept }) => kept.length), broken = asked.filter((one) => brokenAt(one).length), most = [...broken].sort((a, b) => brokenAt(b).length - brokenAt(a).length)[0];
  const head = most ? `${count(brokenAt(most).length)} ${brokenAt(most).length === 1 ? "case goes" : "cases go"} another way than the model says` : asked.length ? "Every choice is made as the model says" : "Which way the cases go at the model's choices";
  return <section className="panel conf-panel own-model" aria-label="The model's choices">
    <div className="panel-head"><h2>{head}</h2><TableExport copy={false} file={`${log.fileBase} - the model's choices`} label="how many cases go each way, and each that goes another than the model says" tables={() => choiceTables(taken, traces)} /></div>
    <ul className="rule-list">{[...broken, ...taken.filter((one) => !broken.includes(one))].map((one) => {
      const { choice, rule, columns, kept } = one, { broken: ways, line } = keptWords(one), wrong = brokenAt(one), shown = open === choice.id, name = choiceName(choice);
      return <li key={choice.id} className={wrong.length ? "rule-broken" : kept.length ? "rule-kept" : undefined}>
        <div className="rule-row">
          <p><strong>{name}</strong>
            {ways.map(({ way, words }) => <span key={way}><em>{words}</em></span>)}
            {line && <span>{line}</span>}
            <span>{waysWords(one)}</span></p>
          <span className="rule-actions">
            {columns.length > 0 && <label className="own-choice-by">Decided by <select value={rule?.id ?? ""} disabled={busy} aria-label={`The column that decides ${name}`} onChange={(change) => { setOpen(null); onColumn(choice.id, change.target.value); }}>{columns.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}<option value="">no column of the log</option></select></label>}
            {wrong.length > 0 && <button type="button" className="btn-ghost" aria-expanded={shown} onClick={() => setOpen(shown ? null : choice.id)}>{shown ? "Hide" : "Show the cases"}</button>}
          </span>
        </div>
        {shown && <Cases words={ways.length === 1 ? brokenWords(one, ways[0].way) : brokenWords(one, null)} found={wrong} of={of} header="The way it goes" says={(index) => `${rule!.label} ${rule!.has(index)}: ${choice.branches.filter((_, way) => one.ways[index] >> way & 1).map(wayWords).join(" and ")}, not ${wayWords(choice.branches[rule!.want[index]])}`}>
          <WhoseLines rule={choiceRule(one, running)} traces={traces} table={table} clock={clock} small={small} does={["go another way", "goes another way"]} />
        </Cases>}
      </li>;
    })}</ul>
  </section>;
}

/** Round RJ: who does the steps of each lane, and who works in two of them. */
export function ModelLanes({ hands, of }: { hands: ModelHands; of: OfLog }) {
  const [open, setOpen] = useState<number | null>(null), [all, setAll] = useState(false), { traces, log } = of, { lanes, wrong, same, roles } = hands;
  const found = useMemo(() => [...wrong.map((one) => ({ one, words: wrongWords(one) })), ...same.map((one) => ({ one, words: sameWords(one) }))], [wrong, same]);
  if (!lanes.some(({ who }) => who.length)) return null;
  const elsewhere = new Set(wrong.flatMap(({ cases }) => cases)).size;
  return <section className="panel conf-panel own-model" aria-label="Who works in the model's lanes">
    <div className="panel-head"><h2>{elsewhere ? `In ${count(elsewhere)} ${elsewhere === 1 ? "case" : "cases"} a step is done in another lane than drawn` : roles ? "Every step is done in the lane it is drawn in" : "Who works in the model's lanes"}</h2><TableExport copy={false} file={`${log.fileBase} - the model's lanes`} label="who does the steps of each lane, and the cases across them" tables={() => handsTables(hands, traces)} /></div>
    {found.length > 0 && <ul className="rule-list">{(all ? found : found.slice(0, LINES)).map(({ one, words }, at) => <li key={at} className={"by" in one ? "rule-broken" : undefined}>
      <div className="rule-row"><p>{words}.</p><span className="rule-actions"><button type="button" className="btn-ghost" aria-expanded={open === at} onClick={() => setOpen(open === at ? null : at)}>{open === at ? "Hide" : "Show the cases"}</button></span></div>
      {open === at && <Cases words={handsPicked(one)} found={one.cases} of={of} header="Who did what" says={(index) => handsOf(of.cases, index)} />}
    </li>)}</ul>}
    {!roles && !same.length && hands.able > 0 && lanes.length > 1 && <p>No one works in two of the lanes in the same case: of the {count(hands.able)} cases with work of people in several lanes, each lane was somebody else's.</p>}
    {!all && found.length > LINES && <p><button type="button" className="link-button" onClick={() => setAll(true)}>{count(found.length - LINES)} more</button></p>}
    <div className="query-table-wrap"><table className="activity-table own-lanes">
      <thead><tr><th>Lane</th><th>Its steps in the log</th><th>Who does them</th></tr></thead>
      <tbody>{lanes.map((lane) => <tr key={lane.lane}><td>{lane.lane}</td><td>{lane.steps.join(", ")}</td><td>{lane.who.length ? whoWords(lane) : "nobody named"}{lane.nobody > 0 && lane.who.length > 0 && <small> · nobody named {count(lane.nobody)}×</small>}</td></tr>)}</tbody>
    </table></div>
  </section>;
}
/** "Check papers: H. Adler; Second vote: C. Maas": who did the steps of a case. */
function handsOf({ table: { names, offsets, steps, people } }: LogCases, index: number): string {
  const said: string[] = [];
  for (let at = offsets[index]; at < offsets[index + 1]; at++) { const who = people ? people.of[at] : -1, words = who < 0 ? "" : `${names[steps[at]]}: ${(people!.spelled ?? people!.names)[who]}`; if (words && !said.includes(words)) said.push(words); }
  return said.join("; ");
}
