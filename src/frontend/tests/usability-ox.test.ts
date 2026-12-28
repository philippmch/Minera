// Round OX: more public datasets as they are published: housing violations, a hospital's orders, a wiki's page history; and columns that only count how far a case has got.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { countsOn } from "../src/counts-on";
import { guessCsvRoles, personNamed } from "../src/csv-column-guess";
import { milestoneColumns, milestonePlan, milestoneText, stepNames, withMilestoneSteps } from "../src/csv-milestones";
import { stepBeside } from "../src/csv-step-beside";
import type { Trace } from "../src/types";

const two = (value: number) => String(value).padStart(2, "0");
const day = (count: number) => new Date(Date.UTC(2025, 0, 1 + count)).toISOString().slice(0, 10);

describe("the day of a row's status (round OX)", () => {
  const names = ["ViolationID", "Borough", "InspectionDate", "NOVIssuedDate", "CurrentStatus", "CurrentStatusDate"];
  const rows = Array.from({ length: 60 }, (_, at) => {
    const closed = at % 3 > 0, sent = at + 2;
    return [String(10_000_000 + at * 3), at % 2 ? "BRONX" : "QUEENS", day(at), day(sent), closed ? "VIOLATION CLOSED" : "NOV SENT OUT", day(closed ? sent + 20 + at % 9 : sent)];
  });
  const columns = milestoneColumns(names, rows)!, steps = columns.dates.filter((date) => date.step).map((date) => date.name);
  it("is a step named by the status, unless another date says the same", () => {
    expect(columns.caseColumn).toBe("ViolationID");
    expect(steps).toEqual(["InspectionDate", "NOVIssuedDate", "CurrentStatusDate"]);
    expect(columns.dates.find((date) => date.name === "CurrentStatusDate")).toMatchObject({ status: "CurrentStatus", told: ["NOV SENT OUT"] });
    expect(milestoneText(columns, steps)).toContain("each “CurrentStatus” from “CurrentStatusDate”");
    const plan = milestonePlan(names, columns, steps), text = (quoted: boolean) => [names, ...rows.slice(0, 2)].map((row, at) => row.map((value, place) => quoted && at && place === 1 ? `"${value}"` : value).join(",")).join("\n");
    const lines = withMilestoneSteps(text(false), ",", plan).trim().split("\n");
    expect(lines[0]).toBe("ViolationID,Borough,CurrentStatus,Activity,Timestamp");
    expect(lines.slice(1).map((line) => line.split(",").slice(3).join(" "))).toEqual([`Inspection ${day(0)}`, `NOV issued ${day(2)}`, `Inspection ${day(1)}`, `NOV issued ${day(3)}`, `VIOLATION CLOSED ${day(24)}`]);
    // A row with quotes is written by the other way through, alike.
    expect(withMilestoneSteps(text(true), ",", plan).trim().split("\n")).toEqual(lines);
  });
  it("stays what it was where the status says nothing new", () => {
    const same = rows.map((row) => [...row.slice(0, 4), row[4] === "NOV SENT OUT" ? row[4] : "ISSUED", row[3]]);
    expect(milestoneColumns(names, same)!.dates.find((date) => date.name === "CurrentStatusDate")).toMatchObject({ step: false, why: "last" });
    const other = names.map((name) => name === "CurrentStatusDate" ? "Last Updated" : name);
    expect(milestoneColumns(other, rows)!.dates.find((date) => date.name === "Last Updated")).toMatchObject({ step: false, why: "last" });
  });
  it("keeps the short words of a column's name", () => {
    expect(stepNames(["NOVIssuedDate", "InspectionDate"])).toEqual(["NOV issued", "Inspection"]);
  });
});

describe("a hospital's orders and a wiki's pages (round OX)", () => {
  const names = ["poe_id", "poe_seq", "subject_id", "hadm_id", "ordertime", "order_type", "transaction_type", "order_provider_id", "order_status"], kinds = ["Medications", "Lab", "General Care", "Radiology", "Nutrition"];
  const rows = Array.from({ length: 200 }, (_, at) => {
    const stay = Math.floor(at / 20), place = at % 20;
    return [`${10_000_000 + stay}-${place + 1}`, String(place + 1), String(10_000_000 + stay), String(20_000_000 + stay * 7), `2150-03-${two(1 + stay)} ${two(place)}:15:00`, kinds[(at * 7 + stay) % 5], at % 11 === 5 ? "D/C" : "New", `P${two(at % 37)}ABC`, "Inactive"];
  });
  it("go by what was ordered, not by that it was", () => {
    const guess = guessCsvRoles(names, rows);
    expect(guess.caseColumn).toBe("hadm_id");
    expect(stepBeside(names, rows, "transaction_type", "hadm_id")).toBe("order_type");
    // What else is done to an order than to enter it and take it back is a step of its own.
    expect(stepBeside(names, rows.map((row, at) => row.map((value, place) => place === 6 && at % 3 === 0 ? "Verified by pharmacy" : value)), "transaction_type", "hadm_id")).toBeUndefined();
  });
  it("know who gave the orders", () => {
    expect(personNamed("order_provider_id")).toBe(true);
    expect(personNamed("cloud_provider")).toBe(false);
  });
  it("have the page for the case, not the edit before", () => {
    const wiki = ["rev_id", "parent_id", "page_id", "rev_timestamp", "rev_user_text", "rev_comment"];
    const edits = Array.from({ length: 240 }, (_, at) => [String(1_100_000 + at), at < 40 ? "0" : String(1_100_000 + at - 40), String(5000 + at % 40 * 7), `2024-03-${two(1 + Math.floor(at / 24))}T${two(at % 24)}:00:00Z`, `Editor${at % 23}`, ["copyedit", "fixed typo", "added citation"][at % 3]]);
    expect(guessCsvRoles(wiki, edits)).toMatchObject({ caseColumn: "page_id" });
  });
});

describe("columns that count how far a case has got (round OX)", () => {
  const codesOf = (cases: readonly (readonly string[])[]) => {
    const texts: string[] = [], starts = [0], codes = cases.flatMap((values) => { starts.push(starts[starts.length - 1] + values.length); return values.map((value) => { if (!texts.includes(value)) texts.push(value); return texts.indexOf(value) + 1; }); });
    return [codes, starts, texts] as const;
  };
  const upTo = (values: readonly string[], far: (at: number) => number) => Array.from({ length: 60 }, (_, at) => values.slice(0, far(at)).flatMap((value) => [value, value]));
  it("are known by their values", () => {
    expect(countsOn(...codesOf(upTo(["0", "1", "2", "3", "4", "5"], (at) => 1 + at % 6)))).toBe(true);
    expect(countsOn(...codesOf(upTo(["0", "P00001", "P00002", "P00003"], (at) => 1 + at % 4)))).toBe(true);
    expect(countsOn(...codesOf(upTo(["Screening", "Baseline", "Week 4", "Week 8", "Week 12"], (at) => at % 6 ? 5 : 1)))).toBe(true);
  });
  it("are no levels few cases come to, no handovers and no values in any order", () => {
    expect(countsOn(...codesOf(upTo(["0", "1", "2"], (at) => at % 5 ? 1 : 3)))).toBe(false);
    expect(countsOn(...codesOf(upTo(["First level", "Second level", "Vendor"], () => 3)))).toBe(false);
    expect(countsOn(...codesOf(Array.from({ length: 60 }, (_, at) => [String(at % 4), String((at + 1) % 4), String((at * 3 + 2) % 4)])))).toBe(false);
  });
  it("are no reason why a case takes long", () => {
    const traces: Trace[] = Array.from({ length: 80 }, (_, at) => ({ case_id: `R${at}`, events: Array.from({ length: 2 + 2 * (at % 5) }, (_, place) => ({
      activity: place % 2, timestamp: new Date(Date.UTC(2025, 0, 1 + at % 20 + place * 15)).toISOString(), attributes: { "FILL NUMBER": String(place >> 1), Plan: ["Gold", "Silver", "Bronze"][(at + place) % 3] },
    })) } as unknown as Trace));
    const found = attributeBreakdowns(traces);
    expect(found.find(({ key }) => key === "FILL NUMBER")!.restates).toBe("step");
    expect(found.find(({ key }) => key === "Plan")!.restates).toBeUndefined();
  });
});
