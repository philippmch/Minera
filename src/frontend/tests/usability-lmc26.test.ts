import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PathWhy } from "../src/components/PathWhy";
import type { MineraExport } from "../src/types";
import { combinedLogOf } from "../src/combined-log";
import { LOG_FILE_ACCEPT } from "../src/components/ui";
import { openableLogFile, unsupportedLogFileMessage } from "../src/opened-log-file";
import { zipBlob } from "../src/sheet-export";
import { archiveEntries, archiveLogFiles, archiveNote, archiveNoteText, archivePickFile, extractEntry, logEntries } from "../src/zip-archive";
import { zippedParts } from "./zipped-parts";

const zip = async (name: string, parts: Array<[string, string]>) =>
  new File([await zipBlob(parts.map(([path, text]) => ({ name: path, data: [text] })))], name, { type: "application/zip" });

const ORDERS_1 = "case,activity,timestamp\nO1,Create,2024-01-02 08:00:00\nO1,Ship,2024-01-03 09:00:00\n";
const ORDERS_2 = "case,activity,timestamp\nO2,Create,2024-02-02 08:00:00\nO2,Ship,2024-02-04 09:00:00\n";
const xes = (cases: number) => `<?xml version="1.0" encoding="UTF-8"?>\n<log xes.version="1.0">\n${Array.from({ length: cases }, (_, i) =>
  `<trace><string key="concept:name" value="c${i}"/><event><string key="concept:name" value="A"/><date key="time:timestamp" value="2020-01-0${1 + (i % 9)}T10:00:00.000+01:00"/></event></trace>`).join("\n")}\n</log>\n`;

describe("round LM-C26: event logs in zip archives", () => {
  it("offers .zip in the file picker and explains other archive formats", () => {
    expect(LOG_FILE_ACCEPT.split(",")).toContain(".zip");
    expect(unsupportedLogFileMessage("export.zip")).toBeNull();
    expect(unsupportedLogFileMessage("export.rar")).toMatch(/archive format cannot be opened directly \(\.zip, \.tar\.gz, \.gz and \.bz2 can\)/);
    expect(unsupportedLogFileMessage("export.7z")).toMatch(/Extract the log/);
  });

  it("opens the one log of an archive, leaving out folders, macOS clutter and read-me files", async () => {
    const archive = await zip("export.zip", [["export/README.txt", "Exported 2024"], ["__MACOSX/export/._orders.csv", "junk"], ["export/.DS_Store", "x"], ["export/orders.csv", ORDERS_1]]);
    const entries = await archiveEntries(archive);
    expect(entries.map((entry) => entry.path)).toEqual(["export/README.txt", "__MACOSX/export/._orders.csv", "export/.DS_Store", "export/orders.csv"]);
    expect(logEntries(entries).map((entry) => entry.name)).toEqual(["orders.csv"]);
    const [file, ...rest] = await archiveLogFiles(archive);
    expect(rest).toEqual([]);
    expect(file.name).toBe("orders.csv");
    expect(await file.text()).toBe(ORDERS_1);
    expect(archiveNoteText(archiveNote(file)!)).toBe("Opened “export/orders.csv” from export.zip.");
    // Through the open path: the CSV as it opens alone.
    expect(await (await openableLogFile(archive)).text()).toBe(ORDERS_1);
  });

  it("opens parts of one export (a file a month) as one log", async () => {
    const archive = await zip("orders.zip", [["orders_2024-02.csv", ORDERS_2], ["orders_2024-01.csv", ORDERS_1]]);
    const files = await archiveLogFiles(archive);
    expect(files.map((file) => file.name)).toEqual(["orders_2024-01.csv", "orders_2024-02.csv"]);
    const opened = await openableLogFile(archive);
    expect(await opened.text()).toBe("case,activity,timestamp\nO1,Create,2024-01-02 08:00:00\nO1,Ship,2024-01-03 09:00:00\nO2,Create,2024-02-02 08:00:00\nO2,Ship,2024-02-04 09:00:00\n");
    expect(combinedLogOf(opened)?.files.map((file) => file.name)).toEqual(["orders_2024-01.csv", "orders_2024-02.csv"]);
  });

  it("opens the largest of unrelated logs and offers the others, one at a time or all as one", async () => {
    const archive = await zip("BPI_2020.zip", [["PermitLog.xes", xes(3)], ["DomesticDeclarations.xes", xes(40)], ["RequestForPayment.xes", xes(5)]]);
    // Round LM-C27: the largest opens when it is clearly the log (three times the next); logs alike in size are asked for.
    const [file] = await archiveLogFiles(archive);
    expect(file.name).toBe("DomesticDeclarations.xes");
    const note = archiveNote(file)!;
    expect(note.joinable).toBe(true);
    expect(archiveNoteText(note)).toMatch(/^Opened “DomesticDeclarations\.xes” from BPI_2020\.zip, its largest log\. It also holds 2 other logs: “RequestForPayment\.xes” \(\d+ KB\), “PermitLog\.xes” \(\d+ KB\)\.$/);
    const [picked] = await archiveLogFiles(archivePickFile(archive, ["PermitLog.xes"]));
    expect(picked.name).toBe("PermitLog.xes");
    expect((await picked.text()).match(/<trace>/g)).toHaveLength(3);
    expect(archiveNoteText(archiveNote(picked)!)).toMatch(/^Opened “PermitLog\.xes” from BPI_2020\.zip\. It also holds 2 other logs/);
    const all = await archiveLogFiles(archivePickFile(archive, ["PermitLog.xes", "DomesticDeclarations.xes", "RequestForPayment.xes"]));
    expect(all.map((one) => one.name)).toEqual(["DomesticDeclarations.xes", "PermitLog.xes", "RequestForPayment.xes"]);
  });

  it("a table and an XES log are not offered as one log", async () => {
    const [file] = await archiveLogFiles(await zip("mixed.zip", [["orders.csv", ORDERS_1.repeat(20)], ["model-log.xes", xes(1)]]));
    expect(archiveNote(file)?.joinable).toBe(false);
  });

  it("reads stored files and zip64 archives", async () => {
    for (const zip64 of [false, true]) {
      const archive = new File([zippedParts([["notes.txt", "hello"], ["log.csv", ORDERS_1]], zip64) as Uint8Array<ArrayBuffer>], "big.zip");
      const entries = await archiveEntries(archive);
      expect(entries.map((entry) => [entry.path, entry.method, entry.size])).toEqual([["notes.txt", 0, 5], ["log.csv", 0, ORDERS_1.length]]);
      expect(await (await extractEntry(archive, entries[1])).text()).toBe(ORDERS_1);
    }
  });

  it("says what an archive holds when it is not a log it can open", async () => {
    await expect(archiveLogFiles(await zip("models.zip", [["model.pnml", "<pnml/>"], ["readme.md", "x"]]))).rejects.toThrow(/holds process models \(“model\.pnml”\), not an event log/);
    await expect(archiveLogFiles(await zip("nested.zip", [["inner.zip", "PK"]]))).rejects.toThrow(/holds further zip archives/);
    await expect(archiveLogFiles(await zip("empty.zip", [["photo.png", "x"]]))).rejects.toThrow(/holds no event log/);
    await expect(archiveLogFiles(new File([zippedParts([["log.csv", ORDERS_1]], false, 1) as Uint8Array<ArrayBuffer>], "secret.zip"))).rejects.toThrow(/protected by a password/);
    await expect(archiveEntries(new File(["not a zip at all"], "fake.zip"))).rejects.toThrow(/not a valid zip archive/);
  });

  it("takes a .txt or .json only when nothing else is a log", async () => {
    const [file] = await archiveLogFiles(await zip("dump.zip", [["readme.txt", "about"], ["events.txt", "case\tactivity\ttimestamp\n1\tA\t2024-01-01\n"]]));
    expect(file.name).toBe("events.txt");
  });
});

describe("round LM-C26: what a wait on Timing depends on", () => {
  const ev = (activity: number, ms: number) => ({ activity, timestamp: new Date(ms).toISOString().replace("Z", "+00:00") });
  const HOUR = 3_600_000, START = Date.UTC(2024, 0, 1);
  const names = ["Create", "Escalate", "Check", "Approve", "Ship"];
  // Every 4th order is escalated and waits two days from Approve to Ship, the others 3 hours.
  const traces = Array.from({ length: 120 }, (_, index) => {
    const start = START + index * 8 * HOUR, escalated = index % 4 === 0;
    const steps: Array<[number, number]> = [[0, start], ...(escalated ? [[1, start + 600_000]] as Array<[number, number]> : []), [2, start + HOUR], [3, start + 3 * HOUR], [4, start + 3 * HOUR + (escalated ? 48 : 3) * HOUR + (index % 7) * 60_000]];
    return { case_id: `o${index}`, events: steps.map(([step, at]) => ev(step, at)) };
  });
  const stats = (count: number, median: number) => ({ count, median, mean: median, total: count * median, min: median, max: median });
  const data = { dataset: "orders.csv", activities: names.map((name) => ({ name, count: 1, start_count: 0, end_count: 0 })), traces,
    performance: { timed_traces: 120, edges: [{ source: 3, target: 4, stats: stats(120, 3 * 3600) }, { source: 2, target: 3, stats: stats(120, 7200) }] } } as unknown as MineraExport;

  it("offers Why? beside each wait and answers even when nothing stands out", async () => {
    const { TimingOverview } = await import("../src/components/TimingOverview");
    const html = renderToStaticMarkup(createElement(TimingOverview, { data, onFilter: () => {} }));
    expect(html).toContain("Where cases wait longest");
    expect(html.match(/timing-why-toggle/g)?.length).toBeGreaterThan(0);
    const why = renderToStaticMarkup(createElement(PathWhy, { cases: { data }, from: "Approve", to: "Ship", onFilter: () => {}, emptyText: "Nothing stands out" }));
    expect(why).toMatch(/After “Escalate”: typically <strong>2 days<\/strong> \(30 times\)/);
    expect(renderToStaticMarkup(createElement(PathWhy, { cases: { data }, from: "Check", to: "Approve", emptyText: "Nothing stands out" }))).toBe('<p class="map-details-note">Nothing stands out</p>');
  });
});

describe("round LM-C26: the note on a log of many files", () => {
  it("names the first and last few files of a long list", async () => {
    const { combinedNotice } = await import("../src/combined-log");
    const files = Array.from({ length: 33 }, (_, i) => ({ name: `orders_${String(i + 1).padStart(2, "0")}.csv`, rows: 10 }));
    expect(combinedNotice({ files, duplicates: 0, joinedCases: 0, kind: "table" })).toBe(
      "This log was opened from 33 files, read in name order: orders_01.csv (10 rows), orders_02.csv (10 rows), orders_03.csv (10 rows), … 28 more …, orders_32.csv (10 rows), orders_33.csv (10 rows); 330 rows in all.");
    expect(combinedNotice({ files: files.slice(0, 2), duplicates: 0, joinedCases: 0, kind: "table" })).toBe("This log was opened from 2 files, read in name order: orders_01.csv (10 rows), orders_02.csv (10 rows).");
  });
});

describe("round LM-C26: a dropped folder of exports", () => {
  type Entry = import("../src/folder-drop").DroppedEntry;
  const file = (path: string, text: string): Entry => ({ isFile: true, isDirectory: false, name: path.split("/").pop()!, fullPath: `/${path}`, file: (ok) => ok(new File([text], path.split("/").pop()!)) });
  const folder = (path: string, entries: Entry[]): Entry => {
    // Handed out in batches of two, as Chrome hands out 100 at a time.
    let at = 0;
    return { isFile: false, isDirectory: true, name: path.split("/").pop()!, fullPath: `/${path}`, createReader: () => ({ readEntries: (ok) => { ok(entries.slice(at, at + 2)); at += 2; } }) };
  };

  it("opens the monthly exports of a folder (and its subfolders) as one log", async () => {
    const { droppedLogFile } = await import("../src/folder-drop");
    const { standInFiles } = await import("../src/combined-log");
    const dropped = folder("exports", [file("exports/README.txt", "about"), file("exports/.DS_Store", "x"), folder("exports/2024", [file("exports/2024/orders_2024-02.csv", ORDERS_2), file("exports/2024/orders_2024-01.csv", ORDERS_1)]), file("exports/orders_2023-12.csv", ORDERS_1)]);
    const opened = await droppedLogFile([dropped], []);
    expect(standInFiles(opened!)?.map((one) => one.name)).toEqual(["orders_2023-12.csv", "orders_2024-01.csv", "orders_2024-02.csv"]);
  });

  it("opens the one log or zip of a folder, and names different logs instead of guessing", async () => {
    const { droppedLogFile } = await import("../src/folder-drop");
    expect((await droppedLogFile([folder("dl", [file("dl/readme.md", "x"), file("dl/log.xes", xes(2))])], []))?.name).toBe("log.xes");
    expect((await droppedLogFile([folder("dl", [file("dl/readme.txt", "x"), file("dl/BPI_2020.zip", "PK")])], []))?.name).toBe("BPI_2020.zip");
    // Round LM-C27: a few different logs are offered one click each (usability-lmc27); more are named.
    const many = Array.from({ length: 7 }, (_, index) => file(`BPI/log${"abcdefg"[index]}.xes`, xes(index + 1)));
    await expect(droppedLogFile([folder("BPI", many)], [])).rejects.toThrow(
      /^the folder “BPI” holds 7 different logs: “BPI\/logg\.xes”, .* and 1 more\. Drop the one to open, or select several exports of one log together\.$/);
    await expect(droppedLogFile([folder("pics", [file("pics/a.png", "x")])], [])).rejects.toThrow("the folder “pics” holds no event log");
    // Files without a folder: as before.
    const plain = new File([ORDERS_1], "orders.csv");
    expect(await droppedLogFile([file("orders.csv", ORDERS_1)], [plain])).toBe(plain);
  });
});
