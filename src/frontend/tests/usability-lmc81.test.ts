import { afterEach, describe, expect, it, vi } from "vitest";
import { analysisBlob, analysisLog, readAnalysisFile, type Analysis } from "../src/analysis-file";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { stepsReadTogether } from "../src/csv-step-marks";
import { pickedFolderLogFile } from "../src/folder-drop";
import { standInFiles } from "../src/combined-log";
import { keepSourceNotes, openableLogFile, workbookNote, workbookNoteText, workbookSheetFile } from "../src/opened-log-file";
import { zipBlob } from "../src/sheet-export";
import { xesStepWordsText, xesWithStepsTogether, xesWithStepWords } from "../src/xes-step-marks";
import { archiveLogFiles } from "../src/zip-archive";

/** Five claims, a view "claim_log" of their two steps and one that only counts them; written by SQLite. */
const VIEWS = "H4sIAE09KmsC/+2UT2/TMBjG7TZth9BOqEI79b1lg5S5SSfGxGFl6gGph/1jHCuTOsMicarEK/QAUvcJOHJhX2lfhyO2S5yq0bQjh+2VE/l9kt/jOJaes5MRlwyiNEuohADVEMboEAAh1FCXg8py1nqM7q8GevX7lzZSxkuPH2iGUNNpmnbxut5qdzob14MZZ1/DmPJkHKeXdnJ0OhycD+Hi/fAjWBFoDjmLWSghY5HuQpqzMZ947ikLGZ8xV4s0lHzG5dzLluJEi5/pdMoEm4zVZqMsTUD1Y+MMV4KnAmgcr5h77jGdu96U8sna6xe15vNOB3+X9FPMtJpLGkV2Uv/35eeDd6MhWHlb+XAh2SXLYJrxhGZz+MLmnqAJA8m+yR2BW9p38dIam+XspFYxNvJdxvoHad/yJ5jObMist6kPCT9F+Bbf4AS/VdOHWruNBmoHwdGo2/eJv9clQZfsAdk/IESNQur1gbw5CLS06xRAYIF+FQhKoF4AvgWCKuCXQK0Aehbwq0CvBHAB2KekVwWIBfT5Y/wHqfFYD6iauI6eDYTYNKHsIvwT76tsdu/I5g9Oq721tbF4onNappLG+fK+mtBLZSWew/RKyO0XOyajdUzlayn6mP//O///Al3WBNoACAAA";

const file = (name: string, value: unknown) => new File([typeof value === "string" ? value : JSON.stringify(value)], name, { lastModified: Date.UTC(2025, 5, 1) });
const zip = async (name: string, parts: Record<string, unknown>) => new File([await zipBlob(Object.entries(parts).map(([path, value]) => ({ name: path, data: [typeof value === "string" ? value : JSON.stringify(value)] })))], name);
const rows = async (log: File) => (await log.text()).trim().split("\n").map((line) => line.split(","));
const event = (order: string, step: string, at: string, more: object = {}) => ({ order_id: order, event: step, at, ...more });

describe("JSON in many files (LM-C81)", () => {
  const days = { "events/2025-03-03.json": [event("A", "Placed", "2025-03-03T08:00:00Z"), event("B", "Placed", "2025-03-03T09:00:00Z")], "events/2025-03-04.json": [], "events/2025-03-05.json": [event("A", "Shipped", "2025-03-05T08:00:00Z", { carrier: "DHL" })] };

  it("opens an archive with a file a day as one log, not its largest day, although a field is only in some", async () => {
    const files = await archiveLogFiles(await zip("export.zip", days));
    expect(files).toHaveLength(1);
    expect(await rows(files[0])).toEqual([["order_id", "event", "at", "carrier"], ["A", "Placed", "2025-03-03T08:00:00Z", ""], ["B", "Placed", "2025-03-03T09:00:00Z", ""], ["A", "Shipped", "2025-03-05T08:00:00Z", "DHL"]]);
    expect(combinedNotice(combinedLogOf(files[0])!)).toBe("This log was opened from 3 files, read in name order: events/2025-03-03.json (2 records), events/2025-03-05.json (1 record), events/2025-03-04.json (0 records).");
  });

  it("knows the files of one stream by their fields where the names say nothing, and names what it leaves out", async () => {
    const [log] = await archiveLogFiles(await zip("trail.zip", {
      "a/xQz81.json": { Records: [event("A", "Placed", "2025-03-03T08:00:00Z")] }, "b/Lm_p.json": { Records: [event("A", "Shipped", "2025-03-04T08:00:00Z")] }, "manifest.json": { version: 3, tool: "exporter" } }));
    expect((await rows(log)).slice(1).map((row) => row[1])).toEqual(["Placed", "Shipped"]);
    expect(combinedNotice(combinedLogOf(log)!)).toContain("Left out, as it holds something else: manifest.json.");
  });

  it("reads a file an event, and a file a case with its history", async () => {
    const hooks = await combinedLogFile([file("9f2c.json", event("A", "Placed", "2025-03-03T08:00:00Z")), file("01bb.json", event("A", "Paid", "2025-03-04T08:00:00Z"))]);
    expect(await rows(hooks)).toHaveLength(3);
    const ticket = (id: number) => ({ ticket_id: id, title: `T${id}`, history: [{ status: "New", at: `2025-03-0${id}T08:00:00Z` }, { status: "Done", at: `2025-03-1${id}T08:00:00Z` }] });
    const tickets = await rows(await combinedLogFile([file("t1.json", ticket(1)), file("t2.json", ticket(2))]));
    expect(tickets[0]).toEqual(["ticket_id", "title", "status", "at"]);
    expect(tickets.slice(1).map((row) => `${row[0]} ${row[2]}`)).toEqual(["1 New", "1 Done", "2 New", "2 Done"]);
  });

  it("counts a record on two pages of an API once and keeps the lists beside the records", async () => {
    const page = (users: string[], events: object[]) => ({ next: "x", users: users.map((id) => ({ id, name: `User ${id}` })), events: events.map((own, index) => ({ user_id: users[index % users.length], ...own })) });
    const log = await combinedLogFile([file("page_1.json", page(["u1"], [event("A", "Placed", "2025-03-03T08:00:00Z"), event("B", "Placed", "2025-03-03T09:00:00Z")])), file("page_2.json", page(["u1", "u2"], [event("B", "Placed", "2025-03-03T09:00:00Z"), event("A", "Shipped", "2025-03-05T08:00:00Z")]))]);
    const [header, ...body] = await rows(log);
    expect(body).toHaveLength(3);
    expect(body.map((row) => row[header.findIndex((name) => /name/.test(name))])).toEqual(["User u1", "User u1", "User u2"]);
  });

  it("leaves translations and tables of different things as they were", async () => {
    await expect(archiveLogFiles(await zip("app.zip", { "de.json": { hello: "Hallo", bye: "Tschüss" }, "en.json": { hello: "Hello", bye: "Bye" } }))).rejects.toThrow("Which one should open?");
    const orders = Array.from({ length: 4 }, (_, n) => ({ order_id: `A${n}`, customer: "c", ordered_at: "2025-03-03T08:00:00Z" })), payments = orders.map(({ order_id }, n) => ({ payment: n, order_id, amount: 5, paid_at: "2025-03-04T08:00:00Z" }));
    const log = await combinedLogFile([file("orders.json", orders), file("payments.json", payments)]);
    expect(combinedLogOf(log)?.steps).toBeDefined();
  });

  it("opens a folder of them, and Slack's export as threads with people's names", async () => {
    const at = (path: string, value: unknown) => { const own = file(path.split("/").pop()!, value); Object.defineProperty(own, "webkitRelativePath", { value: `Acme/${path}` }); return own; };
    const message = (ts: string, user: string, text: string, more: object = {}) => ({ type: "message", ts, user, text, ...more });
    const picked = pickedFolderLogFile([
      at("users.json", [{ id: "U1", name: "ann", profile: { real_name: "Ann Lee" } }, { id: "U2", name: "bo", real_name: "Bo Li" }]), at("channels.json", [{ id: "C1", name: "support" }]),
      at("support/2025-03-04.json", [message("1741075200.000100", "U2", "On it <@U1>", { thread_ts: "1740988800.000100" })]),
      at("support/2025-03-03.json", [message("1740988800.000100", "U1", "Printer &amp; scanner down", { thread_ts: "1740988800.000100" }), message("1740988700.000100", "U2", "joined", { subtype: "channel_join" })])]);
    const log = await combinedLogFile(standInFiles(picked)!);
    expect(await rows(log)).toEqual([["case_id", "activity", "timestamp", "resource", "channel", "text"], ["support 1740988800.000100", "Message", "2025-03-03T08:00:00.000Z", "Ann Lee", "support", "Printer & scanner down"], ["support 1740988800.000100", "Reply", "2025-03-04T08:00:00.000Z", "Bo Li", "support", "On it @Ann Lee"]]);
  });
});

describe("steps of an XES log written as two events (LM-C81)", () => {
  const events = (id: string, own: Array<[string, string | null, string]>) => `<trace><string key="concept:name" value="${id}"/>${own.map(([name, word, at]) => `<event><string key="concept:name" value="${name}"/>${word ? `<string value='${word}' key='lifecycle:transition'/>` : ""}<date key="time:timestamp" value="2025-03-03T${at}:00+01:00"/></event>`).join("\n")}</trace>`;
  const log = (...traces: string[]) => file("claims.xes", `<?xml version="1.0"?>\n<log>\n${traces.join("\n")}\n</log>`);

  it("reads its own words for start and end as the standard's", async () => {
    const own = log(events("1", [["Check", "started", "08:00"], ["Check", "completed", "09:00"], ["Pay", "started", "10:00"], ["Pay", "completed", "10:05"]])), read = await xesWithStepWords(own), text = await read.text();
    expect(text.match(/value="(start|complete)"/g)).toEqual(['value="start"', 'value="complete"', 'value="start"', 'value="complete"']);
    expect(text).toContain('<string key="concept:name" value="Check"/>');
    expect(xesStepWordsText(read)).toBe("The log's words “started” and “completed” are read as the start and the end of a step.");
    const standard = log(events("1", [["Check", "start", "08:00"], ["Check", "complete", "09:00"]]));
    expect(await xesWithStepWords(standard)).toBe(standard);
  });

  it("reads steps named as two together, overlapping ones too, and can go back", async () => {
    const own = log(events("1", [["Check started", null, "08:00"], ["Pay started", null, "08:30"], ["Check completed", null, "09:00"], ["Pay completed", null, "09:30"], ["Close", null, "10:00"], ["Check started", null, "11:00"]]));
    const read = await xesWithStepsTogether(own, new Map([["Check", ["Check started", "Check completed"]], ["Pay", ["Pay started", "Pay completed"]]]), own), text = await read.text();
    expect([...text.matchAll(/<event><string key="concept:name" value="([^"]*)"/g)].map((match) => match[1])).toEqual(["Check", "Pay", "Close", "Check"]);
    expect([...text.matchAll(/key="start_timestamp" value="([^"]*)"/g)].map((match) => match[1])).toEqual(["2025-03-03T08:00:00+01:00", "2025-03-03T08:30:00+01:00"]);
    expect(text.trim().endsWith("</log>")).toBe(true);
    expect(stepsReadTogether(read)?.apart).toBe(own);
  });
});

describe("a saved analysis (LM-C81)", () => {
  it("carries the file as it was before its steps were read together", async () => {
    const analysis: Analysis = { file: file("log.csv", "together"), filters: null, route: null, dataset: "log.csv", targets: [], workingHours: null, compare: null, report: null, apart: { file: file("log.csv", "apart"), text: "Read together.", back: "Keep them apart", pick: { sheet: "S" } } };
    const read = (await readAnalysisFile(new File([await analysisBlob(analysis)], "log - analysis.zip")))!;
    expect(await read.file.text()).toBe("together");
    const { apart } = analysisLog(read, "x");
    expect(await apart!.file.text()).toBe("apart");
    expect({ ...apart, file: apart!.file.name }).toEqual({ file: "log.csv", text: "Read together.", back: "Keep them apart", pick: { sheet: "S" } });
  });
});

describe("views of a SQLite database (LM-C81)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const database = async () => new File([await new Response(new Blob([Uint8Array.from(atob(VIEWS), (char) => char.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()], "claims.db");
  const log = { name: "claim_log", columns: ["case_id", "activity", "happened_at"], rows: [0, 1].flatMap((n) => [[`CL-${n}`, "Receive", "1741003200"], [`CL-${n}`, "Pay", null]]), row_count: 4, complete: true };
  const totals = { name: "totals", columns: ["claims"], rows: [["5"]], row_count: 1, complete: true };
  const answer = (views: unknown[]) => vi.fn(async (_url: string) => new Response(JSON.stringify({ family: "SQLITE_VIEWS", views })));

  it("opens the event log prepared as a view, with the tables one click away", async () => {
    const asked = answer([totals, log, { name: "broken", error: "no such table: gone" }]);
    vi.stubGlobal("fetch", asked);
    const opened = await openableLogFile(await database()), note = workbookNote(opened)!;
    expect(await rows(opened)).toEqual([["case_id", "activity", "happened_at"], ["CL-0", "Receive", "2025-03-03 12:00:00+00:00"], ["CL-0", "Pay", ""], ["CL-1", "Receive", "2025-03-03 12:00:00+00:00"], ["CL-1", "Pay", ""]]);
    expect(workbookNoteText(note)).toBe("Opened the view “claim_log” of claims.db (4 rows), an event log prepared in the database. It also holds: “totals” (1 row), “claim” (5 rows), “staff” (1 row).");
    expect(asked).toHaveBeenCalledTimes(1);
    const table = await openableLogFile(workbookSheetFile(note.workbook, "claim"));
    expect(workbookNote(table)!.opened).toEqual(["claim"]);
    expect(workbookNote(table)!.others.map(({ name }) => name)).toEqual(["staff", "totals", "claim_log"]);
  });

  it("asks for all rows of a long view, and opens the tables where the views cannot be read", async () => {
    const asked = vi.fn(async (url: string) => new Response(JSON.stringify({ views: [url.includes("view=claim_log") ? { ...log, rows: [...log.rows, ["CL-2", "Receive", null]], row_count: 5 } : { ...log, row_count: 5 }] })));
    vi.stubGlobal("fetch", asked);
    expect(await rows(await openableLogFile(await database()))).toHaveLength(6);
    expect(asked.mock.calls.map(([url]) => url)).toEqual([expect.stringContaining("max_rows=1000"), expect.stringContaining("view=claim_log")]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    expect(workbookNote(await openableLogFile(await database()))!.view).toBeUndefined();
  });
});

describe("the way back to the other tables (LM-C81)", () => {
  it("stays when the opened table is rewritten, its dates read as steps", async () => {
    const book = file("claims.sql", "CREATE TABLE claim (id int, opened text, paid text);\nINSERT INTO claim VALUES (1,'2025-03-03 08:00:00','2025-03-04 08:00:00'),(2,'2025-03-03 09:00:00','2025-03-05 08:00:00');\nCREATE TABLE place (code int, town text, area text);\nINSERT INTO place VALUES (7,'Ulm','S'),(8,'Kiel','N');\n");
    const table = await openableLogFile(workbookSheetFile(book, "claim")), steps = keepSourceNotes(table, new File(["id,step,time\n"], table.name));
    expect(workbookNote(steps)?.others.map((other) => other.name)).toContain("place");
    expect(workbookNoteText(workbookNote(steps)!)).toBe(workbookNoteText(workbookNote(table)!));
  });
});
