// Round OY: more public and usual exports: a country's flights, a fire service's calls, a chip plant's lots, a restaurant chain's kitchen tickets, a refinery's alarms.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, waitStandOuts } from "../src/attribute-breakdown";
import { saysDelay, saysOpinion, saysOutcome } from "../src/case-columns";
import { guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns, milestonePlan, milestoneText, withMilestoneSteps } from "../src/csv-milestones";
import { roundsOfRuns } from "../src/log-rounds";
import { numbersOfThings, writtenAsCodes } from "../src/measures";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const two = (value: number) => String(value).padStart(2, "0");
const day = (count: number) => new Date(Date.UTC(2025, 0, 1 + count)).toISOString().slice(0, 10);
const moment = (at: number) => new Date(Date.UTC(2025, 0, 1) + at * 60_000).toISOString();

describe("rows of what was called off (round OY)", () => {
  const names = ["FL_DATE", "CARRIER", "FL_NUM", "CRS_DEP_TIME", "DEP_TIME", "WHEELS_OFF", "WHEELS_ON", "ARR_TIME", "CANCELLED", "DISTANCE"];
  const rows = Array.from({ length: 60 }, (_, at) => {
    const off = at % 10 === 3, hour = 6 + at % 12, minute = at * 7 % 50;
    return [day(at % 20), at % 2 ? "AA" : "NK", String(1000 + at * 13), `${two(hour)}:${two(minute)}`, ...(off ? ["", "", "", ""] : [`${two(hour)}:${two(minute + 4)}`, `${two(hour)}:59`, `${two(hour + 2)}:10`, `${two(hour + 2)}:17`]), off ? "1.00" : "0.00", String(300 + at)];
  });
  const text = [names, ...rows].map((row) => row.join(",")).join("\n"), columns = milestoneColumns(names, rows)!, steps = columns.dates.filter((date) => date.step).map((date) => date.name);
  it("are cases of one step at the time that was planned", () => {
    expect(columns.calledOff).toEqual({ flag: "CANCELLED", at: "CRS_DEP_TIME", day: "FL_DATE" });
    expect(milestoneText(columns, steps)).toContain("A row with none of them whose “CANCELLED” says so is the step “Cancelled”, at “CRS_DEP_TIME”.");
    const counted = { again: 0 }, lines = withMilestoneSteps(text, ",", milestonePlan(names, columns, steps), undefined, counted).trim().split("\n"), off = lines.filter((line) => line.includes(",Cancelled,"));
    expect(off).toHaveLength(6);
    expect(off[0].split(",").slice(-2)).toEqual(["Cancelled", `${day(3)} 09:21`]);
    expect(lines).toHaveLength(1 + 54 * 4 + 6);
    expect(counted).toEqual({ again: 0 });
  });
  it("are left out and counted as before where nothing says they were", () => {
    const at = names.indexOf("CANCELLED"), other = names.map((name, place) => place === at ? "DIVERTED" : name), plain = milestoneColumns(other, rows)!, counted: { again: number; undated?: number } = { again: 0 };
    expect(plain.calledOff).toBeUndefined();
    withMilestoneSteps([other.join(","), ...text.split("\n").slice(1)].join("\n"), ",", milestonePlan(other, plain, steps), undefined, counted);
    expect(counted.undated).toBe(6);
  });
  it("need no such step where the table has a date of it", () => {
    const orders = ["Order ID", "Planned date", "Ordered at", "Shipped at", "Cancelled at", "Cancelled"];
    const table = Array.from({ length: 40 }, (_, at) => { const off = at % 4 === 1; return [`O-${1000 + at}`, day(at + 9), day(at), off ? "" : day(at + 3), off ? day(at + 1) : "", off ? "yes" : "no"]; });
    const found = milestoneColumns(orders, table)!;
    expect(milestonePlan(orders, found, ["Ordered at", "Shipped at", "Cancelled at"]).calledOff).toBeUndefined();
  });
});

describe("a kitchen's tickets and a fire service's calls (round OY)", () => {
  it("has each dish for a case, not the dish of a day", () => {
    const dishes = ["Burger", "Fries", "Soup", "Salad", "Brownie", "Pasta", "Steak", "Pizza"], names = ["Store", "Business Date", "Check #", "Item", "Station", "Sent Time", "Started Time", "Bumped Time", "Served Time", "Server"];
    const rows = Array.from({ length: 200 }, (_, at) => {
      const check = Math.floor(at / 2), start = 11 * 60 + check * 37 % 500 + at % 2, clock = (plus: number) => `${two(Math.floor((start + plus) / 60))}:${two((start + plus) % 60)}:0${at % 7}`;
      return [`Store ${check % 30}`, day(check * 53 % 150), String(1000 + check), dishes[(at * 5 + check) % 8], at % 3 ? "Hot" : "Cold", clock(0), clock(1), clock(7), clock(9), `P${check % 9}.`];
    });
    expect(milestoneColumns(names, rows)).toMatchObject({ caseColumn: null, eachRow: true });
  });
  it("keeps a member of staff's day", () => {
    const people = ["Ann", "Ben", "Cleo", "Dan"], names = ["Date", "Name", "In", "Lunch start", "Lunch end", "Out"];
    const rows = Array.from({ length: 80 }, (_, at) => [day(Math.floor(at / 4)), people[at % 4], `08:${two(at % 60)}`, "12:00", "12:30", `17:${two(at % 50)}`]);
    expect(milestoneColumns(names, rows)).toMatchObject({ caseColumn: "Name", caseDay: "Date" });
  });
  it("does not take the sort of a call for who came", () => {
    const names = ["Call Number", "Unit ID", "Incident Number", "Received DtTm", "Dispatch DtTm", "On Scene DtTm", "Available DtTm", "Call Type Group", "Unit Type"], kinds = ["Potentially Life-Threatening", "Non Life-threatening", ""];
    const rows = Array.from({ length: 150 }, (_, at) => { const call = Math.floor(at / 3); return [String(240000 + call), `${"MET"[at % 3]}${two(1 + call * 7 % 12)}`, String(40000 + call), ...[0, 2 + at % 3, 8 + at % 5, 40 + at % 9].map((plus) => moment(call * 90 + plus)), kinds[at * 5 % 7 % 3], ["MEDIC", "ENGINE", "TRUCK"][at % 3]]; });
    expect(guessCsvRoles(names, rows).resourceColumn).not.toBe("Call Type Group");
  });
});

describe("what a column is (round OY)", () => {
  it("tells how late something was from why it was", () => {
    for (const name of ["ARR_DELAY", "NAS_DELAY", "Delay (min)", "delay_minutes", "Days overdue", "Verspätung in Minuten", "case:ArrivalDelay"]) expect(saysDelay(name)).toBe(true);
    for (const name of ["Delay reason", "Delay code", "Delayed by", "Days open", "Relay"]) expect(saysDelay(name)).toBe(false);
    expect(saysOutcome("CARRIER_DELAY")).toBe(true);
  });
  it("takes a shop's review score for what the customer thought, and no other score", () => {
    expect(saysOpinion("review_score")).toBe(true);
    expect(saysOpinion("credit_score")).toBe(false);
  });
  it("knows codes by their zeros and places by their names", () => {
    expect(writtenAsCodes("Station Area", ["01", "36", "44"])).toBe(true);
    expect(writtenAsCodes("Station Area", ["1", "36", "44"])).toBe(false);
    expect(writtenAsCodes("Hour", ["08", "09", "17"])).toBe(false);
    expect(writtenAsCodes("Pieces", ["10", "36", "44"])).toBe(false);
    for (const name of ["Station Area", "Police district", "beat", "Room no", "Community Area"]) expect(numbersOfThings(name, [1, 2, 3, 12])).toBe(true);
    for (const name of ["Floor area", "Area", "Rooms", "Distance"]) expect(numbersOfThings(name, [1, 2, 3, 12])).toBe(false);
  });
});

describe("where cases wait (round OY)", () => {
  const steps = ["Dep", "Wheels off", "Arr"], airports = ["ATL", "ORD", "DFW", "DEN", "LAX"];
  const flight = (at: number, out: number, attributes: Record<string, string>): Trace => ({ case_id: `f${at}`, attributes: {}, events: [0, out, out + 90].map((minutes, activity) => ({ activity, timestamp: moment(at * 11 + minutes), resource: null, attributes })) }) as unknown as Trace;
  it("names the airport, not the minutes that are the wait", () => {
    const traces = Array.from({ length: 1500 }, (_, at) => {
      const from = airports[at * 7 % 5], out = Math.round((14 + at * 31 % 13) * (from === "ORD" ? 2 : 1)), late = Math.max(0, out - 20);
      return flight(at, out, { ORIGIN: from, TAXI_OUT: `${out}.00`, ARR_DELAY: `${late}.00` });
    });
    const found = waitStandOuts(traces, attributeBreakdowns(traces), steps);
    expect(found[0]).toMatchObject({ key: "ORIGIN", value: "ORD", step: 1, neighbour: 0 });
    expect(found.some(({ key }) => key === "TAXI_OUT" || key === "ARR_DELAY")).toBe(false);
  });
  it("names one place of many, however few its cases are among them", () => {
    const traces = Array.from({ length: 6000 }, (_, at) => {
      // Station 44 has fewer calls than the 25 with the most.
      const station = at % 60 === 0 ? 44 : 1 + at * 13 % 43;
      return flight(at, (5 + at * 31 % 9) * (station === 44 ? 3 : 1), { "Station Area": two(station) });
    });
    expect(waitStandOuts(traces, attributeBreakdowns(traces), steps)[0]).toMatchObject({ key: "Station Area", value: "44", step: 1 });
  });
});

describe("one of many places in the first lines (round OY)", () => {
  const steps = ["Received", "Response", "On Scene", "Available"];
  const summary = (slow: number) => {
    const traces = Array.from({ length: 24_000 }, (_, at) => {
      const station = 1 + at * 13 % 44, way = (100 + at * 31 % 160) * (station === 36 ? slow : 1), moments = [0, 120, 120 + way, 3000 + way + at * 17 % 5000];
      return { case_id: `c${at}`, attributes: { "Station Area": two(station) }, events: moments.map((seconds, activity) => ({ activity, timestamp: moment(at * 7 + seconds / 60), resource: null, attributes: {} })) } as unknown as Trace;
    });
    const data = { dataset: "calls.csv", trace_count: traces.length, event_count: 4 * traces.length, edges: [], traces, resources: { resources: [] }, variants: [{ activities: [0, 1, 2, 3], count: traces.length }],
      activities: steps.map((name, step) => ({ name, count: traces.length, start_count: step ? 0 : traces.length, end_count: step === 3 ? traces.length : 0, rework_cases: 0 })) };
    return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text));
  };
  it("says which station is slow, though its calls are few and their time little", () => {
    expect(summary(3).some((line) => /^Cases with Station Area “36” typically wait \S+ minutes from “Response” to “On Scene”, the others \S+ minutes\.$/u.test(line))).toBe(true);
    expect(summary(1).some((line) => line.includes("Station"))).toBe(false);
  });
});

describe("a plant's alarms (round OY)", () => {
  it("are rounds of alarm, acknowledgement and return, though some are never acknowledged", () => {
    const runs = Array.from({ length: 12 }, (_, tag) => {
      const own: number[] = [], at: number[] = [];
      for (let round = 0; round < 60; round++) for (const [step, plus] of [[0, 0], [1, 3], [2, 9]]) if (step !== 1 || (round * 7 + tag) % 10) { own.push(step); at.push((round * 600 + plus) * 60_000); }
      return { steps: own, at };
    });
    expect(wholly(roundsOfRuns(runs, ["ALM", "ACK", "RTN"]))?.starts[0]).toEqual({ step: 0, cases: 720 });
  });
});
