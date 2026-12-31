// Round LM-C331: how long what has to be done waits before anybody begins with it.
//
//   Order No, Task Type, Created,          Started,          Completed
//   SO610000, Pick,      2026-01-05 06:01, 2026-01-05 07:32, 2026-01-05 07:38
//   SO610000, Pack,      2026-01-05 07:38, 2026-01-05 07:44, 2026-01-05 07:51
//
// Warehouses, robots, computing clusters, garages and laboratories keep three times a row: when a task came in, when it was
// begun and when it was done. The step got the last two. A later task's wait is seen, as the one before it ended when it
// came in; that of a case's first task was nowhere, though that is the queue everybody stands in: orders lay 74 minutes
// before they were picked in one zone and 11 in the others, and no page said so. So the moment a case came in is put before
// its first step as a step of its own, with a way back to the rows as they are.
import { csvHeaderLine, csvHeaderNames, csvRecords } from "./app-logic";
import { plannedColumnName } from "./csv-column-guess";
import { CellRows, csvCell, eachOnce } from "./csv-cells";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";
import { writtenLike } from "./csv-first-stages";
import { stepNameOf } from "./csv-milestones";
import type { OrderColumns } from "./csv-newest-first";
import { keepStepsTogether } from "./csv-step-marks";
import { DATE_WORD, nameWords, PREFIX_WORD } from "./csv-step-pairs";
import { ascending } from "./sorted";
import { dayFirstColumn, parseStartTime, stepStartNamed, takenUpNamed } from "./step-durations";

/** What came in ("Task Created", "Job submitted at"), and that it did. */
const THING = /^(?:task|job|item|work|ticket|case|entry|record|row|wo|workorder|auftrag|aufgabe|vorgang|tarea|trabajo|tache|taak|opdracht)$/;
const CAME_IN = new RegExp(`^(?:${["created?", "creation", "submit", "submitted", "submission", "queued", "enqueued", "queue", "requested", "request", "received", "receipt", "released?", "raised", "opened", "logged", "reported", "registered", "ordered", "order", "issued", "arrived", "arrival", "booked in", "checked in", "check in",
  "dropped off", "came in", "eligible", "available", "ready", "erstellt", "angelegt", "erfasst", "eingang", "eingegangen", "angefordert", "beauftragt", "gemeldet", "freigegeben", "ankunft", "cree", "demande", "recu", "soumis", "commande", "depose", "arrivee", "creado", "creada", "creacion", "solicitado", "solicitada", "solicitud", "recibido", "recibida", "llegada",
  "criado", "criada", "criacao", "solicitacao", "recebido", "chegada", "creato", "creata", "creazione", "richiesto", "richiesta", "ricevuto", "arrivo", "aangemaakt", "aangevraagd", "ontvangen", "aangemeld", "utworzono", "zgloszono", "skapad", "oprettet", "opprettet", "modtaget", "mottagen"].join("|")})$`);
/** Whether a column by its name holds when the work of its row came in. */
export function cameInNamed(name: string): boolean {
  if (plannedColumnName(name)) return false;
  const words = nameWords(name).filter((word) => !DATE_WORD.test(word) && !PREFIX_WORD.test(word)), rest = words.filter((word) => !THING.test(word));
  return CAME_IN.test(rest.join(" "));
}

/** The part of the rows whose times must be in order, and that must have the moment they came in. */
const IN_ORDER = 0.95, FILLED = 0.9;
/** Cases that waited, their share, and from how long on a wait is one (ms): a system that writes a task down as it begins has a second between the two. */
const FEWEST = 10, SOME_WAIT = 0.1, A_WAIT = 10_000;
/** What came in longer ago than that, in most cases, is another thing: when the customer was entered, say. */
const LONG_AGO = 366 * 86_400_000;
/** The part of the cases that must have several rows; with one row a case its dates are steps already (csv-milestones.ts). */
const SEVERAL = 0.05;
/** A larger table is opened as it is: all of it is read before its first row is written. */
const LARGEST = 1 << 27;

interface FirstRow { row: number; begun: number; came: number; rows: number }

/** The columns that may say it, the plainest ahead: before the row's start in the rows looked at. */
function columnsOf(names: readonly string[], rows: readonly (readonly string[])[], start: number, taken: readonly number[]): { at: number; dayFirst: boolean }[] {
  const begins = rows.map((row) => (row[start] ?? "").trim()), startDayFirst = dayFirstColumn(begins);
  return names.flatMap((name, at) => {
    // Round LM-C334: beside when a task was taken up, when it "started" is when it came.
    if (taken.includes(at) || !cameInNamed(name) && !(takenUpNamed(names[start]) && /start/i.test(name) && stepStartNamed(name) && !plannedColumnName(name))) return [];
    const cells = rows.map((row) => (row[at] ?? "").trim()), dayFirst = dayFirstColumn(cells);
    let known = 0, before = 0;
    cells.forEach((cell, row) => { const came = cell ? parseStartTime(cell, dayFirst) : NaN, begun = parseStartTime(begins[row], startDayFirst); if (!Number.isFinite(came) || !Number.isFinite(begun)) return; known++; if (came <= begun) before++; });
    return known && before >= IN_ORDER * known ? [{ at, dayFirst }] : [];
  });
}

/** The table with the moment each case came in as its first step, `apart` the file as picked; null where no column says so or nobody waited. */
export async function fileWithWaitsAhead(file: File, delimiter: string, columns: OrderColumns & { who?: string; start: string }, sample: readonly string[][], apart: File): Promise<File | null> {
  if (file.size > LARGEST) return null;
  const names = csvHeaderNames(csvRecords(await file.slice(0, 1 << 16).text(), false, 1)[0] ?? "", delimiter), [id, step, time, start] = [columns.id, columns.step, columns.time, columns.start].map((name) => names.indexOf(name));
  if (Math.min(id, step, time, start) < 0) return null;
  const readerOf = (column: number) => { const dayFirst = dayFirstColumn(sample.map((row) => row[column] ?? "")); return eachOnce((text) => parseStartTime(text, dayFirst)); }, startOf = readerOf(start), endOf = readerOf(time);
  for (const { at, dayFirst } of columnsOf(names, sample, start, [id, step, time, start])) {
    const asked = [...new Set([id, step, start, at, time])].sort((a, b) => a - b), places = [id, step, start, at, time].map((place) => asked.indexOf(place)), cases = new Map<string, FirstRow>(), steps = new Set<string>(), cameOf = eachOnce((text) => parseStartTime(text, dayFirst));
    let place = 0, known = 0, ordered = 0, down = 0, up = 0, last = NaN;
    await forEachPieceOf(file, (text) => {
      const rows = new CellRows(text, delimiter, asked);
      rows.next();
      while (rows.next()) {
        const [own, name, begin, enter, done] = places.map((cell) => (rows.cell(cell) ?? "").trim()), row = place++, begun = startOf(begin), came = enter ? cameOf(enter) : NaN;
        if (name) steps.add(name.toLocaleLowerCase("en"));
        if (!own) continue;
        // Round LM-C334: what a system did by itself has no start ("Process started"). Where that comes first, the wait is counted from there.
        if (!Number.isFinite(begun)) { const at = endOf(done), first = cases.get(own); if (!Number.isFinite(at)) continue; if (!first) cases.set(own, { row, begun: at, came: NaN, rows: 0 }); else if (at <= first.begun) { first.row = row; first.begun = at; first.came = NaN; } continue; }
        if (Number.isFinite(came)) { known++; if (came <= begun) ordered++; }
        if (begun < last) down++; else if (begun > last) up++;
        last = begun;
        const first = cases.get(own);
        if (!first) { cases.set(own, { row, begun, came, rows: 1 }); continue; }
        first.rows++;
        if (begun < first.begun) { first.row = row; first.begun = begun; first.came = came; }
      }
    });
    const all = [...cases.values()], rows = all.reduce((sum, first) => sum + first.rows, 0), called = stepNameOf(names[at].trim());
    if (known < FILLED * rows || ordered < IN_ORDER * known || all.filter((first) => first.rows > 1).length < SEVERAL * all.length || steps.has(called.toLocaleLowerCase("en"))) continue;
    const told = all.filter(({ came, begun }) => came <= begun), waits = ascending(told.map(({ came, begun }) => begun - came)), waited = waits.filter((wait) => wait >= A_WAIT).length;
    if (waited < Math.max(FEWEST, SOME_WAIT * all.length) || waits[waits.length >> 1] > LONG_AGO) continue;

    const firsts = new Set(told.map(({ row }) => row)), seen = new Map<string, string[]>(), varies = names.map(() => false);
    await forEachPieceOf(file, (text) => {
      for (const record of csvRecords(text, false, Infinity).slice(1)) {
        const row = csvHeaderNames(record, delimiter), own = (row[id] ?? "").trim(), first = seen.get(own);
        if (!first) seen.set(own, row); else for (let column = 0; column < names.length; column++) if (!varies[column] && (row[column] ?? "") !== (first[column] ?? "")) varies[column] = true;
      }
    });
    seen.clear();
    let row = 0, unwritten = 0;
    const written = await fileRewrittenInPieces(file, (text) => {
      const [header, ...records] = csvRecords(text, false, Infinity), out = [header ?? csvHeaderLine(text)];
      for (const record of records) {
        if (!firsts.has(row++)) { out.push(record); continue; }
        const cells = csvHeaderNames(record, delimiter), came = (cells[at] ?? "").trim(), when = writtenLike(came, (cells[time] ?? "").trim(), dayFirst), from = writtenLike(came, (cells[start] ?? "").trim(), dayFirst);
        if (when === null || from === null) { unwritten++; out.push(record); continue; }
        // What is the case's own stays; who did the first step, and what else was said of it, is of that step.
        const added = names.map((name, column) => column === step ? called : column === time ? when : column === start ? from : column === at ? cells[column] ?? "" : varies[column] || name === columns.who ? "" : cells[column] ?? "").map((value) => csvCell(value, delimiter)).join(delimiter);
        out.push(...(down > up ? [record, added] : [added, record]));
      }
      return `${out.join("\n")}\n`;
    });
    if (unwritten > (1 - IN_ORDER) * firsts.size) continue;
    keepStepsTogether(written, { apart, text: `“${names[at].trim()}” says when each case came in, before its first step was begun. That is read as a step of its own, so that the wait for the first one counts.`, back: "Read the rows as they are" });
    return written;
  }
  return null;
}
