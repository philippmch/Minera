import { useContext, useEffect, useRef, useState } from "react";
import { downloadBlob } from "../download";
import { copiesLater, copyText, copyTextLater, tableTsv, tableTsvSlices, xlsxBlob, type SheetTable, type WorkbookCover } from "../sheet-export";
import { inSlices, wholly, type Slices } from "../slices";
import { useLoadedTraces } from "../mine-traces";
import { countsInDays, sheetInDays } from "../sheet-days";
import type { Trace } from "../types";
import { sheetWords, tableCoverSlices } from "../workbook-cover";
import { workingHours } from "../working-hours";
import { LogShownContext } from "./LogShown";

/** Rows copied before the button could say that it is at it. */
const COPIED_AT_ONCE = 5_000;
const copiedText = (rows: number) => `Copied ${rows.toLocaleString("en-US")} row${rows === 1 ? "" : "s"} and the header: paste them into a sheet.`;
/** The tables as they leave the app: of a log whose cases take weeks with their durations in days (round LM-C293). */
function* leaving(made: SheetTable[] | Slices<SheetTable[]>, traces: readonly Trace[]): Slices<SheetTable[]> {
  const all = Array.isArray(made) ? made : yield* made;
  return (yield* countsInDays(traces)) ? all.map(sheetInDays) : all;
}
/** The first of the tables as text to paste. */
function* copied(made: SheetTable[] | Slices<SheetTable[]>): Slices<{ text: string; rows: number }> {
  const [first] = Array.isArray(made) ? made : yield* made;
  return first ? yield* tableTsvSlices(first) : { text: "", rows: 0 };
}

/**
 * Round LM-C13: "Copy" and "Excel" beside a statistics table. `tables` is
 * called on click (the whole table, not only the rows shown): Copy puts the
 * first one on the clipboard, Excel downloads every one as a sheet of one
 * workbook. Round MM: `tables` may answer sliced work (slices.ts), so the page
 * goes on answering while a big log's tables are counted for the workbook.
 */
export function TableExport({ tables, file, label, disabled = false, copy = true, excel = true, names, cover, shows }: {
  /** `only`: the first alone is wanted, to be copied, and at once. */
  tables: (only?: "first") => SheetTable[] | Slices<SheetTable[]>;
  /** The workbook's file name, without ".xlsx". */
  file: string;
  /** What the buttons export, for their titles ("the activities"). */
  label: string;
  disabled?: boolean;
  copy?: boolean;
  excel?: boolean;
  /** Round LM-C53: the buttons' own words where "Copy" and "Excel" would be read as another export's. */
  names?: { copy?: string; excel?: string };
  /** Round LM-C293: what the workbook shows, where its file name and sheets do not say it in full: the two groups compared. */
  shows?: string;
  /** Round LM-C292: a first page for the workbook, of the tables in it; without one it says of itself which log it is of, on a page behind them. */
  cover?: (tables: readonly SheetTable[]) => WorkbookCover;
}) {
  const [state, setState] = useState<{ kind: "copied" | "error" | "busy"; text?: string; copying?: boolean } | null>(null);
  const log = useContext(LogShownContext), traces = useLoadedTraces(log?.data ?? null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const settle = (next: typeof state, ms = 2500) => {
    setState(next);
    if (timer.current) clearTimeout(timer.current);
    if (next && next.kind !== "busy") timer.current = setTimeout(() => setState(null), next.kind === "error" ? 8000 : ms);
  };
  const doCopy = async () => {
    try {
      const asked = tables("first"), made = Array.isArray(asked) && (asked[0]?.size ?? 0) < COPIED_AT_ONCE && traces.length < COPIED_AT_ONCE ? wholly(leaving(asked, traces)) : leaving(asked, traces);
      // Round NY: a big log's table is written in slices, the button saying so.
      if (copiesLater() && !(Array.isArray(made) && (made[0]?.size ?? 0) < COPIED_AT_ONCE)) {
        settle({ kind: "busy", copying: true });
        const written = inSlices(copied(made));
        await copyTextLater(written.then(({ text }) => text));
        const { text, rows } = await written;
        settle(text ? { kind: "copied", text: copiedText(rows) } : null, 4000);
        return;
      }
      const [first] = Array.isArray(made) ? made : wholly(made);
      if (!first) return;
      const text = tableTsv(first);
      await copyText(text);
      const rows = text.split("\r\n").length - 2;
      settle({ kind: "copied", text: copiedText(rows) }, 4000);
    } catch (cause) {
      settle({ kind: "error", text: `Could not copy: ${cause instanceof Error ? cause.message : String(cause)}` });
    }
  };
  const doExcel = async () => {
    settle({ kind: "busy" });
    try {
      let all = await inSlices(leaving(tables(), traces)), page = cover && all.length ? cover(all) : undefined;
      if (!page && log && all.length) {
        page = await inSlices(tableCoverSlices(all, file, log, traces, workingHours(), shows));
        all = all.map((table) => ({ ...table, about: table.about ?? sheetWords(table) }));
      }
      const blob = await xlsxBlob(all, { ...(page ? { cover: page } : {}), onProgress: ({ rows, total }) => setState({ kind: "busy", text: total ? `${Math.floor(Math.min(1, rows / total) * 100)} %` : undefined }) });
      downloadBlob(blob, `${file}.xlsx`);
      settle(null);
    } catch (cause) {
      settle({ kind: "error", text: `Could not write the workbook: ${cause instanceof Error ? cause.message : String(cause)}` });
    }
  };
  const busy = state?.kind === "busy";
  return (
    <span className="table-export">
      {copy && (
        <button type="button" className="btn-ghost" disabled={disabled || busy} onClick={() => void doCopy()}
          title={`Copy ${label} to paste into Excel, Google Sheets or a report (every row, not only those shown)`}>
          {busy && state?.copying ? "Copying…" : names?.copy ?? "Copy"}
        </button>
      )}
      {excel && (
        <button type="button" className="btn-ghost" disabled={disabled || busy} onClick={() => void doExcel()}
          title={`Download ${label} as an Excel workbook (.xlsx): numbers as numbers, durations in hours`}>
          {busy && !state?.copying ? `Writing…${state?.text ? ` ${state.text}` : ""}` : names?.excel ?? "Excel"}
        </button>
      )}
      {state?.kind === "copied" && <span className="table-export-note" role="status">{state.text}</span>}
      {state?.kind === "error" && <span className="pnml-error" role="alert">{state.text}</span>}
    </span>
  );
}
