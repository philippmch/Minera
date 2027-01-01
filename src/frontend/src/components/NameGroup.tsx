import { useState } from "react";
import { IN_NONE } from "../named-groups";

/** Round SN: a name of the reader's own for groups put together: "Partners" for three vendors. */
export function NameGroup({ them, column, name, busy, onName }: {
  /** What is named: "3 vendors" of the column they stand in. */
  them: string; /** The column the name becomes a value of. */ column: string; /** The name they have already. */ name?: string; busy: boolean; onName: (name: string) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null), text = typed?.trim() ?? "", taken = text.toLowerCase() === IN_NONE.toLowerCase();
  if (typed === null) return <button type="button" className="btn-ghost compare-name-open" disabled={busy} title={`Give ${them} a name of your own, such as “Partners”. It is added to the log as a column “${column}”, to filter, count and compare by on every view`} onClick={() => setTyped(name ?? "")}>{name ? "Rename…" : "Name…"}</button>;
  return <form className="compare-name" onSubmit={(event) => { event.preventDefault(); if (text && !taken && !busy) { onName(text); setTyped(null); } }}>
    <input type="text" autoFocus value={typed} maxLength={80} placeholder="Such as Partners" aria-label={`A name for ${them}`} onChange={(event) => setTyped(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setTyped(null); }} />
    <button type="submit" className="btn-ghost" disabled={!text || taken || busy}>Keep the name</button>
    <button type="button" className="link-button" onClick={() => setTyped(null)}>Cancel</button>
    {taken && <small role="status">“{IN_NONE}” is what the rest is called.</small>}
  </form>;
}
