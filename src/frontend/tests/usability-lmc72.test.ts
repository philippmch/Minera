import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { combinedLogFile, standInFiles } from "../src/combined-log";
import { guessedCsvRoles, stepByText } from "../src/components/CsvColumnPicker";
import { columnNamesProblem, fileWithColumnNames, headerlessTable, numberedColumns, withNumberedColumns } from "../src/csv-headerless";
import { milestoneColumns, milestonePlan, milestoneText, withMilestoneSteps } from "../src/csv-milestones";
import { filterParts, filtersApplied, filtersTold, NO_HISTORY, type AppliedOptions } from "../src/filter-parts";
import { describeFilters } from "../src/filter-summary";
import { forgetEarlierLog, readEarlierLogs, readLastLog, saveLastLog, saveLastLogState, takeEarlierLog, type LastLogStore } from "../src/last-log";
import { networkShareText } from "../src/components/SocialNetwork";
import { modelGraphLayout } from "../src/model-graph";
import { pastedFile, pastedLogFile } from "../src/pasted-log";

// Round LM-C72: tables without column names, logs pasted from a spreadsheet, split shifts, and who did each step.

const rows = (text: string, delimiter = ",") => csvRecords(text, false, 1000).map((row) => csvHeaderNames(row, delimiter));
const EVENTS = Array.from({ length: 12 }, (_, i) => `${1000 + Math.floor(i / 3)},${["Register", "Check, twice", "Pay"][i % 3].replace(/(.*,.*)/, '"$1"')},2025-02-${String(3 + i).padStart(2, "0")} 08:05:00,${["ana", "ben"][i % 2]}`).join("\n") + "\n";
const table = (text: string, name = "log.csv") => new File([text], name);

describe("tables without column names", () => {
  it("numbers the columns and keeps the first event", async () => {
    const file = withNumberedColumns(table(EVENTS), EVENTS, false)!, text = await file.text();
    expect(text).toBe(`Column 1,Column 2,Column 3,Column 4\n${EVENTS}`);
    const [names, ...events] = rows(text);
    expect(numberedColumns(names)).toBe(true);
    expect(guessedCsvRoles(names, events)).toEqual({ caseColumn: "Column 1", activityColumn: "Column 2", timestampColumn: "Column 3" });
    // Longer names of people than of steps: cases begin with one step, not with one person.
    const people = events.map((row, i) => [row[0], row[1], row[2], ["Christopher Andersson", "Wilhelmina Oosterhuis"][Math.floor(i / 3) % 2]]);
    expect(guessedCsvRoles(names, people).activityColumn).toBe("Column 2");
  });
  it("finds them whatever the separator, the byte order mark and the way the time is written", async () => {
    const lines = (cells: string[][], by: string) => cells.map((row) => row.join(by)).join("\n");
    const german = `\uFEFF${lines([["A1", "Start", "03.02.2025 08:05"], ["A1", "Ende", "04.02.2025 09:00"]], ";")}`;
    expect(await withNumberedColumns(table(german), german, false)!.text()).toBe(`Column 1;Column 2;Column 3\n${german.slice(1)}`);
    expect(headerlessTable("x.tsv", csvRecords(lines([["7", "scan", "1738569900"], ["7", "ship", "1738579900"]], "\t"), false, 9))).toEqual({ delimiter: "\t", columns: 3 });
    expect(headerlessTable("x.csv", csvRecords(lines([["7", "scan", "20250203", "080500"], ["7", "ship", "20250204", "091000"]], ","), false, 9))).toEqual({ delimiter: ",", columns: 4 });
  });
  it("leaves tables with names, days as columns and a table of numbers alone", () => {
    for (const text of ["case,activity,time\n1,a,2025-02-03\n1,b,2025-02-04\n", "Station,2025-02-03,2025-02-04\nA,4,5\nB,6,7\n", "1,2,3\n4,5,6\n", "id,when\n1,2025-02-03\n"])
      expect(withNumberedColumns(table(text), text, false)).toBeNull();
  });
  it("writes the names typed for them", async () => {
    const file = withNumberedColumns(table(EVENTS), EVENTS, false)!, named = await fileWithColumnNames(file, ",", { "Column 1": "Order", "Column 4": " Clerk, main ", "Column 2": "" });
    expect(await named.text()).toBe(`Order,Column 2,Column 3,"Clerk, main"\n${EVENTS}`);
    expect(columnNamesProblem(["Column 1", "Column 2"], { "Column 1": "Case" })).toBeNull();
    expect(columnNamesProblem(["Column 1", "Column 2"], { "Column 1": "Case", "Column 2": "Case " })).toBe("Two columns are named “Case”. Give each its own name.");
  });
  it("opens several parts of one extract as one log", async () => {
    const lines = EVENTS.trim().split("\n"), log = await combinedLogFile([table(lines.slice(0, 6).join("\n"), "a.csv"), table(lines.slice(6).join("\n"), "b.csv")]);
    expect((await log.text()).trim()).toBe(`Column 1,Column 2,Column 3,Column 4\n${EVENTS.trim()}`);
  });
});

describe("a log pasted on the start page", () => {
  it("reads a sheet's cells, a CSV's text, and XES or JSON", () => {
    const cells = "Order\tStep\tTime\r\n1\tPick, pack\t2025-02-03 08:05\r\n1\t\"Ship\nout\"\t2025-02-04 08:05\r\n";
    expect(pastedLogFile(cells)?.name).toBe("Pasted table.tsv");
    expect(pastedLogFile("Order;Step;Time\n1;Pick;03.02.2025\n1;Ship;04.02.2025\n")?.name).toBe("Pasted table.csv");
    expect(pastedLogFile("<?xml version=\"1.0\"?><log><trace/></log>")?.name).toBe("Pasted log.xes");
    expect(pastedLogFile("[{\"case\":1,\"activity\":\"a\"}]")?.name).toBe("Pasted log.json");
  });
  it("opens nothing for prose, a link, one cell or a page", () => {
    for (const text of ["", "https://example.com/a,b", "Dear all,\nthe log is attached, as promised, today.\nBest", "only\none\ncolumn", "<html><p>log</p></html>"]) expect(pastedLogFile(text)).toBeNull();
  });
  it("takes a table before the picture Excel puts beside it, and files copied in a file manager", () => {
    const picture = new File(["x"], "image.png", { type: "image/png" }), log = new File(["x"], "a.csv"), other = new File(["x"], "b.csv");
    const data = (text: string, files: File[]) => ({ getData: () => text, files: files as unknown as FileList });
    expect(pastedFile(data("a\tb\n1\t2\n", [picture]))?.name).toBe("Pasted table.tsv");
    expect(pastedFile(data("", [picture]))).toBeNull();
    expect(pastedFile(data("", [log]))).toBe(log);
    expect(standInFiles(pastedFile(data("", [log, other]))!)).toHaveLength(2);
  });
});

describe("two shifts of one person on one day", () => {
  const HEAD = "Employee,Date,Clock in,Break start,Clock out,Site\n";
  const sheet = HEAD + Array.from({ length: 10 }, (_, day) => ["Ann", "Bob"].flatMap((name) => {
    const date = `2025-03-${String(3 + day).padStart(2, "0")}`;
    return [`${name},${date},06:0${day % 6},08:00,10:00,HQ`, ...(name === "Ann" && day % 3 === 0 ? [`${name},${date},18:00,20:00,22:15,HQ`] : [])];
  }).join("\n")).join("\n") + "\n";
  it("makes each shift a case of its own", () => {
    const [names, ...data] = rows(sheet), found = milestoneColumns(names, data)!;
    expect([found.caseColumn, found.caseDay, found.again]).toEqual(["Employee", "Date", true]);
    expect(milestoneText(found, found.dates.map((date) => date.name))).toContain("(Employee and Date, a second row of the same day a case of its own)");
    const plan = milestonePlan(names, found, found.dates.map((date) => date.name)), seen = new Set<string>();
    const written = rows(withMilestoneSteps(sheet, ",", plan, seen)), at = written[0].indexOf(plan.caseName!), time = written[0].indexOf(plan.timeName);
    const day = written.filter((row) => row[at].startsWith("Ann 2025-03-03"));
    expect(day.map((row) => [row[at], row[time].slice(11)])).toEqual([["Ann 2025-03-03", "06:00"], ["Ann 2025-03-03", "08:00"], ["Ann 2025-03-03", "10:00"], ["Ann 2025-03-03 (2)", "18:00"], ["Ann 2025-03-03 (2)", "20:00"], ["Ann 2025-03-03 (2)", "22:15"]].map(([id, clock]) => [id, expect.stringContaining(clock)]));
    // The next piece of the file holds a row once more: not a third shift.
    expect(rows(withMilestoneSteps(`${HEAD}Ann,2025-03-03,18:00,20:00,22:15,HQ\n`, ",", plan, seen))).toHaveLength(1);
  });
});

describe("who did each step", () => {
  it("says which column each step's resource comes from", () => {
    expect(stepByText([{ name: "Opened", by: "opened_by" }, { name: "Closed" }], "Team")).toBe("Opened by opened_by; the other by Team");
    expect(stepByText([{ name: "Opened" }, { name: "Closed" }], "Team")).toBe("every step by Team");
    expect(stepByText([{ name: "Opened" }])).toBe("not known: pick a resource, or a column for each step");
  });
});

describe("the applied filters one by one", () => {
  const applied: AppliedOptions = {
    timeFrom: "2025-02-01T00:00:00", timeTo: "2025-02-28T23:59:59", timeMode: "traces_starting", caseDurationMin: 86400, noiseThreshold: 0.3,
    attributeKey: "Region", attributeMode: "traces", keepAttributeValues: ["Nord"], attributeConditions: [{ key: "Category", keep: ["VPN"] }, { key: "Priority", remove: ["Low"] }] as AppliedOptions["attributeConditions"],
    keepDirectlyFollows: ["Open -> Close"], maxLength: 9, prefixActivity: "Pay", prefixStrict: true,
  };
  it("says each filter as the bar did and leaves the others when one is taken off", () => {
    const parts = filterParts(applied);
    expect(parts.map((part) => part.text)).toEqual(describeFilters(applied));
    for (const part of parts) {
      expect(part.without.noiseThreshold).toBe(0.3);
      expect(filterParts(part.without).map((item) => item.text)).toHaveLength(parts.length - 1);
    }
    const vpn = parts.find((part) => part.text.includes("VPN"))!;
    expect(vpn.without.attributeConditions).toEqual([{ key: "Priority", remove: ["Low"] }]);
    expect(parts.find((part) => part.text.includes("Nord"))!.without).not.toHaveProperty("attributeMode");
    expect(parts.at(-1)!.without).not.toHaveProperty("prefixStrict");
  });
  it("undoes and redoes changes of one log", () => {
    const a: AppliedOptions = { maxLength: 9 }, b: AppliedOptions = { maxLength: 9, minLength: 2 };
    let history = filtersApplied(filtersApplied(NO_HISTORY, "log", {}, a), "log", a, b);
    expect(history.past).toEqual([{}, a]);
    history = filtersApplied(history, "log", b, a, "undo");
    expect([history.past, history.future]).toEqual([[{}], [b]]);
    history = filtersApplied(history, "log", a, b, "redo");
    expect([history.past, history.future]).toEqual([[{}, a], []]);
    expect(filtersApplied(history, "log", b, { ...b }).past).toHaveLength(2);
    expect(filtersApplied(history, "other", b, a)).toEqual({ log: "other", past: [b], future: [] });
    expect([filtersTold({}), filtersTold(a)]).toEqual(["the whole log", "at most 9 events per case"]);
  });
});

describe("the logs opened before the last one", () => {
  const memory = (): LastLogStore & { map: Map<string, unknown> } => {
    const map = new Map<string, unknown>();
    return { map, get: async (key) => map.get(key), put: async (key, value) => { map.set(key, value); }, delete: async (key) => { map.delete(key); } };
  };
  const log = (name: string, text = name) => ({ file: new File([text], name) });
  it("keeps a few of them with their filters and view, each once", async () => {
    const store = memory(), ids: string[] = [];
    for (const [at, name] of ["a.csv", "b.csv", "c.csv", "d.csv", "e.csv", "f.csv"].entries()) {
      ids.push((await saveLastLog(store, log(name), 1000 + at))!);
      expect(await saveLastLogState(store, { id: ids[at], filters: { topVariants: at + 1 }, route: "#/view/timing" })).toBe(true);
    }
    expect((await readLastLog(store))?.file.name).toBe("f.csv");
    expect((await readEarlierLogs(store)).map((item) => item.name)).toEqual(["e.csv", "d.csv", "c.csv", "b.csv"]);
    expect([...store.map.keys()].filter((key) => key.startsWith("file:"))).toHaveLength(4);
    // The log another tab still shows keeps its own filters.
    expect(await saveLastLogState(store, { id: ids[2], filters: { topVariants: 9 }, route: null })).toBe(true);
    const back = await takeEarlierLog(store, ids[2]);
    expect([back?.file.name, back?.filters, back?.id]).toEqual(["c.csv", { topVariants: 9 }, ids[2]]);
    expect((await readEarlierLogs(store)).map((item) => item.name)).toEqual(["f.csv", "e.csv", "d.csv", "b.csv"]);
    // The same file opened again takes the place of its copy.
    await saveLastLog(store, log("d.csv"));
    expect((await readEarlierLogs(store)).map((item) => item.name)).toEqual(["c.csv", "f.csv", "e.csv", "b.csv"]);
    await forgetEarlierLog(store, ids[5]);
    expect((await readEarlierLogs(store)).map((item) => item.name)).toEqual(["c.csv", "e.csv", "b.csv"]);
    expect(await takeEarlierLog(store, ids[5])).toBeNull();
  });
});

describe("the resource network", () => {
  const people = ["Ana", "Ben", "Cy"].map((label, i) => ({ id: `r${i}`, label }));
  const edges = people.flatMap((from) => people.map((to) => ({ id: `${from.id}${to.id}`, source: from.id, target: to.id, label: "11.2%", value: 0.112, directed: true })));
  it("keeps the shares of ties apart from each other and from the people", () => {
    const layout = modelGraphLayout({ nodes: people, edges }, "network"), wide = 5 * 7.3;
    const boxes = [...layout.edges.map((edge) => ({ x: edge.x, y: edge.y - 4, w: wide, h: 11 })), ...layout.nodes];
    for (let i = 0; i < layout.edges.length; i++) for (let j = i + 1; j < boxes.length; j++)
      expect(Math.abs(boxes[i].x - boxes[j].x) < (boxes[i].w + boxes[j].w) / 2 - 1 && Math.abs(boxes[i].y - boxes[j].y) < (boxes[i].h + boxes[j].h) / 2 - 1, `${i} over ${j}`).toBe(false);
    // The loop of the person on the left goes left.
    const left = layout.nodes.reduce((a, b) => (b.x < a.x ? b : a));
    expect(layout.edges.find((edge) => edge.source === left.id && edge.target === left.id)!.x).toBeLessThan(left.x);
  });
  it("says a share as a percentage", () => {
    expect([0.1875, 0.11, 1, 0.00456, 0, null].map(networkShareText)).toEqual(["18.8%", "11.0%", "100.0%", "0.46%", "0.0%", "NaN"]);
  });
});
