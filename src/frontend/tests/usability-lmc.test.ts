import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isParquet, parquetCsv, snappyDecompress } from "../src/parquet-table";
import { zstdDecompress } from "../src/zstd";
import { openableLogFile, utf16Order, utf8TableFile } from "../src/opened-log-file";
import { exportBaseName } from "../src/log-csv";
import { plainDuration } from "../src/filter-summary";
import { mineFormEntries } from "../src/api";
import { Kpis } from "../src/components/Kpis";
import type { MineraExport } from "../src/types";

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
const csvOf = async (name: string) => (await parquetCsv(fixture(name))).parts.join("");

describe("Parquet logs open as tables (round LM-C)", () => {
  it("reads pm4py's running example as pandas writes it, whatever wrote the file", async () => {
    const reference = await csvOf("running-example-snappy-v1.parquet");
    const lines = reference.trimEnd().split("\n");
    expect(lines).toHaveLength(43);
    expect(lines[0]).toBe("concept:name,org:resource,time:timestamp,Activity,Resource,Costs,case:concept:name,case:creator");
    expect(lines[1]).toBe("register request,Pete,2010-12-30 14:32:00,register request,Pete,50,3,Fluxicon Nitro");
    // pyarrow gzip and zstd with data page v2, delta encodings (Spark's v2 writer), Polars (zstd by default).
    for (const name of ["running-example-gzip-v2.parquet", "running-example-zstd-v2.parquet", "running-example-delta.parquet", "running-example-polars.parquet"])
      expect(await csvOf(name), name).toBe(reference);
    // Spark's legacy INT96 times carry no time zone flag.
    expect(await csvOf("running-example-int96.parquet")).toBe(reference.replace(/\+00:00/g, ""));
  });

  it("writes nulls, numbers, booleans, dates, UTC instants and decimals as pandas' CSV does, lists as bracketed text (LM-C2)", async () => {
    const expected = [
      "case,i,f,b,d,ts,tz,dec,lst,quote",
      "c1,1,1.5,True,2024-01-02,2024-01-02 03:04:05.123,2024-01-02 02:04:05+00:00,1.23,[1],\"a\"\"b\"",
      "c2,,,False,,2024-01-02 03:04:05,2024-01-02 02:04:05+00:00,,\"[2, 3]\",\" lead\"",
      ",3,,,1969-12-31,,,-0.05,,\"x\ny\"",
      "\"c,4\",-4,2,True,2000-02-29,1969-12-31 23:59:59.500,2024-01-02 02:04:05+00:00,100.00,[],plain",
    ].join("\n") + "\n";
    for (const name of ["types-snappy.parquet", "types-zstd.parquet", "types-v2.parquet"]) {
      const result = await parquetCsv(fixture(name));
      expect(result.parts.join(""), name).toBe(expected);
      expect(result.skipped).toEqual([]);
      expect(result.rows).toBe(4);
    }
  });

  it("says why a file cannot be read", async () => {
    const whole = new Uint8Array(fixture("running-example-snappy-v1.parquet"));
    expect(isParquet(whole)).toBe(true);
    await expect(parquetCsv(whole.slice(0, 2000).buffer)).rejects.toThrow(/incomplete/);
    await expect(parquetCsv(new TextEncoder().encode("case,activity\n1,a\n").buffer as ArrayBuffer)).rejects.toThrow(/not a Parquet file/);
  });

  it("opens a .parquet upload as the CSV of its table", async () => {
    const file = new File([fixture("running-example-polars.parquet")], "running-example.parquet");
    const opened = await openableLogFile(file);
    expect(opened.name).toBe("running-example.parquet.csv");
    expect((await opened.text()).split("\n")[0]).toContain("case:concept:name");
  });

  it("decodes Snappy and zstd blocks", () => {
    // Snappy: literal "abcd" then a copy of 8 bytes at offset 4.
    expect(new TextDecoder().decode(snappyDecompress(Uint8Array.of(12, 12, 97, 98, 99, 100, 17, 4)))).toBe("abcdabcdabcd");
    // zstd: a frame with one raw block and one RLE block.
    const frame = Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0x20, 0x08, (3 << 3) | 0, 0, 0, 0x61, 0x62, 0x63, (5 << 3) | 0b011, 0, 0, 0x7a);
    expect(new TextDecoder().decode(zstdDecompress(frame))).toBe("abczzzzz");
  });
});

describe("UTF-16 text exports (round LM-C)", () => {
  it("tells UTF-16 by its byte order mark or its zero bytes", () => {
    expect(utf16Order(Uint8Array.of(0xff, 0xfe, 0x61, 0))).toBe("utf-16le");
    expect(utf16Order(Uint8Array.of(0xfe, 0xff, 0, 0x61))).toBe("utf-16be");
    expect(utf16Order(new Uint8Array([..."case,act"].flatMap((c) => [c.charCodeAt(0), 0])))).toBe("utf-16le");
    expect(utf16Order(new TextEncoder().encode("case,activity,timestamp"))).toBeNull();
  });

  it("re-encodes Excel's Unicode Text as UTF-8", async () => {
    const text = "case\tactivity\n1\tPrüfen\n";
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes.set([0xff, 0xfe]);
    for (let i = 0; i < text.length; i++) { bytes[2 + 2 * i] = text.charCodeAt(i) & 255; bytes[3 + 2 * i] = text.charCodeAt(i) >> 8; }
    const file = await utf8TableFile(new File([bytes], "export.txt"));
    expect(await file.text()).toBe(text);
  });
});

describe("Exports, filters and the overview (round LM-C)", () => {
  it("names a converted upload's exports after the original file", () => {
    expect(exportBaseName("receipt.parquet.csv", false)).toBe("receipt");
    expect(exportBaseName("orders.xlsx.csv", true)).toBe("orders - filtered");
    expect(exportBaseName("bpic2012.xes.gz", false)).toBe("bpic2012");
    expect(exportBaseName("my.data.v2.csv", false)).toBe("my.data.v2");
  });

  it("reads a whole number of days as typed", () => {
    expect(plainDuration(30 * 86400)).toBe("30 days");
    expect(plainDuration(14 * 86400)).toBe("14 days");
    expect(plainDuration(5400)).toBe("1.5 hours");
    expect(plainDuration(36 * 3600)).toBe("1.5 days");
    expect(plainDuration(10 * 86400)).toBe("10 days");
  });

  it("asks the backend to match typed LTL values as the cells are shown", () => {
    const shown = new Map(mineFormEntries({ ltlVariant: "eventually_follows", ltlAttributeKey: "amount", ltlAttributeValues: ["35", "71.5"], matchShownValues: true }));
    expect(shown.get("match_shown_values")).toBe("true");
    expect(shown.get("ltl_attribute_values")).toBe("35,71.5");
    const strict = new Map(mineFormEntries({ ltlVariant: "eventually_follows", ltlAttributeKey: "amount", ltlAttributeValues: ["35", "71.5"] }));
    expect(strict.has("match_shown_values")).toBe(false);
    // Without a typed value nothing is matched, so the field is not sent.
    expect(new Map(mineFormEntries({ matchShownValues: true })).has("match_shown_values")).toBe(false);
  });

  it("shows the median case duration beside the counts", () => {
    const data = { dataset: "x.csv", trace_count: 3, event_count: 9, activities: [], edges: [], variants: [],
      performance: { timed_traces: 3, case_duration: { count: 3, total: 3 * 86400, mean: 86400, median: 2 * 3600, min: 60, max: 3 * 86400 }, edges: [] } } as unknown as MineraExport;
    const html = renderToStaticMarkup(createElement(Kpis, { data }));
    expect(html).toContain("median case duration");
    expect(html).toContain("2 hours");
    expect(html).toContain("longest 3 days");
    const untimed = { ...data, performance: undefined } as MineraExport;
    expect(renderToStaticMarkup(createElement(Kpis, { data: untimed }))).not.toContain("median case duration");
  });
});
