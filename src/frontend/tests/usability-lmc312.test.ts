// Round LM-C312: a journal's manuscripts with their revisions, a study's patients, a patent office's steps, lists that are no log, and object-centric logs as other programs write them.
import { describe, expect, it } from "vitest";
import { clinicalDay, patientDates } from "../src/clinical-subjects";
import { notWhenWritten } from "../src/components/CsvColumnPicker";
import { countsOn } from "../src/counts-on";
import { milestoneColumns, milestoneText, stepNameOf, stepNames } from "../src/csv-milestones";
import { fileWithVersionsApart, revisedColumns, versionsText, withoutRevision } from "../src/csv-versions";
import { comingsColumn } from "../src/csv-visits";
import { figuresOnlyText, neverSaysWhenText, noWayText } from "../src/figures-only";
import { isObjectCentricFile, markObjectCentricFile } from "../src/json-table";
import { askedOfOcel, repairedOcel } from "../src/ocel-repairs";
import { lastSeenColumn, watchedIn } from "../src/watched-until";

const file = (text: string, name = "table.csv") => new File([text], name);
const day = (at: number, from = "2024-01-01") => new Date(Date.parse(from) + at * 86_400_000).toISOString().slice(0, 10);
const csv = (rows: readonly (readonly (string | number)[])[]) => rows.map((row) => row.join(",")).join("\n");

describe("round LM-C312: manuscripts and their revisions", () => {
  const HEAD = ["Manuscript ID", "Manuscript Type", "Associate Editor", "Date Submitted", "Date Assigned to AE", "Date Reviewers Invited", "Date Reviews Completed", "Date of Decision", "Decision", "Revision Number"];
  // Every third paper comes back once, every sixth twice.
  const rows = Array.from({ length: 30 }, (_, id) => Array.from({ length: id % 6 === 0 ? 3 : id % 3 === 0 ? 2 : 1 }, (_, round, last = (id % 6 === 0 ? 2 : id % 3 === 0 ? 1 : 0)) => {
    const from = id * 3 + round * 90;
    return [`JCP-2024-${String(id + 1).padStart(4, "0")}${round ? `.R${round}` : ""}`, id % 4 ? "Original Article" : "Case Report", id % 2 ? "Okafor" : "Tanaka", day(from), day(from + 2), day(from + 5), day(from + 30), day(from + 34), round < last ? "Major Revision" : id % 5 ? "Accept" : "Reject", String(round)];
  })).flat();

  it("reads the ending of a number that came back", () => {
    expect(withoutRevision("JCP-2024-0002.R1")).toEqual({ name: "JCP-2024-0002", version: "R1" });
    expect(withoutRevision("Q-1044 v2")).toEqual({ name: "Q-1044", version: "v2" });
    expect(withoutRevision("JCP-2024-0002")).toBeNull();
    expect(withoutRevision("Server.R1")).toBeNull();
  });
  it("has all rounds of a paper as one case, with each round's dates as steps", async () => {
    const text = csv([HEAD, ...rows]), opened = await fileWithVersionsApart(file(text), text, false), [names, ...cells] = (await opened!.text()).trim().split("\n").map((line) => line.split(","));
    expect(names.at(-1)).toBe("Manuscript ID (version)");
    expect(cells.filter(([id]) => id === "JCP-2024-0001").map((row) => row.at(-1))).toEqual(["", "R1", "R2"]);
    expect(versionsText(opened)).toBe("“Manuscript ID” gets an ending each time something comes back; it stands in a column of its own, so all rounds are one case: “JCP-2024-0001.R1” belongs to “JCP-2024-0001”.");
    const found = milestoneColumns(names, cells)!;
    expect(found).toMatchObject({ caseColumn: "Manuscript ID", rounds: true });
    expect(found.dates.filter(({ step }) => step).map(({ name }) => name)).toEqual(HEAD.slice(3, 8));
    expect(milestoneText(found, HEAD.slice(3, 8))).toMatch(/Each row is a round of its case \(Manuscript ID\)/);
    // Without the versions two rows of one number say nothing of rounds.
    expect(milestoneColumns(names.slice(0, -1), cells.map((row) => row.slice(0, -1)))?.rounds).toBeUndefined();
  });
  it("is not taken for that where few come back, or none stands without its ending", () => {
    const of = (ids: readonly string[], name = "Manuscript ID") => revisedColumns([name], ids.map((id) => [id]));
    const once = Array.from({ length: 20 }, (_, id) => `A-${id}`), again = Array.from({ length: 6 }, (_, id) => `A-${id}.R1`);
    expect(of([...once, ...again])).toEqual([0]);
    expect(of([...once, ...again.slice(0, 4)])).toEqual([]);
    expect(of([...once, "A-1.R1", "A-1.R2", "A-1.R3", "A-2.R1", "A-2.R2"])).toEqual([]);
    expect(of([...once.map((id) => `B${id}`), ...again])).toEqual([]);
    expect(of([...once.slice(0, 6), ...again, ...again, ...again, ...again, ...again])).toEqual([]);
    expect(of([...once, ...again], "Remark")).toEqual([]);
  });
  it("names the steps without the word that they are dates", () => {
    expect(stepNames(HEAD.slice(3, 8))).toEqual(["Submitted", "Assigned to AE", "Reviewers Invited", "Reviews Completed", "Decision"]);
    expect(stepNameOf("Date Range Start")).toBe("Date Range Start");
  });
  it("tells nothing by the number of the round", () => {
    // Ten papers, three come back, one of them twice.
    const starts = [0], codes: number[] = [];
    for (let paper = 0; paper < 10; paper++) { for (let round = 0; round <= (paper === 0 ? 2 : paper < 3 ? 1 : 0); round++) codes.push(round + 1, round + 1); starts.push(codes.length); }
    expect(countsOn(codes, starts, ["0", "1", "2"], "Revision Number")).toBe(true);
    expect(countsOn(codes, starts, ["0", "1", "2"], "revision_number")).toBe(true);
    expect(countsOn(codes, starts, ["0", "1", "2"], "Support level")).toBe(false);
    // A round that is skipped or gone back to says something.
    expect(countsOn([...codes, 3, 1, 3, 1], [...starts, codes.length + 2, codes.length + 4], ["0", "1", "2"], "Round")).toBe(false);
  });
});

describe("round LM-C312: a clinical study's tables", () => {
  const HEAD = ["STUDYID", "USUBJID", "SITEID", "ETHNIC", "RFSTDTC", "BRTHDTC", "RANDDT", "TRTSDT", "TRTEDT", "EOSSTT", "EOSDT", "RFICDTC", "LSTALVDT"];
  const rows = Array.from({ length: 24 }, (_, id) => { const from = id * 9, end = from + (id % 3 ? 180 : 60); return ["PILOT", `01-70${id % 3}-10${id + 10}`, `70${id % 3}`, id % 4 ? "NOT HISPANIC" : "HISPANIC", day(from), day(-20_000 + id * 100), day(from), day(from), day(end), id % 3 ? "COMPLETED" : "DISCONTINUED", day(end), day(from - 14), day(end + 5)]; });
  it("has each patient's days as steps with names", () => {
    const found = milestoneColumns(HEAD, rows)!, steps = found.dates.filter(({ step }) => step).map(({ name }) => name);
    expect(found.caseColumn).toBe("USUBJID");
    expect(steps).toEqual(["RFICDTC", "RANDDT", "TRTSDT", "TRTEDT", "EOSDT"]);
    expect(stepNames(steps)).toEqual(["Informed consent", "Randomized", "First treatment", "Last treatment", "End of study"]);
    expect(found.dates.find(({ name }) => name === "EOSDT")).toMatchObject({ status: "EOSSTT" });
    expect(Object.fromEntries(found.dates.filter(({ step }) => !step).map(({ name, why }) => [name, why]))).toEqual({ RFSTDTC: "same", BRTHDTC: "birth", LSTALVDT: "last" });
    expect(lastSeenColumn(HEAD)).toBe("LSTALVDT");
  });
  it("is one row a patient, and written in capitals", () => {
    const dates = milestoneColumns(HEAD, rows)!.dates;
    expect(patientDates(HEAD, rows, dates)).not.toBeNull();
    expect(patientDates(HEAD, [...rows, rows[0]], dates)).toBeNull();
    expect(patientDates(HEAD.map((name) => name === "USUBJID" ? "ID" : name), rows, dates)).toBeNull();
    expect(patientDates(HEAD, rows, dates.filter(({ name }) => name === "RANDDT"))).toBeNull();
    expect(clinicalDay("DTHDT")).toBe("Died");
    expect(clinicalDay("Randdt")).toBeUndefined();
  });
  it("has no unfinished patient in what befell them", async () => {
    const table = (step: string) => file(csv([["USUBJID", step, "AESTDTC"], ...Array.from({ length: 6 }, (_, at) => [`P${at >> 1}`, at % 2 ? "HEADACHE" : "PRURITUS", day(at)])]));
    const read = (step: string) => watchedIn(table(step), ",", { caseColumn: "USUBJID", activityColumn: step, timestampColumn: "AESTDTC" }, Date.parse("2024-02-01"));
    expect(await read("AEDECOD")).toMatchObject({ complete: true, ids: [] });
    expect((await read("Finding"))?.complete).toBeUndefined();
  });
});

describe("round LM-C312: the right case and the right time", () => {
  it("has a patent's number for the case, not its examiner", () => {
    const names = ["application_number", "recorded_date", "event_description", "examiner_name"], roles = { caseColumn: "application_number", timestampColumn: "recorded_date", activityColumn: "event_description", resourceColumn: "examiner_name" };
    const table = (id: (patent: number) => string) => Array.from({ length: 120 }, (_, at) => [id(Math.floor(at / 12)), day(at * 5), `Step ${at % 12}`, ["PATEL", "SMITH", "LEE"][Math.floor(at / 12) % 3]]);
    expect(comingsColumn(names, table((patent) => String(15_000_000 + patent)), roles)).toBeUndefined();
    // Programs in front, of which there are a few, still are none.
    expect(comingsColumn(names, table((patent) => ["Excel", "Outlook", "Chrome"][patent % 3]), roles)).toBe("examiner_name");
  });
  it("goes by the day of a row, not by when the file was written", () => {
    const names = ["poll_id", "pollster", "created_date", "timestamp"], rows = Array.from({ length: 60 }, (_, at) => [String(at), at % 2 ? "Gallup" : "Ipsos", day(at), "1534169202.0"]);
    expect(notWhenWritten(names, rows, "timestamp")).toBe("created_date");
    expect(notWhenWritten(names, rows, "created_date")).toBeUndefined();
    expect(notWhenWritten(names, rows.slice(0, 40), "timestamp")).toBeUndefined();
    expect(notWhenWritten(names, rows.map((row, at) => [row[0], row[1], day(at % 5), row[3]]), "timestamp")).toBeUndefined();
    expect(notWhenWritten(names, rows.map((row, at) => [row[0], row[1], row[2], day(at % 6)]), "timestamp")).toBeUndefined();
    expect(notWhenWritten(["poll_id", "pollster", "due_date", "timestamp"], rows, "timestamp")).toBeUndefined();
    expect(notWhenWritten(names, rows.map((row, at) => [row[0], row[1], at === 3 ? "" : row[2], row[3]]), "timestamp")).toBeUndefined();
  });
});

describe("round LM-C312: files that are no log say so", () => {
  it("knows what somebody is from what was done, whatever the times", () => {
    const rows = Array.from({ length: 30 }, (_, at) => [`C${at % 3}`, at % 2 ? "f" : "m", at % 2 ? day(at) : ""]), roles = { caseColumn: "course_id", activityColumn: "gender" };
    expect(noWayText(["course_id", "gender", "last_event"], rows, roles, rows.map((row) => row[2]))).toMatch(/^No column of this file says what was done: “gender” is what somebody is\./);
    expect(noWayText(["course_id", "ETHNICITY", "last_event"], rows, { ...roles, activityColumn: "ETHNICITY" }, [])).toMatch(/“ETHNICITY” is what somebody is/);
  });
  it("counts by day are readings", () => {
    const names = ["date", "nyc_311", "dep", "dob", "fema", "nypd", "total"], rows = Array.from({ length: 40 }, (_, at) => [day(at), ...[3, 5, 7, 11, 13, 17].map((by) => String((at * by) % 19))]);
    expect(figuresOnlyText(names, rows, false)).not.toBeNull();
    // Several rows on a day, or a few numbers only, may be something else.
    expect(figuresOnlyText(names, rows.map((row, at) => [day(at >> 1), ...row.slice(1)]), false)).toBeNull();
    expect(figuresOnlyText(names.slice(0, 4), rows.map((row) => row.slice(0, 4)), false)).toBeNull();
  });
  it("says that no column has a date", () => {
    const names = ["business_name", "inspection_score", "Year", "NumberofLocations"], rows = Array.from({ length: 30 }, (_, at) => [`PUB ${at % 9}`, String(80 + at % 20), "2017", String(at % 7)]), roles = { caseColumn: "NumberofLocations", activityColumn: "business_name" };
    expect(neverSaysWhenText(names, rows, roles, true)).toMatch(/^No column of this file has a date or a time/);
    expect(neverSaysWhenText(names, rows, roles, false)).toBeNull();
    expect(neverSaysWhenText(names, rows.slice(0, 10), roles, true)).toBeNull();
    // Steps and cases may stand in the order of the rows.
    expect(neverSaysWhenText(["Order number", ...names.slice(1)], rows, roles, true)).toBeNull();
    expect(neverSaysWhenText(["Activity", ...names.slice(1)], rows, roles, true)).toBeNull();
  });
});

describe("round LM-C312: object-centric logs as other programs write them", () => {
  const events = '"ocel:events":{"0":{"ocel:activity":"Place Order","ocel:timestamp":"2022-10-20T16:56:19","ocel:omap":["order1"],"ocel:vmap":{}}},"ocel:objects":{"order1":{"ocel:type":"order","ocel:ovmap":{}}}';
  it("gives ocpa's logs the defaults they leave out", async () => {
    const log = file(`\uFEFF \n{\n "ocel:global-log":{"ocel:version":"1.0"},${events}}`, "p2p.jsonocel");
    markObjectCentricFile(log);
    const read = (await repairedOcel(log))!;
    expect(JSON.parse(await read.text())).toMatchObject({ "ocel:global-event": { "ocel:activity": "__INVALID__" }, "ocel:global-object": { "ocel:type": "__INVALID__" }, "ocel:global-log": { "ocel:version": "1.0" }, "ocel:objects": { order1: { "ocel:type": "order" } } });
    expect(read.name).toBe("p2p.jsonocel");
    expect(isObjectCentricFile(read)).toBe(true);
    expect(await repairedOcel(file(`{"ocel:global-event":{},${events}}`))).toBeNull();
    expect(await repairedOcel(file('{"eventTypes":[],"events":[]}'))).toBeNull();
  });
  it("reads the objects of an event as the first draft of the standard names them", async () => {
    const xml = (inner: string) => `<?xml version='1.0'?>\n<log><object-types/><objects><object id="o1" type="order"><attributes/></object></objects><events><event id="e1" type="place" time="2023-04-03T12:08:18"><objects>${inner}</objects></event></events></log>`;
    expect(await (await repairedOcel(file(xml('<object object-id="o1" qualifier="order"/>'), "ocel2.xml")))!.text()).toBe(xml('<relationship object-id="o1" qualifier="order"/>'));
    expect(await (await repairedOcel(file(xml('<object object-id="o1"></object>'))))!.text()).toBe(xml('<relationship object-id="o1"></relationship>'));
    expect(await repairedOcel(file(xml('<relationship object-id="o1"/>')))).toBeNull();
    expect(await repairedOcel(file("<html><object object-id='1'/></html>"))).toBeNull();
  });
  it("looks at a file again only where it could not be read, and says what was wrong at first", async () => {
    const good = file(`{"ocel:global-event":{},${events}}`), ocpa = file(`{${events}}`), signal = new AbortController().signal;
    const strict = async (log: File) => { if (!(await log.text()).includes("ocel:global-event")) throw new Error("KeyError: 'ocel:global-event'"); return "read"; };
    expect(await askedOfOcel(good, strict, signal)).toEqual({ log: good, answer: "read" });
    const { log, answer } = await askedOfOcel(ocpa, strict, signal);
    expect(answer).toBe("read"); expect(log).not.toBe(ocpa);
    let asked = 0;
    await expect(askedOfOcel(ocpa, async () => { throw new Error(`failure ${++asked}`); }, signal)).rejects.toThrow("failure 1");
    expect(asked).toBe(2);
    const stopped = new AbortController(); stopped.abort(); asked = 0;
    await expect(askedOfOcel(ocpa, async () => { throw new Error(`failure ${++asked}`); }, stopped.signal)).rejects.toThrow("failure 1");
    expect(asked).toBe(1);
  });
});
