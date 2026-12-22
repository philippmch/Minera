import { describe, expect, it } from "vitest";
import { guessCsvRoles } from "../src/csv-column-guess";
import { doubledRows, fileWithRowsOnce, repeatsEvents, worthSaying } from "../src/csv-doubled-rows";
import { fileWithIdsAlike, idAlike, idSpellings } from "../src/csv-id-spellings";
import { keepStepsTogether, stepsReadTogether } from "../src/csv-step-marks";
import { LAST_LOG_MAX_BYTES, readLastLog, saveLastLog, type LastLogStore } from "../src/last-log";

const csv = (text: string, name = "orders.csv") => new File([text], name, { type: "text/csv" });
const store = (): LastLogStore => { const kept = new Map<string, unknown>(); return { get: async (key) => kept.get(key), put: async (key, value) => { kept.set(key, value); }, delete: async (key) => { kept.delete(key); } }; };

describe("rows an export holds twice (LM-C79)", () => {
  const file = csv("id,step,time\n1,A,2025-01-01\n1,B,2025-01-02\n1,A,2025-01-01\n2,A,2025-01-03\n");
  it("counts them and reads each once", async () => {
    expect(await doubledRows(file)).toEqual({ again: 1, rows: 4 });
    const once = await fileWithRowsOnce(file, file);
    expect(await once.text()).toBe("id,step,time\n1,A,2025-01-01\n1,B,2025-01-02\n2,A,2025-01-03\n");
    expect(stepsReadTogether(once)).toEqual({ apart: file, text: "1 row that says the same as an earlier one is left out." });
  });
  it("looks at the rows only where steps repeat at the same moment", () => {
    const event = (activity: number, timestamp: string) => ({ activity, timestamp });
    expect(repeatsEvents([{ events: [event(0, "a"), event(0, "a"), event(1, "b")] }])).toBe(true);
    // The same step later, or another at the same moment, is a log's own.
    expect(repeatsEvents([{ events: [event(0, "a"), event(1, "a"), event(0, "b")] }])).toBe(false);
    expect(worthSaying({ again: 1, rows: 1000 })).toBe(false);
  });
});

describe("cases whose ids differ in spelling (LM-C79)", () => {
  it("knows what is one id and what is not", () => {
    expect(new Set(["ORD-1000", "ord-1000 ", " Ord-1000"].map(idAlike)).size).toBe(1);
    expect(idAlike("0000004711")).toBe(idAlike("4711"));
    expect(new Set(["ORD-1000", "ORD-0100", "ORD 1000", "A0", "A"].map(idAlike)).size).toBe(5);
  });
  it("reads each case under the spelling used most, and can go back", async () => {
    const found = idSpellings(["ORD-1", "ord-1", "ORD-1 ", "ORD-2"], [2, 1, 5, 3])!;
    expect(found).toMatchObject({ cases: 1, example: ["ORD-1", "ord-1"] });
    const file = csv('id,step\nORD-1,A\nord-1,B\nORD-1 ,"C, too"\nORD-2,A\n'), read = await fileWithIdsAlike(file, ",", "id", found, file);
    expect((await read.text()).split("\n").map((row) => row.split(",")[0])).toEqual(["id", "ORD-1", "ORD-1", "ORD-1", "ORD-2", ""]);
    expect(stepsReadTogether(read)).toMatchObject({ apart: file, back: "Keep them apart" });
    expect(idSpellings(["1", "2", "3"], [1, 1, 1])).toBeNull();
  });
});

describe("going back after a reload (LM-C79)", () => {
  it("keeps the file a log was read together from", async () => {
    const kept = store(), apart = csv("a,b\n1,2\n"), file = csv("a,b\n1,3\n");
    keepStepsTogether(file, { apart, text: "read together" });
    await saveLastLog(kept, { file, apart: { file: apart, text: "read together" } });
    expect((await readLastLog(kept))?.apart).toEqual({ file: apart, text: "read together" });
    const large = Object.defineProperty(csv("x"), "size", { value: LAST_LOG_MAX_BYTES + 1 });
    await saveLastLog(kept, { file, apart: { file: large, text: "read together" } });
    expect((await readLastLog(kept))?.apart).toBeUndefined();
  });
});

it("guesses transactionId as the case, and never a column of UUIDs as the step", () => {
  const uuid = (n: number) => `267bf830-f7d4-5c37-6f2c-${String(n).padStart(12, "0")}`;
  const rows = [0, 1, 2, 0, 1, 2].map((n, at) => [at < 3 ? "Open SAP" : "Post invoice", `2025-03-03T08:0${at}:00`, `R${n % 2}`, uuid(n)]);
  expect(guessCsvRoles(["message", "timeStamp", "robotName", "transactionId"], rows)).toMatchObject({ caseColumn: "transactionId", activityColumn: "message", timestampColumn: "timeStamp" });
});
