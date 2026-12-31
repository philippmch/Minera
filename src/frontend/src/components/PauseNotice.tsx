import { useMemo, useState } from "react";
import type { ActivityStat, MineraExport, Trace } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { EACH_DAY, newCaseText, pausesOffered } from "../csv-visits";
import { burstSlices, casesKeptWhole, keepCasesWhole, pauseCounts, type PauseCounts } from "../log-pauses";
import { roundSlices, type Rounds } from "../log-rounds";
import { casesOfLogSlices } from "../flat-cases";
import { everyWords, rhythmRoundSlices } from "../rhythm";
import { helpedByCases } from "../finding-help";
import { known, SLICED_EVENTS, type Slices } from "../slices";
import { cutName } from "../display-label";
import { findStartSource } from "../step-durations";
import { noProcess } from "../booked-hours";
import { useSliced } from "./useSliced";

const casesText = (count: number) => `${count.toLocaleString("en-US")} case${count === 1 ? "" : "s"}`;
/** What the menu holds for a step that begins a round, beside the minutes of a pause. */
const ROUND = "round ", OFFERED = 8;

function PauseOptions({ counts, never, chosen }: { counts: PauseCounts | null; never?: string; chosen: string }) {
  const made = (count: number | undefined) => count === undefined ? "" : ` (${casesText(count)})`;
  return <>
    {never !== undefined && <option value="">{never}{made(counts?.whole)}</option>}
    {pausesOffered(counts?.cases, counts?.whole, chosen === "" ? undefined : Number(chosen)).map((minutes) => <option key={minutes} value={minutes}>{newCaseText(minutes)}{made(counts?.cases.get(minutes))}</option>)}
    <option value={EACH_DAY}>{newCaseText(EACH_DAY)}{made(counts?.cases.get(EACH_DAY))}</option>
  </>;
}
const RoundOptions = ({ rounds, names }: { rounds: Rounds; names: readonly ActivityStat[] }) => <>{rounds.starts.slice(0, OFFERED).map(({ step, cases }) =>
  <option key={step} value={ROUND + step}>with each “{cutName(names[step].name)}” ({casesText(cases)})</option>)}</>;

/** Round LM-C94: the pause the open log's cases were made by, and another one without going through the column picker. */
export function PauseSelect({ data, pause, of, filtered = false, onApply, onRounds }: {
  data: MineraExport; pause: number;
  /** Whose events a case has; null for the log as a whole, undefined where the file does not name it (its own cases). */
  of: string | null | undefined;
  /** The open log lacks events, so no pause's cases can be counted. */
  filtered?: boolean; onApply: (pause: number | undefined) => void;
  /** Round LM-C149: a machine at work without a pause: a new case can start with the step that begins a round. */
  onRounds?: (step: string) => void;
}) {
  const traces = loadedTraces(useTraces(data, !filtered)), start = useMemo(() => findStartSource(traces), [traces]);
  const counts = useSliced(() => pauseCounts(traces, start, true), [traces, start], data.event_count <= SLICED_EVENTS);
  const rounds = useSliced(() => roundSlices(traces, data.activities.map(({ name }) => name), true), [traces], data.event_count <= SLICED_EVENTS);
  const [chosen, setChosen] = useState(String(pause));
  const apply = () => { if (chosen.startsWith(ROUND)) onRounds?.(data.activities[Number(chosen.slice(ROUND.length))].name); else onApply(chosen === "" ? undefined : Number(chosen)); };
  return (
    <span className="pause-select">
      <label>A new case starts{" "}
        <select value={chosen} onChange={(event) => setChosen(event.target.value)}>
          {onRounds && !filtered && rounds && <RoundOptions rounds={rounds} names={data.activities} />}
          <PauseOptions counts={filtered || !traces.length ? null : counts} never={of === null ? undefined : of === undefined ? "never: the cases of the file" : `never: all events of one ${of} are a case`} chosen={chosen} />
        </select>
      </label>
      {chosen !== String(pause) && <button type="button" className="lifecycle-steps-action" onClick={apply}>Read again</button>}
    </span>
  );
}

/** Round LM-C149: whether the cases hold one round after another, known before their bursts are told. */
function* roundsFound(find: () => Slices<Rounds | null>): Slices<{ rounds: Rounds | null }> { return { rounds: yield* find() }; }

/**
 * Round LM-C152: whether the cases of the log `log` are such rounds, one after another, and left so; null until it is
 * known. A machine's case does not stop early nor still run: where its last round breaks off says nothing.
 */
export function useManyRounds(traces: readonly Trace[], names: readonly string[], log: string, small: boolean): boolean | null {
  const looked = useSliced(() => traces.length ? roundsFound(() => helpedByCases("rounds", traces, () => roundSlices(traces, names))) : known(null), [traces, names], small);
  // Round LM-C271: nor does a project whose hours are booked: "2 cases were probably still running. Leave them out" was half of an agency's work.
  return looked && (looked.rounds !== null && !casesKeptWhole(log) || noProcess(traces));
}

/**
 * Round LM-C94: a log with one case for all that someone ever did, whose steps come in bursts: a new case can start after a pause.
 * Round LM-C149: or for all that a machine ever made, one round after another: a new case can start with each.
 */
export function BurstsNotice({ data, of, log, split = false, onApply, onRounds }: {
  data: MineraExport; /** The case column of a table. */ of?: string; log: string;
  /** Its cases were made of pauses already: only rounds within them are looked for. */ split?: boolean;
  onApply: (pause: number) => void; /** `whole`: rounds alone, without what comes before the first. */ onRounds: (step: string, whole?: boolean) => void;
}) {
  const [kept, setKept] = useState(() => casesKeptWhole(log)), [chosen, setChosen] = useState<string | null>(null);
  const traces = loadedTraces(useTraces(data, !kept)), start = useMemo(() => findStartSource(traces), [traces]), names = data.activities;
  const bursts = useSliced(() => split ? known(null) : helpedByCases("bursts", traces, () => burstSlices(traces, start)), [traces, start, split], data.event_count <= SLICED_EVENTS);
  const looked = useSliced(() => roundsFound(() => helpedByCases("rounds", traces, () => roundSlices(traces, names.map(({ name }) => name)))), [traces], data.event_count <= SLICED_EVENTS), rounds = looked?.rounds;
  // Round RX: contracts billed every month begin and end with steps of their own, and are no machine's rounds, but each month can be looked at by itself.
  const rhythm = useSliced(function* () { return looked && !rounds && !bursts && traces.length ? yield* rhythmRoundSlices(yield* casesOfLogSlices(traces, names.map(({ name }) => name))) : null; }, [looked, rounds, bursts, traces], data.event_count <= SLICED_EVENTS);
  // Round LM-C271: the hours booked on a project come day by day, and are no visits of it.
  if (kept || !looked || !rounds && !bursts && !rhythm || noProcess(traces)) return null;
  if (rhythm && !rounds && !bursts) { const step = names[rhythm.step].name, every = everyWords(rhythm); return (
    <div className="lifecycle-steps-notice bursts-notice" role="status">
      <p>
        <strong>“{cutName(step)}” comes {every} in each case,</strong> typically {rhythm.times.toLocaleString("en-US")} times. With a new case for each round, the {casesText(rhythm.whole)}{of ? <> (one for each “{of}”)</> : ""} are
        read as {rhythm.rounds.toLocaleString("en-US")}: the map and the variants show how one round goes, and “In short” which rounds go otherwise.{rhythm.before > 0 && <> What comes before the first one is left out then.</>}
      </p>
      <div className="query-actions">
        <button type="button" className="lifecycle-steps-action" onClick={() => onRounds(step, true)}>A new case with each “{cutName(step)}”</button>
        <button type="button" className="btn-ghost" onClick={() => { keepCasesWhole(log); setKept(true); }}>Keep them whole</button>
      </div>
    </div>
  ); }
  const whole = (rounds ?? bursts)!.whole, picked = chosen ?? (rounds ? `${ROUND}${rounds.starts[0].step}` : String(bursts!.pause));
  return (
    <div className="lifecycle-steps-notice bursts-notice" role="status">
      {rounds ? <p>
        <strong>Each case goes through the same steps again and again.</strong> The {casesText(whole)}{of ? <> (one for each “{of}”)</> : ""} {whole === 1 ? "begins" : "begin"} anew with “{cutName(names[rounds.starts[0].step].name)}” {rounds.starts[0].cases.toLocaleString("en-US")} times.
        With a new case for each round, the map and the variants show how one round goes, and Timing how long it takes.
      </p> : <p>
        <strong>Each case may hold several.</strong> The {casesText(whole)}{of ? <> (one for each “{of}”)</> : ""} come back again and again: their steps come in {bursts!.bursts.toLocaleString("en-US")} bursts,
        and after a pause they mostly begin and end as they did before. With a new case for each burst, the map and the variants show how one visit, shift or session goes.
      </p>}
      <div className="query-actions">
        <label className="pause-select">A new case starts{" "}
          <select value={picked} onChange={(event) => setChosen(event.target.value)}>
            {rounds && <RoundOptions rounds={rounds} names={names} />}
            {bursts && <PauseOptions counts={bursts} chosen={picked} />}
          </select>
        </label>
        <button type="button" className="lifecycle-steps-action" onClick={() => { if (picked.startsWith(ROUND)) onRounds(names[Number(picked.slice(ROUND.length))].name); else onApply(Number(picked)); }}>Split the cases</button>
        <button type="button" className="btn-ghost" onClick={() => { keepCasesWhole(log); setKept(true); }}>Keep them whole</button>
      </div>
    </div>
  );
}
