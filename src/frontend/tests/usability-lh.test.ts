import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LAST_LOG_MAX_BYTES, fileSizeText, forgetLastLog, markTabLog, readLastLog, restorableRoute, saveLastLog, saveLastLogState, savedAgo, storableOptions, tabLogId, type LastLogStore } from "../src/last-log";
import { Landing } from "../src/components/Landing";

function memoryStore(): LastLogStore & { map: Map<string, unknown>; puts: string[] } {
  const map = new Map<string, unknown>(), puts: string[] = [];
  return {
    map, puts,
    get: async (key) => map.get(key),
    put: async (key, value) => { puts.push(key); map.set(key, typeof value === "object" && value !== null ? { ...value } : value); },
    delete: async (key) => { map.delete(key); },
  };
}

function memorySession() {
  const map = new Map<string, string>();
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value); }, removeItem: (key: string) => { map.delete(key); } };
}

describe("the last log is kept for a reload (round LH)", () => {
  it("keeps the file with how it was opened, then its filters and view", async () => {
    const store = memoryStore();
    const file = new File(["case,activity,timestamp\n1,a,2024-01-01"], "orders.csv", { type: "text/csv" });
    const id = await saveLastLog(store, { file, miningOptions: { delimiter: ",", caseColumn: "case", onPosting: () => {} } as never }, 1000);
    expect(id).toBeTruthy();
    let kept = await readLastLog(store);
    expect(kept?.file.name).toBe("orders.csv");
    expect(kept?.miningOptions).toEqual({ delimiter: ",", caseColumn: "case" });
    expect(kept?.filters).toBeNull();
    expect(kept?.route).toBeNull();
    expect(await saveLastLogState(store, { id: id!, filters: { topVariants: 3 } as never, route: "#/view/timing" })).toBe(true);
    kept = await readLastLog(store);
    expect(kept?.filters).toEqual({ topVariants: 3 });
    expect(kept?.route).toBe("#/view/timing");
    // Filters and view are written without copying the file again.
    expect(store.puts.filter((key) => key === "file")).toHaveLength(1);
    // A state for another (older) log is ignored.
    expect(await saveLastLogState(store, { id: "old", filters: null, route: "#/view/dfg" })).toBe(false);
    expect((await readLastLog(store))?.route).toBe("#/view/timing");
    await forgetLastLog(store);
    expect(await readLastLog(store)).toBeNull();
  });

  it("does not keep logs above the upload limit, and survives a refusing browser", async () => {
    const store = memoryStore();
    const big = { name: "big.xes", size: LAST_LOG_MAX_BYTES + 1 } as File;
    expect(await saveLastLog(store, { file: big })).toBeNull();
    expect(store.map.size).toBe(0);
    const refusing: LastLogStore = { get: () => Promise.reject(new Error("blocked")), put: () => Promise.reject(new Error("quota")), delete: () => Promise.reject(new Error("blocked")) };
    expect(await saveLastLog(refusing, { file: new File(["x"], "a.csv") })).toBeNull();
    expect(await readLastLog(refusing)).toBeNull();
    await expect(forgetLastLog(refusing)).resolves.toBeUndefined();
  });

  it("restores only view routes, and only the log this tab showed", () => {
    expect(restorableRoute("#/view/timing")).toBe("#/view/timing");
    expect(restorableRoute("#/tool/declare")).toBeNull();
    expect(restorableRoute("")).toBeNull();
    expect(restorableRoute(null)).toBeNull();
    const session = memorySession();
    expect(tabLogId(session)).toBeNull();
    markTabLog("abc", session);
    expect(tabLogId(session)).toBe("abc");
    markTabLog(null, session);
    expect(tabLogId(session)).toBeNull();
    expect(storableOptions({ a: 1, b: undefined, c: () => 1 })).toEqual({ a: 1 });
  });

  it("describes the kept log on the start page", () => {
    expect(savedAgo(0, 30_000)).toBe("just now");
    expect(savedAgo(0, 5 * 60_000)).toBe("5 minutes ago");
    expect(savedAgo(0, 3600_000)).toBe("1 hour ago");
    expect(savedAgo(0, 3 * 86400_000)).toBe("3 days ago");
    expect(fileSizeText(4_300_000)).toBe("4.1 MB");
    expect(fileSizeText(52 * 1024 * 1024)).toBe("52 MB");
    expect(fileSizeText(2048)).toBe("2 KB");
    const props = { onOpenFile: () => {}, onLoadSample: () => {}, onLoadOcelSample: () => {}, onLoadResourceSample: () => {}, error: null, mining: false };
    const html = renderToStaticMarkup(createElement(Landing, { ...props, reopen: { name: "receipt.xes", detail: "4.1 MB · opened 5 minutes ago", onReopen: () => {}, onForget: () => {} } }));
    expect(html).toContain("Pick up where you left off");
    expect(html).toContain("receipt.xes");
    expect(html).toContain("Forget");
    expect(renderToStaticMarkup(createElement(Landing, props))).not.toContain("Pick up where you left off");
    expect(renderToStaticMarkup(createElement(Landing, { ...props, mining: true, reopen: { name: "r", detail: "d", onReopen: () => {}, onForget: () => {} } }))).not.toContain("Pick up where you left off");
  });
});

describe("Declare rules read in cases (round LH)", () => {
  it("says how many of the cases a rule applies to keep it", async () => {
    const { declareRuleStats } = await import("../src/components/DeclareModel");
    expect(declareRuleStats(4559, 4559)).toBe("kept in 4,559 of the 4,559 cases it applies to");
    expect(declareRuleStats(1, 1)).toBe("kept in 1 of the 1 case it applies to");
    expect(declareRuleStats(1200, 960)).toBe("kept in 960 of the 1,200 cases it applies to");
  });
});
