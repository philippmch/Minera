// Round LM-C371: the reader's own note on a case (case-notes.ts), written where the case is read.
import { useEffect, useId, useRef, useState } from "react";
import { LONGEST_NOTE, noteCase, noteHead, useCaseNotes, useNoteMarks } from "../case-notes";

/** Writing goes on for as long as this before it is kept. */
const PAUSE_MS = 400;
/** Letters on a line of the field, about. */
const LINE = 80;

export function CaseNote({ log, id }: { log: string; id: string }) {
  const note = useCaseNotes(log).get(id) ?? "", mark = useNoteMarks(log).get(id), [text, setText] = useState(note), [open, setOpen] = useState(note !== ""), [lost, setLost] = useState(false);
  // `kept`: the note as this field read or wrote it last; where another tab changed it since, that is taken over.
  const field = useId(), latest = useRef(text), kept = useRef(note);
  latest.current = text;
  const keep = () => { const own = latest.current.trim(); if (own === kept.current) return true; kept.current = own; return noteCase(log, id, own); };
  useEffect(() => { if (note !== kept.current) { kept.current = note; setText(note); setOpen(true); } }, [note]);
  useEffect(() => {
    const timer = setTimeout(() => { if (latest.current.trim() !== kept.current) setLost(!keep()); }, PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text, log, id]); // eslint-disable-line react-hooks/exhaustive-deps
  // What was written last is kept too when the case is closed at once.
  useEffect(() => () => { keep(); }, [log, id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return <button type="button" className="btn-ghost case-note-open" title="What you found out about this case; it goes with the table of cases, the report and a saved analysis" onClick={() => setOpen(true)}>Write a note</button>;
  return <div className="case-note">
    <label htmlFor={field}>{text.trim() === note && mark?.by ? `Note by ${noteHead(mark)}` : text.trim() === note ? noteHead(mark) : "Your note"}</label>
    <textarea id={field} rows={Math.min(6, text.split("\n").reduce((lines, line) => lines + Math.max(1, Math.ceil(line.length / LINE)), 0))} maxLength={LONGEST_NOTE} value={text} autoFocus={note === ""} placeholder="What you found out about this case" onChange={(event) => setText(event.target.value)} />
    {lost && <small role="alert">This browser does not keep notes: this one is gone when the page is closed. Download the cases to have it.</small>}
  </div>;
}
