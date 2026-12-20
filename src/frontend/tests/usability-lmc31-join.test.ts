import { describe, expect, it, vi } from "vitest";

// Tables over this size are not read cell by cell, and one larger than the events is not added to them (64 MB in the
// app): small here, so that an order table "larger than the events" fits a test.
vi.mock("../src/lookup-join", async (original) => ({ ...await original<typeof import("../src/lookup-join")>(), LOOKUP_LIMIT: 1000 }));

const csv = (name: string, lines: string[]) => new File([lines.join("\n") + "\n"], name, { type: "text/csv" });

describe("round LM-C31: events beside a larger order table and its customers", () => {
  it("takes the table no other table's case column names as the events", async () => {
    const { combinedLogFile, combinedLogOf } = await import("../src/combined-log");
    const events = csv("events.csv", ["order_id,activity,timestamp", ...Array.from({ length: 12 }, (_, i) => `O${100 + Math.floor(i / 3)},${["Create", "Ship", "Invoice"][i % 3]},2024-01-0${1 + Math.floor(i / 3)} 0${i % 3}:00:00`)]);
    // More orders than have events, each with a long description: the larger table, whose customer column repeats.
    const orders = csv("orders.csv", ["order_id,customer_id,description", ...Array.from({ length: 40 }, (_, i) => `O${100 + i},C${i % 3},"${"a long description of the order ".repeat(4)}${i}"`)]);
    const customers = csv("customers.csv", ["id,segment", "C0,Public", "C1,Enterprise", "C2,SMB"]);
    expect(orders.size).toBeGreaterThan(Math.max(1000, events.size));
    const joined = await combinedLogFile([events, orders, customers]);
    const info = combinedLogOf(joined)!.lookups!;
    expect(info.events).toBe("events.csv");
    expect(info.added.map(added => added.name)).toEqual(["orders.csv", "customers.csv"]);
    const lines = (await joined.text()).trimEnd().split("\n");
    expect(lines[0]).toBe("order_id,activity,timestamp,customer_id,description,segment");
    expect(lines).toHaveLength(13);
    expect(lines[4]).toMatch(/^O101,Create,2024-01-02 00:00:00,C1,"?a long description.* 1"?,Enterprise$/);
  });
});
