import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** Notes shown as they are; one more, and they fold into a line. */
const SHOWN = 1;

/**
 * Round LM-C90: what was done to read the file, note by note. A sheet kept by hand can have five of them (its title
 * lines, its amounts, its joined times…), which pushed the filters and the log itself off the screen. More than one
 * fold into a line that says how many there are; warnings and offers stay outside, in view.
 */
export function ReadingNotes({ children }: { children: ReactNode }) {
  const holder = useRef<HTMLDivElement>(null), [count, setCount] = useState(0), [open, setOpen] = useState(false);
  // A note decides itself whether it has anything to say, some of them later: what is there is counted.
  useLayoutEffect(() => {
    const notes = holder.current;
    if (!notes) return;
    const look = () => setCount(notes.childElementCount);
    look();
    if (typeof MutationObserver === "undefined") return;
    const watch = new MutationObserver(look);
    watch.observe(notes, { childList: true });
    return () => watch.disconnect();
  }, []);
  const folds = count > SHOWN;
  return (
    <div className={folds ? "reading-notes reading-notes-folded" : "reading-notes"}>
      {folds && <button type="button" className="reading-notes-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden="true">{open ? "▾" : "▸"}</span> How this file was read: {count} notes
      </button>}
      <div ref={holder} hidden={folds && !open}>{children}</div>
    </div>
  );
}
