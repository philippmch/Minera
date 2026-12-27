// Round OO: order lists with a date per step, change histories and the exports of several months are read by helpers, with the
// same answers; and a value on a step is held against the cases that have one there.
import { afterEach, describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts } from "../src/attribute-breakdown";
import { combinedLogFile, combinedLogOf } from "../src/combined-log";
import { changeTime, fileWithJoinedActivity, type ActivityJoin } from "../src/csv-activity-join";
import { tablesByFile } from "../src/csv-file-cases";
import { fileWithMilestoneSteps, withMilestoneSteps, type MilestonePlan } from "../src/csv-milestones";
import { caseVersions } from "../src/export-versions";
import { jsonRecordsTable } from "../src/json-table";
import { rowHash, RowHashes } from "../src/row-hash";
import "../src/row-marks";
import { helperAnswers } from "../src/table-jobs";
import { useHelpers, type HelperThread } from "../src/table-work";
import type { Trace } from "../src/types";

let asked = 0;
/** A worker as the browser's: messages are copied, answers come later. */
function helper(): HelperThread {
  const thread: HelperThread = { onmessage: null, onerror: null, onmessageerror: null, terminate() {}, postMessage(message) { if ("piece" in (message as object)) asked++; answers(structuredClone(message)); } };
  const answers = helperAnswers((answer, handedOver) => { const sent = structuredClone(answer, { transfer: handedOver }); setTimeout(() => thread.onmessage?.({ data: sent } as MessageEvent), asked % 3 * 2); });
  return thread;
}
afterEach(() => { useHelpers(null); asked = 0; });
/** The same done alone and by helpers. */
async function both<T>(work: () => Promise<T>): Promise<[T, T]> {
  useHelpers(null);
  const alone = await work();
  useHelpers(helper, 4, 0);
  return [alone, await work()];
}
/** Long texts compared without printing them. */
const same = (one: string, other: string) => { expect(other.length).toBe(one.length); expect(other === one).toBe(true); };

const dice = (seed: number) => (sides: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % sides; };
const FILL = "a remark of some length that fills the row up so that there are several pieces of the table to be read";
const when = (minutes: number) => new Date(Date.UTC(2024, 0, 1) + minutes * 60_000).toISOString().slice(0, 19).replace("T", " ");
const table = (header: string, rows: readonly string[], name = "a.csv") => new File([[header, ...rows].join("\n") + "\n"], name, { type: "text/csv" });

describe("a date per step, by several threads", () => {
  const plan: MilestonePlan = { caseColumn: "Order", steps: ["Ordered", "Packed", "Shipped"], dayFirst: false, stepName: "Activity", timeName: "Timestamp" };
  /** Rows of orders; `lines`: how many rows an order has at most, `far`: how often one comes back much later, `blank`: how often it has no number. */
  const orders = (lines: number, far: number, blank: number) => {
    const roll = dice(11), rows: string[] = [];
    for (let order = 0; rows.length < 50_000; order++) {
      const own = far && roll(far) === 0 ? roll(order + 1) : order, id = blank && roll(blank) === 0 ? "" : `O-${own}`;
      for (let line = 1 + roll(lines); line > 0; line--) rows.push([id, when(own * 7), roll(9) ? when(own * 7 + 60 + roll(2)) : "", roll(5) ? when(own * 7 + 300) : "", roll(40) ? FILL : `"${FILL}, twice"`].join(","));
    }
    return table("Order,Ordered,Packed,Shipped,Note", rows);
  };
  it.each([["a row each", 1, 0, 0], ["several lines", 4, 0, 0], ["some that come back", 3, 50, 0], ["most that come back, some without a number", 2, 2, 30]] as const)("writes the same steps for orders of %s", async (_, lines, far, blank) => {
    const file = orders(lines, far, blank), [alone, helped] = await both(async () => (await fileWithMilestoneSteps(file, ",", plan)).text());
    expect(asked).toBeGreaterThan(1);
    same(alone, helped);
    // As the whole table written at once.
    same(withMilestoneSteps(await file.text(), ",", plan), helped);
  });
});

describe("a change history, by several threads", () => {
  const history = () => {
    const roll = dice(5), rows: string[] = [];
    for (let change = 0; change < 45_000; change++) {
      const issue = roll(9_000), field = ["status", "assignee", "priority", "summary"][roll(4)], time = roll(500) ? when(issue + change) : roll(2) ? "" : "soon";
      const value = field === "status" ? ["Open", "In Progress", "Done"][roll(3)] : field === "assignee" ? ["ann", "bob", ""][roll(3)] : field === "priority" ? ["High", "Low"][roll(2)] : `"${roll(90)}, ${FILL}"`;
      rows.push([`K-${issue}`, field, field === "priority" ? "Medium" : "", value, time, FILL].join(","));
    }
    return table("Key,Field,From,To,Changed,Note", rows);
  };
  const joined: ActivityJoin = { first: "Field", second: "To", name: "status", separator: ": " }, carry = { caseColumn: "Key", timeColumns: ["Changed"], oldColumn: "From" };
  it.each<[string, ActivityJoin]>([
    ["every field", { ...joined, name: "Activity", history: true }],
    ["one field", { ...joined, only: "status" }],
    ["one field with the others beside it", { ...joined, only: "status", history: true, carry }],
    ["one field, another as steps too, the others beside it", { ...joined, only: "status", also: ["assignee", "summary"], history: true, carry }],
  ])("writes the same for %s", async (_, join) => {
    const file = history(), [alone, helped] = await both(async () => (await fileWithJoinedActivity(file, ",", join)).text());
    expect(asked).toBeGreaterThan(1);
    same(alone, helped);
  });
  it("says what is missing", async () => {
    useHelpers(helper, 4, 0);
    await expect(fileWithJoinedActivity(history(), ",", { ...joined, second: "After" })).rejects.toThrow('The file has no "After" column.');
  });
  it("reads a plain time as before, and no other text for one", () => {
    expect(changeTime("2024-02-29 23:59:58")).toBe(Date.UTC(2024, 1, 29, 23, 59, 58));
    expect(changeTime("2024-02-29T23:59:58")).toBe(Date.UTC(2024, 1, 29, 23, 59, 58));
    expect(changeTime("2024-02-29T23:59:58Z")).toBe(Date.UTC(2024, 1, 29, 23, 59, 58));
    expect(changeTime("2024-02-29 23:59")).toBe(Date.UTC(2024, 1, 29, 23, 59));
    expect(changeTime("2024-02-xx 23:59:58")).toBeNaN();
  });
});

describe("the exports of several months, by several threads", () => {
  const HEAD = "Claim,Step,Time,Handler,Note";
  /** Rows of claims; `again`: how often a row of the month before is in this one too, `changed`: with another handler. */
  const months = (again: number, changed: number) => {
    const roll = dice(3), files: File[] = [];
    let before: string[] = [];
    for (let month = 0; month < 3; month++) {
      const rows = Array.from({ length: 24_000 }, (_, row) => {
        if (before.length && again && roll(again) === 0) { const old = before[roll(before.length)]; return changed && roll(changed) === 0 ? old.replace(/,(ann|bob),/, ",cleo,") : old; }
        return [`C-${month * 5_000 + (row >> 2)}`, ["Filed", "Checked", "Paid", "Closed"][row % 4], when(month * 44_000 + row), ["ann", "bob"][roll(2)], FILL].join(",");
      });
      files.push(table(HEAD, rows, `claims_2024-0${month + 1}.csv`));
      before = rows;
    }
    return files;
  };
  it.each([["apart", 0, 0], ["with rows in two of them", 20, 0], ["with rows that changed since", 20, 3]] as const)("puts them together the same: %s", async (_, again, changed) => {
    const files = months(again, changed), [alone, helped] = await both(async () => { const log = await combinedLogFile(files); return { text: await log.text(), info: combinedLogOf(log) }; });
    expect(asked).toBeGreaterThan(5);
    same(alone.text, helped.text);
    expect(helped.info).toEqual(alone.info);
    expect(helped.info!.files.map(({ rows }) => rows)).toEqual([24_000, 24_000, 24_000]);
    if (!again) expect(helped.text.split("\n")).toHaveLength(72_002);
    else expect(helped.info!.duplicates).toBeGreaterThan(1_000);
  });
  it("finds the cases that a later export has further on", async () => {
    const files = months(6, 2), part = (file: File) => ({ file, delimiter: ",", names: HEAD.split(","), rows: [] as string[][] });
    const parts = await Promise.all(files.map(async (file) => ({ ...part(file), rows: (await file.text()).split("\n").slice(1, 300).map((row) => row.split(",")) })));
    const [alone, helped] = await both(() => caseVersions(parts));
    expect(helped).toEqual(alone);
  });
  it("is told by the first rows of each that no file is a case", async () => {
    let read = 0;
    const files = months(0, 0).map((file) => { const text = file.text.bind(file); file.text = () => { read++; return text(); }; return file; });
    expect(await tablesByFile(files, files.map(({ name }) => name))).toBeNull();
    expect(read).toBe(0);
  });
});

it("a set of hashes knows what was put in, whatever it grew to", () => {
  const set = new RowHashes(), own = Array.from({ length: 30_000 }, (_, at) => rowHash(`row ${at}`));
  expect(set.has(own[0])).toBe(false);
  for (const hash of [0, ...own, ...own]) set.add(hash);
  expect(own.every((hash) => set.has(hash)) && set.has(0)).toBe(true);
  expect(Array.from({ length: 30_000 }, (_, at) => rowHash(`other ${at}`)).some((hash) => set.has(hash))).toBe(false);
});

it("gives the page turns while a record a line is read", async () => {
  const lines = Array.from({ length: 60_000 }, (_, at) => JSON.stringify({ id: at >> 2, step: "abcd"[at % 4], time: when(at), more: { note: FILL, at } }));
  let turns = 0, reading = true;
  const tick = () => { turns++; if (reading) setTimeout(tick, 0); };
  setTimeout(tick, 0);
  const csv = await jsonRecordsTable(new File([lines.join("\n")], "app.jsonl"));
  reading = false;
  expect((await csv!.text()).trim().split("\n")).toHaveLength(60_001);
  expect(turns).toBeGreaterThan(3);
});

describe("a value that only some cases have on a step", () => {
  const NAMES = ["Open", "Work", "Done"];
  const cases = (made: (index: number) => { hours: number; remarks: [number, number, string?][] }): Trace[] => Array.from({ length: 240 }, (_, index) => {
    const { hours, remarks } = made(index), start = Date.UTC(2024, 0, 1 + index);
    const events = [...remarks, [2, hours] as [number, number]].map(([activity, at, remark]) => ({ activity, timestamp: new Date(start + at * 3_600_000).toISOString(), resource: null, attributes: remark ? { remark } : {} }));
    return { case_id: `K-${index}`, attributes: {}, events } as unknown as Trace;
  });
  const onOpen = (traces: Trace[]) => durationStandOuts(traces, attributeBreakdowns(traces), NAMES, 50).filter(({ step }) => step === 0);
  it("does not tell of each value that only the longer cases come to have one", () => {
    // Opened without a remark; opened again with one, whichever.
    expect(onOpen(cases((index) => {
      const again = index % 4 === 0, remark = ["ann", "bob", "cleo"][(index >> 2) % 3];
      return { hours: (again ? 140 : 40) + index % 7, remarks: again ? [[0, 0], [1, 9, "x"], [0, 30, remark], [1, 35, "y"]] : [[0, 0], [1, 9, "x"]] };
    }))).toEqual([]);
  });
  it("nor of each that only the longer cases have at all", () => {
    // Who has an issue is written once that changes, which takes time, and it goes on to the next.
    const found = (slow: string | null) => { const traces = cases((index) => {
      const names = ["ann", "bob", "cleo", "dora"], at = (index >> 2) % 4, moved = index % 4 === 0;
      return { hours: (moved ? names[at] === slow ? 240 : 140 : 40) + index % 7, remarks: moved ? [[0, 0], [1, 9, names[at]], [1, 30, names[at] === slow ? slow : names[(at + 1) % 3]]] : [[0, 0], [1, 9]] };
    }); return durationStandOuts(traces, attributeBreakdowns(traces), NAMES, 50).filter(({ key }) => key === "remark"); };
    expect(found(null)).toEqual([]);
    expect(found("dora").map(({ value, others }) => [value, others])).toEqual([["dora", 45]]);
  });
  it("holds a value against the others there are", () => {
    // Half the cases are opened with a remark; those with "parts" take longer than those with "query", and these as long as those without.
    const [found, ...more] = onOpen(cases((index) => {
      const remark = index % 2 ? undefined : index % 4 ? "parts" : "query";
      return { hours: (remark === "parts" ? 100 : 40) + index % 7, remarks: [[0, 0, remark], [1, 9, "seen"]] };
    }));
    expect(more).toEqual([]);
    expect(found).toMatchObject({ key: "remark", value: "parts", cases: 60, others: 60, among: "with a remark on “Open”" });
  });
});
