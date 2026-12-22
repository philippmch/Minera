import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { gatheredLines, holdsLines } from "../src/case-lines";
import { amountColumns } from "../src/csv-amounts";
import { guessCsvRoles } from "../src/csv-column-guess";
import { dateStepColumns, milestonePlan, milestoneText, withMilestoneSteps, milestoneColumns } from "../src/csv-milestones";
import { fileWithStepsTogether, keepEveryEvent, keepsEveryEvent, startsAndEnds } from "../src/csv-step-marks";
import { lookupInfo, lookupNoticeText, planLookups } from "../src/lookup-join";

const table = (text: string) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, ","));
const file = (rows: string[][]) => new File([rows.map((row) => row.join(",")).join("\n") + "\n"], "log.csv", { type: "text/csv" });

describe("round LM-C91: rows of several dates", () => {
  const names = ["Call Number", "Incident", "Call Date", "Watch Date", "Received DtTm", "Dispatch DtTm", "On Scene DtTm", "Available DtTm", "Closed"];
  const rows = Array.from({ length: 30 }, (_, at) => {
    const day = `2025-03-${String(1 + at % 28).padStart(2, "0")}`;
    return [`C${100 + at}`, `I${100 + at}`, day, day, `${day} 10:00:00`, `${day} 10:04:00`, `${day} 10:12:00`, `${day} 11:00:00`, day];
  });

  it("keeps the day of the first timed step as a column", () => {
    const columns = milestoneColumns(names, rows) ?? dateStepColumns(names, rows)!;
    const ofDate = (name: string) => columns.dates.find((date) => date.name === name)!;
    expect(ofDate("Call Date")).toMatchObject({ step: false, why: "day", as: "Received DtTm" });
    expect(ofDate("Watch Date").step).toBe(false);
    expect(ofDate("Dispatch DtTm").step).toBe(true);
  });

  it("puts a day beside the timed steps of that day, not at midnight", () => {
    const columns = { caseColumn: "Id", dates: ["Ordered", "Packed", "Sent"].map((name) => ({ name, filled: 2, step: true, ...(name === "Packed" ? {} : { days: true }) })), dayFirst: false };
    const plan = milestonePlan(["Id", "Ordered", "Packed", "Sent"], columns, ["Ordered", "Packed", "Sent"]);
    const out = table(withMilestoneSteps("Id,Ordered,Packed,Sent\n1,2025-03-04,2025-03-04 15:30,2025-03-04\n2,2025-03-04,2025-03-05 09:00,2025-03-06\n", ",", plan));
    const at = [out[0].indexOf(plan.stepName), out[0].indexOf(plan.timeName)];
    expect(out.slice(1).map((row) => [row[0], ...at.map((index) => row[index])])).toEqual([
      ["1", "Ordered", "2025-03-04 15:30"], ["1", "Packed", "2025-03-04 15:30"], ["1", "Sent", "2025-03-04 15:30"],
      ["2", "Ordered", "2025-03-04"], ["2", "Packed", "2025-03-05 09:00"], ["2", "Sent", "2025-03-06"],
    ]);
    expect(milestoneText(columns, ["Ordered", "Packed", "Sent"])).toContain("“Ordered”, “Sent” hold days without a time");
  });
});

describe("round LM-C91: tables with several rows a case", () => {
  const items = { name: "olist_order_items_dataset.csv", names: ["order_id", "order_item_id", "product_id", "price"], rows: [["o1", "1", "chair", "10.5"], ["o1", "2", "lamp", "4.25"], ["o2", "1", "chair", "10.5"]] };

  it("adds amounts up, lists the rest and counts the lines", () => {
    expect(holdsLines(items)).toBe(true);
    expect(gatheredLines(items, 0)).toMatchObject({
      names: ["order_id", "product_id", "price (total)", "olist order items (count)"],
      rows: [["o1", "chair, lamp", "14.75", "2"], ["o2", "chair", "10.5", "1"]], lines: 3,
    });
  });

  it("does not add up the price of one piece beside a quantity", () => {
    const lines = gatheredLines({ name: "lines.csv", names: ["order", "qty", "price", "line total"], rows: [["o1", "2", "5", "10"], ["o1", "4", "3", "12"]] }, 0);
    expect(lines.names).toEqual(["order", "qty (total)", "price", "line total (total)", "lines (count)"]);
    expect(lines.rows).toEqual([["o1", "6", "5, 3", "22", "2"]]);
  });

  it("joins them to an event log by its case, and says so", () => {
    const names = ["order_id", "activity", "timestamp"], rows = ["o1", "o1", "o2", "o2"].map((id, at) => [id, at % 2 ? "Ship" : "Order", `2025-03-0${at + 1}`]);
    const plan = planLookups(names, rows, [items], "events.csv");
    expect(plan.skipped).toEqual([]);
    expect(plan.steps[0].added.map((column) => column.name)).toEqual(["product_id", "price (total)", "olist order items (count)"]);
    expect(lookupNoticeText(lookupInfo(plan, "events.csv", 4, [4]))).toContain("(3) are put together for each “order_id”: amounts are added up, other values listed.");
  });
});

describe("round LM-C91: logs of starts and ends", () => {
  const header = ["patient", "handling", "registration_type", "time"];
  const rows = Array.from({ length: 40 }, (_, at) => [`p${at >> 2}`, at & 2 ? "X-Ray" : "Triage", at & 1 ? "complete" : "start", `2025-03-04 ${String(8 + (at & 3)).padStart(2, "0")}:00:00`]);
  const columns = { id: "patient", step: "handling", lifecycle: "registration_type" };

  it("tells starts with their ends from other lifecycles", () => {
    expect(startsAndEnds(header, rows, columns)).toBe(true);
    expect(startsAndEnds(header, rows.map((row, at) => at === 5 ? [row[0], row[1], "suspend", row[3]] : row), columns)).toBe(false);
    expect(startsAndEnds(header, rows.filter((row) => row[2] === "complete"), columns)).toBe(false);
  });

  it("leaves a log with a suspend further down as it is", async () => {
    const picked = file([header, ...rows]), late = file([header, ...rows, ["p1", "Triage", "suspend", "2025-03-05 08:00:00"]]);
    const together = { case: "patient", activity: "handling", lifecycle: "registration_type", time: "time" } as unknown as Parameters<typeof fileWithStepsTogether>[2];
    expect(table(await (await fileWithStepsTogether(picked, ",", together, picked, true))!.text())).toHaveLength(21);
    expect(await fileWithStepsTogether(late, ",", together, late, true)).toBeNull();
    expect(keepsEveryEvent(picked)).toBe(false);
    expect(keepsEveryEvent(keepEveryEvent(picked))).toBe(true);
  });
});

describe("round LM-C91: smaller readings", () => {
  it("takes a shop visitor's session as the case, not the product", () => {
    const names = ["event_time", "event_type", "product_id", "category_id", "price", "user_id", "user_session"];
    const rows = Array.from({ length: 120 }, (_, at) => [`2019-10-01 00:${String(at >> 1).padStart(2, "0")}:00 UTC`, ["view", "cart", "purchase"][at % 3], String(1000 + at % 25), String(20 + at % 4), "9.99", String(500 + Math.floor(at / 6)), `s-${Math.floor(at / 3)}`]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "user_session", activityColumn: "event_type", timestampColumn: "event_time" });
  });

  it("reads no thousands into a latitude", () => {
    expect(amountColumns(["Latitude", "Total"], [["40.857", "1,234"], ["40.8571", "999"]], ",").map((column) => column.name)).toEqual(["Total"]);
  });

  it("puts a column of one value for every case after those that tell cases apart", () => {
    const traces = Array.from({ length: 20 }, (_, at) => ({ caseId: `c${at}`, attributes: { sequential: "one", region: at % 2 ? "North" : "South" }, events: [{ activity: "A", timestamp: "2025-03-04T08:00:00Z" }] }));
    expect(attributeBreakdowns(traces as never).map((entry) => entry.key)).toEqual(["region", "sequential"]);
  });
});
