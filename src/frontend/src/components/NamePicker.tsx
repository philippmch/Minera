import { useId, useState } from "react";
import { WHOLE_LIST } from "./useRowsShown";

/** The most names offered beside a field at a time, where there are too many to list. */
const OFFERED = 100;

/** The names offered for what is typed: all of a list that is not long, else the first that start with it, then those that hold it. */
export function namesLike(names: readonly string[], typed: string): readonly string[] {
  if (names.length <= WHOLE_LIST) return names;
  const needle = typed.trim().toLowerCase(), start: string[] = [], hold: string[] = [];
  for (const name of names) {
    const at = needle ? name.toLowerCase().indexOf(needle) : 0;
    if (at === 0) start.push(name);
    else if (at > 0 && hold.length < OFFERED) hold.push(name);
    if (start.length === OFFERED) break;
  }
  return [...start, ...hold].slice(0, OFFERED);
}

/** The names a text field offers while one types. */
export const NameOptions = ({ id, names, typed }: { id: string; names: readonly string[]; typed: string }) =>
  <datalist id={id}>{namesLike(names, typed).map((name) => <option key={name} value={name} />)}</datalist>;

/**
 * Round OM: one name of thousands, by typing part of it. A drop-down of 25,000 people took the page a second to draw, 6 s
 * after each choice, and nobody finds a name in it.
 */
export function NamePicker({ names, label, action, onPick }: { names: readonly string[]; label: string; /** What the button says. */ action: string; onPick: (name: string) => void }) {
  const [typed, setTyped] = useState(""), id = useId(), fits = names.includes(typed.trim());
  const pick = (name: string) => { setTyped(""); onPick(name); };
  return <span className="name-picker">
    <NameOptions id={id} names={names} typed={typed} />
    <input type="text" list={id} aria-label={label} value={typed} placeholder={`type a name (${names.length.toLocaleString("en-US")})`}
      onChange={(event) => {
        // A name taken from those offered is meant; one typed may be the beginning of a longer one.
        const how = (event.nativeEvent as InputEvent).inputType, name = event.target.value;
        if ((how === undefined || how === "insertReplacementText") && names.includes(name)) pick(name); else setTyped(name);
      }}
      onKeyDown={(event) => { if (event.key === "Enter" && fits) { event.preventDefault(); pick(typed.trim()); } }} />
    <button type="button" className="btn-ghost" disabled={!fits} onClick={() => pick(typed.trim())}>{action}</button>
  </span>;
}
