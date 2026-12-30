import { useEffect, useMemo, useRef, useState } from "react";
import { useCaseTargets } from "../case-target";
import { shownLogName } from "../opened-log-file";
import { wholeFlatCases } from "../flat-cases";
import { besideTheRest, inShort, inShortSoFar, inShortSoon, type SummaryItem } from "../report";
import { foundBefore, soonFindingSlices } from "../report-findings";
import { tooManySteps } from "../finding-help";
import { known, SLICED_EVENTS } from "../slices";
import { readStored, writeStored } from "../storage";
import { VIEWS } from "../tools";
import { oddLines } from "../usual-lines";
import type { BreakdownFilterRequest } from "../attribute-breakdown";
import type { FoundCases } from "../finding-cases";
import type { MineraExport, Trace } from "../types";
import { openAtPart } from "./PageSections";
import { TooManySteps } from "./TooManySteps";
import { useOddCases } from "./useOddCases";
import { useReportFindings } from "./useReportFindings";
import { useSliced } from "./useSliced";
import { withUnits } from "../unit-words";

/** Kept in the browser: whoever closes it once has it closed for the next log too. */
const CLOSED_KEY = "minera.inShortClosed";
/** A log of more events has it worked out on a click: it goes through every case a dozen times. Round NP: 3.1 million events have its first lines 3 s after their cases. Round PG: 6.8 million have all of it 22 s after them, with 10 GB for the page and the server. */
const AT_ONCE_EVENTS = 8_000_000;
/** Round NG: on a log of more events than this it comes after all else the page works out (it waited for a click, and was not seen). */
const QUIET_EVENTS = 250_000;
/** Round LM-C259: and on one of more events than this its lines come one after the other. Those of 13,087 loans came all at once, after five seconds of "Looking for what stands out". */
const LINE_BY_LINE = 50_000;
/** What the page itself works out comes first on a log of some size (ms); most of it is used again here. */
const AFTER_THE_PAGE = 1000;

/**
 * Round LM-C135: a log opened on its list of cases, and what is worth knowing of it (since when cases take longer, where
 * they wait) stood on Timing or in the report, for whoever went there. The first things of it are said at the top now,
 * each with the view that has its figures.
 */
export function InShort({ data, traces, logSpan, allCases, filters = NONE, filtered, wholeId, stoppedFiltered, onFilter, busy = false }: {
  data: MineraExport; traces: readonly Trace[]; logSpan?: readonly [number, number] | null; allCases: number | null; /** The filters in words. */ filters?: readonly string[]; filtered: boolean; wholeId?: string; stoppedFiltered: boolean;
  /** Round LM-C253: keeps the cases a sentence is about. */ onFilter?: (request: BreakdownFilterRequest) => void; busy?: boolean;
}) {
  const [open, setOpen] = useState(() => readStored(CLOSED_KEY) !== "1"), [asked, setAsked] = useState(false), [painted, setPainted] = useState(() => foundBefore(traces));
  // The page first, then this.
  useEffect(() => { if (painted) return; const timer = window.setTimeout(() => setPainted(true), data.event_count < SLICED_EVENTS ? 0 : AFTER_THE_PAGE); return () => window.clearTimeout(timer); }, [data.event_count, painted]);
  const wanted = open && (asked || data.event_count <= AT_ONCE_EVENTS);
  // Round PE: and of the filtered cases of a big log: they are held against all of it, and nothing was said of them for four to eight seconds.
  const many = tooManySteps(data), soonWanted = wanted && !many && (data.event_count > LINE_BY_LINE || filtered && (wholeFlatCases(wholeId)?.steps.length ?? 0) > QUIET_EVENTS);
  const { request, each, beside, findings } = useReportFindings({ data, traces, ready: wanted && painted, logSpan, filters, allCases, stoppedFiltered, filtered, wholeId, map: null, mapNote: null, small: false, lines: soonWanted, compares: soonWanted && filtered ? true : wanted && painted, quietly: data.event_count > QUIET_EVENTS });
  const [, setTargets] = useCaseTargets(shownLogName(data.dataset));
  const said = useMemo(() => findings && !many && inShort(findings), [findings, many]), few = useMemo(() => findings && many ? inShortSoon(findings) : null, [findings, many]);
  // Round NI: what a big log can say at once stands there while the rest is looked for. Filtered cases are told of beside the others first.
  const { working } = request, apart = useMemo(() => beside ? besideTheRest({ ...beside, filters }) : [], [beside, filters.join("\n")]); // eslint-disable-line react-hooks/exhaustive-deps
  const usual = soonWanted && beside !== undefined && !apart.length;
  const soon = useSliced(() => usual ? soonFindingSlices(request) : known(null), [usual, data, traces, working.on && working], false, "first");
  const first = useMemo(() => apart.length ? apart : soon ? inShortSoon(soon) : [], [apart, soon]);
  // Round PC: and each further line once it is found, below those before it: they came all at once, ten seconds and more after the first two.
  const lines = useRef<{ first: readonly SummaryItem[]; items: SummaryItem[] }>({ first, items: first });
  const before = useMemo(() => { if (lines.current.first !== first) lines.current = { first, items: first }; return each && beside !== undefined ? lines.current.items = inShortSoFar({ ...each, ...beside }, lines.current.items) : lines.current.items; }, [first, each, beside]);
  // Round QL: whose cases leave the usual way or take unusually long. Of a filter's cases it is told how they differ from the rest.
  const odd = useOddCases({ data, traces, wanted: said !== null && said !== false && !filtered, logEnd: logSpan?.[1] ?? null }), oddly = useMemo(() => said ? oddLines(odd, said.shown) : [], [odd, said]);
  const keep = onFilter && ((cases: FoundCases) => onFilter(cases.request(traces)));
  if (said && !said.shown.length && !oddly.length) return null;
  return (
    <details className="panel in-short reveal" open={open} aria-label="In short" onToggle={(event) => {
      const now = event.currentTarget.open;
      if (now !== open) { setOpen(now); writeStored(CLOSED_KEY, now ? "" : "1"); }
    }}>
      <summary><h2>In short</h2></summary>
      {said ? <>
        <Sentences items={[...said.shown, ...oddly]} hold={setTargets} keep={keep} busy={busy} />
        <p className="in-short-more"><a href="#/view/report">{said.more ? `${said.more} more in the report` : "The whole report"}</a></p>
      </> : few ? <>
        {few.length > 0 && <Sentences items={few} hold={setTargets} keep={keep} busy={busy} />}
        <TooManySteps data={data} />
      </> : wanted ? <>
        <p className="empty-note" role="status">{before.length ? "Looking for what else stands out…" : "Looking for what stands out…"}</p>
        {before.length > 0 && <Sentences items={before} hold={setTargets} keep={keep} busy={busy} />}
      </>
        : <p><button type="button" className="btn-ghost" onClick={() => setAsked(true)}>Find what stands out</button></p>}
    </details>
  );
}
const NONE: readonly string[] = [];

/** What was found, a line each, with the view that has its figures. */
function Sentences({ items, hold: holdTo, keep, busy }: { items: readonly SummaryItem[]; hold: (targets: NonNullable<SummaryItem["hold"]>) => void; keep?: (cases: FoundCases) => void; busy: boolean }) {
  return (
    <ul className="compare-sentences">{items.map(({ at, text, hold, cases }, index) => (
      <li key={index}>{text.map((run, place) => typeof run === "string" ? withUnits(run) : <strong key={place}>{withUnits(run.b)}</strong>)}{" "}
        {at!.view !== "log" && <a href={`#/view/${at!.view}`} onClick={(event) => { if (at!.part && !event.ctrlKey && !event.metaKey && !event.shiftKey) openAtPart(at!.part); }}>{VIEWS.find(({ id }) => id === at!.view)!.title}</a>}
        {/* Round LM-C253: "Timing" led to a page where the sentence had to be found again before its cases could be kept. */}
        {keep && cases && <button type="button" className="link-button in-short-keep" disabled={busy} title={`Filter the log to the ${cases.words}, on every view. Undo brings the others back.`} onClick={() => keep(cases)}>{cases.count === 1 ? "Keep only that one" : `Keep only those ${cases.count.toLocaleString("en-US")}`}</button>}
        {hold && <button type="button" className="btn-ghost" title="Sets it as a target: Timing then says who is late, by how much and since when, Compare which groups are, and the report has it too" onClick={() => holdTo(hold)}>Hold cases to it</button>}</li>))}</ul>
  );
}
