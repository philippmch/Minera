import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { EVERYDAY_TOOLS, REFERENCE_TOOLS, groupTools, searchTools, type ToolGroup, type ToolId, type ToolSpec } from "../tools";
import { BrandMark, LOG_FILE_ACCEPT, PaletteShortcut, ThemeToggle } from "./ui";
import { combinedStandIn } from "../combined-log";
import { mineProgressText, mineWaitText, type MineProgress } from "../mine-progress";

interface LandingProps {
  onOpenFile: (file: File) => void;
  /** Round LM-C27: the files of a folder picked with the folder picker (each with its webkitRelativePath). */
  onOpenFolder?: (files: File[]) => void;
  /** Round LM-C72: the text on the clipboard, taken with the paste button (Ctrl+V needs none). */
  onPasteText?: (text: string) => void;
  onLoadSample: () => void;
  onLoadOcelSample: () => void;
  onLoadClaimsSample: () => void;
  onOpenTool?: (tool: ToolId) => void;
  onOpenPalette?: () => void;
  error: string | null;
  /** Offered with a column-not-found error: opens the same file in Source inspector to choose its columns. */
  onOpenInInspector?: () => void;
  /** Round LM-C7: another way on from the error (a sample of a log too large for the backend). */
  errorAction?: ReactNode;
  mining: boolean;
  /** Round LM-C173: what is being opened ("Opening tickets.csv…"). */
  miningLabel?: string;
  /** Stops the load in progress; shown as a Cancel button while mining. */
  onCancel?: () => void;
  /** The backend's progress on this load's mine (GET /api/mine-progress), while mining. */
  progress?: MineProgress | null;
  /** A load this page canceled whose mine the backend is still stopping. */
  stopping?: boolean;
  /** A CSV whose columns the person still has to name (shown in place of an error). */
  columnPicker?: ReactNode;
  /** The log last opened in this browser, offered again (last-log.ts). */
  reopen?: { name: string; detail: string; onReopen: () => void; onForget: () => void };
  /** Round LM-C72: the logs opened before it. */
  earlier?: readonly { id: string; name: string; detail: string }[];
  onReopenEarlier?: (id: string) => void;
  onForgetEarlier?: (id: string) => void;
}

const SAMPLES = [
  { key: "claims", title: "Insurance claims", detail: "900 claims · 4,786 steps", text: "Some take far too long: see which, and why" },
  { key: "ocel", title: "A web shop", detail: "240 orders · items, packages, invoices", text: "Follow several things at once (object-centric)" },
  { key: "sample", title: "Order to cash", detail: "320 orders · 13 steps", text: "A plain log: case, step, time, department" },
] as const;

export function Landing({ onOpenFile, onOpenFolder, onPasteText, onLoadSample, onLoadOcelSample, onLoadClaimsSample, onOpenTool, onOpenPalette, error, onOpenInInspector, errorAction, mining, miningLabel = "Mining the event log…", onCancel, progress, stopping, columnPicker, reopen, earlier = [], onReopenEarlier, onForgetEarlier }: LandingProps) {
  const [query, setQuery] = useState("");
  const groups = useMemo(() => groupTools(searchTools(query, EVERYDAY_TOOLS)), [query]);
  const reference = useMemo(() => groupTools(searchTools(query, REFERENCE_TOOLS)), [query]);
  const searching = query.trim().length > 0;
  const loaders = { sample: onLoadSample, ocel: onLoadOcelSample, claims: onLoadClaimsSample };
  // The Cancel button (and the disabled pickers) leave focus on the body when a
  // load stops on this page; the drop zone takes it back.
  const dropInput = useRef<HTMLInputElement>(null);
  const wasMining = useRef(mining);
  useEffect(() => {
    if (wasMining.current && !mining && (!document.activeElement || document.activeElement === document.body)) dropInput.current?.focus();
    wasMining.current = mining;
  }, [mining]);
  // Round LM-C172: with a file's columns to check, the page is about them: on a laptop the button that opens the log
  // was below the welcome and the drop zone, out of sight.
  const picking = !!columnPicker && !mining && !(stopping && !error);
  // Round LM-C173: and while a log is read, about that log: the samples and tools stood there greyed out, the line that
  // says how far it is between them.
  const alone = picking || mining;
  return (
    <div className={alone ? "landing picking" : "landing"}>
      <header className="landing-bar reveal">
        <span className="brand">
          <BrandMark className="brand-mark" />
          <span className="brand-name">Minera</span>
          <span className="brand-tagline">process intelligence</span>
        </span>
        <span className="landing-bar-actions">
          {onOpenPalette && (
            <button className="sidebar-search landing-search" onClick={onOpenPalette}>
              <span>Search tools</span>
              <PaletteShortcut />
            </button>
          )}
          <ThemeToggle />
        </span>
      </header>

      <main className="landing-main">
      <section className="landing-hero">
        {/* The page's own heading while a log's columns are checked or it is read, for a screen reader. */}
        {alone && <h1 className="visually-hidden">Open a log</h1>}
        {!alone && <div className="landing-copy reveal">
          <h1 className="landing-title">Mine your processes locally.</h1>
          <p className="landing-lede">
            Open what your ticket system, ERP or spreadsheet recorded and see how the work really runs: the ways
            cases take, where they wait and what goes wrong. Your files stay on this computer.
          </p>
        </div>}

        {!mining && <div className="landing-drop-area">
        <label className="landing-drop reveal">
          <input
            ref={dropInput}
            type="file"
            accept={LOG_FILE_ACCEPT}
            multiple
            onChange={(event) => {
              // Round LM-C9: several exports of one log (a file a month) open as one log.
              const files = Array.from(event.target.files ?? []);
              const file = files.length > 1 ? combinedStandIn(files) : files[0];
              if (file) onOpenFile(file);
              event.target.value = "";
            }}
          />
          <BrandMark className="landing-drop-mark" />
          <span className="landing-drop-title">
            {/* Round LM-C295: nothing can be dropped with a finger. */}
            <span className="with-mouse">{picking ? "Another file? Drop it here, or click to browse" : "Drop an event log here"}</span>
            <span className="with-finger">{picking ? "Choose another file" : "Choose an event log"}</span>
          </span>
          {!picking && <span className="landing-drop-sub">
            <span className="with-mouse">or click to browse · </span>CSV, Excel, Access, PDF, XES, JSON and more, also several files of one log at once
          </span>}
        </label>
        {!picking && (onOpenFolder || onPasteText) && <div className="landing-other-ways">
          {onOpenFolder && <FolderPicker onFolder={onOpenFolder} />}
          {onPasteText && <PasteButton onText={onPasteText} />}
        </div>}
        </div>}

        {mining
          ? <div className="landing-error landing-reading" role="status">{miningLabel} <MiningProgress progress={progress} />{onCancel && <button className="btn-ghost landing-cancel" onClick={onCancel}>Cancel</button>}</div>
          : stopping && !error ? <div className="landing-error landing-status" role="status">{STOPPING_TEXT}</div>
          : columnPicker ? <div className="landing-error">{columnPicker}</div>
          : error && <div className="error-banner landing-error" role="alert">{error}{onOpenInInspector && <> <button className="btn-ghost landing-inspect" onClick={onOpenInInspector}>Open in Source inspector</button></>}{errorAction}</div>}

        {(reopen || earlier.length > 0) && !alone && (
          <div className="landing-reopen reveal" aria-label="Last log">
            <span className="section-label">Pick up where you left off</span>
            {reopen && <div className="landing-reopen-row">
              <button className="landing-sample landing-reopen-open" onClick={reopen.onReopen}>
                <span className="landing-sample-title">{reopen.name}</span>
                <span className="landing-sample-detail">{reopen.detail}</span>
                <span className="landing-sample-action">Open it again, with its filters and view →</span>
              </button>
              <button className="btn-ghost landing-reopen-forget" onClick={reopen.onForget} title="Remove the copy this browser keeps, and your notes on its cases">Forget</button>
            </div>}
            {earlier.length > 0 && <ul className="landing-earlier" aria-label="Logs opened before">
              {earlier.map((log) => <li key={log.id}>
                <button type="button" className="link-button" onClick={() => onReopenEarlier?.(log.id)} title={`Open ${log.name} again, with its filters and view`}>{log.name}</button>
                <span>{log.detail}</span>
                <button type="button" className="btn-ghost landing-reopen-forget" aria-label={`Forget ${log.name}`} onClick={() => onForgetEarlier?.(log.id)} title="Remove the copy this browser keeps, and your notes on its cases">Forget</button>
              </li>)}
            </ul>}
          </div>
        )}

        {!alone && <div className="landing-samples reveal" aria-label="Sample data">
          <span className="section-label">Or start from a sample</span>
          <div className="landing-sample-grid">
            {SAMPLES.map((sample) => (
              <button key={sample.key} className="landing-sample" onClick={loaders[sample.key]}>
                <span className="landing-sample-title">{sample.title}</span>
                <span className="landing-sample-detail">{sample.detail}</span>
                <span className="landing-sample-action">{sample.text} →</span>
              </button>
            ))}
          </div>
        </div>}
      </section>

      {!alone && <WhatToOpen />}

      {onOpenTool && !alone && (
        <section className="landing-tools reveal" aria-labelledby="landing-tools-title">
          <div className="landing-tools-head">
            <div>
              <h2 id="landing-tools-title">Tools that work without an open log</h2>
              <p>Each tool takes its own files, so you can align a log against a model, convert a model or simulate one directly.</p>
            </div>
            <input
              className="landing-tools-filter"
              type="search"
              placeholder="Filter tools"
              aria-label="Filter tools"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <ToolGroups groups={groups} onOpenTool={onOpenTool} />
          {reference.length > 0 && (
            <details className="landing-reference" key={searching ? "search" : "browse"} open={searching || undefined}>
              <summary>
                <span className="landing-reference-title">Reference API workbenches</span>
                <span className="landing-reference-hint">One workbench per reference call, with every option exposed as JSON. Meant for parity checks and exact reproductions.</span>
              </summary>
              <ToolGroups groups={reference} onOpenTool={onOpenTool} />
            </details>
          )}
          {!groups.length && !reference.length && <p className="landing-tools-empty">No tool matches “{query}”.</p>}
        </section>
      )}
      </main>

    </div>
  );
}

/**
 * Round LM-C351: what a file must hold, shown instead of told: the words "event log" say nothing to who opens one for
 * the first time, and what stood here was a line of column names at the very end of the page.
 */
function WhatToOpen() {
  return (
    <section className="landing-what reveal" aria-labelledby="landing-what-title">
      <div>
        <h2 id="landing-what-title">What to open</h2>
        <p>
          A table with <b>a row for each step</b>: which case it belongs to, what was done and when. A case is whatever
          goes through the process: an order, a ticket, a patient. Who did it, amounts, regions and any other column
          help to find causes.
        </p>
        <p>
          The columns can have any name and order: you check them before the log opens. Lists with a row for each case
          and a date for each step open too.{" "}
          <a href={`${import.meta.env.BASE_URL}sample_event_log.csv`} download="minera-example.csv">Download an example (CSV)</a>
        </p>
        <details>
          <summary>All kinds of files</summary>
          <p>
            Tables: CSV and text with any separator, Excel (.xlsx, .xls), .ods, Parquet, JSON, Word and PDF tables, databases
            (Access, SQLite, .sql dumps, dBase), files of R, SPSS, Stata and Python (.rds, .sav, .dta, .feather). Event logs: XES, MXML, OCEL, exports of <code>minera_export</code>. Also program and web server logs, mailboxes (.mbox) and
            calendars (.ics), and a .zip of any of them. Several exports of one log, a file a month, say, open as one.
          </p>
        </details>
      </div>
      <table className="landing-example">
        <caption className="visually-hidden">An example of such a table</caption>
        <thead><tr><th>Order</th><th>Step</th><th>Time</th><th className="landing-example-more">Region</th></tr></thead>
        <tbody>
          {EXAMPLE_ROWS.map(([order, step, time, region]) => <tr key={order + step}><td>{order}</td><td>{step}</td><td>{time}</td><td className="landing-example-more">{region}</td></tr>)}
        </tbody>
      </table>
    </section>
  );
}

const EXAMPLE_ROWS = [
  ["1041", "Order received", "2026-03-02 09:14", "North"],
  ["1041", "Payment checked", "2026-03-02 15:40", "North"],
  ["1042", "Order received", "2026-03-03 08:05", "South"],
  ["1041", "Shipped", "2026-03-04 11:30", "North"],
  ["1042", "Cancelled", "2026-03-06 16:20", "South"],
] as const;

/**
 * Round LM-C27: a folder of exports (a file a month, an unpacked download)
 * opened by picking the folder, for browsers and desktops where it cannot be
 * dropped.
 */
function FolderPicker({ onFolder }: { onFolder: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  // webkitdirectory is not a React prop: set on the element.
  useEffect(() => { input.current?.setAttribute("webkitdirectory", ""); }, []);
  return (
    <label className="landing-folder reveal">
      <input ref={input} type="file" multiple className="visually-hidden" aria-label="Open a folder of exports"
        onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; onFolder(files); }} />
      <span>or open a folder</span> <span className="landing-folder-hint">(its log, or the files of one export as one log)</span>
    </label>
  );
}

/**
 * Round LM-C72: rows copied in a spreadsheet opened as a log. Ctrl+V does it anywhere on the page; the button is for
 * those who look for one, and says so where the browser keeps the clipboard to itself.
 */
function PasteButton({ onText }: { onText: (text: string) => void }) {
  const [refused, setRefused] = useState(false);
  const paste = async () => {
    try { if (!navigator.clipboard?.readText) throw new Error("no clipboard"); const text = await navigator.clipboard.readText(); setRefused(false); onText(text); }
    catch { setRefused(true); }
  };
  return (
    <span className="landing-paste reveal">
      <button type="button" className="link-button" onClick={() => void paste()}>or paste a table</button>{" "}
      <span className="landing-folder-hint" role={refused ? "status" : undefined}>{refused ? `The browser does not hand over the clipboard: press ${/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘V" : "Ctrl+V"} here instead.` : "(rows copied in Excel or Google Sheets, or a chat's messages)"}</span>
    </span>
  );
}

function ToolGroups({ groups, onOpenTool }: { groups: { group: ToolGroup; tools: ToolSpec[] }[]; onOpenTool: (tool: ToolId) => void }) {
  return (
    <>
      {groups.map(({ group, tools }) => (
        <div className="tool-group" key={group.id}>
          <div className="tool-group-head">
            <h3>{group.title}</h3>
            <span>{group.blurb}</span>
          </div>
          <div className="tool-grid">
            {tools.map((tool) => (
              <button key={tool.id} className="tool-card" onClick={() => onOpenTool(tool.id)}>
                <span className="tool-card-title">{tool.title}</span>
                <span className="tool-card-summary">{tool.summary}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

const STOPPING_TEXT = "Stopping the canceled mine…";

/** The running mine's stage, stage count and elapsed time; nothing until the backend reports this mine (a canceled
 * mine of this tab that still holds the backend while it stops is named instead). */
export function MiningProgress({ progress }: { progress?: MineProgress | null }) {
  const text = mineProgressText(progress ?? null);
  const wait = text ? null : mineWaitText(progress ?? null);
  if (wait) return <span className="mine-wait">{wait}</span>;
  if (!text || !progress) return null;
  const total = progress.stagesTotal ?? undefined;
  return (
    <span className="landing-progress">
      {total !== undefined && progress.stagesDone !== undefined && (
        <progress className="landing-progress-bar" max={total} value={Math.min(progress.stagesDone, total)} aria-label="Mining stages done" />
      )}
      <span className="landing-progress-text">{progress.canceling ? `Stopping… ${text}` : text}</span>
    </span>
  );
}

/**
 * The load in progress while a log is open (another file or a re-mine): what it is, the backend's stage line and a
 * Cancel button; after a cancel, while the backend still stops that mine, a plain "stopping" line.
 */
export function MiningStatusBar({ label, progress, onCancel }: { label: string | null; progress?: MineProgress | null; onCancel?: () => void }) {
  return (
    <div className="mining-status" role="status">
      <span className="mining-status-label">{label ?? STOPPING_TEXT}</span>
      {label !== null && <MiningProgress progress={progress} />}
      {onCancel && <button className="btn-ghost landing-cancel" onClick={onCancel}>Cancel</button>}
    </div>
  );
}
