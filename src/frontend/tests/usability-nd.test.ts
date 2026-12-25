import { describe, expect, it, vi } from "vitest";
import { mineActiveDataset } from "../src/api";
import { csvHeaderNames, csvRecords, lastRecordEnd } from "../src/app-logic";
import { fileWithPlainAmounts, plainAmount, readAmounts, withPlainAmounts, type AmountColumn } from "../src/csv-amounts";
import { CellRows, csvCell, eachOnce } from "../src/csv-cells";
import { joinedDayClock, withDateTimeColumn, withReadableTimes } from "../src/csv-date-time";
import { fileWithStepTexts, stepTexts } from "../src/csv-step-texts";
import { utf8TableFile } from "../src/opened-log-file";
import { firstSections, reportSections } from "../src/report";
import { firstFindingSlices, reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

// Round ND: 864,295 claims exported in German showed their columns 9 s after they were picked. A pass over the table
// looks up the cells it needs and copies the text between them; what it writes is the same text to the last character.

/** Random numbers that come out the same each time. */
const dice = (seed: number) => (sides: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % sides; };

const CELLS = ["", "a", "12", "1.234,50 €", "(3,10)", "-", "x;y", "x,y", 'say "hi"', '5" pipe', "two\nlines", " spaced ", "Prüfung", "a\tb", "\u00a0", "n/a", "2024-01-02 10:00"];
/** A table as programs write one, and as they do not: short and long rows, blank lines, odd quotes, every kind of line end. */
function table(roll: (sides: number) => number, delimiter: string): string {
  const width = 1 + roll(5), quoting = roll(4), ends = [["\n"], ["\r\n"], ["\n", "\r\n", "\r"]][roll(3)];
  const written = (value: string) => quoting === 0 ? value.replace(/["\r\n]/g, "").replaceAll(delimiter, " ") : quoting === 1 ? `"${value.replace(/"/g, '""')}"` : quoting === 2 ? csvCell(value, delimiter) : roll(9) ? csvCell(value, delimiter) : value + '"tail';
  let text = Array.from({ length: width }, (_, at) => `c${at}`).join(delimiter) + ends[0];
  for (let row = roll(12); row > 0; row--) {
    if (!roll(8)) text += ["", "  ", "\t"][roll(3)];
    else text += Array.from({ length: Math.max(1, width + (roll(6) ? 0 : roll(3) - 1)) }, () => written(CELLS[roll(CELLS.length)])).join(delimiter);
    if (row > 1 || roll(2)) text += ends[roll(ends.length)];
  }
  return roll(20) ? text : `\ufeff${text}`;
}

describe("a few cells of each row", () => {
  it("are those that taking every row apart gives, and so is the text written from them", () => {
    let changed = 0;
    for (let seed = 1; seed <= 6000; seed++) {
      const roll = dice(seed), delimiter = [",", ";", "\t", "|"][roll(4)], text = table(roll, delimiter);
      const columns = [0, 1, 2, 3, 5].filter(() => roll(2)), records = csvRecords(text, false, Infinity), rows = new CellRows(text, delimiter, columns);
      const as: string[] = [], put: string[] = [], further: string[] = [], a = new CellRows(text, delimiter, columns), b = new CellRows(text, delimiter, columns), c = new CellRows(text, delimiter, columns);
      records.forEach((record, at) => {
        const values = csvHeaderNames(record, delimiter);
        expect([rows.next(), rows.index, rows.record, rows.single]).toEqual([true, at, record, values.length === 1]);
        expect(columns.map((_, k) => rows.cell(k))).toEqual(columns.map((column) => values[column]));
        a.next(); a.keep(); as.push(record);
        const own = columns.map(() => roll(3) ? CELLS[roll(CELLS.length)] : null), next = [...values];
        columns.forEach((column, k) => { if (own[k] !== null && column < values.length) next[column] = own[k]!; });
        b.next(); b.replace(own); put.push(next.map((value) => csvCell(value, delimiter)).join(delimiter));
        if (columns.length) {
          const more = [CELLS[roll(CELLS.length)], ...(roll(2) ? ["z"] : [])], last = columns.at(-1)!, filled = [...values];
          while (filled.length <= last) filled.push("");
          filled.splice(last + 1, 0, ...more);
          c.next(); c.insert(more); further.push(filled.map((value) => csvCell(value, delimiter)).join(delimiter));
        }
        changed++;
      });
      expect(rows.next()).toBe(false);
      const lines = (of: string[]) => of.map((line) => `${line}\n`).join("");
      expect(a.written()).toBe(lines(as));
      expect(b.written()).toBe(lines(put));
      expect(c.written()).toBe(lines(further));
    }
    expect(changed).toBeGreaterThan(20_000);
  });

  it("are found in a text without a single delimiter or closing quote in one pass", () => {
    const started = performance.now(), rows = new CellRows(`${"word\n".repeat(200_000)}"open`, ";", [0, 1]);
    let count = 0;
    while (rows.next()) { count++; expect(rows.cell(1)).toBeUndefined(); }
    expect(count).toBe(200_001);
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("the last whole record ends where it did", () => {
    const ends = (text: string) => { let start = 0; for (const mark of text.matchAll(/\r|\n/g)) start = mark.index + 1; return start; };
    for (const text of ["", "a", "a\n", "a\r\nb", "a\r", "a\nb\r\nc\rd", "a\r\n"]) expect(lastRecordEnd(text)).toBe(ends(text));
    expect(lastRecordEnd('a\n"b\nc')).toBe(2);
  });

  it("a function worked out once a text answers each text as itself", () => {
    let calls = 0;
    const length = eachOnce((text) => { calls++; return text.length; });
    expect(["a", "a", "bb", "a", "bb", ""].map(length)).toEqual([1, 1, 2, 1, 2, 0]);
    expect(calls).toBe(3);
  });
});

describe("a table made ready", () => {
  it("has its amounts and times written as before", () => {
    const columns: AmountColumn[] = [{ name: "c2", index: 2, unit: "€", decimal: "comma", newName: "c2 (€)", example: "" }, { name: "c0", index: 0, unit: "", decimal: "comma", newName: "c0", example: "" }];
    const before = (text: string, delimiter: string) => csvRecords(text, false, Infinity).map((record, at) => {
      const values = csvHeaderNames(record, delimiter);
      if (at > 0 && values.length === 1) return record;
      for (const column of columns) if (column.index < values.length) values[column.index] = at === 0 ? column.newName : plainAmount(values[column.index], "comma");
      return values.map((value) => csvCell(value, delimiter)).join(delimiter);
    }).join("\n") + "\n";
    const time = (value: string) => value.includes("a") ? `${value};"` : null;
    const timed = (text: string, delimiter: string) => csvRecords(text, false, Infinity).map((record, at) => {
      const values = csvHeaderNames(record, delimiter), written = at === 0 || values[0] === undefined ? null : time(values[0]);
      return written === null ? record : [written, ...values.slice(1)].map((value) => csvCell(value, delimiter)).join(delimiter);
    }).join("\n") + "\n";
    for (let seed = 1; seed <= 1500; seed++) {
      const roll = dice(seed * 7), delimiter = [",", ";"][roll(2)], text = table(roll, delimiter);
      expect(withPlainAmounts(text, delimiter, columns)).toBe(before(text, delimiter));
      expect(withReadableTimes(text, delimiter, "c0", time)).toBe(timed(text, delimiter));
    }
  });

  it("in Windows' letters, with German amounts", async () => {
    const rows = Array.from({ length: 300 }, (_, at) => `S-${at >> 1};Prüfen;${1 + at % 28}.02.2025 08:${10 + at % 50};1.${100 + (at >> 1)},50 €;"Müller; Köln"`);
    const latin = (text: string) => Uint8Array.from([...text].map((letter) => letter === "€" ? 0x80 : letter.charCodeAt(0)));
    const picked = new File([latin(["Schaden;Schritt;Zeit;Betrag;Kunde", ...rows].join("\r\n"))], "claims.csv"), file = await utf8TableFile(picked);
    const read = (await fileWithPlainAmounts(file, (await file.text()).slice(0, 1 << 16), false))!;
    expect((await read.text()).split("\n").slice(0, 3)).toEqual(["Schaden;Schritt;Zeit;Betrag (€);Kunde", 'S-0;Prüfen;1.02.2025 08:10;1100.50;"Müller; Köln"', 'S-0;Prüfen;2.02.2025 08:11;1100.50;"Müller; Köln"']);
    expect(readAmounts(read).map((column) => column.newName)).toEqual(["Betrag (€)"]);
  });

  it("has a column of its sentences' steps beside them, a short row filled up", async () => {
    const said = (at: number) => [`Order ${4000 + at} received`, `"Invoice INV-${at} sent, by mail"`][at % 2];
    const text = ["id;note;when", ...Array.from({ length: 200 }, (_, at) => `${at};${said(at)};2025-02-03`), "200", "201;", ""].join("\n"), file = new File([text], "notes.csv");
    const read = (await fileWithStepTexts(file, text, false))!, lines = (await read.text()).split("\n");
    expect(stepTexts(read)).toMatchObject({ column: "note (step)", steps: 2 });
    expect(lines[0].startsWith("id;note;note (step)")).toBe(true);
    expect(lines[2]).toMatch(/^1;Invoice INV-1 sent, by mail;Invoice [^;]*sent, by mail;.*2025-02-03$/);
    expect(lines[201]).toBe("200");
  });
});

describe("a table over 128 MiB", () => {
  const posted = async (name: string, size: number) => {
    const fetch = vi.fn(async () => new Response("", { status: 413 })), file = new File(["case_id,activity,timestamp\n1,a,2024-01-01\n"], name);
    vi.stubGlobal("fetch", fetch);
    Object.defineProperty(file, "size", { value: size });
    await expect(mineActiveDataset(file)).rejects.toThrow("1 GiB limit");
    return ((fetch.mock.calls as unknown as [string, RequestInit][]).map(([, init]) => init?.body).find((body) => body instanceof FormData)!.get("log") as File).name;
  };
  it("goes to the server as it is, as an XES log does since round NZ; one over 1 GiB is compressed", async () => {
    expect(await posted("claims.csv", 200 * 2 ** 20)).toBe("claims.csv");
    expect(await posted("claims.xes", 200 * 2 ** 20)).toBe("claims.xes");
    expect(await posted("claims.xes", 2 ** 30 + 1)).toBe("claims.xes.gz");
    expect(await posted("claims.csv", 2 ** 30 + 1)).toBe("claims.csv.gz");
    vi.unstubAllGlobals();
  });
});

describe("a date and a time in columns of their own", () => {
  const cells = ["2024-01-31", "31.12.2024", "20240131", "", " 9:05", "14:00 Uhr", "134338", "23:50", "a;b", 'say "x"', "00:10"];
  // As it was done: every row taken apart, the joined time put in the date's place and the cells it was made of taken out.
  const apart = (text: string, delimiter: string, date: number, time: number, start: { date: number; time: number } | null) => {
    const shared = start?.date === date, main = shared ? time : date, dropped = shared ? [start!.time] : [time, ...(start ? [start.time] : [])];
    return csvRecords(text, false, Infinity).map((record, at) => {
      const values = csvHeaderNames(record, delimiter), own = (column: number) => (values[column] ?? "").trim();
      const cell = at ? joinedDayClock(own(date), own(time)) : "When", begun = !start ? "" : at ? joinedDayClock(own(start.date), own(start.time)) : "Begun";
      while (values.length <= main) values.push("");
      if (start) { while (values.length <= start.date) values.push(""); values[start.date] = begun; }
      values[main] = cell;
      return `${values.filter((_, column) => !dropped.includes(column)).map((value) => csvCell(value, delimiter)).join(delimiter)}\n`;
    }).join("");
  };

  it("are joined as taking every row apart joins them, wherever the columns stand", () => {
    for (let seed = 1; seed <= 3000; seed++) {
      const roll = dice(seed), delimiter = [",", ";"][roll(2)], places = [0, 1, 2, 3, 4].sort(() => roll(3) - 1), names = ["c0", "c1", "c2", "c3", "c4"], begun = roll(3);
      const [date, time] = places, start = begun === 0 ? null : { date: begun === 1 ? date : places[2], time: places[3] };
      // Under one date the end of a night shift is on the next day; the hours here do not go over midnight.
      const clock = (column: number) => begun === 1 && column !== date ? column === time ? "23:50" : "00:10" : cells[roll(cells.length)];
      const rows = Array.from({ length: roll(8) }, () => names.slice(0, roll(7) ? 5 : 1 + roll(5)).map((_, column) => roll(4) ? csvCell(clock(column), delimiter) : `"${clock(column).replace(/"/g, '""')}"`).join(delimiter));
      const text = [names.join(delimiter), ...rows].join("\r\n");
      const joined = withDateTimeColumn(text, delimiter, { date: names[date], time: names[time], name: "When", ...(start ? { start: { date: names[start.date], time: names[start.time], name: "Begun" } } : {}) });
      expect(joined).toBe(apart(text, delimiter, date, time, start));
    }
  });
});

describe("a report on a big log", () => {
  const START = Date.UTC(2025, 2, 3, 8), HOUR = 3_600_000;
  const traces = Array.from({ length: 60 }, (_, i) => ({ case_id: `O-${i}`, attributes: { channel: i % 3 ? "Web" : "Partner" }, events: [0, 1, 2].map((activity) => ({ activity, timestamp: new Date(START + (i * 24 + activity * (i % 3 ? 2 : 30)) * HOUR).toISOString(), resource: ["ana", "ben"][activity % 2] })) }));
  const data = {
    dataset: "orders.csv", trace_count: 60, event_count: 180, activities: ["Receive", "Check", "Ship"].map((name, at) => ({ name, count: 60, start_count: at ? 0 : 60, end_count: at === 2 ? 60 : 0, rework_cases: 0 })),
    edges: [{ source: 0, target: 1, count: 60 }, { source: 1, target: 2, count: 60 }], variants: [{ activities: [0, 1, 2], count: 60 }], resources: { resources: [{ name: "ana", event_count: 120 }, { name: "ben", event_count: 60 }] }, traces,
  } as unknown as MineraExport;

  it("shows first what its finished sections say", () => {
    for (const working of [{ on: false, text: "" }, { on: true, text: "Mon-Fri 09:00-17:00" }]) {
      const request: ReportRequest = { data, traces: traces as unknown as Trace[], working, map: null, mapNote: null };
      const first = firstSections(wholly(firstFindingSlices(request))), whole = reportSections(wholly(reportFindingSlices(request)));
      expect(first.map(({ id }) => id)).toEqual(["summary", "variants", "durations", "steps"]);
      for (const section of first) {
        const later = whole.find(({ id }) => id === section.id)!;
        expect(later.title).toBe(section.title);
        expect(section.blocks.length).toBeGreaterThan(0);
        // Nothing is said that the finished report says otherwise.
        for (const block of section.blocks) expect(later.blocks).toContainEqual(block);
      }
    }
  });
});
