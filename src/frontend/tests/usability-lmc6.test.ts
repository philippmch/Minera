import { afterEach, describe, expect, it, vi } from "vitest";
import { csvGroupHeader, csvPreambleRecords, withoutPreamble } from "../src/csv-preamble";
import { csvRecords } from "../src/app-logic";
import { fileWithDateTimeColumn, fileWithReadableTimes, withDateTimeColumn } from "../src/csv-date-time";
import { utf8TableFile } from "../src/opened-log-file";
import { compressesForUpload, uploadableFile } from "../src/upload-compression";
import { MAX_UPLOAD_BYTES, mineActiveDataset, uploadTooLargeMessage } from "../src/api";
import { untimedRowsText } from "../src/untimed-rows";
import { groupHeaderText } from "../src/components/CsvColumnPicker";
import { dottedRangeCounts, dottedTimeAt } from "../src/components/DottedChart";
import { buildDottedChart } from "../src/dotted-chart";
import type { Trace } from "../src/types";

afterEach(() => vi.unstubAllGlobals());

const gunzip = async (blob: Blob) => new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).text();

describe("two header rows: group titles over the names (round LM-C6)", () => {
  const sheet = [
    "Case;;Event;;;",
    "ID;Costs;Activity;Date;Time;Resource",
    "3;50;register request;30.12.2010;14:32;Pete",
    "3;400;examine casually;30.12.2010;15:06;Mike",
    "2;50;register request;30.12.2010;11:32;Mike",
  ].join("\n") + "\n";
  it("finds the names below the titles", () => {
    const records = csvRecords(sheet, false, 44);
    expect(csvPreambleRecords(records).count).toBe(0);
    expect(csvGroupHeader(records)).toEqual({
      delimiter: ";", groups: ["Case", "Event"], names: ["ID", "Costs", "Activity", "Date", "Time", "Resource"], renamed: [],
    });
  });
  it("leads a repeated name with its group (a merged title spans to its right)", () => {
    const records = csvRecords(",,Planned,,Actual,\nCase,Activity,Start,End,Start,End\n1,a,2024-01-01,2024-01-02,2024-01-01,2024-01-03\n1,b,2024-01-02,2024-01-03,2024-01-03,2024-01-04\n", false, 44);
    const header = csvGroupHeader(records)!;
    expect(header.names).toEqual(["Case", "Activity", "Planned Start", "Planned End", "Actual Start", "Actual End"]);
    expect(header.renamed).toEqual(["Planned Start", "Planned End", "Actual Start", "Actual End"]);
    expect(groupHeaderText(header.groups, header.renamed)).toBe(
      "The group titles above the header (“Planned”, “Actual”) were left out; the names repeated under them now carry their group: “Planned Start”, “Planned End”, “Actual Start”, “Actual End”.");
    expect(groupHeaderText(["Case", "Event"], [])).toBe("The group titles above the header (“Case”, “Event”) were left out; the row below names the columns.");
  });
  it("opens the file from one header line with the rows as they were", async () => {
    const opened = withoutPreamble(new File([sheet], "sheet.csv"), sheet, false)!;
    expect(opened.groups).toEqual(["Case", "Event"]);
    expect(await opened.file.text()).toBe(sheet.split("\n").slice(1).join("\n"));
    const twice = withoutPreamble(new File(["Report\n" + sheet], "r.csv"), "Report\n" + sheet, false);
    // A title line above the two rows: the title and the group row are left out as lines above the header.
    expect(twice && (await twice.file.text()).startsWith("ID;Costs;Activity")).toBe(true);
  });
  it("leaves ordinary headers alone", () => {
    for (const text of [
      ",concept:name,org:resource,time:timestamp\n0,register request,Pete,2010-12-30 14:32:00+01:00\n1,examine,Mike,2010-12-30 15:06:00+01:00\n",
      "case_id,activity,timestamp\n1,a,2024-01-01\n1,b,2024-01-02\n",
      // A sparse header over data rows: the second row holds dates, so it is no names row.
      "case,,,\n1,a,2024-01-01,x\n1,b,2024-01-02,y\n",
      // Numbers in the second row.
      "Order,,\n17,Create,5\n17,Ship,6\n",
    ]) expect(csvGroupHeader(csvRecords(text, false, 44))).toBeNull();
  });
});

describe("date and time joined piece by piece (round LM-C6)", () => {
  it("writes what the whole-file join writes, across pieces", async () => {
    const lines = ["Order;Step;Day;Time;Note"];
    for (let i = 0; i < 120_000; i += 1) lines.push(`O${i};Step ${i % 7};${String(1 + (i % 28)).padStart(2, "0")}.02.2023;${String(i % 24).padStart(2, "0")}:15:00;"note; ${i}"`);
    const text = lines.join("\n") + "\n";
    expect(text.length).toBeGreaterThan(1 << 22);
    const columns = { date: "Day", time: "Time", name: "Day Time" };
    const streamed = await (await fileWithDateTimeColumn(new File([text], "big.csv"), ";", columns)).text();
    expect(streamed).toBe(withDateTimeColumn(text, ";", columns));
    // Round LM-C37: the joined time in the date column's place, the time column gone.
    expect(streamed.split("\n")[1]).toBe('O0;Step 0;01.02.2023 00:15:00;"note; 0"');
  });
  it("reads a Windows-1252 export without one string of the whole file", async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode("Fall;Aktivit"), 0xe4, ...new TextEncoder().encode("t\n1;Pr"), 0xfc, ...new TextEncoder().encode("fen\n")]);
    const file = await utf8TableFile(new File([bytes], "de.csv"));
    expect(await file.text()).toBe("Fall;Aktivität\n1;Prüfen\n");
    const rewritten = await fileWithReadableTimes(new File([bytes], "de.csv"), ";", "Fall", (value) => `#${value}`);
    expect(await rewritten.text()).toBe("Fall;Aktivität\n#1;Prüfen\n");
  });
});

describe("logs over the upload limit go compressed (round LM-C6)", () => {
  it("compresses CSV, TSV, text and XES logs over the limit only", () => {
    expect(compressesForUpload("orders.csv", 200, 100)).toBe(true);
    expect(compressesForUpload("orders.TSV", 200, 100)).toBe(true);
    expect(compressesForUpload("export.txt", 200, 100)).toBe(true);
    expect(compressesForUpload("receipt.xes", 200, 100)).toBe(true);
    expect(compressesForUpload("orders.csv", 100, 100)).toBe(false);
    expect(compressesForUpload("orders.csv.gz", 200, 100)).toBe(false);
    expect(compressesForUpload("log.json", 200, 100)).toBe(false);
  });
  it("names the compressed file <name>.gz and keeps its content", async () => {
    const text = "case_id,activity,timestamp\n" + "1,a,2024-01-01 10:00:00\n".repeat(5000);
    const file = new File([text], "orders.csv");
    const packed = await uploadableFile(file, 1000);
    expect(packed.name).toBe("orders.csv.gz");
    expect(packed.size).toBeLessThan(file.size / 10);
    expect(await gunzip(packed)).toBe(text);
    expect(await uploadableFile(file, 1000)).toBe(packed);
    expect(await uploadableFile(file, file.size)).toBe(file);
  });
  it("posts a CSV over the limit compressed", async () => {
    const fetch = vi.fn(async () => new Response("", { status: 413 }));
    vi.stubGlobal("fetch", fetch);
    const file = new File(["case_id,activity,timestamp\n1,a,2024-01-01\n"], "big.csv");
    Object.defineProperty(file, "size", { value: MAX_UPLOAD_BYTES + 1 });
    await expect(mineActiveDataset(file)).rejects.toThrow();
    const form = (fetch.mock.calls as unknown as [string, RequestInit][]).map(([, init]) => init?.body).find((body) => body instanceof FormData) as FormData;
    const log = form.get("log") as File;
    expect(log.name).toBe("big.csv.gz");
    expect(await gunzip(log)).toBe("case_id,activity,timestamp\n1,a,2024-01-01\n");
    expect(form.get("csv_drop_unreadable_times")).toBe("true");
  });
  it("says so when a log is still too large compressed", () => {
    expect(uploadTooLargeMessage(200 * 1024 * 1024, true)).toBe(
      "the log is still larger than the 128 MiB upload limit of the Minera backend once compressed (200.0 MiB); filter or split it (fewer cases or a shorter period) before opening it");
  });
});

describe("XES events left out for their time (round LM-C6)", () => {
  it("names the events and a case", () => {
    expect(untimedRowsText({ missing: 0, unreadable: 2, example: "unknown", events: true, example_case: "3" }))
      .toBe("2 events of the log were left out because their time is not a date (like “unknown” in case “3”).");
    expect(untimedRowsText({ missing: 1, unreadable: 0, events: true, example_case: "7" }))
      .toBe("1 event of the log was left out because it has no time (one in case “7”).");
    expect(untimedRowsText({ missing: 3, unreadable: 1, example: "31.02.2024", events: true, example_case: "a" }))
      .toBe("4 events of the log were left out for their time: 3 had none and 1 had text that is not a date (like “31.02.2024” in case “a”).");
  });
});

describe("a time frame dragged across the dotted chart (round LM-C6)", () => {
  const trace = (id: string, times: string[]) => ({ case_id: id, events: times.map((timestamp) => ({ activity: 0, timestamp })) }) as unknown as Trace;
  const chart = buildDottedChart([
    trace("a", ["2024-01-01T10:00:00Z", "2024-01-03T10:00:00Z"]),
    trace("b", ["2024-01-02T09:00:00Z", "2024-01-02T12:00:00Z"]),
    trace("c", ["2024-01-05T00:00:00Z"]),
  ]);
  it("reads a share of the width as a time", () => {
    expect(dottedTimeAt(chart, 0)).toBe(Date.parse("2024-01-01T10:00:00Z"));
    expect(dottedTimeAt(chart, 1)).toBe(Date.parse("2024-01-05T00:00:00Z"));
    expect(dottedTimeAt(chart, 2)).toBe(Date.parse("2024-01-05T00:00:00Z"));
  });
  it("counts the events, the cases touching it and the cases wholly inside it", () => {
    const at = (text: string) => Date.parse(text);
    expect(dottedRangeCounts(chart, at("2024-01-02T00:00:00Z"), at("2024-01-02T23:59:00Z"))).toEqual({ events: 2, touching: 1, inside: 1, started: 1 });
    expect(dottedRangeCounts(chart, at("2024-01-03T10:00:00Z"), at("2024-01-01T00:00:00Z"))).toEqual({ events: 4, touching: 2, inside: 2, started: 2 });
    expect(dottedRangeCounts(chart, at("2024-01-02T10:00:00Z"), at("2024-01-04T00:00:00Z"))).toEqual({ events: 2, touching: 2, inside: 0, started: 0 });
    expect(dottedRangeCounts(chart, at("2024-01-04T00:00:00Z"), at("2024-01-04T01:00:00Z"))).toEqual({ events: 0, touching: 0, inside: 0, started: 0 });
  });
});
