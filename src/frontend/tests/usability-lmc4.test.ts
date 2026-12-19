import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parquetCsv } from "../src/parquet-table";
import { leftOutColumns, openableLogFile } from "../src/opened-log-file";
import { clockFromRuns, clockInputValue, logSpan, UTC_CLOCK } from "../src/log-clock";
import { keepsXesOffsets } from "../src/api";
import { guessCsvRoles } from "../src/csv-column-guess";
import { zonedTimeText } from "../src/zoned-times";
import { textTimeExample, tracesCsv } from "../src/text-times";
import type { MineraExport, Trace } from "../src/types";
import { TimeFrameSpan } from "../src/components/Filters";
import { formatTimestamp } from "../src/components/EventLogView";

// Node modules typed locally: the frontend build carries no Node declarations.
const nodeModule = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const { readFileSync } = await nodeModule("node:fs") as { readFileSync(path: string): Uint8Array };
const { join } = await nodeModule("node:path") as { join(...parts: string[]): string };
const { fileURLToPath } = await nodeModule("node:url") as { fileURLToPath(url: URL | string): string };
const fixtures = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures/parquet");
const fixture = (name: string): ArrayBuffer => {
  const bytes = readFileSync(join(fixtures, name));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

describe("Parquet maps (round LM-C4)", () => {
  // pyarrow, data pages v1 (snappy) and v2 (zstd): maps of text and of ints
  // with an empty map, a null map and a null value; a map of records stays out.
  const expected = [
    "case,act,ts,tags,counts",
    "c1,a,2024-01-01 00:00:00,\"{prio: high, team: B}\",{x: 1}",
    "c1,b,2024-01-02 00:00:00,{},\"{y: 2, z: 3}\"",
    "c2,a,2024-01-03 00:00:00,,{}",
    "c3,c,2024-01-04 00:00:00,{prio: null},",
  ].join("\n") + "\n";

  it("writes a map of plain values as {key: value} text", async () => {
    for (const name of ["maps-snappy-v1.parquet", "maps-zstd-v2.parquet"]) {
      const result = await parquetCsv(fixture(name));
      expect(result.parts.join(""), name).toBe(expected);
      expect(result.skipped, name).toEqual(["deep"]);
    }
  });

  it("names the columns a Parquet table leaves out", async () => {
    const table = await openableLogFile(new File([fixture("maps-zstd-v2.parquet")], "maps.parquet"));
    expect(table.name).toBe("maps.parquet.csv");
    expect(leftOutColumns(table)).toEqual(["deep"]);
    expect(leftOutColumns(await openableLogFile(new File([fixture("nested-polars.parquet")], "n.parquet")))).toEqual([]);
  });

  it("never guesses a list or map column as the case or the activity", () => {
    const rows = [["c1", "a", "2024-01-01 00:00:00", "{prio: high, team: B}", "[x, y]"], ["c1", "b", "2024-01-02 00:00:00", "{}", "[]"],
      ["c2", "a", "2024-01-03 00:00:00", "", "[z]"], ["c3", "c", "2024-01-04 00:00:00", "{prio: null}", "[x]"]];
    const guess = guessCsvRoles(["case", "act", "ts", "tags", "items"], rows);
    expect([guess.caseColumn, guess.activityColumn, guess.timestampColumn]).toEqual(["case", "act", "ts"]);
  });

  it("opens the map of the LM-C2 fixture too", async () => {
    const result = await parquetCsv(fixture("nested-snappy-v1.parquet"));
    expect(result.skipped).toEqual([]);
    expect(result.parts.join("").split("\n").map((line) => line.split(",").at(-1))).toEqual(["m", "{k: 1}", "{}", "", "{a: 2}", ""]);
  });
});

describe("the log's time span (round LM-C4)", () => {
  const trace = (stamps: string[]): Trace => ({ case_id: "c", events: stamps.map((timestamp) => ({ activity: "a", timestamp })) } as unknown as Trace);

  it("reads the first and last instant, not the least and greatest text", () => {
    // As text "2011-01-01 09:00:00-05:00" sorts first, but it is 14:00 UTC.
    const traces = [trace(["2011-01-01 09:00:00-05:00", "2011-01-01T12:00:00Z"]), trace(["2011-01-01T13:30:00+00:00"])];
    expect(logSpan({ traces } as unknown as MineraExport)).toEqual([Date.UTC(2011, 0, 1, 12), Date.UTC(2011, 0, 1, 14)]);
  });

  it("takes the server's span when the cases are not loaded", () => {
    const data = { trace_summary: { span_ms: [1000, 5000] } } as unknown as MineraExport;
    expect(logSpan(data)).toEqual([1000, 5000]);
    expect(logSpan({ traces: [] } as unknown as MineraExport)).toBeNull();
  });

  it("writes the span as datetime-local values on the log's clock", () => {
    const clock = clockFromRuns([[null, 60]]);
    const first = Date.parse("2010-12-30T13:32:40Z"), last = Date.parse("2011-02-06T09:10:05Z");
    expect(clockInputValue(clock, first, "down")).toBe("2010-12-30T14:32");
    expect(clockInputValue(clock, last, "up")).toBe("2011-02-06T10:11");
    expect(clockInputValue(UTC_CLOCK, first)).toBe("2010-12-30T13:32");
  });

  it("names the span above the time frame", () => {
    const html = renderToStaticMarkup(createElement(TimeFrameSpan, { start: "2010-12-30T14:32", end: "2011-02-06T10:11", utc: false, onFrom: () => {}, onTo: () => {} }));
    expect(html).toContain("The log runs from");
    expect(html).toContain(">2010-12-30 14:32</button>");
    expect(html).toContain(">2011-02-06 10:11</button>.");
    expect(renderToStaticMarkup(createElement(TimeFrameSpan, { start: "2010-12-30T14:32", end: "2011-02-06T10:11", utc: true, onFrom: () => {}, onTo: () => {} }))).toContain("</button> UTC.");
  });
});

describe("XES opens on the log's own clock (round LM-C4)", () => {
  it("asks the server to keep XES offsets on the app's open only", () => {
    expect(keepsXesOffsets("receipt.xes", {})).toBe(true);
    expect(keepsXesOffsets("BPIC.XES.GZ", {})).toBe(true);
    expect(keepsXesOffsets("receipt.csv", {})).toBe(false);
    expect(keepsXesOffsets("receipt.xes", { miningInputFormat: "table" })).toBe(false);
  });
});

describe("times that name their zone (round LM-C4)", () => {
  it("reads zone abbreviations and IANA names as offsets", () => {
    expect(zonedTimeText("2024-01-15 10:00:00 CET")).toBe("2024-01-15T10:00:00+01:00");
    expect(zonedTimeText("2024-07-15 10:00:00.250 CEST")).toBe("2024-07-15T10:00:00.250+02:00");
    expect(zonedTimeText("2024-01-15 10:00 (EST)")).toBe("2024-01-15T10:00:00-05:00");
    expect(zonedTimeText("Mon Jan 15 10:00:00 CET 2024")).toBe("2024-01-15T10:00:00+01:00");
    expect(zonedTimeText("2024-07-15 10:00:00 Europe/Berlin")).toBe("2024-07-15T10:00:00+02:00");
    expect(zonedTimeText("2024-01-15 10:00:00 America/New_York")).toBe("2024-01-15T10:00:00-05:00");
    expect(zonedTimeText("2024-01-15 10:00:00 XYZ")).toBeNull();
    expect(zonedTimeText("2024-01-15 10:00:00 Mars/Olympus")).toBeNull();
    expect(zonedTimeText("2024-01-15 10:00:00+01:00")).toBeNull();
  });

  it("offers to read them and writes them with offsets", () => {
    const trace = (id: string, stamps: string[]): Trace => ({ case_id: id, events: stamps.map((timestamp) => ({ activity: 0, timestamp })) } as unknown as Trace);
    const traces = [trace("1", ["2024-01-15 10:00:00 CET", "2024-07-15 11:00:00 CEST"])];
    expect(textTimeExample({ event_count: 2, performance: { timed_traces: 0 } } as never, traces)).toBe("2024-01-15 10:00:00 CET");
    const { csv } = tracesCsv({ activities: [{ name: "A" }] } as never, traces);
    expect(csv).toContain("1,A,2024-01-15T10:00:00+01:00");
    expect(csv).toContain("1,A,2024-07-15T11:00:00+02:00");
  });
});

describe("event list times (round LM-C4)", () => {
  it("keeps a zone name whole", () => {
    expect(formatTimestamp("2024-03-30 10:00:00 CET")).toBe("2024-03-30 10:00:00 CET");
    expect(formatTimestamp("2024-03-30T10:00:00 Europe/Berlin")).toBe("2024-03-30 10:00:00 Europe/Berlin");
    expect(formatTimestamp("2024-03-30T10:00:00.000+01:00")).toBe("2024-03-30 10:00:00 +01:00");
  });
});
