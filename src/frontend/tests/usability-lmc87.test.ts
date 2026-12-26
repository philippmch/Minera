import { describe, expect, it } from "vitest";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { mendedNote, mendedText } from "../src/csv-mended";
import { unionText } from "../src/csv-union";
import { sheetsTable } from "../src/xlsx-table";

const STEPS = ["Order received", "Credit check", "Goods picked", "Invoice sent"];
/** A month of an order log: `cells` writes a row's columns. */
function month(name: string, month: string, header: string, cells: (row: { id: string; step: string; time: string; user: string; at: number }) => string, from = 0, cases = 6): File {
  const rows: string[] = [header];
  for (let id = from; id < from + cases; id++) STEPS.forEach((step, at) => rows.push(cells({ id: `O-${1000 + id}`, step, time: `2025-${month}-${String(2 + (id % 20)).padStart(2, "0")} ${String(8 + at * 2).padStart(2, "0")}:15:00`, user: ["Anna Smith", "Ben Lee"][(id + at) % 2], at })));
  return new File([rows.join("\n") + "\n"], name, { type: "text/csv" });
}
const lines = async (file: File) => (await file.text()).trim().split("\n");

describe("LM-C87: parts of one export whose columns differ", () => {
  const january = month("orders_01.csv", "01", "Order,Activity,Timestamp,User", (r) => [r.id, r.step, r.time, r.user].join());

  it("puts a column that came later under its own name, empty before", async () => {
    const february = month("orders_02.csv", "02", "Order,Activity,Timestamp,Channel,User", (r) => [r.id, r.step, r.time, "Web", r.user].join(), 6);
    const log = await combinedLogFile([february, january]), text = await lines(log);
    expect(text[0]).toBe("Order,Activity,Timestamp,User,Channel");
    expect(text[1]).toBe("O-1000,Order received,2025-01-02 08:15:00,Anna Smith,");
    expect(text[25]).toBe("O-1006,Order received,2025-02-08 08:15:00,Anna Smith,Web");
    expect(text).toHaveLength(49);
    expect(combinedNotice(combinedLogOf(log)!)).toContain("“Channel” is only in orders_02.csv. It is empty in the rows of the other files.");
  });

  it("reads columns in another order, another spelling and another separator", async () => {
    const february = month("orders_02.csv", "02", "activity;ORDER;user;timestamp", (r) => [r.step, r.id, `"${r.user}, Sales"`, r.time].join(";"), 6);
    const log = await combinedLogFile([january, february]), text = await lines(log);
    expect(text[0]).toBe("Order,Activity,Timestamp,User");
    expect(text[25]).toBe("O-1006,Order received,2025-02-08 08:15:00,\"Anna Smith, Sales\"");
    expect(combinedNotice(combinedLogOf(log)!)).not.toContain("only in");
  });

  it("reads a case column that got another name as the same", async () => {
    const february = month("orders_02.csv", "02", "Order Number,Activity,Timestamp,User", (r) => [r.id, r.step, r.time, r.user].join(), 6);
    const log = await combinedLogFile([january, february]);
    expect((await lines(log))[0]).toBe("Order,Activity,Timestamp,User");
    expect(combinedNotice(combinedLogOf(log)!)).toContain("“Order Number” in orders_02.csv is read as “Order”.");
  });

  it("keeps a row once that two parts with different columns both hold", async () => {
    const again = month("orders_02.csv", "01", "Order,Activity,Timestamp,Channel,User", (r) => [r.id, r.step, r.time, "Web", r.user].join(), 4);
    const log = await combinedLogFile([january, again]);
    // Round LM-C153: as the later file has them, with its channel.
    expect(combinedLogOf(log)).toMatchObject({ duplicates: 0, versions: 2 });
    expect((await lines(log)).filter((line) => line.includes("Web"))).toHaveLength(24);
    expect(await lines(log)).toHaveLength(1 + 24 + 16);
  });

  it("puts broken rows of each part together again", async () => {
    const february = month("orders_02.csv", "02", "Order,Activity,Timestamp,Customer,User", (r) => [r.id, r.step, r.time, Number(r.id.slice(2)) % 3 ? "Weber" : "Müller, GmbH", r.user].join(), 6);
    const log = await combinedLogFile([january, february]), text = await lines(log);
    expect(text[0]).toBe("Order,Activity,Timestamp,User,Customer");
    expect(text.filter((line) => line.endsWith(",\"Müller, GmbH\""))).toHaveLength(8);
    expect(mendedText(mendedNote(log)!)).toContain("8 rows have more values");
  });

  it("reads dates and amounts as each part writes them", async () => {
    const first = month("orders_01.csv", "01", "Order,Activity,Timestamp,Amount", (r) => [r.id, r.step, r.time, 12.5 + r.at].join());
    const again = month("orders_02.csv", "02", "Order;Activity;Timestamp;Amount", (r) => { const [day, clock] = r.time.split(" "), [year, m, d] = day.split("-"); return [r.id, r.step, `${Number(d) + 11}/${Number(m)}/${year} ${clock.slice(0, 5)}`, `1.0${10 + r.at},5`].join(";"); }, 6);
    const log = await combinedLogFile([first, again]), text = await lines(log);
    expect([text[1], text[25]]).toEqual(["O-1000,Order received,2025-01-02T08:15:00,12.5", "O-1006,Order received,2025-02-19T08:15:00,1010.5"]);
    expect(combinedNotice(combinedLogOf(log)!)).toContain("“Timestamp”, “Amount” are not written alike in all files, and were read as each writes them.");
  });

  it("leaves out a table of something else and says so (LM-C224; it refused the open before)", async () => {
    const other = new File(["Product,Price\nA,1\nB,2\nC,3\n"], "prices.csv");
    const log = await combinedLogFile([january, other]);
    expect(await log.text()).toBe(await january.text());
    expect(combinedNotice(combinedLogOf(log)!)).toContain("prices.csv was left out: it ");
  });

  it("adds a table of the cases to parts whose columns differ", async () => {
    const february = month("orders_02.csv", "02", "Order,Activity,Timestamp,User,Channel", (r) => [r.id, r.step, r.time, r.user, "Web"].join(), 6);
    const cases = new File([["Order,Region", ...Array.from({ length: 12 }, (_, i) => `O-${1000 + i},${i % 2 ? "North" : "South"}`)].join("\n")], "regions.csv");
    const log = await combinedLogFile([january, february, cases]), text = await lines(log);
    expect(text[0]).toBe("Order,Activity,Timestamp,User,Channel,Region");
    expect(text[1]).toBe("O-1000,Order received,2025-01-02 08:15:00,Anna Smith,,South");
  });
});

describe("LM-C87: sheets whose columns differ", () => {
  const sheet = (name: string, month: string, extra: boolean, from = 0) => ({ name, hidden: false, rows: [extra ? ["Order", "Channel", "Activity", "Timestamp", "User"] : ["Order", "Activity", "Timestamp", "User"], ...Array.from({ length: 24 }, (_, i) => {
    const cells = [`O-${from + Math.floor(i / 4)}`, STEPS[i % 4], `2025-${month}-02 ${String(8 + i % 4).padStart(2, "0")}:15:00`, "Anna Smith"];
    return extra ? [cells[0], "Web", ...cells.slice(1)] : cells;
  })] });
  it("opens a sheet a month as one log", () => {
    const table = sheetsTable([sheet("January", "01", false), sheet("February", "02", true, 6), sheet("March", "03", false, 12)]);
    expect([table.opened, table.rows, table.csv.split(/\r?\n/)[0]]).toEqual([["January", "February", "March"], 72, "Order,Activity,Timestamp,User,Channel"]);
    expect(unionText(table.union!, "sheets")).toBe("“Channel” is only in “February”. It is empty in the rows of the other sheets.");
  });
  it("does not add a worked-over copy to the rows it was made from", () => {
    const table = sheetsTable([sheet("Raw", "01", false), sheet("Cleaned", "01", true)]);
    expect([table.opened, table.rows, table.union]).toEqual([["Raw"], 24, undefined]);
  });
});
