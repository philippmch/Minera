// Round QO: steps told apart were called "Goods inspected_0" and "Goods inspected_1", which says that they differ but not in what. They
// are told apart by what is around them, so each is named by that: "Goods inspected (after Parcel received)".
import { xmlEscape } from "./xes-starts";

export interface SplitRow { case_index: number; event_index: number; input: string; output: string; }
export interface SplitStep { step: string; places: { name: string; before: string; events: number }[]; }

const commonest = (counts: ReadonlyMap<string, number>): string => [...counts].reduce((best, next) => next[1] > best[1] ? next : best, ["", 0] as [string, number])[0];
const allDiffer = (words: readonly string[]) => new Set(words).size === words.length;

/** The new names by the numbered ones, and each step with its places; a step whose places have the same neighbours keeps its numbers. */
export function splitNames(rows: readonly SplitRow[], taken: ReadonlySet<string> = new Set()): { names: Map<string, string>; steps: SplitStep[] } {
  const places = new Map<string, Map<string, { events: number; before: Map<string, number>; after: Map<string, number> }>>();
  rows.forEach((row, at) => {
    if (row.input === row.output) return;
    const last = rows[at - 1], next = rows[at + 1], before = last?.case_index === row.case_index ? last.input : "", after = next?.case_index === row.case_index ? next.input : "";
    let step = places.get(row.input);
    if (!step) places.set(row.input, step = new Map());
    let place = step.get(row.output);
    if (!place) step.set(row.output, place = { events: 0, before: new Map(), after: new Map() });
    place.events++;
    place.before.set(before, (place.before.get(before) ?? 0) + 1);
    place.after.set(after, (place.after.get(after) ?? 0) + 1);
  });
  const names = new Map<string, string>(), steps: SplitStep[] = [];
  for (const [step, found] of places) {
    const all = [...found], before = all.map(([, place]) => commonest(place.before)), after = all.map(([, place]) => commonest(place.after));
    const follows = (at: number) => before[at] ? `after ${before[at]}` : "at the start", leads = (at: number) => after[at] ? `before ${after[at]}` : "at the end";
    const words = all.map((_, at) => allDiffer(before) ? follows(at) : allDiffer(after) ? leads(at) : `${follows(at)}, ${leads(at)}`);
    // A big log shows its first cases alone: a step with one place there has others further on, which would keep their numbers.
    const telling = all.length > 1 && allDiffer(words) && words.every((word) => !taken.has(`${step} (${word})`));
    if (telling) all.forEach(([name], at) => names.set(name, `${step} (${words[at]})`));
    steps.push({ step, places: all.map(([name, { events }]) => ({ name: names.get(name) ?? name, before: name, events })).sort((a, b) => b.events - a.events) });
  }
  return { names, steps };
}

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const csvCell = (text: string) => /[",\r\n;]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;

/** The log with the names of `names`, read piece by piece: rows of a table (text/csv), or XES whose steps are in `attribute`. */
export async function renamedLog(blob: Blob, names: ReadonlyMap<string, string>, attribute: string): Promise<Blob> {
  if (!names.size) return blob;
  const table = /^text\/csv\b/i.test(blob.type), written = new Map([...names].map(([from, to]) => table ? [from, csvCell(to)] : [xmlEscape(from), xmlEscape(to)]));
  const any = [...written.keys()].sort((a, b) => b.length - a.length).map((name) => literal(table ? name.replaceAll('"', '""') : name)).join("|");
  const cells = new RegExp(`(^|[,\\n])("?)(${any})\\2(?=[,\\r\\n]|$)`, "g"), values = new RegExp(`(key="${literal(xmlEscape(attribute))}"\\s+value=")(${any})(?=")`, "g");
  const put = (text: string) => table ? text.replace(cells, (_, start: string, _quote: string, name: string) => start + written.get(name.replaceAll('""', '"'))) : text.replace(values, (_, start: string, name: string) => start + written.get(name));
  const parts: BlobPart[] = [], decoder = new TextDecoder(), reader = blob.stream().getReader();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read();
    rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
    if (!done && rest.length < 1 << 20) continue;
    const cut = done ? rest.length : rest.lastIndexOf(table ? "\n" : ">") + 1;
    parts.push(new Blob([put(rest.slice(0, cut))]));
    rest = rest.slice(cut);
    if (done) return new Blob(parts, { type: blob.type });
  }
}
