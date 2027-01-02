// Round LM-C370: files of Access, R, SPSS, Stata, dBase, Arrow and Feather, and .bz2, open as logs.
// The files were made for this test with Jackcess, R, pyreadstat, pandas and pyarrow (fixtures/lmc370.json: gzip, base64).
import { beforeAll, describe, expect, it } from "vitest";
import made from "./fixtures/lmc370.json";
import { AccessFile } from "../src/access-file";
import { bunzip2 } from "../src/bunzip2";
import { combinedLogFile } from "../src/combined-log";
import { keepLeftOutColumns, leftOutColumns, leftOutText, openableLogFile, rolesOfFile, shownLogName, workbookNote, workbookNoteText } from "../src/opened-log-file";
import { otherProgramTables } from "../src/other-programs";
import { logEntries } from "../src/zip-archive";

const plain = new Map<string, Uint8Array<ArrayBuffer>>();
beforeAll(async () => {
  for (const [name, text] of Object.entries(made)) {
    const packed = Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
    plain.set(name, new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()));
  }
});
const bytesOf = (name: keyof typeof made) => plain.get(name)!;
const file = (name: keyof typeof made, called: string = name) => new File([bytesOf(name)], called);
const linesOf = async (log: File) => (await log.text()).replace(/^\uFEFF/, "").trim().split(/\r?\n/);
/** What the files of one list hold, whichever program wrote it. */
const ORDERS = Array.from({ length: 18 }, (_, at) => [`B-${11 + Math.floor(at / 3)}`, ["Received", "Geprüft", "Shipped"][at % 3], `2025-03-0${1 + Math.floor(at / 3)} ${String(8 + at % 3).padStart(2, "0")}:05:00`, String(10.5 * (1 + Math.floor(at / 3)))].join(","));

describe("Access databases", () => {
  it("reads tables, keys and references of .mdb and .accdb alike", () => {
    for (const name of ["repairs.mdb", "repairs.accdb"] as const) {
      const db = new AccessFile(bytesOf(name)), table = (called: string) => db.tables.find((each) => each.name === called)!;
      expect(db.tables.map((each) => [each.name, db.count(each)])).toEqual(expect.arrayContaining([["tblStatus", 4], ["tblHistory", 47]]));
      expect(table("tblHistory").columns.find((column) => column.name === "StatusID")?.references).toEqual({ table: "tblStatus", column: "StatusID" });
      expect([...db.rows(table("tblStatus"))].map((row) => row[1])).toEqual(["Received", "Geprüft", "Repaired", "Handed over"]);
      const rows = [...db.rows(table("tblHistory"))];
      // A row that outgrew its page, a text longer than one page, and the one that was deleted.
      expect(rows.some((row) => row[0] === "R-101" && row[5] === "x".repeat(200))).toBe(true);
      expect(String(rows.find((row) => row[0] === "R-102" && Number(row[1]) === 1)![5])).toBe(`${"Long note ".repeat(500)}end`);
      expect(rows.filter((row) => row[0] === "R-112")).toHaveLength(3);
      expect(rows.some((row) => row[5] === "Łukasz ruft zurück")).toBe(true);
    }
  });
  it("opens the table with the log, its ids as the names of the other", async () => {
    const log = await openableLogFile(file("repairs.mdb")), lines = await linesOf(log);
    expect(lines).toHaveLength(48);
    expect(lines[0]).toMatch(/^OrderNo,Status,ChangedOn,Price,Rush,Notes$/);
    expect(lines).toContain("R-103,Geprüft,2025-03-03 09:15:00,15.5,Yes,");
    expect(workbookNoteText(workbookNote(log)!)).toContain("Status");
    expect(shownLogName(log.name)).toBe("repairs.mdb");
  });
});

describe("files of R", () => {
  it("takes the columns a bupaR log names itself", async () => {
    const log = await openableLogFile(file("patients.rds")), lines = await linesOf(log);
    expect(lines[0]).toBe("handling,patient,employee,handling_id,registration_type,time");
    expect(lines).toHaveLength(25);
    expect(lines[1]).toMatch(/^Registration,1,r1,1,start,2025-03-02 08:00:00/);
    expect(rolesOfFile(log)).toMatchObject({ caseColumn: "patient", activityColumn: "handling", timestampColumn: "time", resourceColumn: "employee", lifecycleColumn: "registration_type" });
    const renamed = new File([log], log.name);
    keepLeftOutColumns(log, renamed);
    expect(rolesOfFile(renamed)).toEqual(rolesOfFile(log));
  });
  it("finds the log in a workspace and names its other table", async () => {
    const log = await openableLogFile(file("workspace.RData"));
    expect((await linesOf(log))[0]).toContain("handling");
    expect(workbookNote(log)).toMatchObject({ opened: ["patients"], others: [{ name: "orders", rows: 3 }] });
    const { tables } = await otherProgramTables(file("workspace.RData")) as Extract<Awaited<ReturnType<typeof otherProgramTables>>, { tables: unknown }>;
    const orders = tables.find((table) => table.name === "orders")!;
    expect([0, 1, 2].map((row) => orders.columns.map((column) => column.at(row)))).toEqual([["1", "Müller", "2025-02-27", expect.stringMatching(/^true$/i)], ["2", "€ shop", "2025-02-28", ""], ["3", "", "2025-03-01", expect.stringMatching(/^false$/i)]]);
  });
  it("says what to do about one it cannot read", async () => {
    await expect(openableLogFile(file("ascii.rds"))).rejects.toThrow(/saveRDS/);
    await expect(openableLogFile(file("vec.rds"))).rejects.toThrow(/data frame|table/);
  });
});

describe("files of SPSS, Stata, dBase, Arrow and Feather", () => {
  it("gives the same list from each", async () => {
    for (const name of ["orders.sav", "orders.zsav", "orders.dta", "orders.feather", "orders_zstd.feather"] as const) {
      const lines = await linesOf(await openableLogFile(file(name)));
      expect([name, lines[0]]).toEqual([name, "orderno,status,changed,amount"]);
      expect(lines.slice(1).map((line) => line.replace(/\.000(?=,)/, ""))).toEqual(ORDERS);
    }
  });
  it("leaves deleted rows and the long texts of a .dbf out, and says so", async () => {
    const log = await openableLogFile(file("orders.dbf")), lines = await linesOf(log);
    expect(lines[0]).toBe("ORDERNO,STATUS,CHANGED,AMOUNT");
    expect(lines).toHaveLength(18);
    expect(lines[2]).toBe("B-11,Geprüft,2025-03-01,10.5");
    expect(leftOutColumns(log)).toEqual(["NOTE"]);
    expect(leftOutText(log)).toContain("Left out of this table: NOTE.");
  });
  it("reads one under another name, in a zip's list and beside a second", async () => {
    expect(await linesOf(await openableLogFile(file("orders.sav", "orders")))).toHaveLength(19);
    expect((await openableLogFile(file("repairs.accdb", "repairs"))).name).toContain("accdb");
    const both = await combinedLogFile([file("orders.dta", "orders_jan.dta"), file("orders.feather", "orders_feb.feather")]);
    expect((await linesOf(both)).filter((line) => /B-1\d/.test(line)).length).toBeGreaterThanOrEqual(18);
    expect(logEntries([{ name: "readme.txt", path: "readme.txt", size: 9 }, { name: "orders.sav", path: "data/orders.sav", size: 900 }]).map((entry) => entry.name)).toEqual(["orders.sav"]);
  });
  it("names a damaged file as one", async () => {
    for (const name of ["repairs.accdb", "patients.rds", "orders.sav", "orders.dta", "orders.dbf"] as const) {
      const whole = bytesOf(name);
      await expect(openableLogFile(new File([whole.slice(0, Math.floor(whole.length * 0.9))], name)), name).rejects.toThrow(/damaged/);
    }
  });
});

describe("files packed with bzip2", () => {
  it("unpacks them and opens what is inside", async () => {
    expect(new TextDecoder().decode(bunzip2(bytesOf("orders.csv.bz2")))).toMatch(/^orderno,status,changed,amount\n/);
    const log = await openableLogFile(file("orders.csv.bz2"));
    expect(log.name).toBe("orders.csv");
    expect(await linesOf(log)).toHaveLength(19);
    await expect(openableLogFile(new File([bytesOf("orders.csv.bz2").slice(0, 120)], "orders.csv.bz2"))).rejects.toThrow(/damaged/);
    // One letter changed on the way: the sum kept in the file tells.
    const changed = bytesOf("orders.csv.bz2").slice();
    for (let at = 60; at < changed.length - 12; at += 9) { const before = changed[at]; changed[at] ^= 4; expect(() => bunzip2(changed)).toThrow(/damaged/); changed[at] = before; }
  });
});
