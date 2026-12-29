// Round PQ: the batches of a big log come in parts, and a big made log is downloaded compressed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { batchesOfPair, everyBatch, findBatches, readFoundBatches, wholeBatch } from "../src/batches-on-demand";
import { FoundBatchesView } from "../src/components/FoundBatches";
import { requestClusterExport } from "../src/clustering-workspace";
import { madeLogFile, ZIPPED_ABOVE } from "../src/download";
import { UTC_CLOCK } from "../src/log-clock";
import { requestQueryFilter, type LogQuerySchema } from "../src/log-query";
import { preparedXesBlob } from "../src/preparation-workspace";
import { transformedXesBlob, type TransformationRun } from "../src/transformation-workspace";
import type { MineraExport } from "../src/types";

afterEach(() => { vi.unstubAllGlobals(); });

const batch = (at: number, events = 2, cases = 2) => ({ start: at, complete: at + 60, event_count: events, case_count: cases, events: Array.from({ length: Math.min(events, 50) }, (_, i) => [`k${i % cases}`, at + i]).flat() });
const outline = (more: Record<string, unknown> = {}) => ({
  family: "BATCH_OUTLINE", source_id: "4", batch_count: 31, event_count: 130, nobodys: 2, untimed: 1, outside: 0, first: 100, last: 9000, names: ["Check", "Ann", "Bob"],
  pairs: [0, 1, 30, 128, 0, 2, 1, 2], batches: [Array.from({ length: 20 }, (_, i) => batch(100 * i, i === 0 ? 70 : 2)), [batch(5000)]], ...more,
});
/** Answers each request by its address, and says which came. */
const answers = (reply: (url: string) => unknown) => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { asked.push(url); const answer = reply(url); return answer instanceof Response ? answer : new Response(JSON.stringify(answer)); }));
  return asked;
};

describe("Batches of a big log", () => {
  it("reads the counts of every pair and the first batches", () => {
    const found = readFoundBatches(outline());
    expect(found.pairs).toEqual([{ activity: "Check", resource: "Ann", batches: 30, events: 128 }, { activity: "Check", resource: "Bob", batches: 1, events: 2 }]);
    expect(found.read.get(0)).toHaveLength(20);
    expect(found.read.get(0)?.[0]).toMatchObject({ events: 70, cases: 2, start: 0, complete: 60 });
    expect(found.read.get(0)?.[0].listed).toHaveLength(50);
    expect(() => readFoundBatches({ ...outline(), pairs: [0, 1, 30] })).toThrow("cannot be read");
    expect(() => readFoundBatches({ error: "x" })).toThrow("cannot be read");
  });
  it("shows them with what was left out", () => {
    const html = renderToStaticMarkup(createElement(FoundBatchesView, { found: readFoundBatches(outline()), clock: UTC_CLOCK }));
    expect(html).toContain("31 batches of 130 events in 2 step-and-person pairs");
    expect(html).toContain("2 more are left out");
    expect(html).toContain("1 event without a readable time is not looked at");
    expect(html).toContain("70 events");
    expect(html).toContain("Download all batches as CSV");
  });
  it("reads more batches of a pair only when they are looked at", async () => {
    const asked = answers((url) => url.includes("pair=0") ? { batches: Array.from({ length: 10 }, (_, i) => batch(3000 + i)) } : outline());
    const found = await findBatches({} as MineraExport, "4", undefined, [0, 9999]);
    expect(await batchesOfPair(found, 0, 20)).toHaveLength(20);
    expect(asked).toHaveLength(1);
    expect(await batchesOfPair(found, 0, 30)).toHaveLength(30);
    expect(await batchesOfPair(found, 0, 30)).toHaveLength(30);
    expect(asked).toHaveLength(2);
    for (const part of ["from=0", "to=9999", "pair=0", "skip=20", "limit=10"]) expect(asked[1]).toContain(part);
  });
  it("reads a long batch whole, all of them as a file, and says why it cannot", async () => {
    const found = readFoundBatches(outline());
    let asked = answers(() => ({ batch: { ...batch(0, 3, 3), event_count: 3 } }));
    expect((await wholeBatch(found, 0, 0)).listed.map(({ caseId }) => caseId)).toEqual(["k0", "k1", "k2"]);
    expect(asked[0]).toContain("pair=0&batch=0");
    asked = answers(() => new Response("batch,activity,resource,case,time\n", { headers: { "Content-Type": "text/csv" } }));
    expect(await (await everyBatch(found)).text()).toContain("batch,activity");
    expect(asked[0]).toContain("list=csv");
    answers(() => new Response(JSON.stringify({ error: "the source log changed" }), { status: 409 }));
    await expect(everyBatch(found)).rejects.toThrow("the source log changed");
  });
});

describe("Made logs", () => {
  const zipped = () => new Response(new Uint8Array([31, 139]), { headers: { "Content-Type": "application/gzip" } });
  it("are downloaded compressed where the page does not hold them", async () => {
    const asked = answers(zipped);
    const split = await transformedXesBlob({ transformed_xes: null, transformed_xes_deferred: true, request_url: "/api/label-splitting?source_id=4" } as unknown as TransformationRun);
    expect(asked[0]).toBe("/api/label-splitting?source_id=4&output=log&gzip=true");
    expect(madeLogFile("split", split)).toBe("split.xes.gz");
    await preparedXesBlob({ request_url: "/api/log-util?source_id=4" }, { id: "training", xes: null, xes_deferred: true } as never);
    expect(asked[1]).toBe("/api/log-util?source_id=4&output=training&gzip=true");
  });
  it("are compressed only where they are large: a query's cases, a group's cases", async () => {
    const asked = answers(zipped);
    const schema = (events: number) => ({ source_id: "4", event_count: events }) as LogQuerySchema;
    await requestQueryFilter(schema(ZIPPED_ABOVE), "sqlite", "SELECT 1", "cases", "xes");
    await requestQueryFilter(schema(ZIPPED_ABOVE + 1), "sqlite", "SELECT 1", "cases", "xes");
    await requestQueryFilter(schema(ZIPPED_ABOVE + 1), "sqlite", "SELECT 1", "cases", "json");
    await requestQueryFilter(schema(ZIPPED_ABOVE + 1), "sqlite", "SELECT 1", "cases", "xes", undefined, true);
    expect(asked.map((url) => url.includes("gzip=true"))).toEqual([false, true, false, false]);
    const groups = { analysis_id: "a", source_id: "4", cases: [{ event_count: 10 }, { event_count: ZIPPED_ABOVE + 1 }], result: { family: "PROFILE_CLUSTERING", clusters: [[0], [1]] } } as never;
    await requestClusterExport(groups, "p:0", "xes");
    await requestClusterExport(groups, "p:1", "xes");
    expect(asked.slice(4).map((url) => url.includes("gzip=true"))).toEqual([false, true]);
  });
  it("are opened, or saved from what the page holds, as before", async () => {
    const asked = answers(() => new Response("<log/>", { headers: { "Content-Type": "application/xml" } }));
    const run = { transformed_xes: "<log/>", request_url: "/api/label-splitting?source_id=4" } as unknown as TransformationRun;
    expect(madeLogFile("split", await transformedXesBlob(run))).toBe("split.xes");
    expect(asked).toHaveLength(0);
    await transformedXesBlob(run, undefined, true);
    expect(asked[0]).toBe("/api/label-splitting?source_id=4&output=log&keep=true&table=true");
  });
});
