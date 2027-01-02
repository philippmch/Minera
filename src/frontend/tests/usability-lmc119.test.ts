// Round LM-C119: sheets laid out for people (a margin, remarks at the side, a block for each case, signed dates,
// checklists of people), what else differs with a value and where, values that only came in other months, and software
// and portals by their names.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { milestoneColumns, stepByColumns } from "../src/csv-milestones";
import { fileWithSignedDates, signedDate, signedDatesText } from "../src/csv-signed-dates";
import { logCasesSlices } from "../src/over-time";
import { furtherStep, outcomeStandOutSlices, outcomeStandOutTable, whereWords } from "../src/outcomes";
import { onlyOtherMonths, startPeriods } from "../src/same-months";
import { fileOfSheetTable, sheetLayoutText, tableOfSheet } from "../src/sheet-layout";
import { wholly } from "../src/slices";
import { outsideNamed, systemNamed } from "../src/system-work";
import type { Trace } from "../src/types";
import { sheetsTable } from "../src/xlsx-table";

const DAY = 86_400_000;
const rows = <T,>(count: number, row: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => row(index));
/** 0 to 1, the same every run. */
const chance = (seed = 7) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
};
/** A case with its steps at so many days after its start; one starts every two hours. */
const caseOf = (index: number, attributes: Record<string, string>, steps: readonly (readonly [number, number])[]): Trace => ({
  case_id: `R${index}`, attributes,
  events: steps.map(([activity, after]) => ({ activity, resource: "Desk", timestamp: new Date(Date.UTC(2025, 0, 1) + index * 2 * 3_600_000 + after * DAY).toISOString(), attributes: {} })),
}) as unknown as Trace;

describe("a sheet laid out for people", () => {
  const day = (at: number) => `${String(1 + at % 28).padStart(2, "0")}.03.2025`;
  const table = rows(12, (at) => [`C-${Math.floor(at / 3)}`, ["Open", "Checked", "Closed"][at % 3], day(at), "Ann"]);
  it("is read without its margin, its empty columns and the remarks at its side", () => {
    const sheet = [["", "Complaints 2025"], [], ["", "Complaint", "", "Status", "Date", "By", "", "Legend"],
      ...table.map(([id, status, date, by], at) => ["", id, "", status, date, by, "", at === 1 ? "Open = new" : ""])];
    const read = tableOfSheet(sheet)!;
    expect(read.rows.slice(2, 4)).toEqual([["Complaint", "Status", "Date", "By"], table[0]]);
    expect(read.note).toEqual({ beside: ["Legend", "Open = new"] });
    // The title stays above it, for the app to name.
    expect(read.rows[0]).toEqual(["Complaints 2025", "", "", ""]);
  });
  it("stays as it is where it is a table, also with an empty column that has a name or remarks that have one", () => {
    expect(tableOfSheet([["Case", "Step", "Date", "By"], ...table])).toBeNull();
    expect(tableOfSheet([["Case", "Step", "Checked on", "Date", "Remark"], ...table.map(([id, step, date], at) => [id, step, "", date, at === 2 ? "late" : ""])])).toBeNull();
    // Cells filled in now and then without a name over them stand right beside the table, and may be anything.
    expect(tableOfSheet([["Case", "Step", "Date", "By"], ...table.map((row, at) => [...row, at === 2 ? "late" : ""])])).toBeNull();
  });
  const blocks = (title: (at: number) => string[][], header: string[] | null) => rows(8, (at) => [...title(at), ...(header ? [header] : []), ["Reported", day(at), "Ann"], ["Repaired", day(at + 2), "Bob"], []]).flat();
  it("holds a block for each machine, its name over a header of its own or between the rows", () => {
    const header = ["Step", "Date", "Technician"];
    for (const sheet of [[["Maintenance 2025"], [], ...blocks((at) => [[`Machine M-${at}`]], header)], [header, ...blocks((at) => [[`Machine M-${at}`]], null)]]) {
      const read = tableOfSheet(sheet)!;
      expect(read.rows.slice(0, 4)).toEqual([["Machine", ...header], ["M-0", "Reported", day(0), "Ann"], ["M-0", "Repaired", day(2), "Bob"], ["M-1", "Reported", day(1), "Ann"]]);
      expect(read.rows).toHaveLength(17);
      expect(read.note.blocks).toEqual({ columns: ["Machine"], count: 8 });
    }
  });
  it("names several facts over a block, and leaves its totals out", () => {
    const sheet = rows(5, (at) => [["Order:", `40${at}`, "Customer:", "Acme"], ["Step", "Date", "By", "Hours"], ["Received", day(at), "Ann", "1"], ["Shipped", day(at + 1), "Bob", "2"], ["Total", "", "", "3"]]).flat();
    expect(tableOfSheet(sheet)!.rows.slice(0, 4)).toEqual([["Order", "Customer", "Step", "Date", "By", "Hours"], ["400", "Acme", "Received", day(0), "Ann", "1"], ["400", "Acme", "Shipped", day(1), "Bob", "2"], ["401", "Acme", "Received", day(1), "Ann", "1"]]);
  });
  it("is no block for a header printed on each page, nor for a case written once above its rows", () => {
    expect(tableOfSheet(rows(5, (at) => [["Case", "Step", "Date"], [`C${at}`, "Open", day(at)], [`C${at}`, "Closed", day(at + 1)]]).flat())).toBeNull();
    expect(tableOfSheet([["Order", "Step", "Date"], ...rows(6, (at) => [[`47${at}`, "", ""], ["", "Created", day(at)], ["", "Approved", day(at + 1)]]).flat()])).toBeNull();
  });
  it("opens from a workbook and from a text saved of it, and says so", async () => {
    const sheet = blocks((at) => [[`Machine M-${at}`]], ["Step", "Date", "Technician"]);
    const book = sheetsTable([{ name: "Log", hidden: false, rows: sheet }]);
    expect(book.csv.split(/\r?\n/).slice(0, 2)).toEqual(["Machine,Step,Date,Technician", `M-0,Reported,${day(0)},Ann`]);
    expect(book.layout?.blocks?.count).toBe(8);
    const text = sheet.map((row) => [0, 1, 2].map((at) => row[at] ?? "").join(";")).join("\r\n"), file = (await fileOfSheetTable(new File([text], "log.csv"), text, false))!;
    expect((await file.text()).split("\n")[1]).toBe(`M-0,Reported,${day(0)},Ann`);
    expect(sheetLayoutText(file)).toBe("This sheet holds 8 blocks, each with a title of its own. They are read as one table, with the titles in the column “Machine”.");
    // Not a list a system printed with rulers.
    const printed = `-----;-----;-----\n${text}`;
    expect(await fileOfSheetTable(new File([printed], "log.txt"), printed, false)).toBeNull();
  });
});

describe("dates signed by whoever did the step", () => {
  it("are read as the day and the initials, on either side", () => {
    expect(signedDate("AB 03-02-2025")).toEqual({ date: "03-02-2025", who: "AB" });
    expect(signedDate("03.02.2025 14:30 (J. Smith)")).toEqual({ date: "03.02.2025 14:30", who: "J. Smith" });
    expect(signedDate("Anna Bakker, 2025-02-03")).toEqual({ date: "2025-02-03", who: "Anna Bakker" });
    for (const none of ["Mon 03.02.2025", "03.02.2025 14:30 CET", "03/02/2025 2:30 PM", "Due 03.02.2025", "OK 03.02.2025", "03.02.2025", "2025-02-03T14:30:00Z"]) expect(signedDate(none), none).toBeNull();
  });
  it("make a column of who did each step, which the steps read across then have", async () => {
    const day = (at: number) => `${String(1 + at % 28).padStart(2, "0")}-02-2025`, who = ["AB", "JK", "MS"];
    const text = [["Invoice", "Received", "Approval date"], ...rows(20, (at) => [`I-${at}`, `${who[at % 3]} ${day(at)}`, at % 4 ? `${day(at + 3)} ${who[at % 2]}` : ""])].map((row) => row.join(",")).join("\n");
    const file = (await fileWithSignedDates(new File([text], "invoices.csv"), text, false))!, read = (await file.text()).trim().split("\n").map((line) => line.split(","));
    expect(read.slice(0, 3)).toEqual([["Invoice", "Received", "Approval date", "Received by", "Approval by"], ["I-0", day(0), "", "AB", ""], ["I-1", day(1), day(4), "JK", "JK"]]);
    expect(stepByColumns(read[0], read.slice(1), ["Received", "Approval date"])).toEqual(["Received by", "Approval by"]);
    expect(signedDatesText(file)).toMatch(/^“Received” and “Approval date” hold a date together with who signed it\./);
  });
  it("are none where each row names somebody else", async () => {
    const names = rows(20, (at) => `${"ABCDEFGHIJKLMNOPQRST"[at]}orn 03.02.19${50 + at}`), text = ["Patient,Born", ...names.map((name, at) => `${at},${name}`)].join("\n");
    expect(await fileWithSignedDates(new File([text], "patients.csv"), text, false)).toBeNull();
  });
});

describe("a checklist of people", () => {
  const day = (at: number) => `2025-03-${String(1 + at % 28).padStart(2, "0")}`;
  const names = ["Employee", "Contract signed", "Signed by", "Laptop ordered", "Ordered by", "First day"];
  const list = rows(20, (at) => [`Person ${at}`, day(at), "HR", day(at + 2), "IT", day(at + 5)]);
  it("has each person as a case, and who did a step from the column beside it", () => {
    const read = milestoneColumns(names, list)!;
    expect(read.caseColumn).toBe("Employee");
    expect(stepByColumns(names, list, ["Contract signed", "Laptop ordered", "First day"])).toEqual(["Signed by", "Ordered by", null]);
  });
  it("is none for a plan with its projects across", () => {
    expect(milestoneColumns(["Milestone", "P-101", "P-102", "P-103"], rows(8, (at) => [`Milestone ${"ABCDEFGH"[at]}`, day(at), day(at + 1), day(at + 2)]))).toBeNull();
  });
});

describe("what cases come to", () => {
  const names = ["Requested", "Inspected", "Withdrawn", "Follow-up", "Done"];
  const found = (traces: Trace[]) => wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, names)), attributeBreakdowns(traces)));
  const repairs = (follow: (trade: string, firm: string, channel: string) => number, withdrawn: (channel: string) => number = () => 0.05) => {
    const any = chance();
    return rows(4000, (index) => {
      const channel = ["Phone", "Email", "App"][Math.floor(any() * 3)], trade = ["Plumbing", "Painting", "Roofing"][Math.floor(any() * 3)], firm = ["Alder", "Birch", "Cedar"][Math.floor(any() * 3)];
      const gone = any() < withdrawn(channel), again = any() < follow(trade, firm, channel);
      return caseOf(index, { Channel: channel, Trade: trade, Firm: firm }, gone ? [[0, 0], [2, 1]] : [[0, 0], [1, 1], ...again ? [[3, 4]] as const : [], [4, 6]]);
    });
  };
  it("says what else the cases with a value do, on the same line", () => {
    const items = found(repairs((_, __, channel) => channel === "App" ? 0.8 : 0.1, (channel) => channel === "App" ? 0.3 : 0.05)), app = items.filter(({ label }) => label === "Channel “App”");
    expect(app).toHaveLength(1);
    expect(furtherStep(app[0], names)).toMatch(/^; and \d+% go through “.+”, \d+% of the others$/);
    expect(outcomeStandOutTable(app, names).rows).toHaveLength(2);
  });
  it("names the value that differs from the others, not all those that do not", () => {
    // Two of three firms differ from the rest by the third alone.
    const items = found(repairs((_, firm) => firm === "Birch" ? 0.05 : 0.3));
    expect(items.filter(({ key }) => key === "Firm").map(({ label }) => label)).toEqual(["Firm “Birch”"]);
  });
  it("says where the difference lies, and only where it does", () => {
    const [there] = found(repairs((trade, firm) => trade === "Plumbing" && firm === "Alder" ? 0.6 : 0.1)).filter(({ within }) => within);
    expect(whereWords(there)).toMatch(/^Above all with (Trade “Plumbing”|Firm “Alder”): (5\d|6\d)% against \d+% of the others there; elsewhere (\d+% against \d+%|\d+% either way)\.$/);
    expect(found(repairs((_, firm) => firm === "Alder" ? 0.4 : 0.1)).filter(({ within }) => within)).toEqual([]);
  });
});

describe("values whose cases came in other months", () => {
  const any = chance(3), start = Date.UTC(2025, 0, 1), times = Float64Array.from(rows(3000, (index) => start + index / 3000 * 300 * DAY)), periods = startPeriods(times);
  /** The app came in May and takes most cases since; steps take five days more since June. */
  const app = rows(3000, (index) => Number(index > 1200 && any() < 0.7));
  it("do not differ by themselves", () => {
    expect(new Set(periods).size).toBe(10);
    expect(onlyOtherMonths(rows(3000, (index) => any() + (index > 1500 ? 5 : 0)), app, periods)).toBe(true);
    expect(onlyOtherMonths(rows(3000, (index) => any() + 5 * app[index]), app, periods)).toBe(false);
  });
  it("cannot be told from a time of their own where nothing else came beside them", () => {
    expect(onlyOtherMonths(rows(3000, (index) => index > 1500 ? 5 : 0), rows(3000, (index) => Number(index > 1500)), periods)).toBe(false);
  });
});

describe("names of systems and of those outside", () => {
  it("tells software from the people who look after it", () => {
    for (const name of ["Salesforce integration", "HubSpot Sync", "Web form", "SAP", "Power Automate"]) expect(systemNamed(name), name).toBe(true);
    for (const name of ["SAP Team", "Jira Admin", "Salesforce Consultant", "Stripe Mueller"]) expect(systemNamed(name), name).toBe(false);
  });
  it("reads a tenants' or customers' app as theirs", () => {
    for (const name of ["Huurdersapp", "Mieterportal", "Kundenapp"]) expect(outsideNamed(name), name).toBe(true);
    for (const name of ["Huurdersraad", "Portal team"]) expect(outsideNamed(name), name).toBe(false);
  });
});
