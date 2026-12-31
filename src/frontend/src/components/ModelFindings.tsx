import { useMemo, useState, type ReactNode } from "react";
import { breaches, brokenOverTimeSlices, brokenSentences } from "../broken-rules";
import type { RuleResult } from "../case-rules";
import type { ComparisonText } from "../compare";
import { durationWords } from "../duration-words";
import type { LogClock } from "../log-clock";
import { brokenAt, brokenWords, choiceName, choiceRule, choiceTables, fineWays, fineWayKey, foundOtherWords, foundWords, keptWords, strayCaseWords, waysWords, wayWords, type ChoiceTaken } from "../model-choices";
import { deadlineCaseWords, deadlineName, deadlinePicked, deadlineRule, deadlineTables, deadlineWords, setAside, type Deadline, type DeadlineKept } from "../model-deadlines";
import { handsPicked, handsTables, sameWords, whoWords, wrongWords, type ModelHands } from "../model-hands";
import { brokenByAny, ruleAside, saidRuleName, saidRulePicked, saidRuleTables, saidRuleWordsOf, type ModelRuleKept } from "../model-said-rules";
import { versionGroups, versionLines, versionNames, versionTables, type Versions } from "../model-versions";
import type { LogCases } from "../over-time";
import type { Trace } from "../types";
import { CaseLink } from "./CaseLink";
import type { CheckedLog } from "./CheckedCases";
import { PickActions, WhoseLines } from "./PickedCases";
import { TableExport } from "./TableExport";
import { withUnits } from "../unit-words";
import { useSliced } from "./useSliced";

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

const runs = (line: readonly ComparisonText[]) => line.map((run, at) => typeof run === "string" ? withUnits(run) : <strong key={at}>{withUnits(run.b)}</strong>);
/** Round RL: since when it is kept to better or worse, at the finding itself: it was only said once its cases were opened. */
function SinceWhen({ rule: make, of: { cases: { table }, clock, small } }: { rule: () => RuleResult; of: OfLog }) {
  const rule = useMemo(make, [make]), over = useSliced(() => brokenOverTimeSlices(rule, table, clock), [rule, table, clock], small), [line] = over ? brokenSentences(rule, null, over) : [];
  return line ? <span>{runs(line)}</span> : null;
}
const DeadlineSince = ({ one, of }: { one: DeadlineKept; of: OfLog }) => <SinceWhen rule={useMemo(() => () => deadlineRule(one, of.cases), [one, of.cases])} of={of} />;
const ChoiceSince = ({ one, of }: { one: ChoiceTaken; of: OfLog }) => <SinceWhen rule={useMemo(() => () => choiceRule(one), [one])} of={of} />;

/** Round RL: the drawing beside the one checked before it: what is another way in it, and which of the two the cases follow. */
export function ModelVersions({ versions, of, busy, onOther, onLeave }: { versions: Versions; of: OfLog; busy: boolean; /** Checks the other one again. */ onOther: () => void; onLeave: () => void }) {
  const { changes, fits } = versions, called = versionNames(versions), groups = versionGroups(versions), { traces, log } = of, lines = versionLines(versions);
  return <section className="panel conf-panel own-model" aria-label="Two versions of the model">
    <div className="panel-head"><h2>{called.own} beside {called.former}</h2>{(changes.length > 0 || groups.length > 0) && <TableExport copy={false} file={`${log.fileBase} - two versions of the model`} label="what the two versions of the model do not have alike, and which cases follow which" tables={() => versionTables(versions, traces)} />}</div>
    {lines.map((line, at) => <p key={at}>{runs(line)}</p>)}
    {!fits && <p>Check the cases against {called.former} too to see how many go which way.</p>}
    {groups.length > 0 && <ul className="rule-list">{groups.map(({ label, words, cases }) => <li key={label}><div className="rule-row"><p><strong>{label}</strong><span>{count(cases.length)} {cases.length === 1 ? "case" : "cases"}</span></p><span className="rule-actions"><PickActions words={words} cases={cases} of={traces.length} traces={traces} log={log} from="Conformance" what={cases.length === 1 ? "this one" : "these"} /></span></div></li>)}</ul>}
    {changes.length > 0 ? <div className="query-table-wrap"><table className="activity-table model-changes" aria-label="What changed between the two versions">
      <thead><tr><th>What changed</th><th>In {called.own}</th><th>In {called.former}</th></tr></thead>
      <tbody>{changes.map(({ kind, what, own, former }) => <tr key={`${kind} ${what} ${own} ${former}`}><td>{what}</td><td>{own}</td><td>{former}</td></tr>)}</tbody>
    </table></div> : <p>Their steps, lanes, times and choices are the same. What differs is how the arrows lead from one to the other, or only how it is drawn.</p>}
    <div className="query-actions"><button type="button" className="btn-ghost" disabled={busy} onClick={onOther}>{busy ? "Checking…" : `Check against ${versions.former.name === versions.own.name ? "the other one" : called.former}`}</button><button type="button" className="btn-ghost" disabled={busy} onClick={onLeave}>Leave the other version out</button></div>
  </section>;
}

/** Round RK: the times the drawing gives, and the cases that do not keep to them. `words`: how a time is said, in the units it is counted in. */
export function ModelDeadlines({ kept: all, of, busy, columns, words, onSetAside }: { kept: readonly DeadlineKept[]; of: OfLog; busy: boolean; columns: ReadonlyMap<string, string> | undefined; words: (deadline: Deadline) => (seconds: number) => string; onSetAside: (id: string, aside: boolean) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!all.length) return null;
  const { traces, cases, clock, small, log } = of, { names } = cases.table, aside = all.filter((one) => setAside({ columns }, one)), kept = all.filter((one) => !aside.includes(one)), broken = kept.filter((one) => one.broken.length).sort((a, b) => b.broken.length - a.broken.length);
  const wrong = new Set(broken.flatMap((one) => one.broken.map(({ index }) => index))).size;
  return <section className="panel conf-panel own-model" aria-label="The times the model gives">
    <div className="panel-head"><h2>{wrong ? `${count(wrong)} ${wrong === 1 ? "case does" : "cases do"} not keep to the times the model gives` : kept.length ? "The cases keep to the times the model gives" : "The times the model gives"}</h2>{kept.length > 0 && <TableExport copy={false} file={`${log.fileBase} - the model's times`} label="how many cases keep to each time the model gives, and each that does not" tables={() => deadlineTables(kept, traces, names)} />}</div>
    <ul className="rule-list">{[...broken, ...kept.filter((one) => !broken.includes(one))].map((one) => {
      const { deadline } = one, said = words(deadline), told = deadlineWords(one, said), shown = open === deadline.id, name = deadlineName(deadline), how = new Map(one.broken.map((own) => [own.index, own]));
      return <li key={deadline.id} className={one.broken.length ? "rule-broken" : "rule-kept"}>
        <div className="rule-row">
          <p><strong>{name}</strong>{told.broken.map((line) => <span key={line}><em>{line}</em></span>)}{told.line && <span>{told.line}</span>}{!shown && one.broken.length > 0 && <DeadlineSince one={one} of={of} />}</p>
          <span className="rule-actions">
            <button type="button" className="link-button" disabled={busy} title="Where the time is not meant as it is read here" onClick={() => { setOpen(null); onSetAside(deadline.id, true); }}>Leave out</button>
            {one.broken.length > 0 && <button type="button" className="btn-ghost" aria-expanded={shown} onClick={() => setOpen(shown ? null : deadline.id)}>{shown ? "Hide" : "Show the cases"}</button>}
          </span>
        </div>
        {shown && <Cases words={deadlinePicked(one)} found={one.broken.map(({ index }) => index)} of={of} header="What it does" says={(index) => deadlineCaseWords(how.get(index)!, names, said)}>
          <WhoseLines rule={deadlineRule(one, cases)} traces={traces} table={cases.table} clock={clock} small={small} does={["do not keep to it", "does not keep to it"]} />
        </Cases>}
      </li>;
    })}</ul>
    {aside.length > 0 && <p className="filters-hint">Left out: {aside.map((one, at) => <span key={one.deadline.id}>{at > 0 && ", "}{deadlineName(one.deadline)} <button type="button" className="link-button" disabled={busy} onClick={() => onSetAside(one.deadline.id, false)}>Count it</button></span>)}</p>}
  </section>;
}

/** Round RP: the rules the model says beside its steps, "Whoever registers an invoice may not approve it", and the cases that break them. */
export function ModelSaidRules({ kept: all, of, busy, columns, onSetAside }: { kept: readonly ModelRuleKept[]; of: OfLog; busy: boolean; columns: ReadonlyMap<string, string> | undefined; onSetAside: (id: string, aside: boolean) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!all.length) return null;
  const { traces, cases: { table }, clock, log } = of, aside = all.filter((one) => ruleAside({ columns }, one)), kept = all.filter((one) => !aside.includes(one)), broken = kept.filter(({ result }) => result.broken.length).sort((a, b) => b.result.broken.length - a.result.broken.length), wrong = brokenByAny(broken);
  return <section className="panel conf-panel own-model" aria-label="The rules the model gives">
    <div className="panel-head"><h2>{wrong ? `${count(wrong)} ${wrong === 1 ? "case breaks" : "cases break"} a rule the model gives` : kept.some(({ result }) => result.kept.met) ? "The cases keep to the rules the model gives" : "The rules the model gives"}</h2>{kept.length > 0 && <TableExport copy={false} file={`${log.fileBase} - the model's rules`} label="how many cases keep to each rule the model gives, and each that does not" tables={() => saidRuleTables(kept, traces, table, clock, durationWords(traces, clock, null))} />}</div>
    <ul className="rule-list">{[...broken, ...kept.filter((one) => !broken.includes(one))].map((one) => {
      const { id, result } = one, told = saidRuleWordsOf(one), shown = open === id, some = result.broken.length > 0;
      return <li key={id} className={some ? "rule-broken" : result.kept.met ? "rule-kept" : undefined}>
        <div className="rule-row">
          <p><strong>{saidRuleName(one)}</strong>{told.broken && <span><em>{told.broken}</em></span>}{told.line && <span>{told.line}</span>}{!shown && some && <SaidSince one={one} of={of} />}</p>
          <span className="rule-actions">
            <button type="button" className="link-button" disabled={busy} title="Where the rule is not meant as it is read here" onClick={() => { setOpen(null); onSetAside(id, true); }}>Leave out</button>
            {some && <button type="button" className="btn-ghost" aria-expanded={shown} onClick={() => setOpen(shown ? null : id)}>{shown ? "Hide" : "Show the cases"}</button>}
          </span>
        </div>
        {shown && <SaidCases one={one} of={of} />}
      </li>;
    })}</ul>
    {aside.length > 0 && <p className="filters-hint">Left out: {aside.map((one, at) => <span key={one.id}>{at > 0 && ", "}{saidRuleName(one)} <button type="button" className="link-button" disabled={busy} onClick={() => onSetAside(one.id, false)}>Count it</button></span>)}</p>}
  </section>;
}
function SaidCases({ one, of }: { one: ModelRuleKept; of: OfLog }) {
  const { result } = one, { traces, cases: { table }, clock, small } = of, found = useMemo(() => breaches(result, traces, table, durationWords(traces, clock, null)), [result, traces, table, clock]);
  const says = useMemo(() => new Map(found.map(({ index, what, who }) => [index, who && !what.includes(who) ? `${what} (${who})` : what])), [found]);
  return <Cases words={saidRulePicked(one)} found={found.map(({ index }) => index)} of={of} header="What happened" says={(index) => says.get(index) ?? ""}>
    <WhoseLines rule={result} traces={traces} table={table} clock={clock} small={small} does={["do not keep to it", "does not keep to it"]} />
  </Cases>;
}
const SaidSince = ({ one, of }: { one: ModelRuleKept; of: OfLog }) => <SinceWhen rule={useMemo(() => () => one.result, [one])} of={of} />;

/** Round RJ: which way the cases go at each choice of the model, and whether it is the one the model says. */
export function ModelChoices({ taken: all, of, busy, onColumn, onFine }: { /** Round RT: that cases do not go a way they should is fine, or is not after all. */ onFine?: (way: string, fine: boolean) => void; taken: readonly ChoiceTaken[]; of: OfLog; busy: boolean; onColumn: (choice: string, column: string) => void }) {
  const [open, setOpen] = useState<string | null>(null), taken = all.filter(({ choice }) => !choice.clock);
  if (!taken.length) return null;
  const { traces, cases: { table }, clock, small, log } = of, asked = taken.filter(({ kept }) => kept.length), broken = asked.filter((one) => brokenAt(one).length), strays = new Set(broken.flatMap(brokenAt)).size;
  const head = strays ? `${count(strays)} ${strays === 1 ? "case goes" : "cases go"} another way than the model says` : asked.length ? "Every choice is made as the model says" : "Which way the cases go at the model's choices";
  return <section className="panel conf-panel own-model" aria-label="The model's choices">
    <div className="panel-head"><h2>{head}</h2><TableExport copy={false} file={`${log.fileBase} - the model's choices`} label="how many cases go each way, and each that goes another than the model says" tables={() => choiceTables(taken, traces)} /></div>
    <ul className="rule-list">{[...broken, ...taken.filter((one) => !broken.includes(one))].map((one) => {
      const { choice, rule, columns, kept } = one, { broken: ways, line } = keptWords(one), wrong = brokenAt(one), shown = open === choice.id, name = choiceName(choice), { found } = one, others = `${choice.id} found`, astray = open === others;
      return <li key={choice.id} className={wrong.length ? "rule-broken" : kept.length ? "rule-kept" : undefined}>
        <div className="rule-row">
          <p><strong>{name}</strong>
            {ways.map(({ way, words, cases: own }) => <span key={way}><em>{words}</em>{onFine && <> <button type="button" className="link-button" disabled={busy} title="Where they may: they no longer count, here, in the report and on Compare" onClick={() => onFine(fineWayKey(choice.id, way), true)}>{own.length === 1 ? "That is fine" : "These are fine"}</button></>}</span>)}
            {fineWays(one).map(({ way, words }) => <span key={`fine ${way}`}>{words}, taken as fine. <button type="button" className="link-button" disabled={busy} onClick={() => onFine?.(fineWayKey(choice.id, way), false)}>Count them again</button></span>)}
            {line && <span>{line}</span>}
            <span>{waysWords(one)}</span>
            {found && <span>{foundWords(one)}{found.other.length > 0 && <> <button type="button" className="link-button" aria-expanded={astray} onClick={() => setOpen(astray ? null : others)}>{astray ? "Hide" : `Show the ${found.other.length === 1 ? "one that goes" : `${count(found.other.length)} that go`} otherwise`}</button></>}</span>}
            {!shown && wrong.length > 0 && <ChoiceSince one={one} of={of} />}</p>
          <span className="rule-actions">
            {columns.length > 0 && <label className="own-choice-by">Decided by <select value={rule?.id ?? ""} disabled={busy} aria-label={`The column that decides ${name}`} onChange={(change) => { setOpen(null); onColumn(choice.id, change.target.value); }}>{columns.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}<option value="">no column of the log</option></select></label>}
            {wrong.length > 0 && <button type="button" className="btn-ghost" aria-expanded={shown} onClick={() => setOpen(shown ? null : choice.id)}>{shown ? "Hide" : "Show the cases"}</button>}
          </span>
        </div>
        {astray && found && <Cases words={foundOtherWords(one)} found={found.other} of={of} header="The way it goes" says={(index) => `${found.label} ${found.has(index)}: ${choice.branches.filter((_, way) => one.ways[index] >> way & 1).map(wayWords).join(" and ")}`} />}
        {shown && <Cases words={ways.length === 1 ? brokenWords(one, ways[0].way) : brokenWords(one, null)} found={wrong} of={of} header="The way it goes" says={(index) => strayCaseWords(one, index)}>
          <WhoseLines rule={choiceRule(one)} traces={traces} table={table} clock={clock} small={small} does={["go another way", "goes another way"]} />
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
