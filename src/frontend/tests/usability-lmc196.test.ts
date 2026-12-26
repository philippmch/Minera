// Round LM-C196: a table whose cases are long is read far enough to tell the case from the ward, a small log says the number its step
// depends on, numbers have their units beside them, amounts that are no money have no cents, and a "Warehouse task" is a case.
import { describe, expect, it } from "vitest";
import { amountTextOf } from "../src/case-amounts";
import { guessCsvRoles } from "../src/csv-column-guess";
import { rowsToGuessBy } from "../src/csv-guess-rows";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { partsFew } from "../src/step-limits";
import type { MineraExport, Trace } from "../src/types";
import { withUnits } from "../src/unit-words";

describe("round LM-C196: a table sorted by case whose cases are long", () => {
  const names = ["Patient", "Activity", "Time", "Nurse", "Ward", "Diagnosis", "Age"], steps = ["Admission", "Round", "Medication", "Blood test", "X-ray", "Physio", "Discharge"];
  const stamp = (at: number) => new Date(Date.UTC(2026, 0, 5) + at * 60_000).toISOString().slice(0, 16).replace("T", " ");
  /** 120 patients of about 46 steps each; the first 200 rows hold five of them, each on a ward and with a diagnosis of its own. */
  const rows = Array.from({ length: 120 }, (_, patient) => Array.from({ length: 40 + patient * 5 % 13 }, (_, at, last = 39 + patient * 5 % 13) =>
    [`P${1000 + patient}`, steps[at === 0 ? 0 : at === last ? 6 : 1 + (at * 7 + patient) % 5], stamp(patient * 300 + at * 95), `Nurse ${1 + (at * 3 + patient) % 9}`, `Ward ${1 + patient % 8}`, ["Asthma", "Fracture", "Sepsis", "Stroke", "Diabetes", "Migraine", "Pneumonia"][patient % 7], String(20 + patient * 17 % 60)])).flat();
  const file = (held: readonly (readonly string[])[]) => new File([[names, ...held].map((row) => row.join(",")).join("\n")], "ward.csv");
  it("opens by its patients, not by their ward or diagnosis", async () => {
    const looked = await rowsToGuessBy(file(rows), names, rows.slice(0, 200), ",");
    expect(looked.length).toBeGreaterThan(200);
    expect(looked.length).toBeLessThanOrEqual(1000);
    expect(new Set(looked.map(([patient]) => patient)).size).toBeGreaterThanOrEqual(20);
    expect(guessCsvRoles(names, looked)).toMatchObject({ caseColumn: "Patient", activityColumn: "Activity", timestampColumn: "Time", resourceColumn: "Nurse" });
  });
  it("is not read further where it is sorted by time or its first rows hold cases enough", async () => {
    const byTime = [...rows].sort((a, b) => a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0).map((row) => [row[0], row[1], row[2].replace(" ", "T"), ...row.slice(3)]), short = rows.filter((_, at) => at % 8 === 0);
    for (const held of [byTime, short]) expect(await rowsToGuessBy(file(held), names, held.slice(0, 200), ",")).toEqual(held.slice(0, 200));
  });
});

describe("round LM-C196: a task with a number", () => {
  it("is the case, not the terminal or the material", () => {
    const names = ["Warehouse task", "Event", "Timestamp", "User", "Storage area", "Terminal", "Material"], steps = ["Task created", "Picked up by worker", "Location scanned", "Goods picked", "Task confirmed"];
    const rows = Array.from({ length: 60 }, (_, task) => steps.map((step, at) => ({ time: Date.UTC(2026, 8, 1, 6) + task * 180_000 + at * 420_000, row: [`WT-${50_000 + task}`, step, at ? ["Ana", "Emil", "Chen", "Goran"][task % 4] : "SYSTEM", `Zone ${"ABC"[task % 3]}`, `T0${1 + task % 8}`, `M-${200 + task * 7 % 40}`] }))).flat()
      .sort((a, b) => a.time - b.time).map(({ time, row: [task, step, ...rest] }) => [task, step, new Date(time).toISOString().slice(0, 19).replace("T", " "), ...rest]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "Warehouse task", activityColumn: "Event", timestampColumn: "Timestamp", resourceColumn: "User" });
  });
});

describe("round LM-C196: a step that depends on a number in a small log", () => {
  it("is told of eight cases a side, where none of the others go through it and luck would not have it so", () => {
    expect(partsFew(25, 25, 0, 33)).toBe(true);
    expect(partsFew(22, 25, 0, 33)).toBe(true);
    // One of the others does, or too few cases tell.
    expect(partsFew(25, 25, 1, 33)).toBe(false);
    expect(partsFew(7, 7, 0, 60)).toBe(false);
    expect(partsFew(8, 8, 0, 8)).toBe(false);
    expect(partsFew(15, 25, 0, 33)).toBe(false);
  });
  it("is in \"In short\" where nothing else sets the cases apart", () => {
    const NAMES = ["Submitted", "Review", "Board vote", "Paid"], amounts = [5_000, 8_000, 12_500, 20_000, 50_000, 75_000, 120_000];
    const traces = Array.from({ length: 56 }, (_, index) => {
      const amount = amounts[index % 7], path = amount >= 50_000 ? [0, 1, 2, 3] : [0, 1, 3], start = Date.UTC(2026, 0, 5, 9) + index * 5 * 86_400_000;
      // The board votes on the day of the review, so that these cases take no longer.
      const days = [0, 4 + index * 3 % 5, 4 + index * 3 % 5, 12 + index * 5 % 11];
      return { case_id: `G${index}`, attributes: { Amount_usd: String(amount) }, events: path.map((activity) => ({ activity, resource: null, timestamp: new Date(start + days[activity] * 86_400_000).toISOString(), attributes: {} })) } as unknown as Trace;
    });
    const count = (step: number) => step === 2 ? 24 : 56, data = { dataset: "grants.csv", trace_count: 56, event_count: 56 * 3 + 24, edges: [], traces, activities: NAMES.map((name, step) => ({ name, count: count(step), start_count: step ? 0 : 56, end_count: step === 3 ? 56 : 0, rework_cases: 0 })), variants: [{ activities: [0, 1, 3], count: 32 }, { activities: [0, 1, 2, 3], count: 24 }] } as unknown as MineraExport;
    const findings = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
    expect(findings.outcomes).toMatchObject([{ limit: true, label: "Amount_usd of 50,000 or more", cases: 24, held: 24, others: 32, othersHeld: 0 }]);
    const lines = inShort(findings).shown.map(({ text }) => withUnits(plainText(text)));
    expect(lines).toContain("100% of the cases with Amount of 50,000 USD or more go through “Board vote”, none of the others.");
  });
});

describe("round LM-C196: a number with its unit", () => {
  it("has the unit beside it, not in the name of the column", () => {
    for (const [told, shown] of [
      ["36% of the cases with distance_km of 40 or more go through “Moved”", "36% of the cases with distance of 40 km or more go through “Moved”"],
      ["Cases with Zahlbetrag EUR of 5,000 or more take longer", "Cases with Zahlbetrag of 5,000 EUR or more take longer"],
      ["Discount % of 10 or more: 100%", "Discount of 10% or more: 100%"],
      ["cases with Weight (kg) under 2.5", "cases with Weight under 2.5 kg"],
    ]) expect(withUnits(told)).toBe(shown);
  });
  it("leaves everything else as it stands", () => {
    for (const text of ["cases with km of 40 or more", "40% of 12 cases", "Working days of 5 or more", "weight_kg: 53,622 in all", "“distance_km” is empty in 12 of 400"]) expect(withUnits(text)).toBe(text);
  });
  it("has cents where it is money only", () => {
    expect(amountTextOf("Weight_kg")(7.4)).toBe("7.4");
    expect(amountTextOf("Weight_kg")(11.53)).toBe("11.53");
    expect(amountTextOf("Quantity")(1200)).toBe("1,200");
    expect(amountTextOf("Invoice amount (EUR)")(7.4)).toBe("7.40");
  });
});
