import { useState } from "react";
import { downloadQueryBlob } from "../log-query";
import { wholeResult, type ShownEntries } from "../repeated-results";

/** "Download all 60,000 entries": the page holds only those that deviate most, the server works the answer out again. */
export function WholeResultButton({ result, shown, name }: { result: object; shown: ShownEntries; name: string }) {
  const [state, setState] = useState<{ of: object; pending: boolean; error?: string } | null>(null);
  const current = state?.of === result ? state : null;
  const download = async () => {
    setState({ of: result, pending: true });
    try { downloadQueryBlob(await wholeResult(result), name); setState(null); }
    catch (cause) { setState({ of: result, pending: false, error: cause instanceof Error ? cause.message : String(cause) }); }
  };
  return <>
    <button className="btn-ghost" disabled={current?.pending} onClick={() => void download()}>{current?.pending ? "Preparing the file…" : `Download all ${shown.total.toLocaleString("en-US")} entries (JSON)`}</button>
    {current?.error && <span role="alert">{current.error}</span>}
  </>;
}
