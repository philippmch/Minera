import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useCaseTargets } from "../case-target";
import { shownLogName } from "../opened-log-file";
import { wholeFlatCases } from "../flat-cases";
import { besideTheRest, inShort, inShortParts, inShortSoFar, inShortSoon, LATE_PART, type SummaryItem } from "../report";
import { foundBefore, soonFindingSlices } from "../report-findings";
import { tooManySteps } from "../finding-help";
import { known, SLICED_EVENTS } from "../slices";
import { readStored, writeStored } from "../storage";
import { useRemedies, type Remedy } from "../remedies";
import { VIEWS } from "../tools";
import { oddLines } from "../usual-lines";
import type { BreakdownFilterRequest } from "../attribute-breakdown";
import type { FoundCases } from "../finding-cases";
import type { FindingsPart } from "../findings-copy";
import type { MineraExport, Trace } from "../types";
import { CopyFindings } from "./CopyFindings";
import { KeepCommonStepsContext } from "./CommonStepsOffer";
import { KeepMainSteps } from "./MainStepsOffer";
import { openAtPart } from "./PageSections";
import { TooManySteps } from "./TooManySteps";
import { useOddCases, useWayBeside } from "./useOddCases";
import { useReportFindings } from "./useReportFindings";
import { useSinceHeadline } from "./RemediesSince";
import { useSliced } from "./useSliced";
import { spoken } from "../spoken";

/** Kept in the browser: whoever closes it once has it closed for the next log too. */
const CLOSED_KEY = "minera.inShortClosed";
/** A log of more events has it worked out on a click: it goes through every case a dozen times. Round NP: 3.1 million events have its first lines 3 s after their cases. Round PG: 6.8 million have all of it 22 s after them, with 10 GB for the page and the server. */
const AT_ONCE_EVENTS = 8_000_000;
/** Round NG: on a log of more events than this it comes after all else the page works out (it waited for a click, and was not seen). */
const QUIET_EVENTS = 250_000;
/** Round LM-C259: and on one of more events than this its lines come one after the other. Those of 13,087 loans came all at once, after five seconds of "Looking for what stands out". */
const LINE_BY_LINE = 50_000;
/** Round RA: the two things a log can say at once (its most common path, where the time goes) stand there on everyday logs too: 1,400 orders said nothing for two seconds. The lines between wait for all of them there: one that stood for a second and then went into a fuller one is read twice. */
const FIRST_AT_ONCE = 5_000;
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
  const many = tooManySteps(data), soonWanted = wanted && !many && (data.event_count > FIRST_AT_ONCE || filtered && (wholeFlatCases(wholeId)?.steps.length ?? 0) > QUIET_EVENTS);
  const { request, each, beside, findings } = useReportFindings({ data, traces, ready: wanted && painted, logSpan, filters, allCases, stoppedFiltered, filtered, wholeId, map: null, mapNote: null, small: false, lines: soonWanted && data.event_count > LINE_BY_LINE, compares: soonWanted && filtered ? true : wanted && painted, quietly: data.event_count > QUIET_EVENTS });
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
  const odd = useOddCases({ data, traces, wanted: said !== null && said !== false && !filtered, logEnd: logSpan?.[1] ?? null }), besideWay = useWayBeside({ traces, whole: filtered ? wholeFlatCases(wholeId) : null, wanted: said !== null && said !== false && filtered });
  const oddly = useMemo(() => said ? [...oddLines(odd, said.shown, { traces, names: data.activities.map(({ name }) => name) }), ...(besideWay ? [besideWay] : [])] : [], [odd, said, besideWay, traces, data.activities]);
  const keep = onFilter && ((cases: FoundCases) => onFilter(cases.request(traces)));
  // Round LM-C377: what was proposed with an earlier export comes first: whether it has come about is what this one was opened for.
  const [remedies] = useRemedies(shownLogName(data.dataset)), since = useSinceHeadline({ data, remedies: wanted && painted ? remedies : NO_REMEDIES, filtered, wholeId }), proposed: SummaryItem[] = since ? [{ at: { view: "improve" }, text: since }] : [];
  if (said && !said.shown.length && !oddly.length && !proposed.length) return null;
  return (
    <details className="panel in-short reveal" open={open} aria-label="In short" onToggle={(event) => {
      const now = event.currentTarget.open;
      if (now !== open) { setOpen(now); writeStored(CLOSED_KEY, now ? "" : "1"); }
    }}>
      <summary><h2>In short</h2></summary>
      {said ? <>
        <Parts items={[...proposed, ...said.shown, ...oddly]} hold={setTargets} keep={keep} busy={busy} />
        <p className="in-short-more"><a href="#/view/report">{said.more ? `${said.more} more in the report` : "The whole report"}</a>{" "}
          <CopyFindings title={`What stands out in ${shownLogName(data.dataset)}`} label="these findings" parts={() => pasteParts([...proposed, ...said.shown, ...oddly])} /></p>
      </> : few ? <>
        {few.length > 0 && <Sentences items={few} hold={setTargets} keep={keep} busy={busy} />}
        <TooManySteps data={data} />
      </> : wanted ? <>
        {before.length > 0 ? <Parts items={before} hold={setTargets} keep={keep} busy={busy} looking /> : <p className="empty-note" role="status">Looking for what stands out…</p>}
      </>
        : <p><button type="button" className="btn-ghost" onClick={() => setAsked(true)}>Find what stands out</button></p>}
    </details>
  );
}
const NONE: readonly string[] = [], NO_REMEDIES: readonly Remedy[] = [];

/** The same lines as `Parts` shows, those folded away too. */
function pasteParts(items: readonly SummaryItem[]): FindingsPart[] {
  const { usual, apart } = inShortParts(items), lines = (own: readonly SummaryItem[]) => own.map(({ text }) => text);
  return usual.length && apart.length ? [{ lines: lines(apart) }, { heading: "How it usually goes", lines: lines(usual) }] : [{ lines: lines(items) }];
}

interface Acts { items: readonly SummaryItem[]; hold: (targets: NonNullable<SummaryItem["hold"]>) => void; keep?: (cases: FoundCases) => void; busy: boolean }
/** What stands out before the rest of it is folded; one line more is not worth a click. */
const FIRST = 6;

/**
 * Round QM: ten lines in a row, in which "89% end with “Citizen informed”" and "73% take the most common path" stood between what is amiss.
 * How the process goes stands beside what stands out in it, and only the first of the latter are open.
 */
export function Parts({ items, looking = false, ...acts }: Acts & { /** The rest is being looked for. */ looking?: boolean }) {
  const [all, setAll] = useState(false), { usual, apart } = useMemo(() => inShortParts(items), [items]), folds = !all && apart.length > FIRST + 1;
  const status = looking && <p className="empty-note" role="status">{apart.length ? "Looking for what else stands out…" : "Looking for what stands out…"}</p>;
  if (!usual.length || !apart.length && !looking) return <>{status}<Sentences items={items} {...acts} /></>;
  return (
    <div className="in-short-parts">
      <section aria-label="What stands out"><h3 className="in-short-part">What stands out</h3>
        {status}
        {apart.length > 0 && <Sentences items={apart} first={folds ? FIRST : undefined} {...acts} />}
        {folds && <button type="button" className="link-button in-short-rest" onClick={() => setAll(true)}>Show {apart.length - FIRST} more</button>}
      </section>
      <section aria-label="How it usually goes"><h3 className="in-short-part">How it usually goes</h3><Sentences items={usual} {...acts} /></section>
    </div>
  );
}

/** Whether a line tells of late cases, which Timing says more about. */
const late = (at: SummaryItem["at"], cases: FoundCases | undefined): boolean => at?.part === LATE_PART && cases !== undefined;

/** What was found, a line each, with the view that has its figures; those after the `first` ones are there on paper only. */
function Sentences({ items, hold: holdTo, keep, busy, first = items.length }: Acts & { first?: number }) {
  const offer = useContext(KeepCommonStepsContext);
  return (
    <ul className="compare-sentences">{items.map(({ at, text, hold, cases, parts, steps, once, since }, index) => (
      <li key={index} className={index < first ? undefined : "in-short-folded"}>{text.map((run, place) => typeof run === "string" ? spoken(run) : <strong key={place}>{spoken(run.b)}</strong>)}{" "}
        {/* Round LM-C381: "Hold cases to it" stood there for whoever wanted to know why, and took the button and half of the sentence away without a word. */}
        {at!.view !== "log" && <a href={`#/view/${at!.view}`} title={late(at, cases) && hold ? "Holds the log to these dates: Timing then shows how late they are and what the late ones have in common, and Compare and the report go by them too. “Remove” on Timing ends it." : undefined}
          onClick={(event) => { if (late(at, cases) && hold) holdTo(hold); if (at!.part && !event.ctrlKey && !event.metaKey && !event.shiftKey) openAtPart(at!.part); }}>{late(at, cases) ? cases!.count === 1 ? "Why is it late?" : "Why are they late?" : VIEWS.find(({ id }) => id === at!.view)!.title}</a>}
        {since && offer?.since && <button type="button" className="link-button in-short-keep" title="The cases started since then beside those before, on Compare: how long they take, their steps and paths" onClick={() => offer.since!(since)}>Compare with before</button>}
        {/* Round LM-C253: "Timing" led to a page where the sentence had to be found again before its cases could be kept. */}
        {keep && cases && <button type="button" className="link-button in-short-keep" disabled={busy} title={`Filter the log to the ${cases.words}, on every view. Undo brings the others back.`} onClick={() => keep(cases)}>{cases.count === 1 ? "Keep only that one" : `Keep only those ${cases.count.toLocaleString("en-US")}`}</button>}
        {keep && parts?.map(({ name, cases: own }) => <button key={name} type="button" className="link-button in-short-keep" disabled={busy} title={`Filter the log to the ${own.words}, on every view. Undo brings the others back.`} onClick={() => keep(own)}>{`Keep “${name}” (${own.count.toLocaleString("en-US")})`}</button>)}
        {steps && <>{" "}<KeepMainSteps of={steps} plain /></>}
        {once && offer?.once && <button type="button" className="link-button in-short-keep" disabled={offer.busy} title="Filters the log: of a step several times in a row only the first is kept, on every view. Undo brings the others back." onClick={offer.once}>Count them once</button>}
        {hold && !late(at, cases) && <button type="button" className="btn-ghost" title="Sets it as a target: Timing then says who is late, by how much and since when, Compare which groups are, and the report has it too" onClick={() => holdTo(hold)}>Hold cases to it</button>}</li>))}</ul>
  );
}
