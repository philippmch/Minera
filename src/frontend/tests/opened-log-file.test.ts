import { describe, it, expect, vi, afterEach } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const ocelIo = vi.hoisted(() => ({ requested: [] as Array<{ format: string; name: string }> }));
vi.mock("../src/ocel-io", async (original) => {
  const actual = await original<typeof import("../src/ocel-io")>();
  return {
    ...actual,
    requestOpenableOcel: vi.fn(async (format: string, file: File) => {
      ocelIo.requested.push({ format, name: file.name });
      return new Blob(['{"objectTypes":[],"eventTypes":[],"objects":[],"events":[]}'], { type: "application/json" });
    }),
  };
});

import { convertedOrigin, gunzipFile, isOcelCsvHeader, ocelXmlFormat, openableLogFile, openedFileRoute, sourceBytesLabel, sourceDisplayName, unsupportedLogFileMessage, utf8TableFile } from "../src/opened-log-file";
import { LOG_FILE_ACCEPT } from "../src/components/ui";
import { OcelIoWorkspace } from "../src/components/OcelIoWorkspace";
import databases from "./fixtures/sqlite-databases.json";

/** An OCEL 2.0 database without events, as SQLite writes it. */
const ocelDatabase = () => new Response(new Blob([Uint8Array.from(atob(databases.ocel), (char) => char.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();

async function gzip(text: string): Promise<Blob> {
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
}

afterEach(() => { ocelIo.requested.length = 0; });

describe("opened log files with pm4py extensions", () => {
  it("routes OCEL and gzip table extensions away from the CSV path", () => {
    expect(openedFileRoute("orders.jsonocel")).toBe("ocel_json");
    expect(openedFileRoute("orders.XMLOCEL")).toBe("ocel_xml");
    expect(openedFileRoute("orders.sqlite")).toBe("ocel_sqlite");
    expect(openedFileRoute("orders.sqlite3")).toBe("ocel_sqlite");
    expect(openedFileRoute("log.csv.gz")).toBe("gzip_table");
    expect(openedFileRoute("log.tsv.GZ")).toBe("gzip_table");
    for (const name of ["log.csv", "log.xes", "log.xes.gz", "export.json", "log.gz"]) expect(openedFileRoute(name)).toBe("as_is");
  });

  it("tells OCEL 2.0 XML from OCEL 1.0 XML", () => {
    expect(ocelXmlFormat('<?xml version="1.0"?><log><object-types><object-type name="o"/></object-types>')).toBe("xml_standard");
    expect(ocelXmlFormat("<log><event-types/></log>")).toBe("xml_standard");
    expect(ocelXmlFormat('<log><global scope="event"><string key="ocel:activity" value="__INVALID__"/></global><events>')).toBe("xml");
  });

  it("decompresses a gzip CSV and keeps its name without .gz", async () => {
    const csv = 'case_id,activity\n"c ü&<x>","A ""q"""\n';
    const opened = await openableLogFile(new File([await gzip(csv)], "log.csv.gz"));
    expect(opened.name).toBe("log.csv");
    expect(await opened.text()).toBe(csv);
    const tsv = await openableLogFile(new File([await gzip("a\tb\n")], "log.tsv.gz"));
    expect(tsv.name).toBe("log.tsv");
    await expect(gunzipFile(new Blob(["not gzip"]), "x.csv")).rejects.toThrow("not valid gzip");
  });

  it("decompresses large gzip files in folded parts", async () => {
    const line = "case,activity,2026-01-01T00:00:00Z\n";
    const csv = line.repeat(Math.ceil((17 << 20) / line.length));
    const opened = await gunzipFile(await gzip(csv), "big.csv");
    expect(opened.size).toBe(csv.length);
    expect(await opened.slice(opened.size - line.length).text()).toBe(line);
  });

  it("stops decompressing when the load is cancelled", async () => {
    const aborted = new AbortController();
    aborted.abort();
    await expect(gunzipFile(await gzip("a,b\n"), "x.csv", "text/csv", aborted.signal)).rejects.toMatchObject({ name: "AbortError" });
    const later = new AbortController();
    const pending = openableLogFile(new File([await gzip("a,b\n".repeat(200000))], "log.csv.gz"), later.signal);
    later.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("tells running out of memory from a file that is not gzip", async () => {
    const original = globalThis.DecompressionStream;
    class FailingStream extends TransformStream<Uint8Array, Uint8Array> {
      constructor() { super({ transform() { throw new RangeError("Array buffer allocation failed"); } }); }
    }
    vi.stubGlobal("DecompressionStream", FailingStream);
    try {
      await expect(gunzipFile(await gzip("a,b\n"), "x.csv")).rejects.toThrow("ran out of memory");
    } finally {
      vi.stubGlobal("DecompressionStream", original);
    }
  });

  it("imports OCEL XML and SQLite into OCEL JSON and leaves other files alone", async () => {
    const xml = await openableLogFile(new File(["<log><object-types/></log>"], "orders.xmlocel"));
    expect(xml.name).toBe("orders.xmlocel.json");
    expect(xml.type).toBe("application/json");
    await openableLogFile(new File(["<log><global/></log>"], "classic.xmlocel"));
    const sqlite = await openableLogFile(new File([await ocelDatabase()], "orders.sqlite"));
    expect(sqlite.name).toBe("orders.sqlite.json");
    expect(ocelIo.requested).toEqual([
      { format: "xml_standard", name: "orders.xmlocel" },
      { format: "xml", name: "classic.xmlocel" },
      { format: "sqlite", name: "orders.sqlite" },
    ]);
    const json = new File(["{}"], "orders.jsonocel"), csv = new File(["a"], "log.csv");
    expect(await openableLogFile(json)).toBe(json);
    expect(await openableLogFile(csv)).toBe(csv);
    expect(ocelIo.requested).toHaveLength(3);
  });

  it("opens pm4py's OCEL CSV export as an object-centric log", async () => {
    expect(isOcelCsvHeader("\uFEFFocel:eid,ocel:timestamp,ocel:activity,ocel:type:order\ne1,2020-01-01,A,['o1']")).toBe(true);
    expect(isOcelCsvHeader("case_id,activity,timestamp\nocel:eid,ocel:activity,ocel:timestamp")).toBe(false);
    const ocel = await openableLogFile(new File(["ocel:eid,ocel:timestamp,ocel:activity,ocel:type:order\ne1,1980-01-01 00:00:00,Create,['o1']\n"], "example_log.csv"));
    expect(ocel.name).toBe("example_log.csv.json");
    expect(sourceDisplayName(ocel)).toBe("example_log.csv");
    expect(ocelIo.requested).toEqual([{ format: "csv", name: "example_log.csv" }]);
  });

  it("explains spreadsheets, models and documents instead of mining them as CSV", async () => {
    expect(unsupportedLogFileMessage("orders.xlsx")).toBeNull();
    expect(unsupportedLogFileMessage("orders.xls")).toBeNull();
    expect(unsupportedLogFileMessage("Orders.XLSB")).toBeNull();
    expect(unsupportedLogFileMessage("Orders.numbers")).toMatch(/Numbers choose File, Export To, Excel/);
    expect(unsupportedLogFileMessage("Archive.pst")).toMatch(/Outlook choose File/);
    expect(unsupportedLogFileMessage("model.pnml")).toMatch(/process model, not an event log/);
    expect(unsupportedLogFileMessage("diagram.bpmn")).toMatch(/process model/);
    expect(unsupportedLogFileMessage("report.pdf")).toMatch(/PDF cannot be opened directly.*paste it here/);
    for (const name of ["log.csv", "log.xes", "log.xes.gz", "log.jsonocel", "export.json", "log.txt"])
      expect(unsupportedLogFileMessage(name)).toBeNull();
    await expect(openableLogFile(new File(["PK"], "orders.xlsx"))).rejects.toThrow(/Save the sheet as CSV/);
    expect(ocelIo.requested).toHaveLength(0);
  });

  it("re-encodes a Windows-1252 CSV as UTF-8 and keeps UTF-8 files as they are", async () => {
    const latin = new File([new Uint8Array([0x46, 0x61, 0x6c, 0x6c, 0x3b, 0x41, 0x6b, 0x74, 0x69, 0x76, 0x69, 0x74, 0xe4, 0x74, 0x0a, 0x31, 0x3b, 0x50, 0x72, 0xfc, 0x66, 0x75, 0x6e, 0x67, 0x20, 0x80, 0x0a])], "export.csv", { type: "text/csv" });
    const converted = await utf8TableFile(latin);
    expect(converted).not.toBe(latin);
    expect(converted.name).toBe("export.csv");
    expect(await converted.text()).toBe("Fall;Aktivität\n1;Prüfung €\n");
    const utf8 = new File(["Fall;Aktivität\n1;Prüfung\n"], "export.csv");
    expect(await utf8TableFile(utf8)).toBe(utf8);
    // A character cut at the 1 MiB sample's end is not taken for Windows-1252.
    const cut = new File(["a".repeat((1 << 20) - 1) + "ä\n"], "long.csv");
    expect(await utf8TableFile(cut)).toBe(cut);
    expect(await (await openableLogFile(latin)).text()).toContain("Prüfung");
  });

  it("shows a converted OCEL source under its uploaded name with the original byte size", async () => {
    const database = await ocelDatabase(), upload = new File([database], "orders.sqlite");
    const opened = await openableLogFile(upload);
    expect(opened.name).toBe("orders.sqlite.json");
    expect(convertedOrigin(opened)).toEqual({ name: "orders.sqlite", size: database.byteLength });
    expect(sourceDisplayName(opened)).toBe("orders.sqlite");
    expect(sourceBytesLabel(opened)).toBe(`OCEL JSON converted from orders.sqlite (${database.byteLength.toLocaleString("en-US")} bytes) · ${opened.size.toLocaleString("en-US")} bytes`);
    const plain = new File(["{}"], "orders.jsonocel");
    expect(sourceDisplayName(plain)).toBe("orders.jsonocel");
    expect(sourceBytesLabel(plain)).toBe("orders.jsonocel · 2 bytes");
  });

  it("offers the pm4py extensions in the log pickers", () => {
    for (const extension of [".jsonocel", ".xmlocel", ".sqlite", ".csv.gz", ".xes.gz"]) expect(LOG_FILE_ACCEPT.split(",")).toContain(extension);
    const xmlImport = renderToStaticMarkup(createElement(OcelIoWorkspace, { file: null, busy: false, onOpen: () => {} }));
    expect(xmlImport).toContain('accept=".json,.jsonocel"');
  });
});
