import {encodingNote, fileInEncoding} from "../opened-log-file";
import {encodingLabel, TEXT_ENCODINGS, TWICE} from "../text-encoding";

/** Round LM-C84: how the text of a file that is not UTF-8 was read ("as Cyrillic (Windows-1251)"). */
export function encodingText(encoding: string, picked: boolean): string {
  if (encoding === TWICE) return "Accented letters in this file were garbled before it was exported (“Ã¤” for “ä”). They are read as they were meant.";
  if (encoding === "utf-8") return picked ? "The text of this file is read as Unicode (UTF-8)." : "Some lines of this file are not Unicode (UTF-8) as the others are. They are read as Western European text.";
  return `The text of this file is read as ${encodingLabel(encoding)}${picked ? "" : ", as its words suggest"}.`;
}

/** Says how the text was read, with a menu to read it another way: in the picker always, over the open log only where it was not plain Western text. */
export function TextEncodingNotice({file, onOpen, picker = false}: {file: File; onOpen: (file: File) => void; picker?: boolean}) {
  const note = encodingNote(file);
  if (!note || note.encoding.startsWith("utf-16") || !picker && !note.picked && note.encoding === "windows-1252") return null;
  const known = TEXT_ENCODINGS.some(({id}) => id === note.encoding);
  return <div className={picker ? "text-encoding-line" : "lifecycle-steps-notice text-encoding-line"} role="status">
    <p className={picker ? "filters-hint" : undefined}>{encodingText(note.encoding, note.picked)} If letters look wrong, read it another way:</p>
    <select aria-label="Read the text as" value={known ? note.encoding : ""} onChange={event => onOpen(fileInEncoding(note.source, event.target.value))}>
      {!known && <option value="" disabled>as shown</option>}
      {TEXT_ENCODINGS.map(({id, label}) => <option key={id} value={id}>{label}</option>)}
    </select>
  </div>;
}
