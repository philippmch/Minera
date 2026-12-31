// Round RN: a process written down as a list of its steps, for whoever has no drawing of it.
//
// Most companies have the way their work should go in a procedure, a mail or somebody's head: "1. Register invoice, 2. If over
// 25,000: Second approval, 3. Pay within 14 days". Whoever could not draw it could not hold their log against it. Here such a list
// is read line by line into the boxes and arrows a drawing would have (drawing-sketch.ts), so that all that is done with a
// drawing is done with it: the check, its times, choices and lanes, the picture, and a BPMN file to go on with.
import { sketchesAsBpmn, type Sketch, type SketchBox, type SketchLine, type SketchShape } from "./drawing-sketch";
import { isBeginOrEnd } from "./bpmn-file";
import { numbersSaid, saysNo, saysYes } from "./choice-words";
import { decodedMarkup } from "./markup-sheets";
import { xmlEscape } from "./sheet-export";
import { matchedSteps, guessedSteps } from "./model-steps";
import { ANY_TIME_LINE } from "./any-time";
import { isAllowedLine, isRuleLine } from "./said-rules";
import { bothSaid, whomSaid, type NamedColumn } from "./for-whom";
import { asideWords, toldLines, type ReadLine } from "./said-steps";
import { readStored } from "./storage";
import { timeFrom, timeOfValue, timeSaid } from "./time-said";

/** A step, a question with its ways, things done side by side, the way back to a step, or the end of the process. */
type Item =
  | { kind: "step"; name: string; times: string[]; who: string | null; repeats: boolean; line: number }
  | { kind: "choice"; name: string; ways: Way[]; who: string | null }
  | { kind: "all"; ways: Item[][]; who: string | null }
  | { kind: "back"; to: string; line: number }
  | { kind: "end" };
interface Way { name: string; items: Item[]; }
interface Line { text: string; depth: number; number: number; /** A number or dot stands before it. */ marked: boolean; apart?: boolean; }
export interface WrittenProcess {
  /** As the first line names it ("# Accounts payable"); empty where none does. */
  title: string;
  /** The names of its steps, in their order. */
  steps: string[];
  /** The BPMN file it amounts to; null where fewer than two steps are written. */
  bpmn: string | null;
  /** What could not be read as meant, with its line. */
  problems: string[];
  /** Round RO: what stands there and is not checked, and the lines that were not read word for word. */
  aside: string[];
  read: ReadLine[];
  /** The text with these lines in their plain form. */
  plain: string;
}

const ARROW = /\s*(?:-+>|=+>|→|➔|➜|⇒|⟶|➡️?)\s*/u;
/** "1.", "2.3", "a)", "-", "•", "Step 4:", "[ ]" before a line. */
const MARK = /^(?:(?:step|schritt|étape|etape|paso|fase|stap)\s+\d+\s*[:.)–-]\s*|\(?\d{1,3}(?:\.\d{1,3})*(?:[.):](?=\s|\p{L})|(?=\s+\p{L}))\s*|\(?[a-z]\)\s+|[-*•·–—▪◦○●►➢✓]\s+(?:\[[ x]?\]\s+)?|[☐☑□]\s*)/iu;
const IF = /^(?:if|when|in case(?: of)?|in the case of|wenn|falls|sofern|im falle?(?: von)?|si|en cas de|se|als|indien)\s+(?=\S)/iu;
const ELSE = /^(?:(?:or )?else|otherwise|if not|sonst|andernfalls|ansonsten|wenn nicht|falls nicht|sinon|autrement|si no|de lo contrario|altrimenti|anders)(?=\s*(?:[:,]|->|→|$)|\s+(?=\S))/iu;
const ALSO_IF = /^(?:else if|otherwise,? if|or if|sonst,? (?:wenn|falls)|oder (?:wenn|falls))\s+/iu;
const ALL = /^(?:(?:do (?:both|all|these) )?(?:in any order|in parallel|side by side|(?:at|all at) the same time|at once|simultaneously|parallel|all of (?:these|the following)|both(?: of these)?)|gleichzeitig|zeitgleich|parallel|nebeneinander|in beliebiger reihenfolge|beide[s]?|alle(?:s)?(?: davon)?|en parallèle|en même temps|en paralelo|al mismo tiempo|in parallelo)\s*(?::|$)\s*/iu;
/** Round RS: "Before the first day, in any order:" with its steps below it. It was read as who does them, one after the other. */
const ALL_LAST = /^[^:]{2,90}?(?:,|\s[–—-]|\s\(|\s)\s*(?:(?:all )?in any order|in parallel|side by side|(?:all )?at the same time|simultaneously|gleichzeitig|zeitgleich|parallel|nebeneinander|in beliebiger reihenfolge|en parallèle|en paralelo|in parallelo)\)?\s*:?$/iu;
const ONE = /^(?:one of(?: these| the following| them)?|either(?: of these)?|any one of(?: these)?|entweder|eine?[rns]? (?:von|davon|der folgenden)(?: diesen)?|l['’]un des|uno de(?: estos)?|uno dei)\s*(?::|$)\s*/iu;
const OPTIONAL_WORDS = String.raw`optional(?:ly)?|if (?:needed|necessary|required|applicable|asked|wanted)|(?:where|when|as) (?:needed|necessary|required|applicable)|may be (?:left out|skipped)|not always|sometimes|falls (?:nötig|erforderlich|gewünscht|notwendig)|wenn (?:nötig|erforderlich|gewünscht)|bei bedarf|ggf\.?|gegebenenfalls|evtl\.?|eventuell|kann entfallen|facultatif|si (?:nécessaire|besoin|necesario)|opcional|se necessario|facoltativo|optioneel|indien nodig`;
const OPTIONAL = new RegExp(`^(?:${OPTIONAL_WORDS})$`, "iu"), OPTIONAL_FIRST = new RegExp(`^(?:${OPTIONAL_WORDS})\\s*[:,]?\\s+(?=\\S)`, "iu"), OPTIONAL_LAST = new RegExp(`\\s*[,–—-]?\\s+(?:${OPTIONAL_WORDS})$`, "iu");
const REPEATS = /^(?:repeat(?:s|ed(?:ly)?)?|may repeat|can (?:be )?repeat(?:ed)?|several times|once or more|more than once|as often as needed|mehrmals|mehrfach|wiederholt|kann sich wiederholen|beliebig oft|plusieurs fois|varias veces|più volte|(?:up to |bis zu )?\d+(?:\s*(?:-|–|to|bis)\s*\d+)?\s*(?:times|x|mal))$/iu;
const BACK = /^(?:then\s+)?(?:(?:go(?:es)?\s+|start again\s+|continue\s+)?back\s+to|return\s+to|go\s+to|again\s+from|repeat\s+from|(?:gehe?\s+)?(?:zurück|weiter)\s+(?:zu[mr]?|bei|mit|nach)|wieder\s+(?:ab|zu[mr]?|bei)|nochmals?\s+ab|retour\s+à|volver\s+a|torna(?:re)?\s+a|terug\s+naar)\s+(?:step\s+|schritt\s+)?["“„]?(.+?)["”“]?$/iu;
const END = /^(?:the |das |la )?(?:(?:process |prozess |case )?(?:end|ends|ende|endet|stop|stops|stopp|done|finish(?:ed)?|fertig|fin|fine|einde|cancel|over|closed?))\.?$/iu;
const STRAIGHT = /^(?:go on|goes on|continue[sd]?|carry on|next step|nothing|skip|weiter(?:machen)?|nichts|überspringen|rien|continuer|nada|seguir)\.?$/iu;
const THEN = /\s*[,;]\s*(?:and\s+then|then|und\s+dann|dann|danach|puis|luego|poi)\s+|\s*;\s+/iu;

const unquoted = (text: string) => text.trim().replace(/^["“„«]([^"“”„«»]*)["”“»]$/u, "$1").trim();
const plain = (text: string) => unquoted(text.replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim().replace(/^(?:then|dann|danach|anschließend|puis|luego|poi)[,:]?\s+(?=\S)/iu, "").replace(/[\s,;]+$|(?<=[^.\s]{2})\.$/gu, ""));
const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" }) === 0;
const question = (text: string) => { const own = plain(text).replace(/\s*[?？:]+$/u, ""); return own ? `${own[0].toLocaleUpperCase()}${own.slice(1)}?` : ""; };
const asYes = (name: string) => saysYes(name) || /^(?:if (?:so|yes)|wenn ja|falls ja|then|dann|si oui)$/iu.test(name), asNo = (name: string) => saysNo(name) || ELSE.test(name) && name.replace(ELSE, "").trim() === "" || /^(?:if no|wenn nein|falls nein|si non)$/iu.test(name);

/** Rows copied out of a table: which column says what is done, who does it, by when, and in which case. */
const COLUMNS: [keyof Row, RegExp][] = [["step", /^(?:(?:process |prozess)?(?:step|steps|schritt|schritte|activity|activities|task|tasks|action|what|tätigkeit|taetigkeit|aktivität|aufgabe|arbeitsschritt|vorgang|was|étape|activité|tâche|actividad|tarea|paso|attività|activiteit|stap)(?: name| description)?|prozessschritt)$/iu], ["who", /^(?:who|responsible|responsibility|owner|role|department|team|lane|performed by|done by|actor|wer|verantwortlich\p{L}*|zuständig\p{L}*|abteilung|rolle|bereich|stelle|durchführung|qui|responsable|rôle|quién|rol|ruolo|responsabile|wie|afdeling)$/iu], ["time", /^(?:deadline|time|time limit|due|sla|target|target time|by when|within|lead time|frist|fristen|zeit|bis wann|zieldauer|zeitvorgabe|vorgabe|délai|plazo|termine|termijn)$/iu], ["when", /^(?:condition|when|if|only if|case|bedingung|wann|wenn|nur wenn|condición|condizione|voorwaarde)$/iu], ["remark", /^(?:remarks?|comments?|notes?|details|bemerkung(?:en)?|hinweise?|anmerkung(?:en)?|kommentar|erläuterung|remarque|nota|opmerking)$/iu]];
interface Row { step: string; who: string; time: string; when: string; remark: string; }
function tableLines(lines: readonly string[]): string[] | null {
  const rows = lines.filter((line) => line.trim()), split = (line: string) => { const text = line.trim(); return line.includes("\t") ? line.split("\t").map((cell) => cell.trim()) : /^\|.*\|$/.test(text) ? text.slice(1, -1).split("|").map((cell) => cell.trim()) : null; };
  // Two steps in from the left are no table.
  if (rows.length < 2 || rows.filter((line) => split(line.replace(/^\s+/, ""))).length < rows.length * 0.8) return null;
  const cells = rows.flatMap((line) => { const own = split(line); return own && !own.every((cell) => /^:?-*:?$/.test(cell)) ? [own] : []; }), at = new Map<keyof Row, number>();
  if (!cells.length) return null;
  cells[0].forEach((cell, index) => { const found = COLUMNS.find(([name, form]) => !at.has(name) && form.test(cell.replace(/[:*]/g, "").trim())); if (found) at.set(found[0], index); });
  const headed = at.size > 0;
  if (!at.has("step")) { const own = cells[0].map((_, index) => index).filter((index) => ![...at.values()].includes(index)).find((index) => cells.slice(Number(headed)).filter((row) => /\p{L}{3}/u.test(row[index] ?? "")).length * 2 > cells.length - Number(headed)); if (own === undefined) return null; at.set("step", own); }
  const of = (row: readonly string[], name: keyof Row) => { const index = at.get(name); return index === undefined ? "" : (row[index] ?? "").replace(/\s+/g, " ").trim(); }, none = /^(?:|[-–—/]|n\/?a|always|immer|none|keine?)$/iu;
  return cells.slice(Number(headed)).flatMap((row) => {
    const step = of(row, "step"), who = of(row, "who"), time = of(row, "time"), remark = of(row, "remark"), own = of(row, "when");
    // A remark that says for which cases is a condition; one that says what is done then is a step of its own.
    const only = /^(?:only|nur)\s+\S/iu.test(remark), when = own || (only ? remark.replace(/^(?:only|nur)\s+(?:(?:for|if|when|bei|für|wenn)\s+)?/iu, "") : ""), also = !only && IF.test(remark) && /[,:]\s*\S/.test(remark) ? [remark] : [];
    if (!step) return [];
    const said = timeSaid(time), limit = none.test(time) || !said ? "" : said.side === null || said.side === "after" && /^\d/.test(time) ? `max. ${time}` : time;
    return [`${step}${none.test(who) ? "" : ` [${who}]`}${limit ? ` (${limit})` : ""}${none.test(when) ? "" : OPTIONAL.test(when) || whomSaid(when) ? ` (${when})` : ` (if ${when.replace(IF, "")})`}`, ...also];
  });
}

/** The lines with how far in they stand; a bare "1.2" under "1." stands further in, too. */
function linesOf(text: string): { title: string; lines: Line[] } {
  const raw = text.replace(/\r\n?/g, "\n").replace(/[\u2028\u2029\v]/g, "\n").replace(/ /g, " ").split("\n"), table = tableLines(raw), all = table ?? raw;
  let title = "", parts = 0;
  const lines = all.flatMap((line, index): Line[] => {
    const words = line.trim();
    if (!words || /^(?:\/\/|```|<!--)/.test(words)) return [];
    const head = /^#+\s*(.*)$/.exec(words);
    if (head) { title ||= plain(head[1]); return []; }
    const indent = line.slice(0, line.length - line.trimStart().length).replace(/\t/g, "    ").length, mark = MARK.exec(words), level = mark ? (mark[0].match(/\d+/g) ?? []).length : 0;
    if (level === 1) parts = 1;
    const own = mark ? words.slice(mark[0].length).trim() : words;
    return own ? [{ text: own, depth: 2 * indent + (level > 1 && parts ? level - 1 : 0), number: index + 1, marked: !!mark, ...(!table && index + 1 < all.length && !all[index + 1].trim() ? { apart: true } : {}) }] : [];
  });
  // "Procedure for loans" above its numbered steps is what they are called.
  const [first, ...others] = lines;
  // Round RP: what is said behind the numbered lines says nothing of the first.
  const counted = others.slice(0, others.reduce((last, { marked }, at) => marked ? at + 1 : last, 0));
  if (!table && first && !first.marked && others.length > 1 && others[0].marked && counted.filter(({ marked, depth }) => marked || depth > 0).length >= 0.7 * counted.length && !/[:?？]$/u.test(first.text)) { title ||= plain(first.text); return { title, lines: others }; }
  return { title, lines };
}

/** What is said of a step behind its name: in brackets, or after a dash or comma. */
interface Said { name: string; times: string[]; who: string | null; optional: boolean; when: string | null; repeats: boolean; }
function saidOf(text: string, known: (name: string) => string | undefined): Said {
  const said: Said = { name: text, times: [], who: null, optional: false, when: null, repeats: false };
  /** Round RS: "Laptop ordered (not for interns)", and of two such both have to be so. */
  const forThese = (when: string) => { said.when = said.when === null ? when : bothSaid(said.when, when); };
  const take = (part: string): boolean => {
    const own = part.trim(), time = timeSaid(own), whom = time ? null : whomSaid(own);
    if (OPTIONAL.test(own)) said.optional = true;
    else if (REPEATS.test(own)) said.repeats = true;
    else if (time?.only) said.times.push(time.side === null ? `max. ${own}` : own);
    else if (whom !== null) forThese(whom);
    // "Within 10 days of the repair", "P1: within 4 hours".
    else if (timeFrom(own)?.time.side || timeOfValue(own)) said.times.push(own);
    else if (IF.test(own) || /^(?:only|nur)\s/iu.test(own) && IF.test(own.replace(/^\S+\s+/, ""))) forThese(own.replace(/^(?:only|nur)\s+/iu, "").replace(IF, ""));
    else if (!time && numbersSaid(own)) forThese(own);
    else return false;
    return true;
  };
  for (let turn = 0; turn < 8 && known(plain(said.name)) === undefined; turn++) {
    const { name } = said, bracket = /^(.*\S)\s*(?:\(([^()]*)\)|\[([^[\]]*)\])[.,;]?$/u.exec(name);
    if (bracket) {
      if (bracket[3] !== undefined) { if (!take(bracket[3])) said.who = plain(bracket[3]) || null; said.name = bracket[1]; continue; }
      if (take(bracket[2])) { said.name = bracket[1]; continue; }
    }
    const tail = /^(.*\S)\s*(?:\s[–—-]\s|[,:;]\s)\s*([^–—,:;]+)$/u.exec(name);
    if (tail && take(tail[2])) { said.name = tail[1]; continue; }
    const optional = OPTIONAL_LAST.exec(name) ?? null;
    if (optional && optional.index > 0) { said.optional = true; said.name = name.slice(0, optional.index); continue; }
    // "Approve within 5 days", "Second approval if the amount is over 25,000".
    const words = [...name.matchAll(/\s+(?=\S)/gu)].map(({ index }) => index), limit = words.find((at) => { const time = timeSaid(name.slice(at)); return time?.side === "within" && (time.only || timeFrom(name.slice(at).trim())?.time.side === "within"); });
    if (limit !== undefined && limit > 0) { said.times.push(name.slice(limit).trim()); said.name = name.slice(0, limit); continue; }
    const when = /^(.*\S)\s*,?\s+(?:only\s+|nur\s+)?(?:if|when|wenn|falls|sofern)\s+(\S.*)$/iu.exec(name);
    if (when) { forThese(when[2]); said.name = when[1]; continue; }
    break;
  }
  const first = OPTIONAL_FIRST.exec(said.name);
  if (first && known(plain(said.name)) === undefined) { said.optional = true; said.name = said.name.slice(first[0].length); }
  said.name = plain(said.name);
  said.name = known(said.name) ?? said.name;
  return said;
}

/** Reads the text; `names`: the log's steps, whose names are left whole whatever stands in them; `columns`: what its cases are told by, to know "standard changes" for some of them. */
export function writtenProcess(text: string, names: readonly string[] = [], over?: ReadonlySet<string>, columns?: readonly NamedColumn[]): WrittenProcess {
  const raw = linesOf(text), told = toldLines(raw.lines, { names, over, columns }), title = raw.title || told.title, { lines } = told, exact = new Set(names), folded = new Map([...names].reverse().map((name) => [name.trim().toLocaleLowerCase(), name])), known = (name: string) => exact.has(name) ? name : folded.get(name.toLocaleLowerCase());
  const problems: string[] = [];
  let loose: string[] = [];
  const whole: string[] = [];

  const optional = (item: Item): Item => ({ kind: "choice", name: "", ways: [{ name: "", items: [item] }, { name: "", items: [] }], who: null });
  /** One step as it is written, with what is said of it. */
  const stepOf = (words: string, line: number, who: string | null): Item[] => {
    if (known(plain(words)) === undefined) {
      const back = BACK.exec(plain(words));
      if (back) return [{ kind: "back", to: plain(back[1]), line }];
      if (END.test(plain(words))) return [{ kind: "end" }];
      if (STRAIGHT.test(plain(words))) return [];
      const time = timeSaid(words);
      if (time && /(?<!\p{L})(?:whole|overall|total|end[- ]to[- ]end|insgesamt|gesamt\p{L}*|durchlaufzeit|lead time|cycle time)(?!\p{L})/iu.test(words) && words.length < 80) { whole.push(plain(words)); return []; }
      // A time on a line of its own is that of the next step.
      if (time?.only) { loose.push(time.side === null ? `max. ${plain(words)}` : plain(words)); return []; }
      // "Shipped / Picked up", "Shipped or Picked up": either of two the log has.
      for (const [form, kind] of [[/\s+(?:or|oder|ou|o|of)\s+|\s*\/\s*/iu, "choice"], [/\s+(?:and|und|et|y|e|en)\s+|\s*[+&]\s*/iu, "all"]] as const) {
        const parts = words.split(form).map((part) => known(plain(part)));
        if (parts.length < 2 || parts.some((part) => part === undefined)) continue;
        const ways = parts.map((part): Item[] => [{ kind: "step", name: part!, times: [], who, repeats: false, line }]);
        return [kind === "all" ? { kind, ways, who } : { kind, name: "", ways: ways.map((items) => ({ name: "", items })), who }];
      }
    }
    const said = saidOf(words, known);
    if (!said.name) return [];
    const step: Item = { kind: "step", name: said.name, times: [...loose, ...said.times], who: said.who ?? who, repeats: said.repeats, line };
    loose = [];
    if (said.when !== null) return [{ kind: "choice", name: question(said.when), ways: [{ name: "yes", items: [step] }, { name: "no", items: [] }], who: step.who }];
    return [said.optional ? optional(step) : step];
  };
  /** Steps in one line: "Register -> Approve -> Pay". */
  const chain = (words: string, line: number, who: string | null, then = false): Item[] => (known(plain(words)) === undefined ? words.split(ARROW) : [words]).flatMap((part) => then && known(plain(part)) === undefined ? part.split(THEN) : [part]).flatMap((part) => {
    // "Send refusal, end", "Tell the customer and go back to Register".
    const cut = known(plain(part)) === undefined ? /^(.*\S)\s*(?:[,.;–—]|\s(?:and|und|et|y|e))\s+(\S.*)$/iu.exec(part) : null;
    return cut && (END.test(plain(cut[2])) || BACK.test(plain(cut[2]))) ? [cut[1], cut[2]] : [part];
  }).filter((part) => part.trim()).flatMap((part) => stepOf(part, line, who));

  /** "yes: Second approval", "over 25,000 -> Second approval", "no". */
  const wayOf = (words: string): { name: string; rest: string } | null => {
    const own = known(plain(words)) !== undefined ? null : /^([^:([]{1,60}?|[^:]{1,60}[)\]])\s*:\s*(.*)$/u.exec(words) ?? /^(.{1,60}?)\s*(?:-+>|=+>|→)\s*(.*)$/u.exec(words) ?? (/^(yes|no|ja|nein|oui|non|sí|si|sì)\s*[,–—-]\s*(.*)$/iu.exec(words));
    if (own) return { name: plain(own[1].replace(IF, "")), rest: own[2] };
    return asYes(plain(words)) || asNo(plain(words)) ? { name: plain(words), rest: "" } : null;
  };
  const shortWay = (name: string) => asYes(name) ? "yes" : asNo(name) ? "no" : name;

  const read = (from: number, to: number, who: string | null): Item[] => {
    const items: Item[] = [];
    /** "Otherwise: …" on the lines behind a condition; the choice whose "no" is still open. */
    const others = (choice: Item & { kind: "choice" }, depth: number, next: number): { last: Item & { kind: "choice" }; at: number } => {
      let last = choice, at = next;
      while (at < to && lines[at].depth === depth && known(plain(lines[at].text)) === undefined) {
        const { text: other, number: line } = lines[at], more = ALSO_IF.exec(other), not = more ? null : ELSE.exec(other) ?? /^(?:no|nein|non|if no|wenn nein)(?=\s*[:,]|\s*$)/iu.exec(other);
        if (!more && !not) break;
        let end = at + 1;
        while (end < to && lines[end].depth > depth) end++;
        const rest = other.slice((more ?? not)![0].length).replace(/^\s*(?:[:,]|->|→)\s*/, ""), then = more ? /^(.+?)\s*(?::\s*|\s*(?:->|→)\s*|,\s+(?:then\s+|dann\s+)?|$)(.*)$/iu.exec(rest) : null;
        if (then) { const way: Item & { kind: "choice" } = { kind: "choice", name: question(then[1]), ways: [{ name: "yes", items: [...chain(then[2], line, who, true), ...read(at + 1, end, who)] }], who }; last.ways.push({ name: "no", items: [way] }); last = way; at = end; continue; }
        last.ways.push({ name: "no", items: [...chain(rest, line, who, true), ...read(at + 1, end, who)] });
        at = end;
        break;
      }
      return { last, at };
    };
    for (let at = from; at < to;) {
      const { text: words, depth, number } = lines[at];
      if (isRuleLine(words) || isAllowedLine(words)) { whole.push(words); at++; continue; }
      if (words.startsWith(ANY_TIME_LINE)) { if (words.length > ANY_TIME_LINE.length + 1) whole.push(words); at++; continue; }
      let next = at + 1;
      while (next < to && lines[next].depth > depth) next++;
      const inner = [at + 1, next] as const, deeper = next > at + 1, isKnown = known(plain(words)) !== undefined;
      /** The lines right below, each with what is below it. */
      const below = (first: number, last: number) => { const heads: [number, number][] = []; for (let one = first; one < last;) { let end = one + 1; while (end < last && lines[end].depth > lines[one].depth) end++; heads.push([one, end]); one = end; } return heads; };
      const waysIn = (first: number, last: number): Way[] => below(first, last).map(([one, end]) => { const way = wayOf(lines[one].text), rest = read(one + 1, end, who); return way ? { name: shortWay(way.name), items: [...chain(way.rest, lines[one].number, who, true), ...rest] } : { name: "", items: [...chain(lines[one].text, lines[one].number, who, true), ...rest] }; });
      at = next;
      if (!isKnown) {
        const all = ALL.exec(words) ?? (deeper ? ALL_LAST.exec(words) : null), one = all ? null : ONE.exec(words);
        if (all || one) {
          const rest = words.slice((all ?? one)![0].length), parts = rest ? rest.split(/\s*[,;/]\s*|\s+(?:and|or|und|oder|et|ou)\s+/iu).filter(Boolean).map((part) => stepOf(part, number, who)) : below(...inner).map(([first, last]) => [...chain(lines[first].text, lines[first].number, who, true), ...read(first + 1, last, who)]);
          if (parts.length > 1) { items.push(all ? { kind: "all", ways: parts, who } : { kind: "choice", name: "", ways: parts.map((own) => ({ name: "", items: own })), who }); continue; }
          if (parts.length) { items.push(...parts[0]); continue; }
          problems.push(`Line ${number}: “${words}” needs its steps below it, a little further in.`);
          continue;
        }
        // "If the amount is over 25,000: Second approval", and "Otherwise: …" on the next line.
        const also = IF.exec(words), given = also ? /^(.+?)\s*(?::\s*|\s*(?:-+>|=+>|→)\s*|,\s+(?:then\s+|dann\s+)?|\s+(?:then|dann)\s+|$)(.*)$/iu.exec(words.slice(also[0].length)) : null;
        if (given && !asYes(plain(words.replace(/:.*$/, ""))) && !asNo(plain(words.replace(/:.*$/, ""))) && (given[2] || deeper)) {
          const choice: Item & { kind: "choice" } = { kind: "choice", name: question(given[1]), ways: [{ name: "yes", items: [...chain(given[2], number, who, true), ...read(...inner, who)] }], who };
          const { last, at: after } = others(choice, depth, at);
          at = after;
          if (last.ways.length < 2) last.ways.push({ name: "no", items: [] });
          items.push(choice);
          continue;
        }
        // A question and what is done for each answer, below it or behind it.
        const asked = /^(.*?[?？])\s*(.*)$/u.exec(words);
        if (asked) {
          const ways: Way[] = [], behind = asked[2].replace(/^(?:[:–—-]|->|→)\s*/, "");
          if (behind) { const way = wayOf(behind); ways.push(way && (asYes(way.name) || asNo(way.name)) ? { name: shortWay(way.name), items: chain(way.rest, number, who, true) } : { name: "yes", items: chain(behind, number, who, true) }); if (deeper && !ways[0].items.length) ways[0].items = read(...inner, who); else ways.push(...waysIn(...inner)); }
          else if (deeper) { const own = waysIn(...inner); if (own.every(({ name }) => !name) && !own.some(({ items: all }) => !all.length)) ways.push(...own.length > 1 && below(...inner).length > 1 && !below(...inner).some(([one]) => wayOf(lines[one].text)) ? [{ name: "yes", items: own.flatMap(({ items: all }) => all) }] : own.map(({ items: all }) => ({ name: "yes", items: all }))); else ways.push(...own); }
          // The answers may stand right below, no further in.
          while (at < to && lines[at].depth === depth && (ways.length < 2 || asNo(plain(lines[at].text.replace(/\s*(?::|->|→|,).*$/, "")))) && known(plain(lines[at].text)) === undefined) {
            const way = wayOf(lines[at].text);
            if (!way || !asYes(way.name) && !asNo(way.name) && !numbersSaid(way.name)) break;
            let end = at + 1;
            while (end < to && lines[end].depth > depth) end++;
            ways.push({ name: shortWay(way.name), items: [...chain(way.rest, lines[at].number, who, true), ...read(at + 1, end, who)] });
            at = end;
          }
          if (!ways.length) { problems.push(`Line ${number}: “${asked[1]}” needs its answers below it, as “yes: …” and “no: …”.`); continue; }
          if (ways.length === 1) ways.push({ name: ways[0].name === "no" ? "yes" : ways[0].name === "yes" || !ways[0].name ? "no" : "otherwise", items: [] });
          items.push({ kind: "choice", name: question(asked[1]), ways, who });
          continue;
        }
        // "Accounts payable:" with its steps below, "Accounts payable: Register invoice", "After 3 days: Send a reminder".
        const led = /^([^:]{1,60}?)\s*:\s*(.*)$/u.exec(words);
        if (led && !/[([][^)\]]*$/.test(led[1]) && !OPTIONAL.test(plain(led[1])) && (led[2] || deeper) && !timeSaid(led[2])?.only && !ARROW.test(led[1])) {
          const time = timeSaid(led[1]);
          // "Ab 400.000 € Darlehensbetrag: Zweitvotum einholen".
          if (!time && numbersSaid(led[1])) { const choice: Item & { kind: "choice" } = { kind: "choice", name: question(led[1]), ways: [{ name: "yes", items: [...chain(led[2], number, who, true), ...read(...inner, who)] }], who }, { last, at: after } = others(choice, depth, at); at = after; if (last.ways.length < 2) last.ways.push({ name: "no", items: [] }); items.push(choice); continue; }
          if (time?.only) loose.push(time.side === null ? `max. ${plain(led[1])}` : plain(led[1]));
          // Round RQ: "Approve or reject", and then "Approved: Sign the contract": what comes after that step, and nobody's lane.
          const after = time?.only ? undefined : known(plain(led[1])), split = items[items.length - 1], named = (all: readonly Item[]) => { const end = all[all.length - 1]; return end?.kind === "step" && known(end.name) === after; };
          if (after !== undefined && split) {
            const way = split.kind === "choice" ? split.ways.find((own) => named(own.items)) : undefined, behind = [...chain(led[2], number, who), ...read(...inner, who)];
            if (way) { way.items.push(...behind); continue; }
            if (named(items)) { items.push(...behind); continue; }
          }
          const lane = time?.only ? who : plain(led[1]);
          items.push(...chain(led[2], number, lane), ...read(...inner, lane));
          continue;
        }
      }
      items.push(...chain(words, number, who));
      if (!deeper) continue;
      // "Approve" with "approved: Pay" and "rejected: back to Register" below it is a step and what comes of it.
      const heads = below(...inner), named = heads.map(([one]) => wayOf(lines[one].text));
      if (heads.length > 1 && named.every((way) => way !== null)) items.push({ kind: "choice", name: "", ways: waysIn(...inner), who });
      else items.push(...read(...inner, who));
    }
    return items;
  };
  const items = read(0, lines.length, null), sketch = sketched(title, items, whole, problems);
  const steps: string[] = [], tell = (all: readonly Item[]): void => { for (const item of all) if (item.kind === "step") { if (!isBeginOrEnd(item.name) && !steps.includes(item.name)) steps.push(item.name); } else if (item.kind === "choice") item.ways.forEach(({ items: own }) => tell(own)); else if (item.kind === "all") item.ways.forEach(tell); };
  tell(items);
  if (loose.length) problems.push(`“${loose.join("”, “")}” stands behind the last step: write it at the step it is for.`);
  const bpmn = steps.length > 1 ? sketchesAsBpmn([sketch]) : null;
  return { title, steps, bpmn: bpmn && withText(bpmn, text), problems, aside: told.aside.map(asideWords), read: told.read, plain: plainText(title, lines) };
}

/** Lines with how far in they stand, as text again. */
function plainText(title: string, lines: readonly Line[]): string {
  const open: number[] = [];
  return [...title ? [`# ${title}`] : [], ...lines.map(({ text, depth }) => { while (open.length && open[open.length - 1] > depth) open.pop(); if (!open.length || open[open.length - 1] < depth) open.push(depth); return `${"  ".repeat(open.length - 1)}${text}`; })].join("\n");
}

/** The boxes and arrows of what was read. */
function sketched(name: string, items: readonly Item[], whole: readonly string[], problems: string[]): Sketch {
  const boxes: SketchBox[] = [], lines: SketchLine[] = [], lanes = new Map<string, string>(), steps: { name: string; id: string }[] = [], backs: { from: Exit[]; to: string; line: number }[] = [];
  interface Exit { from: string; name: string; }
  const box = (shape: SketchShape, text: string, who: string | null = null, more: Partial<SketchBox> = {}): string => {
    let within = who === null ? undefined : lanes.get(who.toLocaleLowerCase());
    if (who !== null && within === undefined) { within = `lane ${lanes.size + 1}`; lanes.set(who.toLocaleLowerCase(), within); boxes.push({ id: within, text: who, shape: "frame", x: 0, y: 0, w: 0, h: 0 }); }
    const id = `b${boxes.length + 1}`;
    boxes.push({ id, text, shape, x: 0, y: 0, w: 0, h: 0, ...(within === undefined ? {} : { within }), ...more });
    return id;
  };
  const line = ({ from, name: text }: Exit, to: string, kind?: "note") => void lines.push({ id: `l${lines.length + 1}`, from, to, points: [], text, arrow: { start: false, end: kind === undefined }, ...(kind ? { kind, dashed: true } : {}) });
  const draw = (all: readonly Item[], into: readonly Exit[]): Exit[] => {
    let open = [...into];
    for (const item of all) {
      // Nothing comes after the end, or after the way back.
      if (!open.length) { if (item.kind === "step") problems.push(`Line ${item.line}: nothing leads to “${item.name}”.`); continue; }
      const enter = (to: string) => { for (const exit of open) line(exit, to); };
      if (item.kind === "end") { enter(box("round", "End")); open = []; }
      else if (item.kind === "back") { backs.push({ from: open, to: item.to, line: item.line }); open = []; }
      else if (item.kind === "step") {
        const id = box("box", item.name, item.who, item.repeats ? { bpmn: { kind: "task", element: "task", repeats: true } } : {});
        steps.push({ name: item.name, id });
        enter(id);
        for (const time of item.times) line({ from: box("note", time), name: "" }, id, "note");
        open = [{ from: id, name: "" }];
      } else {
        const ways = item.kind === "all" ? item.ways.map((own): Way => ({ name: "", items: own })) : item.ways, fork = item.kind === "all" ? box("bar", "", item.who) : box("diamond", item.name, item.who);
        // Round RP: a bar waits for every arrow into it, so ways that come from a choice meet before it.
        if (item.kind === "all" && open.length > 1) { const met = box("diamond", "", item.who); enter(met); open = [{ from: met, name: "" }]; }
        enter(fork);
        const out = ways.flatMap((way) => {
          const ends = draw(way.items, [{ from: fork, name: way.name }]);
          if (item.kind === "choice" || ends.length < 2) return ends;
          // Round RP: a step left out beside others came to where these meet by an arrow of its own, and that waits for every arrow: no case went on.
          const met = box("diamond", "", item.who);
          for (const exit of ends) line(exit, met);
          return [{ from: met, name: "" }];
        });
        if (item.kind === "choice" || out.length < 2) open = out;
        else { const join = box("bar", "", item.who); for (const exit of out) line(exit, join); open = [{ from: join, name: "" }]; }
      }
    }
    return open;
  };
  const start = box("round", "Start"), left = draw(items, [{ from: start, name: "" }]);
  if (left.length) { const end = box("round", "End"); for (const exit of left) line(exit, end); }
  for (const { from, to, line: number } of backs) {
    const wanted = to.toLocaleLowerCase(), nth = /^\d+$/.test(to) ? steps[Number(to) - 1] : undefined, found = nth ?? steps.find((step) => same(step.name, to)) ?? steps.find((step) => step.name.toLocaleLowerCase().startsWith(wanted)) ?? steps.find((step) => step.name.toLocaleLowerCase().includes(wanted));
    if (found) for (const exit of from) line(exit, found.id);
    else { problems.push(`Line ${number}: no step is called “${to}”, so nothing leads back to it.`); const end = box("round", "End"); for (const exit of from) line(exit, end); }
  }
  for (const text of whole) box("note", text);
  // Beginning and end stand beside the steps they are next to.
  const placed = new Map(boxes.map((own) => [own.id, own])), beside = (id: string, side: "from" | "to") => { const next = lines.find((own) => own[side] === id && own.kind === undefined)?.[side === "from" ? "to" : "from"]; return next === undefined ? undefined : placed.get(next)?.within; };
  for (const own of boxes) if (own.shape === "round") { const within = own.id === start ? beside(own.id, "from") : beside(own.id, "to"); if (within !== undefined) own.within = within; }
  return { name, boxes, lines, unplaced: true };
}

/** The text itself goes with the file, so that it can be changed later on. */
export const withText = (bpmn: string, text: string) => bpmn.replace(/<process\b[^>]*>/, (tag) => `${tag}<documentation textFormat="text/x-minera-steps">${xmlEscape(text)}</documentation>`);
/** The text a BPMN file was written from; null for any other. */
export const textOf = (bpmn: string): string | null => { const found = /<documentation textFormat="text\/x-minera-steps">([\s\S]*?)<\/documentation>/.exec(bpmn); return found ? decodedMarkup(found[1]) : null; };

export const WRITTEN_KEY = "minera.writtenSteps";
/** What was written last, where at least half of its steps are this log's. */
export function writtenBefore(names: readonly string[]): string | null {
  const text = readStored(WRITTEN_KEY), steps = text ? writtenProcess(text, names).steps : [];
  return steps.length && matchedSteps(guessedSteps(steps.map((name) => ({ name, event: false })), names).match) * 2 >= steps.length ? text : null;
}

/** Round RO: the steps after which nearly every case that comes to them is over. */
export function overSteps(paths: readonly { activities: readonly number[]; count: number }[], names: readonly string[]): Set<string> {
  const has = new Map<number, number>(), last = new Map<number, number>();
  for (const { activities, count } of paths) { for (const step of new Set(activities)) has.set(step, (has.get(step) ?? 0) + count); const end = activities[activities.length - 1]; if (end !== undefined) last.set(end, (last.get(end) ?? 0) + count); }
  return new Set([...last].flatMap(([step, times]) => times >= 5 && times >= 0.9 * has.get(step)! ? [names[step]] : []));
}

/** The way most cases take, as such a text: what to start from. Steps not all of the main paths have are marked as such; `all`: every path, for the order of two steps no main path has both of. */
export function pathsAsText(paths: readonly { activities: readonly number[]; count: number }[], names: readonly string[], all = paths): string {
  if (!paths.length) return "";
  const main = paths.map(({ activities }) => new Set(activities)), order = [...main[0]], open = new Map<number, number>();
  for (const { activities, count } of paths) for (const step of new Set(activities)) if (!main[0].has(step)) open.set(step, (open.get(step) ?? 0) + count);
  if (open.size) {
    const wanted = new Set([...order, ...open.keys()]), ahead = new Map<string, number>();
    for (const { activities, count } of all) { const own = [...new Set(activities)].filter((step) => wanted.has(step)); own.forEach((a, at) => { for (const b of own.slice(at + 1)) ahead.set(`${a} ${b}`, (ahead.get(`${a} ${b}`) ?? 0) + count); }); }
    // Each goes where it stands right to the most steps already there, by how the cases do them.
    for (const [step] of [...open].sort((a, b) => b[1] - a[1])) {
      const lead = order.map((other) => (ahead.get(`${other} ${step}`) ?? 0) - (ahead.get(`${step} ${other}`) ?? 0));
      let best = 0, most = 0, sum = 0;
      lead.forEach((own, at) => { sum += own; if (sum >= most && own > 0) { most = sum; best = at + 1; } });
      order.splice(best, 0, step);
    }
  }
  const again = new Set(paths[0].activities.filter((step, at, own) => own.indexOf(step) !== at)), place = new Map(order.map((step, at) => [step, at]));
  // "Rejected" ends the cases that come to it, while the others go on: what comes later is not asked of them.
  const lasts = paths.map(({ activities }) => activities[activities.length - 1]), over = new Set(lasts.filter((step) => !main[0].has(step) && main.every((path, at) => !path.has(step) || lasts[at] === step)));
  return order.map((step, at) => over.has(step) && at + 1 < order.length ? `One of:\n  ${names[step]}, then end\n  go on` : `${names[step]}${main.every((path, index) => path.has(step) || over.has(lasts[index]) && place.get(lasts[index])! < at) ? "" : " (if needed)"}${again.has(step) ? " (may repeat)" : ""}`).join("\n");
}
