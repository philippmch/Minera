// Round RM: a flowchart written in Mermaid ("flowchart TD", "A[Order received] --> B{In stock?}") as boxes and lines, without
// places on a page: it stands in wikis, in README files and in what an assistant answers when it is asked for a process.
import { decodedMarkup } from "./markup-sheets";
import type { Sketch, SketchBox, SketchLine, SketchShape } from "./drawing-sketch";

const HEAD = /^[ \t]*(?:flowchart(?:-elk)?|graph)(?:[ \t]+(?:TB|TD|BT|RL|LR))?[ \t]*(?:;|$)/m;
/** Whether a text holds a flowchart of Mermaid: alone or in the pages of a wiki (```mermaid). */
export const isMermaid = (text: string): boolean => HEAD.test(text.slice(0, 1 << 20)) && /--|==|-\.|~~~/.test(text);

const SHAPES: [open: string, close: string, shape: SketchShape][] = [["(((", ")))", "round"], ["((", "))", "round"], ["([", "])", "round"], ["[[", "]]", "box"], ["[(", ")]", "store"], ["{{", "}}", "hexagon"], ["[/", "/]", "box"], ["[/", "\\]", "box"], ["[\\", "\\]", "box"], ["[\\", "/]", "box"], [">", "]", "box"], ["(", ")", "box"], ["[", "]", "box"], ["{", "}", "diamond"]];
/** The names of shapes in "A@{ shape: diam, label: "Paid?" }". */
const NAMED: [RegExp, SketchShape][] = [[/^(?:diam|diamond|decision|question)$/, "diamond"], [/^(?:stadium|pill|terminal|circle|circ|sm-circ|start|dbl-circ|double-circle|fr-circ|framed-circle|stop)$/, "round"], [/^(?:hex|hexagon|prepare)$/, "hexagon"], [/^(?:cyl|cylinder|database|db|h-cyl|das|lin-cyl|disk|datastore)$/, "store"], [/^(?:fork|join)$/, "bar"], [/^(?:doc|document|docs|documents|st-doc|lin-doc|tag-doc)$/, "paper"], [/^(?:text)$/, "text"], [/^(?:comment|brace|brace-l|brace-r|braces)$/, "note"]];
const words = (text: string) => decodedMarkup(text.trim().replace(/^"([\s\S]*)"$/, "$1").replace(/^`([\s\S]*)`$/, "$1").replace(/<br\s*\/?>/gi, "\n").replace(/<\/?[a-z][^>]*>/gi, "").replace(/\*\*|__/g, "").replace(/#(quot|amp|lt|gt|\d+);/g, (_, own: string) => `&${/^\d/.test(own) ? "#" : ""}${own};`)).trim();
// Two or more of a line's strokes; the words on it between bars, or between its two halves.
const ARROW = /^\s*([<xo]?)(--|==|-\.)(?:(-+|=+|\.*-)([>xo]?)(?![-=.])|(>|[xo](?![-=.\w]))|\s*((?:"[^"]*"|(?!--|==|\.-)[^|])+?)\s*(?:--+|==+|\.+-)([>xo]?))\s*(?:\|((?:"[^"]*"|[^|])*)\|)?/;

/** The flowcharts of a text, one after the other. */
export function mermaidSketches(text: string): Sketch[] {
  const blocks = [...text.matchAll(/(?:```|~~~|:::)\s*\{?mermaid\}?[^\n]*\n([\s\S]*?)(?:```|~~~|:::)/g)].map((found) => found[1]), all = (blocks.length ? blocks : [text]).filter((block) => HEAD.test(block));
  return all.map((block) => chart(block)).filter(({ lines }) => lines.length > 0);
}

function chart(source: string): Sketch {
  const title = /^---\s*\n([\s\S]*?)\n---/.exec(source.trim())?.[1].match(/^\s*title:\s*(.+)$/m)?.[1] ?? "", from = HEAD.exec(source)!;
  const boxes = new Map<string, SketchBox>(), lines: SketchLine[] = [], open: string[] = [];
  let made = 0;
  const box = (id: string, text?: string, shape?: SketchShape) => {
    const held = boxes.get(id);
    if (!held) boxes.set(id, { id, text: text ?? id, shape: shape ?? "box", x: 0, y: 0, w: 0, h: 0, ...(open.length ? { within: open.at(-1) } : {}) });
    else if (held.shape !== "frame") { if (text !== undefined) held.text = text; if (shape) held.shape = shape; if (open.length && held.within === undefined) held.within = open.at(-1); }
    return id;
  };
  /** Reads one box from the start of `rest`; what is left behind it, or null where none stands there. */
  const readBox = (rest: string): [string, string] | null => {
    const own = /^\s*([\p{L}\p{N}_](?:[\p{L}\p{N}_.]|-(?![-.>=]))*)/u.exec(rest);
    if (!own) return null;
    const id = own[1];
    let left = rest.slice(own[0].length), text: string | undefined, shape: SketchShape | undefined;
    if (left.startsWith("@{")) {
      const end = left.indexOf("}"), inside = left.slice(2, end < 0 ? undefined : end), said = /\blabel\s*:\s*("[^"]*"|[^,}]+)/.exec(inside)?.[1], named = /\bshape\s*:\s*"?([\w-]+)/.exec(inside)?.[1];
      text = said === undefined ? undefined : words(said);
      shape = named === undefined ? undefined : NAMED.find(([name]) => name.test(named))?.[1] ?? "box";
      left = end < 0 ? "" : left.slice(end + 1);
    } else for (const [start, stop, kind] of SHAPES) if (left.startsWith(start)) {
      const quoted = left[start.length] === "\"" ? left.indexOf("\"", start.length + 1) + 1 : start.length, end = left.indexOf(stop, quoted);
      if (end < 0) continue;
      text = words(left.slice(start.length, end));
      shape = kind;
      left = left.slice(end + stop.length);
      break;
    }
    left = left.replace(/^:::[\w-]+/, "");
    box(id, text, shape);
    return [id, left];
  };
  const readGroup = (rest: string): [string[], string] | null => {
    const ids: string[] = [];
    for (let left = rest;;) {
      const one = readBox(left);
      if (!one) return ids.length ? [ids, left] : null;
      ids.push(one[0]);
      const more = /^\s*&/.exec(one[1]);
      if (!more) return [ids, one[1]];
      left = one[1].slice(more[0].length);
    }
  };
  // A line ends at a line break or a semicolon, but not within quotes or a box.
  const statements = source.slice(from.index + from[0].length).replace(/%%[^\n]*/g, "").match(/(?:"[^"]*"|[^\n;"]|"(?=[^"]*$))+/g) ?? [];
  for (const statement of statements) {
    const text = statement.trim();
    if (!text || /^(?:classDef|class|style|linkStyle|click|direction|accTitle|accDescr)\b/.test(text)) continue;
    const frame = /^subgraph\b\s*(.*)$/.exec(text);
    if (frame) {
      const named = /^([^\s["(]+)?\s*(?:\[\s*([\s\S]*?)\s*\])?$/.exec(frame[1]), label = words(named ? named[2] ?? named[1] ?? "" : frame[1]), id = named?.[1] ?? (label || `subgraph ${++made}`);
      boxes.set(id, { id, text: label, shape: "frame", x: 0, y: 0, w: 0, h: 0, ...(open.length ? { within: open.at(-1) } : {}) });
      open.push(id);
      continue;
    }
    if (/^end$/.test(text)) { open.pop(); continue; }
    let group = readGroup(text);
    while (group) {
      const [ids, rest] = group, arrow = ARROW.exec(rest.replace(/^\s*[\w-]+@(?=[<xo]?(?:--|==|-\.))/, " "));
      if (!arrow) break;
      const next = readGroup(rest.replace(/^\s*[\w-]+@(?=[<xo]?(?:--|==|-\.))/, " ").slice(arrow[0].length));
      if (!next) break;
      const end = arrow[4] || arrow[5] || arrow[7] || "", said = words(arrow[8] ?? arrow[6] ?? "");
      for (const a of ids) for (const b of next[0]) lines.push({ id: `line ${++made}`, from: a, to: b, points: [], text: said, dashed: arrow[2] === "-.", arrow: { start: arrow[1] === "<", end: end !== "" } });
      group = next;
    }
  }
  return { name: words(title), boxes: [...boxes.values()], lines, unplaced: true };
}
