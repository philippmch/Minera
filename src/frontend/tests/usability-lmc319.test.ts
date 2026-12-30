// Round LM-C319: bed moves by their wards, runs that only enclose others, step names in the reader's language, rows given up on the way, hires held to their return.
import { describe, expect, it } from "vitest";
import { dateWall, dayFirstDates } from "../src/attribute-breakdown";
import { bedMoves, bedMovesText, BED_STEP, fileWithBedMoves, movedTo } from "../src/bed-moves";
import { broughtBack, stepOfDate } from "../src/case-dates";
import { shortColumnNames } from "../src/column-paths";
import { guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns, milestonePlan, milestoneText, stepByColumns, stepNameOf, withMilestoneSteps } from "../src/csv-milestones";
import { keepEveryEvent, stepsReadTogether } from "../src/csv-step-marks";
import { fileWithoutEnclosing } from "../src/enclosing-steps";
import { inOwnLanguage } from "../src/own-language";
import { readiedTable } from "../src/readied-table";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { namedWithUnit, unitOf, withUnits } from "../src/unit-words";

const BEGIN = Date.parse("2025-03-03T08:00:00Z"), when = (hours: number) => new Date(BEGIN + hours * 3_600_000).toISOString().slice(0, 19).replace("T", " ");
const csv = (names: readonly string[], rows: readonly (readonly string[])[]) => `${[names, ...rows].map((row) => row.join(",")).join("\n")}\n`;
const linesOf = async (file: File) => (await file.text()).trim().split("\n").map((line) => line.split(","));

describe("round LM-C319: a hospital's bed moves", () => {
  const NAMES = ["subject_id", "hadm_id", "eventtype", "careunit", "intime", "outtime"], WARDS = ["Medicine", "Surgery", "MICU"];
  const stays = (count = 30) => Array.from({ length: count }, (_, id) => [
    [`P${id}`, `H${id}`, "ED", "Emergency Department", when(id * 3), when(id * 3 + 5)],
    [`P${id}`, `H${id}`, "admit", WARDS[id % 3], when(id * 3 + 5), when(id * 3 + 30)],
    ...(id % 2 ? [[`P${id}`, `H${id}`, "transfer", WARDS[(id + 1) % 3], when(id * 3 + 30), when(id * 3 + 60)]] : []),
    [`P${id}`, `H${id}`, "discharge", "UNKNOWN", when(id * 3 + (id % 2 ? 60 : 30)), ""]]).flat();
  it("are read by where the patients went, and by their discharge", async () => {
    const text = csv(NAMES, stays()), made = (await fileWithBedMoves(new File([text], "transfers.csv"), text, false))!, rows = await linesOf(made);
    expect(rows[0]).toEqual([...NAMES, BED_STEP]);
    expect(rows.slice(1, 8).map((row) => row.at(-1))).toEqual(["Emergency Department", "Medicine", "Discharge", "Emergency Department", "Surgery", "MICU", "Discharge"]);
    expect(rows.slice(1).map((row) => row.slice(0, 6))).toEqual(stays());
    expect(bedMovesText(made)).toBe("“eventtype” only says that a patient was admitted, moved or discharged. The steps are where they went (“careunit”), and the discharge.");
    expect(guessCsvRoles(rows[0], rows.slice(1))).toMatchObject({ caseColumn: "hadm_id", activityColumn: BED_STEP });
    // Saved and opened again it is as it was.
    expect(await fileWithBedMoves(made, await made.text(), false)).toBeNull();
  });
  it("say a discharge whatever ward it names", () => {
    expect([movedTo("discharge", "Medicine"), movedTo("transfer", "Medicine"), movedTo("admit", "")]).toEqual(["Discharge", "Medicine", "Admit"]);
  });
  it("are none without a ward, with other kinds of rows, or by the ward they left", () => {
    expect(bedMoves(NAMES, stays())).toEqual({ kind: 2, place: 3 });
    expect(bedMoves(NAMES.map((name) => name === "careunit" ? "remark" : name), stays())).toBeNull();
    expect(bedMoves(NAMES.map((name) => name === "careunit" ? "prev_careunit" : name), stays())).toBeNull();
    expect(bedMoves(NAMES, stays().map((row, at) => at % 9 ? row : [...row.slice(0, 2), "blood test", ...row.slice(3)]))).toBeNull();
    expect(bedMoves(NAMES, stays().map((row, at) => at % 3 ? row : [...row.slice(0, 3), "", ...row.slice(4)]))).toBeNull();
    expect(bedMoves(NAMES, stays(4))).toBeNull();
  });
});

describe("round LM-C319: the run that only encloses the others", () => {
  const NAMES = ["id", "trace_id", "parent_run_id", "name", "start_time", "end_time", "user"], COLUMNS = { id: "trace_id", step: "name", time: "end_time", start: "start_time", end: "end_time" };
  const runs = (count = 20, around = 9) => Array.from({ length: count }, (_, id) => [
    [`r${id}`, `t${id}`, "", "Agent", when(id * 20), when(id * 20 + around), `u${id % 4}`],
    [`a${id}`, `t${id}`, `r${id}`, "plan", when(id * 20 + 1), when(id * 20 + 3), ""],
    [`b${id}`, `t${id}`, `r${id}`, "search", when(id * 20 + 3), when(id * 20 + 6), ""],
    [`c${id}`, `t${id}`, `r${id}`, "answer", when(id * 20 + 6), when(id * 20 + 8), ""]]).flat();
  const read = async (rows: string[][], names: readonly string[] = NAMES) => { const file = new File([csv(names, rows)], "runs.csv"); return fileWithoutEnclosing(file, ",", COLUMNS, rows.slice(0, 200), file); };
  it("is no step, and what only its row says stays with the others", async () => {
    const made = (await read(runs()))!, rows = await linesOf(made);
    expect(rows).toHaveLength(1 + 60);
    expect(rows.slice(1, 5).map((row) => [row[1], row[3], row[6]])).toEqual([["t0", "plan", "u0"], ["t0", "search", "u0"], ["t0", "answer", "u0"], ["t1", "plan", "u1"]]);
    expect(stepsReadTogether(made)).toMatchObject({ back: "Read every row as a step", text: "“Agent” encloses all other steps of a case, from its start to its end, and is left out as a step of 20 cases." });
    // Nothing encloses the others any more.
    expect(await read(rows.slice(1))).toBeNull();
  });
  it("stays where it is all there is of a case", async () => {
    const alone = [...runs(), ["r99", "t99", "", "Agent", when(900), when(901), "u1"]];
    expect((await linesOf((await read(alone))!)).at(-1)).toEqual(alone.at(-1));
  });
  it("is a step where others go on after it, where cases have several, or without a parent's column", async () => {
    expect(await read(runs(20, 2))).toBeNull();
    expect(await read(runs().map((row) => row[3] === "plan" ? [...row.slice(0, 2), "", ...row.slice(3)] : row))).toBeNull();
    expect(await read(runs(), NAMES.map((name) => name === "parent_run_id" ? "session" : name))).toBeNull();
    expect(await read(runs(6))).toBeNull();
    // Ten that do beside twenty that do not are no rule.
    expect(await read(runs(30).map((row) => row[3] === "Agent" && Number(row[0].slice(1)) >= 10 ? [...row.slice(0, 5), when(Number(row[0].slice(1)) * 20 + 2), row[6]] : row))).toBeNull();
  });
  it("is left out as the log opens, but not when its rows are asked for", async () => {
    const open = async (file: File) => { const text = await file.text(); return readiedTable({ file, picked: file, options: { caseColumn: "trace_id", activityColumn: "name", timestampColumn: "end_time" }, miningOptions: undefined, header: text.split("\n")[0], sample: text, delimiter: ",", joinSteps: true }); };
    const file = new File([csv(NAMES, runs())], "runs.csv"), opened = (await open(file))!;
    expect(opened.asPicked).toBe(file);
    expect((await opened.file.text()).includes("Agent")).toBe(false);
    const whole = (await open(keepEveryEvent(new File([csv(NAMES, runs())], "runs.csv"))))!;
    expect((await whole.file.text()).includes("Agent")).toBe(true);
  });
});

describe("round LM-C319: step names in several languages", () => {
  const STEPS = [["Bestellung anlegen", "Create order"], ["Ware buchen", "Post goods"], ["Rechnung zahlen", "Pay invoice"]], NAMES = ["_CASE_KEY", "ACTIVITY_DE", "ACTIVITY_EN", "EVENTTIME"];
  const rows = Array.from({ length: 60 }, (_, at) => [`C${Math.floor(at / 3)}`, ...STEPS[at % 3], when(at)]);
  it("are read in the reader's, else in English", () => {
    expect(inOwnLanguage(NAMES, rows, "ACTIVITY_DE", "en-GB")).toBe("ACTIVITY_EN");
    expect(inOwnLanguage(NAMES, rows, "ACTIVITY_DE", "fr-FR")).toBe("ACTIVITY_EN");
    expect(inOwnLanguage(NAMES, rows, "ACTIVITY_DE", "de-AT")).toBeUndefined();
    expect(inOwnLanguage(NAMES, rows, "ACTIVITY_EN", "de-AT")).toBe("ACTIVITY_DE");
    expect(guessCsvRoles(NAMES, rows).activityColumn).toBe("ACTIVITY_EN");
  });
  it("must say the same", () => {
    expect(inOwnLanguage(NAMES, rows.map((row, at) => at === 4 ? [row[0], row[1], "Create order", row[3]] : row), "ACTIVITY_DE", "en")).toBeUndefined();
    expect(inOwnLanguage(["a", "Step_DE", "Phase_EN", "t"], rows, "Step_DE", "en")).toBeUndefined();
    expect(inOwnLanguage(NAMES, rows.map((row, at) => at % 2 ? row : [row[0], row[1], "", row[3]]), "ACTIVITY_DE", "en")).toBeUndefined();
  });
});

describe("round LM-C319: a table of one row for each case", () => {
  const day = (at: number) => { const [date, time] = when(at).split(" "), [y, m, d] = date.split("-"); return `${d}-${m}-${y} ${time.slice(0, 5)}`; };
  const NAMES = ["Number", "Status", "Created at", "Reserved at", "Starts at", "Stops at", "Picked up at", "Returned at", "Paid at"];
  const orders = Array.from({ length: 60 }, (_, id) => id % 6 === 5 ? [`${2000 + id}`, "canceled", day(id * 7), day(id * 7 + 2), day(id * 7 + 48), day(id * 7 + 96), "", "", ""]
    : [`${2000 + id}`, "archived", day(id * 7), day(id * 7 + 2), day(id * 7 + 48), day(id * 7 + 96), day(id * 7 + 49), day(id * 7 + (id % 3 ? 95 : 130)), day(id * 7 + 150)]);
  const steps = (columns: NonNullable<ReturnType<typeof milestoneColumns>>) => columns.dates.filter((date) => date.step).map(({ name }) => name);
  it("ends as cancelled where its status says so", () => {
    const columns = milestoneColumns(NAMES, orders)!;
    expect(columns.stopped).toEqual({ status: "Status", values: ["canceled"] });
    const lines = withMilestoneSteps(csv(NAMES, orders), ",", milestonePlan(NAMES, columns, steps(columns))).trim().split("\n").map((line) => line.split(","));
    expect(lines.filter(([id]) => id === "2005").map((line) => line.slice(-2))).toEqual([["Created", day(35)], ["Reserved", day(37)], ["canceled", day(37)]]);
    expect(lines.filter(([id]) => id === "2004").map((line) => line.at(-2))).toEqual(["Created", "Reserved", "Picked up", "Returned", "Paid"]);
    expect(milestoneText(columns, steps(columns))).toContain("Rows with Status “canceled” end with a step of that name, at the time of the last one before it, as the table has none for it.");
  });
  it("does not where a date says when, where they got as far as the others, or of a status of work under way", () => {
    const dated = orders.map((row) => [...row, row[1] === "canceled" ? row[3] : ""]);
    expect(milestoneColumns([...NAMES, "Cancelled at"], dated)!.stopped).toBeUndefined();
    const whole = orders.map((row, id) => row[1] === "canceled" ? [row[0], "canceled", ...orders[id - 1].slice(2)] : row);
    expect(milestoneColumns(NAMES, whole)!.stopped).toBeUndefined();
    expect(milestoneColumns(NAMES, orders.map((row) => row[1] === "canceled" ? [row[0], "reserved", ...row.slice(2)] : row))!.stopped).toBeUndefined();
  });
  it("nobody is said to have cancelled what the table names nobody for", () => {
    const names = [...NAMES, "Clerk"], rows = orders.map((row) => [...row, "Ann"]), columns = milestoneColumns(names, rows)!;
    const plan = milestonePlan(names, columns, steps(columns), undefined, { "Reserved at": "Clerk" }, "Clerk"), lines = withMilestoneSteps(csv(names, rows), ",", plan).trim().split("\n").map((line) => line.split(","));
    expect(lines.filter(([id]) => id === "2005").map((line) => line.at(-1))).toEqual(["Ann", "Ann", ""]);
  });
  it("holds what is hired out to the agreed days", () => {
    const columns = milestoneColumns(NAMES, orders)!;
    expect(steps(columns)).toEqual(["Created at", "Reserved at", "Picked up at", "Returned at", "Paid at"]);
    expect(columns.dates.filter((date) => date.why === "plan").map(({ name }) => name)).toEqual(["Starts at", "Stops at"]);
    // Without the days it was fetched and brought back they are all there is.
    const bare = [0, 1, 2, 3, 4, 5, 8], few = milestoneColumns(bare.map((at) => NAMES[at]), orders.map((row) => bare.map((at) => row[at])))!;
    expect(steps(few)).toContain("Stops at");
    const names = ["Created", "Picked up", "Returned", "Paid"], table = { names, offsets: [0, 4, 8], steps: [0, 1, 2, 3, 0, 1, 2, 3] };
    expect(stepOfDate({ label: "Stops at", at: Float64Array.of(5, 6) }, table)).toBe("Returned");
    expect([broughtBack("Stops at", names), broughtBack("rental_end_date", names), broughtBack("Starts at", names), broughtBack("Stops at", ["Created", "Paid"])]).toEqual([2, 2, null, null]);
  });
  it("names a decision by what the status says of it, and who made it", () => {
    const names = ["Request ID", "Leave Type", "Requested On", "First Day Of Leave", "Last Day Of Leave", "Status", "Decision Date", "Approver"], date = (at: number) => when(at).slice(0, 10);
    const rows = Array.from({ length: 60 }, (_, id) => [`L${id}`, "Annual leave", when(id * 5), date(id * 5 + 24 * (3 + id % 30)), date(id * 5 + 24 * (9 + id % 30)), id % 4 ? "Approved" : "Refused", when(id * 5 + 20), ["Olsen", "Prior"][id % 2]]);
    const columns = milestoneColumns(names, rows)!;
    expect(columns.dates.find((item) => item.name === "Decision Date")?.outcome).toBe("Status");
    expect(stepByColumns(names, rows, ["Requested On", "Decision Date"], ["Request ID"])).toEqual([null, "Approver"]);
    const lines = withMilestoneSteps(csv(names, rows), ",", milestonePlan(names, columns, steps(columns))).trim().split("\n").map((line) => line.split(","));
    expect(lines.slice(1, 5).map((line) => line.at(-2))).toEqual(["Requested", "Decision: Refused", "Requested", "Decision: Approved"]);
    // "Open" is no decision.
    expect(milestoneColumns(names, rows.map((row, id) => id % 5 ? row : [...row.slice(0, 5), "Open", ...row.slice(6)]))!.dates.find((item) => item.name === "Decision Date")?.outcome).toBeUndefined();
    expect([stepNameOf("Decision Date"), stepNameOf("Recall Date"), stepNameOf("Ship Date")]).toEqual(["Decision", "Recall", "Ship Date"]);
  });
});

describe("round LM-C319: short notice", () => {
  it("is told by the day that says more of it, once", () => {
    const names = ["Requested", "Approved", "Refused"], random = ((seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647)(7), DAY = 24, traces = Array.from({ length: 900 }, (_, id) => {
      const at = id * 6, ahead = 40 * random() ** 2, long = 1 + 4 * random(), step = random() < (ahead < 7 ? 0.5 : 0.05) ? 2 : 1, day = (hours: number) => when(hours).slice(0, 10);
      return { case_id: `L${id}`, attributes: {}, events: [[0, at], [step, at + 5]].map(([activity, hours]) => ({ activity, resource: null, timestamp: `${when(hours).replace(" ", "T")}Z`, attributes: { "First day": day(at + ahead * DAY), "Last day": day(at + (ahead + long) * DAY) } })) };
    }) as unknown as Trace[];
    const refused = traces.filter(({ events }) => Number(events[1].activity) === 2).length, ends = [0, 900 - refused, refused];
    const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: at ? ends[at] : 900, start_count: at ? 0 : 900, end_count: ends[at] })), edges: [1, 2].map((target) => ({ source: 0, target, count: ends[target] })), trace_count: 900, event_count: 1800, variants: [1, 2].map((target) => ({ count: ends[target], activities: [0, target] })) } as unknown as MineraExport;
    const found = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never)).farAhead!.filter(({ step }) => step === 2);
    expect(found.map(({ label, first, below }) => [label, first, below])).toEqual([["First day", 0, true]]);
  });
});

describe("round LM-C319: names and dates as they are written", () => {
  it("reads due dates with dashes day first where one of them says so", () => {
    expect(dayFirstDates(["03-04-2025", "13-04-2025 07:56"])).toBe(true);
    expect(dayFirstDates(["03-04-2025", "04-13-2025"])).toBe(false);
    expect(dayFirstDates(["25-03-14"])).toBe(false);
    expect(dateWall("03-04-2025 07:56", true)).toBe(Date.UTC(2025, 3, 3, 7, 56));
    expect(dateWall("13-04-2025", true)).toBe(Date.UTC(2025, 3, 14) - 1);
    expect(dateWall("04-13-2025 07:56", false)).toBe(Date.UTC(2025, 3, 13, 7, 56));
  });
  it("counts parts that are not OK, not kroner", () => {
    expect(namedWithUnit("Qty NOK").say("186.5")).toBe("186.5");
    expect(unitOf("Qty NOK")).toBeUndefined();
    expect(withUnits("cases with Qty NOK of 40 or more")).toBe("cases with Qty NOK of 40 or more");
    expect([unitOf("Price NOK"), namedWithUnit("Price NOK").say("12")]).toEqual(["NOK", "12 NOK"]);
  });
  it("calls Disco's “(case) Region” Region, but where the events have one too", () => {
    expect(shortColumnNames(["Case ID", "Activity", "(case) Region", "(case) Claim type"])).toEqual(["Case ID", "Activity", "Region", "Claim type"]);
    expect(shortColumnNames(["Case ID", "Region", "(case) Region", "(case) Activity"])).toEqual(["Case ID", "Region", "(case) Region", "(case) Activity"]);
  });
});
