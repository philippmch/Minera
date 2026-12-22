import { useId, useState } from "react";

/** A note longer than this takes more than three lines on a laptop. */
const LONG = 380;

/**
 * Round LM-C91: a note on how a file was read, the first lines of a long one. A shop's export of six tables took seven
 * lines to say which columns came from where, above the filters and the log itself.
 */
export function LongNote({ text }: { text: string }) {
  const [open, setOpen] = useState(false), id = useId();
  if (text.length <= LONG) return <p>{text}</p>;
  return (
    <div className="long-note">
      <p id={id} className={open ? undefined : "long-note-short"}>{text}</p>
      <button type="button" className="reading-notes-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show all of it"}</button>
    </div>
  );
}
