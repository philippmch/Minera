import { describe, expect, it } from "vitest";
import { csvRecords, lastRecordEnd, RecordEnds } from "../src/app-logic";
import { fileWithPlainAmounts, plainAmount } from "../src/csv-amounts";
import { forEachPieceOf } from "../src/csv-date-time";
import { aboutTexts, fileWithStepTexts, stepTexts } from "../src/csv-step-texts";
import { forgetText, keepText, textPieces } from "../src/file-text";
import { markEnd, resetEndMarks, showEndMarksOf } from "../src/end-marks";
import { utf8TableFile } from "../src/opened-log-file";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import type { ReportPicture } from "../src/report-pictures";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

// Round NE: a big table is made ready with less work: its text is put together and looked through once for each pass.

/** Random numbers that come out the same each time. */
const dice = (seed: number) => (sides: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % sides; };

describe("the last whole record", () => {
  it("ends where going through every record ends", () => {
    const bits = ['"', '"', '""', "\n", "\r\n", "\r", ",", ";", "\t", "|", "a", " ", "word", ',"', '",', '"\n"'];
    for (let seed = 1; seed <= 20000; seed++) {
      const roll = dice(seed);
      let text = roll(20) ? "" : "\ufeff", start = 0;
      for (let n = roll(18); n > 0; n--) text += bits[roll(bits.length)];
      const ends = new RecordEnds(text);
      for (let end = ends.next(0); end >= 0; end = ends.next(start)) start = end + 1;
      expect([text, lastRecordEnd(text)]).toEqual([text, start]);
    }
  });
  it("is found behind a quoted field with line breaks, and ahead of one that is still open", () => {
    expect(lastRecordEnd('a,"x\ny"\nb,"z\n')).toBe(8);
    expect(lastRecordEnd('a,"x\ny",12" pipe\nb')).toBe(17);
    expect(lastRecordEnd('"open\nfor ever\n')).toBe(0);
    expect(lastRecordEnd("")).toBe(0);
  });
});

describe("a table gone through in pieces", () => {
  it("gives each row once, under its header, wherever the pieces are cut", async () => {
    for (const lead of ["", "\ufeff", "\n\n"]) {
      const rows = Array.from({ length: 90_000 }, (_, at) => `${at},"${at % 7 ? "a step" : 'two\nlines, "" quoted'}",€ ${at % 100},${"x".repeat(at % 60)}`);
      const header = '"case, id",step,amount,note', text = `${lead}${[header, ...rows].join("\r\n")}`, seen: string[] = [];
      let pieces = 0;
      await forEachPieceOf(new File([text], "a.csv"), (piece) => {
        const [first, ...own] = csvRecords(piece, false, Infinity);
        expect(first).toBe(header);
        for (const row of own) seen.push(row);
        pieces++;
      });
      expect(pieces).toBeGreaterThan(1);
      expect(seen.length).toBe(rows.length);
      expect(seen.every((row, at) => row === rows[at])).toBe(true);
    }
  });
  it("ends when the visitor has seen enough, and visits a table without a row once", async () => {
    let pieces = 0;
    await forEachPieceOf(new File(["a,b\n" + "1,2\n".repeat(2_000_000)], "a.csv"), () => { pieces++; return false; });
    expect(pieces).toBe(1);
    const seen: string[] = [];
    await forEachPieceOf(new File(["a,b"], "a.csv"), (text) => { seen.push(text); });
    await forEachPieceOf(new File([""], "a.csv"), (text) => { seen.push(text); });
    expect(seen).toEqual(["a,b"]);
  });
  it("is decoded once: checking its letters keeps its text for the next pass", async () => {
    const text = "a,b\n" + "Prüfung,€\n".repeat(700_000), file = new File([text], "a.csv");
    expect(await utf8TableFile(file)).toBe(file);
    const slice = file.slice.bind(file);
    let read = 0;
    file.slice = (...args) => { read++; return slice(...args); };
    let again = "";
    for await (const piece of textPieces(file)) again += piece;
    expect([again === text, read]).toEqual([true, 0]);
    forgetText();
    keepText(file, []);
    forgetText();
  });
});

describe("amounts and sentences", () => {
  it("are read as before", async () => {
    expect(["$(1,234.50)", "$ (12)", "(3.10)", "€(5", "$-(5)"].map((text) => plainAmount(text, "point"))).toEqual(["-1234.50", "-12", "-3.10", "€(5", "$-(5)"]);
    const rows = Array.from({ length: 60 }, (_, at) => `${at >> 1},$(${at + 1}.50)`), table = `id,Paid\n${rows.join("\n")}\n`;
    expect(await (await fileWithPlainAmounts(new File([table], "a.csv"), table, false))!.text()).toBe(`id,Paid ($)\n${rows.map((_, at) => `${at >> 1},-${at + 1}.50`).join("\n")}\n`);
  });
  it("name what they are about by the first id of the kind most of them name", async () => {
    const texts = Array.from({ length: 40 }, (_, at) => `Mail 77 on order ${4000 + (at >> 2)}, was order ${9000 + at}`), about = aboutTexts(texts)!;
    expect(about("Mail 77 on order 4711, was order 9000")).toBe("4711");
    expect(about("Order 12 is no order number, order 4712 is")).toBe("12");
    expect(about("nothing named")).toBe("");
    const table = `id,Subject\n${Array.from({ length: 80 }, (_, at) => `${at},Order ${4000 + (at >> 2)} ${["received", "paid", "sent"][at % 3]} by desk ${at}`).join("\n")}\n`, written = await fileWithStepTexts(new File([table], "a.csv"), table, false);
    expect(stepTexts(written)?.about).toBe("Subject (id)");
    const [, first] = csvRecords(await written!.text(), false, 2);
    expect(first.endsWith(",4000")).toBe(true);
  });
});

describe("the report and the Event log's \"In short\"", () => {
  const HOUR = 3_600_000, START = Date.UTC(2025, 2, 3, 8);
  const log = () => {
    const traces = Array.from({ length: 300 }, (_, i) => ({ case_id: `O-${i}`, attributes: { channel: i % 3 ? "Web" : "Partner" }, events: [0, 1, 2].map((activity) => ({ activity, timestamp: new Date(START + (i * 24 + activity * (i % 3 ? 2 : 30)) * HOUR).toISOString() })) }));
    const data = {
      dataset: "orders.csv", trace_count: 300, event_count: 900, activities: ["Receive", "Check", "Ship"].map((name, at) => ({ name, count: 300, start_count: at ? 0 : 300, end_count: at === 2 ? 300 : 0, rework_cases: 0 })),
      edges: [], variants: [{ activities: [0, 1, 2], count: 300 }], resources: { resources: [] }, traces,
    } as unknown as MineraExport;
    return { data, traces: traces as unknown as Trace[], working: { on: false, text: "" }, targets: [], map: null, mapNote: null } satisfies ReportRequest;
  };
  const steps = (request: ReportRequest) => { const work = reportFindingSlices(request); let count = 0; for (;;) { const step = work.next(); if (step.done) return { count, value: step.value }; count++; } };

  it("work out what there is to say once, whichever asks first", () => {
    const request = log(), first = steps(request), map = { svg: "<svg/>" } as unknown as ReportPicture;
    expect(first.count).toBeGreaterThan(10);
    // The report has a map and the filters in words; both only stand beside what was found.
    const again = steps({ ...request, map, mapNote: "Ten steps.", filters: ["Only 2025"] });
    expect(again.count).toBe(0);
    expect(again.value).toEqual({ ...first.value, map, mapNote: "Ten steps.", filters: ["Only 2025"] });
    expect([first.value.map, first.value.filters]).toEqual([null, []]);
  });
  it("go on where the other was left", () => {
    const request = log(), whole = steps(log()).count, left = reportFindingSlices(request);
    for (let at = 0; at < whole - 5; at++) expect(left.next().done).toBe(false);
    const rest = steps(request);
    expect(rest.count).toBeLessThan(10);
    expect(rest.value).toEqual({ ...wholly(reportFindingSlices(log())), data: request.data, duration: rest.value.duration });
  });
  it("work it out again where a setting says otherwise", () => {
    const request = log(), plain = steps(request).value;
    const held = steps({ ...request, targets: [{ amount: "1", unit: "days" }] });
    expect(held.count).toBeGreaterThan(0);
    expect([plain.targets?.length, held.value.targets?.length]).toEqual([0, 1]);
    expect(steps({ ...request, working: { on: true, text: "Mon-Fri 09:00-17:00" } }).value.workingHours).toBe("Mon-Fri 09:00-17:00");
    showEndMarksOf("orders");
    try {
      markEnd("Check");
      const marked = steps(request);
      expect(marked.count).toBeGreaterThan(0);
      expect(marked.value.endMarks).toEqual(["Check"]);
    } finally { resetEndMarks(); }
  });
});
