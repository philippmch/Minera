import { useMemo, useState, type ReactNode } from "react";
import { nativeJsonPreview } from "../native-json";
import { hasNativeResponse, nativeResponseJson } from "../native-response";

// A complete native response can be tens of megabytes (a token replay of a
// 4 MB XES log echoes its prepared log: 58 MB). Rendering that as one text
// node, even inside a closed <details>, crashes the browser tab. Small
// payloads render as before; large ones render only once opened, and then
// only their first part, the downloads carry the whole document.
export const RAW_JSON_INLINE_LIMIT = 1_000_000;
export const RAW_JSON_PREVIEW_LIMIT = 200_000;

const megabytes = (length: number) => `${(length / 1_000_000).toFixed(1)} MB`;

/** `text` as a function (round MM) is worked out only once the details are opened. */
export function RawJsonDetails({ summary, text }: { summary: ReactNode; text: string | (() => string) }) {
  const [open, setOpen] = useState(false);
  const lazy = typeof text === "function";
  const shown = useMemo(() => typeof text === "string" ? text : open ? text() : null, [text, open]);
  if (!lazy && shown !== null && shown.length <= RAW_JSON_INLINE_LIMIT) return <details><summary>{summary}</summary><pre>{shown}</pre></details>;
  const large = shown !== null && shown.length > RAW_JSON_INLINE_LIMIT;
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{summary}{large && <> <small>({megabytes(shown.length)})</small></>}</summary>
    {open && shown !== null && (large ? <>
      <p className="conf-inline-note">This response is {megabytes(shown.length)}; the first {megabytes(RAW_JSON_PREVIEW_LIMIT)} are shown. Use the download buttons for the complete JSON.</p>
      <pre>{shown.slice(0, RAW_JSON_PREVIEW_LIMIT)}…</pre>
    </> : <pre>{shown}</pre>)}
  </details>;
}

/** RawJsonDetails of a result as it is downloaded. Round PK: of a large one (234 MB for the alignments of 190,000 cases) only the part shown is ever written, once it is opened. */
export function NativeResultDetails({ summary, value }: { summary: ReactNode; value: object }) {
  const [open, setOpen] = useState(false);
  const indent = hasNativeResponse(value) ? 0 : 2;
  const large = useMemo(() => nativeJsonPreview(value, indent, RAW_JSON_INLINE_LIMIT).truncated, [value, indent]);
  if (!large) return <RawJsonDetails summary={summary} text={nativeResponseJson(value)} />;
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{summary}</summary>
    {open && <>
      <p className="conf-inline-note">This result is longer than {megabytes(RAW_JSON_INLINE_LIMIT)}; the first {megabytes(RAW_JSON_PREVIEW_LIMIT)} are shown. Use the download buttons for the complete JSON.</p>
      <pre>{nativeJsonPreview(value, indent, RAW_JSON_PREVIEW_LIMIT).text}…</pre>
    </>}
  </details>;
}
