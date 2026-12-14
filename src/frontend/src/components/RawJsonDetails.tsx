import { useState, type ReactNode } from "react";

// A complete native response can be tens of megabytes (a token replay of a
// 4 MB XES log echoes its prepared log: 58 MB). Rendering that as one text
// node, even inside a closed <details>, crashes the browser tab. Small
// payloads render as before; large ones render only once opened, and then
// only their first part, the downloads carry the whole document.
export const RAW_JSON_INLINE_LIMIT = 1_000_000;
export const RAW_JSON_PREVIEW_LIMIT = 200_000;

const megabytes = (length: number) => `${(length / 1_000_000).toFixed(1)} MB`;

export function RawJsonDetails({ summary, text }: { summary: ReactNode; text: string }) {
  const [open, setOpen] = useState(false);
  if (text.length <= RAW_JSON_INLINE_LIMIT) return <details><summary>{summary}</summary><pre>{text}</pre></details>;
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{summary} <small>({megabytes(text.length)})</small></summary>
    {open && <>
      <p className="conf-inline-note">This response is {megabytes(text.length)}; the first {megabytes(RAW_JSON_PREVIEW_LIMIT)} are shown. Use the download buttons for the complete JSON.</p>
      <pre>{text.slice(0, RAW_JSON_PREVIEW_LIMIT)}…</pre>
    </>}
  </details>;
}
