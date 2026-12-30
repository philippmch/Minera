// Round LM-C321: an airport's turnarounds, codes that belong together by how they begin, and a status that only says which cases are over.
import { describe, expect, it } from "vitest";
import { airportNames } from "../src/airport-times";
import { codeGroup, codeGroups, codeGroupsText, fileWithCodeGroups, groupColumn, keepCodeGroups } from "../src/code-groups";
import { guessCsvRoles } from "../src/csv-column-guess";
import { fileWithPlainNames } from "../src/csv-headerless";
import { rowsWithDates } from "../src/csv-each-row";
import { dateStepColumns, milestoneColumns, namesOwnRows } from "../src/csv-milestones";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { dayDuration, dayStepDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

/** Numbers without an order, the same each time. */
const noise = (id: number, salt = 1) => ((id * 7919 + salt * 104_729) % 1009) / 1009;
const csv = (names: readonly string[], rows: readonly (readonly (string | number)[])[]) => [names, ...rows].map((row) => row.join(",")).join("\n");

describe("round LM-C321: an airport's times", () => {
  const CODES = ["ARCID", "HANDLER", "SIBT", "ALDT", "AIBT", "ACGT", "SOBT", "TOBT", "TSAT", "ARDT", "AOBT", "ATOT", "CTOT", "PAX"];
  it("are read in words", () => {
    expect(airportNames(CODES)).toEqual(["ARCID", "HANDLER", "Scheduled in-block", "Landing", "In-block", "Ground handling start", "Scheduled off-block", "Target off-block", "Target start-up approval", "Ready", "Off-block", "Take-off", "Calculated target take-off", "PAX"]);
  });
  it("are other columns' names where few or none of them is one of an aircraft", () => {
    for (const names of [["ID", "TOTAL", "ARDT", "ASAT"], ["AOBT", "SOBT", "Name"], ["SLDT", "ELDT", "TLDT", "STOT", "TTOT"]]) expect(airportNames(names)).toBe(names);
    expect(airportNames([...CODES, "Landing"])).toContain("ALDT");
  });
  const minutes = (total: number) => `0${1 + Math.floor(total / 1440)}/03/2026 ${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(Math.floor(total) % 60).padStart(2, "0")}`;
  /** Turnarounds of flights that come back on other days. */
  const rows = Array.from({ length: 60 }, (_, id) => { const start = 300 + id * 60, plan = (after: number) => minutes(start + after), real = (after: number, salt: number) => minutes(start + after + 5 * noise(id, salt)); return [`KLM${100 + id % 24}`, id % 2 ? "Swift" : "Aero", plan(0), real(1, 1), real(8, 2), real(14, 3), plan(60), plan(62), plan(63), real(55, 4), real(66, 5), real(80, 6), plan(75), 120]; });
  it("are the steps of each row, and the planned ones what they are held to", async () => {
    const file = new File([csv(CODES, rows)], "turnarounds.csv"), named = (await fileWithPlainNames(file, csv(CODES, rows)))!, names = (await named.text()).split("\n")[0].split(",");
    expect(names).toEqual(airportNames(CODES));
    const found = dateStepColumns(names, rows.map((row) => row.map(String)))!;
    expect(found.eachRow).toBe(true);
    expect(found.dates.filter((date) => date.step).map((date) => date.name)).toEqual(["Landing", "In-block", "Ground handling start", "Ready", "Off-block", "Take-off"]);
    expect(found.dates.filter((date) => date.why === "plan")).toHaveLength(5);
  });
  it("are of another flight where its number comes again, though none of the first rows does", () => {
    const own = rows.map((row, id) => [`KLM${100 + id}`, ...row.slice(1).map(String)]), names = [...airportNames(CODES)], found = milestoneColumns(names, own)!;
    expect(found.caseColumn).toBe("ARCID");
    expect(namesOwnRows(names, own, "ARCID", found.dates, found.dayFirst)).toBe(true);
    // An order's number is its own: rows of one are its lines.
    for (const once of ["Order No", "Meldingnummer", "Vormerknr.", "Reservation"]) expect(namesOwnRows([once, ...names.slice(1)], own, once, found.dates, found.dayFirst)).toBe(false);
    for (const again of ["Flight No.", "Container", "Zug-Nr."]) expect(namesOwnRows([again, ...names.slice(1)], own, again, found.dates, found.dayFirst), again).toBe(true);
  });
});

describe("round LM-C321: a list whose dates stand in another order than they come", () => {
  const NAMES = ["Machine", "Approved", "Delivered", "Ordered", "Paid"];
  const rowsOf = (days: (id: number) => number[]) => Array.from({ length: 30 }, (_, id) => ["Lathe", ...days(id).map((day) => new Date(Date.UTC(2026, 0, 1 + id * 3 + day)).toISOString().slice(0, 10))]);
  it("has a case in each row where all rows go through them alike", () => {
    expect(rowsWithDates(NAMES, rowsOf((id) => [2, 9 + id % 4, 0, 30]), NAMES.slice(1), false)).toBe(true);
  });
  it("has none where they come in any order", () => {
    expect(rowsWithDates(NAMES, rowsOf((id) => [1, 2, 3, 4].map((salt) => Math.round(40 * noise(id, salt)))), NAMES.slice(1), false)).toBe(false);
  });
});

describe("round LM-C321: codes by how they begin", () => {
  const goods = Array.from({ length: 80 }, (_, id) => `${[85, 84, 39, 61][id % 4]}${String(100_000 + Math.floor(899_999 * noise(id)))}`);
  const groupsOf = (name: string, codes: readonly string[]) => codeGroups(["No", name], codes.map((code, id) => [String(id), code]));
  it("are the chapters of goods codes", () => {
    for (const name of ["Warennummer", "HS Code", "hs_code", "HSCode", "Commodity Code", "Tariff code"]) expect(groupsOf(name, goods), name).toEqual([{ at: 1, kind: "digits", first: 2, length: 8 }]);
    expect(groupsOf("HS Code", goods.map((code, id) => `${[85, 84][id % 2]}17${code.slice(4)}`))[0]?.first).toBe(2);
    expect(codeGroup("85171200", { kind: "digits", first: 2, length: 8 })).toBe("85…");
    // A spreadsheet took the zero of chapter 01, and wrote a number.
    expect(codeGroup("1012100", { kind: "digits", first: 2, length: 8 })).toBe("01…");
    expect(codeGroup("85171200.0", { kind: "digits", first: 2, length: 8 })).toBe("85…");
    expect(codeGroup("n/a", { kind: "digits", first: 2, length: 8 })).toBe("");
  });
  it("are as many digits of a postal code or an account as bring them together", () => {
    const zips = Array.from({ length: 90 }, (_, id) => String([10400, 11200, 11300][id % 3] + Math.floor(99 * noise(id))));
    expect(groupsOf("Incident Zip", zips)).toEqual([{ at: 1, kind: "digits", first: 3, length: 5 }]);
    expect(groupsOf("PLZ", zips)).toHaveLength(1);
    expect(groupsOf("Kostenstelle", zips)).toHaveLength(1);
  });
  it("are the letters of a British postcode and the first signs of a diagnosis", () => {
    const post = Array.from({ length: 60 }, (_, id) => `${["LS", "M", "SW"][id % 3]}${1 + id % 9} ${id % 10}${"ABDEFGHJLN"[Math.floor(10 * noise(id))]}${"ABDEFGHJLN"[id % 7]}`);
    expect(groupsOf("Postcode", post)).toEqual([{ at: 1, kind: "letters", first: 2 }]);
    expect(["M1 4AB", "SW1A 1AA", "Leeds"].map((text) => codeGroup(text, { kind: "letters", first: 2 }))).toEqual(["M…", "SW…", ""]);
    const ill = Array.from({ length: 90 }, (_, id) => `${["J18", "I21", "E11"][id % 3]}.${id % 10}`);
    expect(groupsOf("Primary Diagnosis", ill)).toEqual([{ at: 1, kind: "signs", first: 3 }]);
    // Too many of three signs: the letter is the chapter.
    expect(groupsOf("ICD-10", Array.from({ length: 200 }, (_, id) => `${"ABCDE"[id % 5]}${10 + Math.floor(id / 5) % 8}.${Math.floor(id / 40)}`))[0]?.first).toBe(1);
  });
  it("are left alone under other names, with other values, and where a few say all", () => {
    for (const name of ["Customer No", "Order Number", "Phone", "Account Number", "Diagnosis"]) expect(groupsOf(name, goods), name).toEqual([]);
    expect(groupsOf("HS Code", goods.slice(0, 40).map((code, id) => id % 3 ? code : `${code} pumps`))).toEqual([]);
    expect(groupsOf("HS Code", goods.map((code, id) => id % 2 ? code.slice(0, 4) : code))).toEqual([]);
    expect(groupsOf("HS Code", goods.map((_, id) => `${10 + (id % 20) % 12}0000${10 + id % 20}`))).toEqual([]);
    expect(groupsOf("HS Code", goods.map((_, id) => `${[85, 84][id % 2]}1000${10 + id % 10}`))).toEqual([]);
    expect(groupsOf("HS Code", goods.filter((code) => code.startsWith("85")).concat(goods.filter((code) => code.startsWith("85")).map((code) => code.replace(/^../, "85"))))).toEqual([]);
  });
  it("stand in a column behind the others, which is no step and no case, and is not made twice", async () => {
    const names = ["MRN", "Status", "Warennummer"], text = csv(names, goods.flatMap((code, id) => [[`M${id}`, "Sent", code], [`M${id}`, "Released", code]])) + "\nEnd of the list", file = new File([text], "declarations.csv");
    const written = (await fileWithCodeGroups(file, text, false))!, lines = (await written.text()).trimEnd().split("\n");
    expect(lines[0]).toBe("MRN,Status,Warennummer,Warennummer group");
    expect(lines[1]).toBe(`M0,Sent,${goods[0]},85…`);
    expect(lines.at(-1)).toBe("End of the list");
    expect(codeGroupsText(written)).toContain("“Warennummer group” is added");
    const later = new File([], "later.csv");
    keepCodeGroups(written, later);
    expect(codeGroupsText(later)).toBe(codeGroupsText(written));
    expect(await fileWithCodeGroups(written, lines.join("\n"), false)).toBeNull();
    const roles = guessCsvRoles(lines[0].split(","), lines.slice(1).map((line) => line.split(",")));
    expect(Object.values(roles)).not.toContain(groupColumn("Warennummer"));
    const bare = lines.slice(1, -1).map((line, id) => { const [mrn, , code, group] = line.split(","); return [mrn, code, `2026-02-${10 + id % 9} 08:00`, group]; });
    expect(Object.values(guessCsvRoles(["MRN", "Warennummer", "When", "Warennummer group"], bare))).not.toContain(groupColumn("Warennummer"));
  });
});

describe("round LM-C321: a status that says which cases are over", () => {
  const BEGIN = Date.parse("2026-01-05T08:00:00Z"), HOUR = 3_600_000;
  /** Requests: the police are quick, the health office takes ten days, so that of its latest many are open. */
  const requests = (states: (open: boolean, id: number) => string) => Array.from({ length: 400 }, (_, id) => {
    const police = id % 2 === 0, begun = BEGIN + id * 2 * HOUR, over = begun + (police ? 2 : 240) * HOUR * (0.7 + 0.6 * noise(id)), open = over > BEGIN + 800 * HOUR;
    return { case_id: `r${id}`, attributes: { Status: states(open, id), Agency: police ? "NYPD" : "DOHMH" }, events: [{ activity: 0, timestamp: new Date(begun).toISOString(), attributes: {} }, ...(open ? [] : [{ activity: 1, timestamp: new Date(over).toISOString(), attributes: {} }])] } as unknown as Trace;
  });
  const oneWay = (traces: Trace[]) => {
    const count = traces.filter((trace) => trace.events.length === 2).length, data = { dataset: "requests.csv", activities: [{ name: "Created", count: 400, start_count: 400, end_count: 400 - count }, { name: "Closed", count, start_count: 0, end_count: count }], edges: [{ source: 0, target: 1, count }], trace_count: 400, event_count: 400 + count, variants: [{ count, activities: [0, 1] }, { count: 400 - count, activities: [0] }] } as unknown as MineraExport;
    return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never)).oneWay;
  };
  it("is no reason for whose they are", () => {
    const way = oneWay(requests((open) => open ? "Open" : "Closed"));
    expect(way?.goes?.label).toBe("Agency");
    expect(way?.with).toEqual([]);
  });
  it("is one where it says something else", () => {
    // "Referred" are the health office's, some of them over, some not.
    expect(oneWay(requests((open, id) => id % 2 && noise(id, 7) < 0.6 ? "Referred" : open ? "Open" : "Closed"))?.with.map(({ value }) => value)).toContain("Closed");
    expect(oneWay(requests((_, id) => id % 2 === 0 ? noise(id) < 0.8 ? "Fined" : "Warned" : noise(id) < 0.2 ? "Fined" : "Warned"))?.with.length).toBeGreaterThan(0);
  });
});

describe("round LM-C321: no time at all between two days", () => {
  it("reads right in a sentence", () => { expect([dayDuration(0), dayStepDuration(0)]).toEqual(["under a day", "under a day"]); });
});
