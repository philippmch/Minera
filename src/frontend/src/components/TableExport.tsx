import { useEffect, useRef, useState } from "react";
import { downloadBlob } from "../download";
import { copyText, tableTsv, xlsxBlob, type SheetTable } from "../sheet-export";
import { inSlices, wholly, type Slices } from "../slices";

/**
 * Round LM-C13: "Copy" and "Excel" beside a statistics table. `tables` is
 * called on click (the whole table, not only the rows shown): Copy puts the
 * first one on the clipboard, Excel downloads every one as a sheet of one
 * workbook. Round MM: `tables` may answer sliced work (slices.ts), so the page
 * goes on answering while a big log's tables are counted for the workbook.
 */
export function TableExport({ tables, file, label, disabled = false, copy = true, excel = true, names }: {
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
}) {
  const [state, setState] = useState<{ kind: "copied" | "error" | "busy"; text?: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const settle = (next: typeof state, ms = 2500) => {
    setState(next);
    if (timer.current) clearTimeout(timer.current);
    if (next && next.kind !== "busy") timer.current = setTimeout(() => setState(null), next.kind === "error" ? 8000 : ms);
  };
  const doCopy = async () => {
    try {
      const made = tables("first"), [first] = Array.isArray(made) ? made : wholly(made);
      if (!first) return;
      const text = tableTsv(first);
      await copyText(text);
      const rows = text.split("\r\n").length - 2;
      settle({ kind: "copied", text: `Copied ${rows.toLocaleString("en-US")} row${rows === 1 ? "" : "s"} and the header: paste them into a sheet.` }, 4000);
    } catch (cause) {
      settle({ kind: "error", text: `Could not copy: ${cause instanceof Error ? cause.message : String(cause)}` });
    }
  };
  const doExcel = async () => {
    settle({ kind: "busy" });
    try {
      const made = tables();
      const blob = await xlsxBlob(Array.isArray(made) ? made : await inSlices(made), { onProgress: ({ rows, total }) => setState({ kind: "busy", text: total ? `${Math.floor(Math.min(1, rows / total) * 100)} %` : undefined }) });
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
          {names?.copy ?? "Copy"}
        </button>
      )}
      {excel && (
        <button type="button" className="btn-ghost" disabled={disabled || busy} onClick={() => void doExcel()}
          title={`Download ${label} as an Excel workbook (.xlsx): numbers as numbers, durations in hours`}>
          {busy ? `Writing…${state?.text ? ` ${state.text}` : ""}` : names?.excel ?? "Excel"}
        </button>
      )}
      {state?.kind === "copied" && <span className="table-export-note" role="status">{state.text}</span>}
      {state?.kind === "error" && <span className="pnml-error" role="alert">{state.text}</span>}
    </span>
  );
}
