// Round LM-C371: a list of cases from elsewhere is read as it comes and held against the log.
import { describe, expect, it } from "vitest";
import { columnWords, nameTaken } from "../src/added-columns";
import { alsoAmong, caseListSlices, listColumnSlices, listFileText, listReadings, listSentence } from "../src/case-list";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const SUPPLIERS = ["Alder GmbH", "Brandt AG", "Corvo Ltd"];
const log = (ids: readonly string[]): Trace[] => ids.map((case_id, at) => ({
  case_id, attributes: { Supplier: SUPPLIERS[at % 3], Priority: String(1 + at % 4) },
  events: [{ activity: 0, timestamp: "2026-03-02T08:00:00", resource: at % 2 ? "Ana" : "Bo" }, { activity: 1, timestamp: "2026-03-05T08:00:00", attributes: { Invoice: `INV-${900 + at}` } }],
}));
const orders = log(Array.from({ length: 60 }, (_, at) => `PO-${45000 + at}`));
const found = (text: string, traces = orders, name?: string) => wholly(caseListSlices(traces, listReadings(text, name)));
const first = (text: string, traces = orders, name?: string) => found(text, traces, name)[0];

describe("a list of cases (LM-C371)", () => {
  it("reads a column copied out of a sheet, with its name, blanks and repeats", () => {
    const match = first("Order no.\r\nPO-45003\r\n po-45010 \r\nPO-45003\r\n\r\nPO-99999\r\n");
    expect(match.target.kind).toBe("case");
    expect(match.cases).toEqual([3, 10]);
    expect([match.named, match.held, match.repeated, match.missing]).toEqual([3, 2, 1, ["PO-99999"]]);
    expect(listSentence(match)).toBe("2 of the 3 on the list are cases shown here.");
  });
  it("finds the column of a table that names the cases", () => {
    const match = first("Finding\tPO\tAmount\nNo approval\tPO-45001\t1,200\nPaid twice\tPO-45002\t80\n");
    expect(match.cases).toEqual([1, 2]);
    expect(match.reading.column).toBe("PO");
    expect(match.reading.beside).toEqual(["Finding", "Amount"]);
    expect(first("Finding;PO\nA;PO-45001\nB;PO-45002\n", orders, "audit.csv").cases).toEqual([1, 2]);
  });
  it("takes a table of cases for one, though all of its suppliers are known and not all of its cases", () => {
    const match = first("PO\tSupplier\n45001\tBrandt AG\n45002\tCorvo Ltd\n99999\tBrandt AG\n");
    expect([match.target.kind, match.cases]).toEqual(["case", [1, 2]]);
  });
  it("reads numbers between commas and in the text of a mail", () => {
    expect(first("PO-45001, PO-45002; PO-45004").cases).toEqual([1, 2, 4]);
    const mail = first("Hi Bo,\ncould you look at PO-45001, PO-45007 and (PO-45009)? PO-46000 is not mine.\nThanks, Ana on 12 May 2026");
    expect(mail.cases).toEqual([1, 7, 9]);
    expect(mail.missing).toEqual(["PO-46000"]);
    expect(first("Bo, check 45012, 45077 and PO-45010 (not 45099) before 12 May 2026.", log(Array.from({ length: 90 }, (_, at) => `PO-${45000 + at}`))).missing).toEqual(["45099"]);
    expect(first("1 2 4", log(["1", "2", "3", "4"])).cases).toEqual([0, 1, 3]);
    expect(listSentence(mail)).toBe("3 of the 4 the text names are cases shown here.");
  });
  it("reads numbers without what the log puts in front, and the other way round", () => {
    const match = first("45001\n45002.0\n");
    expect(match.cases).toEqual([1, 2]);
    expect(match.apart).toEqual(["45001", "PO-45001"]);
    expect(first("#4711\n0000004712", log(["4711", "4712", "4713"])).cases).toEqual([0, 1]);
    expect(first("PO-4711\nPO-4712", log(["4711", "4712", "4713"])).cases).toEqual([0, 1]);
    // Another kind of number is not read as this one.
    expect(found("SO-45001\nSO-45002")).toEqual([]);
    // Two cases that differ only in their noughts: neither is taken for the other.
    expect(first("#471\n0471", log(["471", "0471", "5"])).cases).toEqual([1]);
  });
  it("is of a column where its names are the column's", () => {
    const match = first("Brandt AG\nCORVO LTD\nZeta Oy");
    expect(match.target).toMatchObject({ key: "case:Supplier", label: "Supplier" });
    expect(match.values).toEqual(["Brandt AG", "Corvo Ltd"]);
    expect(match.cases).toHaveLength(40);
    expect(match.missing).toEqual(["Zeta Oy"]);
    expect(listSentence(match)).toBe("2 of the 3 on the list are values of “Supplier”, which 40 cases have.");
    expect(first("INV-903\nINV-905").cases).toEqual([3, 5]);
    expect(first("INV-903\nINV-905").target.key).toBe("Invoice");
  });
  it("takes the cases first where a column holds the same numbers", () => {
    const numbered = log(["1", "2", "3", "4", "5"]);
    expect(first("1\n2\n3", numbered).target.kind).toBe("case");
    expect(found("1\n2\n9", numbered).map(({ target }) => target.key)).toEqual(["", "case:Priority"]);
  });
  it("finds nothing in what names nothing", () => {
    expect(found("")).toEqual([]);
    expect(found("Dear all,\nsee you on Monday.")).toEqual([]);
  });
  it("says which of the missing ones the filters leave out", () => {
    expect(alsoAmong(["PO-45050", "PO-1"], orders.map(({ case_id }) => case_id))).toBe(1);
  });
  it("reads a file with one column", async () => {
    expect(first(await listFileText(new File(["\uFEFFPO-45001\r\nPO-45002\r\n"], "sample.csv")), orders, "sample.csv").cases).toEqual([1, 2]);
  });
});

describe("the other columns of a list (LM-C371)", () => {
  const ids = orders.map(({ case_id }) => case_id), columns = (text: string, traces = orders, held: readonly string[] = ["case:Supplier", "case:Priority", "Invoice"]) => {
    const match = first(text, traces);
    return wholly(listColumnSlices(match, traces, ids, "the list “audit”", (name, made) => nameTaken(name, held, made) !== null));
  };
  it("are a value for each case it names, both where two lines name one", () => {
    const made = columns("PO\tFinding\tNote\n45001\tNo approval\t\n45002\tPaid late\tasked Bo\n45001\tSplit order\t\n45004\tPaid late\t\n99999\tOther\tx\n");
    expect(made.map(({ name }) => name)).toEqual(["Finding", "Note"]);
    expect(made[0].rules).toEqual([
      { value: "No approval, Split order", when: [[{ kind: "value", key: "case:concept:name", values: ["PO-45001"] }]] },
      { value: "Paid late", when: [[{ kind: "value", key: "case:concept:name", values: ["PO-45002", "PO-45004"] }]] },
    ]);
    expect(columnWords(made[0])).toBe("What the list “audit” says of each case");
  });
  it("also of the cases the filters leave out now", () => {
    expect(columns("PO\tFinding\nPO-45001\tNo approval\nPO-45050\tPaid late\n", orders.slice(0, 10))[0].rules).toHaveLength(2);
  });
  it("are none where the log says the same, and have a name of their own where it says something else", () => {
    expect(columns("PO\tSupplier\nPO-45001\tBrandt AG\nPO-45002\tcorvo ltd\n")).toEqual([]);
    expect(columns("PO\tSupplier\nPO-45001\tBrandt AG\nPO-45002\tUnknown\n").map(({ name }) => name)).toEqual(["Supplier (on the list)"]);
    expect(columns("PO\tActivity\nPO-45001\tx\nPO-45002\ty\n").map(({ name }) => name)).toEqual(["Activity (on the list)"]);
  });
  it("go by the column the list is of: a class for each supplier", () => {
    const made = columns("Name\tClass\nAlder GmbH\tA\nCorvo Ltd\tB\n");
    expect(made.map(({ name, rules }) => [name, rules])).toEqual([["Class", [
      { value: "A", when: [[{ kind: "value", key: "case:Supplier", values: ["Alder GmbH"] }]] }, { value: "B", when: [[{ kind: "value", key: "case:Supplier", values: ["Corvo Ltd"] }]] }]]]);
  });
});
