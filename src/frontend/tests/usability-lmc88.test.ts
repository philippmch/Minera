import { describe, expect, it } from "vitest";
import { guessCsvRoles } from "../src/csv-column-guess";
import { pathPoints, placeEdgeLabels } from "../src/edge-labels";
import { reportMapNote } from "../src/report";
import { fileInTieOrder, tieOrderColumn, tieOrderText } from "../src/csv-row-order";
import { csvPreambleRecords } from "../src/csv-preamble";
import { sheetsTable } from "../src/xlsx-table";

const day = (n: number) => `2025-03-${String(1 + (n % 28)).padStart(2, "0")} 0${n % 9}:15`;

describe("round LM-C88: columns guessed by what a process is about", () => {
  it("takes the patient for the case where every treatment has its own number, and start and complete for no step", () => {
    const names = ["handling", "patient", "employee", "handling_id", "registration_type", "time"], steps = ["Registration", "Triage", "X-Ray", "Check-out"];
    const rows = Array.from({ length: 80 }, (_, i) => ["start", "complete"].map((mark) => [steps[i % 4], String(1 + Math.floor(i / 4)), `r${i % 5}`, String(i + 1), mark, day(i)])).flat();
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "patient", activityColumn: "handling", resourceColumn: "employee", timestampColumn: "time" });
  });

  it("keeps the session where start and stop are the steps themselves", () => {
    const rows = Array.from({ length: 40 }, (_, i) => ["start", "stop"].map((mark) => [`S${i}`, mark, day(i), i % 2 ? "A" : "B"])).flat();
    expect(guessCsvRoles(["Session", "Event", "Timestamp", "Line"], rows)).toMatchObject({ caseColumn: "Session", activityColumn: "Event" });
  });

  it("does not take an amount for the case beside the request it belongs to", () => {
    const steps = ["Submitted", "Manager approved", "Finance approved"];
    // Sorted by time: the rows of a request stand apart.
    const rows = steps.flatMap((step, at) => Array.from({ length: 50 }, (_, i) => ({ at: i + at * 17.5, step, i, order: at }))).sort((a, b) => a.at - b.at).map(({ at: when, step, i, order: at }) => [day(Math.floor(when / 4)), `person${i % 7}@acme.com`, `REQ-${100 + i}`, step, String(20 + (i * i * 7 + at * 41) % 499)]);
    expect(guessCsvRoles(["Timestamp", "Email Address", "Which request is this about?", "What did you do?", "Amount in EUR"], rows)).toMatchObject({ caseColumn: "Which request is this about?", activityColumn: "What did you do?" });
  });
});

describe("round LM-C88: people under any column name", () => {
  const rows = Array.from({ length: 60 }, (_, i) => [`F${Math.floor(i / 4)}`, ["Aufnahme", "Labor", "Visite", "Entlassung"][i % 4], ["ZNA", "OP"][i % 2], day(i), ["Dr. Koch", "Dr. Nair", "Dr. Weiss"][(i * 7 + Math.floor(i / 4)) % 3]]);
  it("knows a hospital's columns, and doctors by their title where it does not", () => {
    expect(guessCsvRoles(["Fall-Nr.", "Maßnahme", "Station", "Beginn", "Arzt"], rows)).toMatchObject({ caseColumn: "Fall-Nr.", activityColumn: "Maßnahme", resourceColumn: "Arzt" });
    expect(guessCsvRoles(["Fall-Nr.", "Was", "Station", "Beginn", "Kontakt"], rows)).toMatchObject({ activityColumn: "Was", resourceColumn: "Kontakt" });
  });
});

describe("round LM-C88: sheets with a title over their header", () => {
  const body = (i: number) => [`F${i}`, "2025-03-01"], movements = Array.from({ length: 12 }, (_, i) => [`F${i % 4}`, ["In", "Lab", "Out"][Math.floor(i / 4)], `2025-03-0${1 + Math.floor(i / 4)} 08:0${i % 4}:00`, "ER"]);
  const events = [["Case movements 2025"], ["As of", "01.10.2025"], [], ["Case ID", "Activity", "Timestamp", "Ward"], ...movements];
  const patients = [["Patients"], [], ["Case ID", "Age", "Insurance"], ...[0, 1, 2, 3].map((i) => [body(i)[0], String(40 + i), "AOK"])];
  const sheet = (name: string, rows: string[][]) => ({ name, hidden: false, rows });

  it("joins them by their columns", () => {
    const table = sheetsTable([sheet("Movements", events), sheet("Patients", patients)]);
    expect(table.lookups?.added.length).toBe(1);
    expect(table.csv.split("\n").slice(0, 2)).toEqual(["Case ID,Activity,Timestamp,Ward,Age,Insurance", "F0,In,2025-03-01 08:00:00,ER,40,AOK"]);
  });

  it("hands over the one that opens alone with its titles, for the app to name them", () => {
    const table = sheetsTable([sheet("Movements", events), sheet("Notes", [["Remarks"], ["none"], ["at all"]])]);
    expect(table.csv.startsWith("Case movements 2025,,,\n")).toBe(true);
  });

  it("tells a title of two cells from the header below it", () => {
    expect(csvPreambleRecords(["As of,01.10.2025,,", "Case ID,Activity,Timestamp,Ward", "F0,In,2025-03-01,ER", "F0,Out,2025-03-02,ER"]).count).toBe(1);
    // A header that names two of its four columns stays one.
    expect(csvPreambleRecords(["Case ID,Activity,,", "F0,In,2025-03-01,ER", "F0,Out,2025-03-02,ER", "F1,In,2025-03-02,ER"]).count).toBe(0);
  });
});

describe("round LM-C88: a path's number stands beside its own path", () => {
  it("reads the points of a drawn path, close enough that none slips through a label", () => {
    const points = pathPoints("M 0 0 C 0 40, 60 40, 60 80 L 60 200");
    expect(points[0]).toEqual({ x: 0, y: 0 });
    expect(points[points.length - 1]).toEqual({ x: 60, y: 200 });
    for (let i = 1; i < points.length; i++) expect(Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)).toBeLessThan(9);
  });

  it("slides along its path to where no other path runs through it", () => {
    // Two paths side by side in the middle that part further down.
    const paths = [{ key: "a", path: "M 0 0 L 0 200 L 0 400" }, { key: "b", path: "M 18 0 L 18 200 L 200 400" }];
    const label = { key: "a", x: 7, y: 100, text: "1,234", weight: 5, path: paths[0].path };
    const spot = placeEdgeLabels([label], [], paths).get("a")!;
    const right = spot.x > 0;
    expect(right ? spot.x : spot.x + 5 * 6.1 + 2).toBeCloseTo(right ? 7 : -7, 5);
    const inside = pathPoints(paths[1].path).filter((point) => point.x > spot.x - 1 && point.x < spot.x + 32.5 && Math.abs(point.y - spot.y) < 5.5);
    expect(inside).toEqual([]);
    // Alone, it stays where the layout puts it.
    expect(placeEdgeLabels([label], [], [paths[0]]).get("a")).toEqual({ x: 7, y: 100 });
  });
});

describe("round LM-C88: the report names the steps its map leaves out", () => {
  const activities = ["A", "B", "C", "D"].map((name, i) => ({ name, count: 1000 - i * 333 }));
  it("names a few, with how often they happen, and only counts many", () => {
    expect(reportMapNote(null, { shown: 2, total: 4, hidden: new Set([3, 2]) }, activities)).toBe("Shown: the 2 of 4 steps taken most. Not on it: “C” (334 times) and “D” (1).");
    expect(reportMapNote(null, { shown: 3, total: 4, hidden: new Set([3]) }, activities)).toBe("Shown: the 3 of 4 steps taken most. Not on it: “D” (1 time).");
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `S${i}`, count: 9 }));
    expect(reportMapNote(null, { shown: 2, total: 12, hidden: new Set(many.map((_, i) => i).slice(2)) }, many)).toBe("Shown: the 2 of 12 steps taken most.");
  });
});

describe("round LM-C88: steps of one day in the order a column gives", () => {
  const names = ["_CASE_KEY", "ACTIVITY_EN", "EVENTTIME", "_SORTING"], columns = { id: names[0], step: names[1], time: names[2] };
  const steps = ["Create", "Approve", "Send", "Receive", "Pay"];
  // Two steps a day, the rows in no order.
  const rows = Array.from({ length: 12 }, (_, i) => steps.map((step, at) => [`P${i}`, step, `2025-03-${String(1 + i + Math.floor(at / 2)).padStart(2, "0")} 00:00:00`, String((at + 1) * 10)])).flat().sort((a, b) => (Number(b[3]) * 7) % 50 - (Number(a[3]) * 7) % 50 || a[0].localeCompare(b[0]));

  it("puts each case's rows in that order, the cases where they were", async () => {
    expect(tieOrderColumn(names, rows, columns)).toBe("_SORTING");
    const file = new File([[names, ...rows].map((row) => row.join(",")).join("\n")], "activities.csv"), placed = (await fileInTieOrder(file, ",", columns))!;
    const out = (await placed.text()).trim().split("\n").slice(1).map((line) => line.split(","));
    for (let i = 0; i < 12; i++) expect(out.filter((row) => row[0] === `P${i}`).map((row) => row[1])).toEqual(steps);
    expect(out.map((row) => row[0])).toEqual(rows.map((row) => row[0]));
    expect(tieOrderText(placed)).toBe("Of steps at the same time, “_SORTING” says which comes first.");
    expect(await fileInTieOrder(placed, ",", columns)).toBeNull();
  });

  it("leaves a table alone whose numbers do not go with the times, come again in a case or name something else", () => {
    const down = rows.map((row) => [...row.slice(0, 3), String(60 - Number(row[3]))]);
    expect(tieOrderColumn(names, down, columns)).toBeNull();
    const counted = [...names.slice(0, 3), "Step no"];
    expect(tieOrderColumn(counted, rows, columns)).toBe("Step no");
    expect(tieOrderColumn(counted, [...rows, ["P0", "Pay", "2025-03-09 00:00:00", "50"]], columns)).toBeNull();
    expect(tieOrderColumn([...names.slice(0, 3), "Amount"], rows, columns)).toBeNull();
  });
});
