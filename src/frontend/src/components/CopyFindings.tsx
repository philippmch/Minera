import { useContext, useEffect, useRef, useState } from "react";
import { logDateOnly } from "../attribute-breakdown";
import { findingsToPaste, type FindingsPart } from "../findings-copy";
import { dataClock, logSpan } from "../log-clock";
import { useLoadedTraces } from "../mine-traces";
import { shownLogName } from "../opened-log-file";
import { reportAbout } from "../report";
import { copyRich } from "../sheet-export";
import { LogShownContext } from "./LogShown";

/** Round LM-C381: copies the sentences beside it as text, without their buttons, and which log and filters they are of. */
export function CopyFindings({ title, parts, label }: { title: string; /** Called on a click. */ parts: () => readonly FindingsPart[]; /** What is copied, for the button's title. */ label: string }) {
  const log = useContext(LogShownContext), traces = useLoadedTraces(log?.data ?? null), [said, setSaid] = useState<{ text: string; failed?: true } | null>(null), timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    let told: typeof said;
    try {
      const clock = log && dataClock(log.data), about = log && clock ? reportAbout({ ...log, clock, span: logSpan(log.data, traces), dateOnly: logDateOnly(traces, clock), filters: [...log.filters] }, shownLogName(log.data.dataset), new Date()) : [];
      const made = findingsToPaste(title, parts(), about);
      await copyRich(made);
      told = { text: `Copied ${made.lines} line${made.lines === 1 ? "" : "s"}: paste ${made.lines === 1 ? "it" : "them"} into a mail or a document.` };
    } catch (cause) { told = { text: `Could not copy: ${cause instanceof Error ? cause.message : String(cause)}`, failed: true }; }
    setSaid(told);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSaid(null), 5000);
  };
  return <span className="copy-findings">
    <button type="button" className="btn-ghost" title={`Copy ${label} as text, to send on`} onClick={() => void copy()}>Copy as text</button>
    {said && <span className={said.failed ? "pnml-error" : "table-export-note"} role={said.failed ? "alert" : "status"}>{said.text}</span>}
  </span>;
}
