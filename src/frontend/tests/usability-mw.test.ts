import { afterEach, describe, expect, it, vi } from "vitest";
import { dropMineAhead, mineActiveDataset, startMineAhead, type MineOptions } from "../src/api";
import { expandCompactAnalysis } from "../src/compact-analysis";
import { keptUpload, sentUpload } from "../src/kept-uploads";
import { readiedTable, readyTableAhead, type TableToOpen } from "../src/readied-table";
import type { MineraExport } from "../src/types";

// Round MW: half a million events took 5 s from "Open", and each filter sent the whole file again. A big table is mined
// while its columns are being checked, and a filter names the file the backend has.
const analysis = (dataset: string) => ({ dataset, generator: "minera", trace_count: 1, event_count: 1, log_attributes: {}, activities: [], edges: [], variants: [] }) as unknown as MineraExport;
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", ...headers } });
const table = (rows: string, name = "orders.csv") => new File([`Order,Step,When\n${rows}`], name, { type: "text/csv" });
const options: MineOptions = { caseColumn: "Order", activityColumn: "Step", timestampColumn: "When", delimiter: "," };
interface Call { path: string; form: FormData; signal?: AbortSignal | null }

/** A backend that mines, keeps uploads and logs mined ahead; `answers` says what each kind of mine gets instead. */
function backend(answers: { named?: () => Response; taken?: () => Response; ahead?: () => Promise<Response> } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^.*\/api\//, "");
    if (path.startsWith("mine-progress")) return json({ family: "MINE_PROGRESS", running: false });
    const form = init?.body as FormData;
    calls.push({ path, form, signal: init?.signal });
    if (path.startsWith("cancel-mine")) return json({ family: "ACTIVE_SOURCE_CANCEL", canceled: true, active_source_id: null });
    if (form.has("mine_ahead")) return answers.ahead ? answers.ahead() : json({ family: "MINED_AHEAD" });
    if (form.has("mined_ahead") && answers.taken) return answers.taken();
    if (form.has("kept_upload") && answers.named) return answers.named();
    return json(analysis("orders.csv"), 200, form.has("mined_ahead") || form.has("keep_upload") ? { "X-Minera-Kept-Upload": `kept-${calls.length}` } : {});
  }));
  return calls;
}
const sent = (call: Call) => { const log = call.form.get("log") as File; return [log.name, log.size > 0, ...["keep_upload", "kept_upload", "mine_ahead", "mined_ahead"].filter(name => call.form.has(name))]; };
const settled = () => new Promise(resolve => setTimeout(resolve, 20));
const gone = () => json({ error: "the server no longer has this file" }, 410);

afterEach(async () => { await dropMineAhead(); vi.unstubAllGlobals(); });

describe("a filter names the file the backend has", () => {
  it("sends a file once", async () => {
    const calls = backend(), file = table("1,Place,2024-01-01\n");
    await mineActiveDataset(file, options);
    await mineActiveDataset(file, { ...options, topVariants: 5 } as MineOptions);
    await mineActiveDataset(file, options);
    expect(calls.map(sent)).toEqual([["orders.csv", true, "keep_upload"], ["orders.csv", false, "kept_upload"], ["orders.csv", false, "kept_upload"]]);
    expect(calls[1].form.get("kept_upload")).toBe("kept-1");
    // It is not one of the files the backend wrote itself, which open without a look through their text.
    expect([sentUpload(file)?.name, keptUpload(file)]).toEqual(["orders.csv", undefined]);
  });

  it("sends it again when the backend has let it go", async () => {
    const calls = backend({ named: gone }), file = table("1,Place,2024-01-01\n");
    await mineActiveDataset(file, options);
    await mineActiveDataset(file, options);
    expect(calls.map(sent)).toEqual([["orders.csv", true, "keep_upload"], ["orders.csv", false, "kept_upload"], ["orders.csv", true, "keep_upload"]]);
  });

  it("asks nothing of the kind for a table of literal cells", async () => {
    const calls = backend(), file = new File(["{}"], "orders.json");
    await mineActiveDataset(file, { miningInputFormat: "table" } as MineOptions);
    expect(calls.map(sent)).toEqual([["orders.json", true]]);
  });
});

describe("a log mined while its columns are being checked", () => {
  it("is taken by the open of the same table with the same columns", async () => {
    const calls = backend(), rows = "1,Place,2024-01-01\n2,Pay,2024-01-02\n";
    await startMineAhead(table(rows), options);
    // The open reads the picked file again, so its table is another File of the same bytes.
    const opened = table(rows), posting = vi.fn();
    const result = await mineActiveDataset(opened, { ...options, miningRequestId: "00000000-0000-4000-8000-000000000001", onPosting: posting });
    expect((result as MineraExport).dataset).toBe("orders.csv");
    expect(calls.map(sent)).toEqual([["orders.csv", true, "keep_upload", "mine_ahead"], ["orders.csv", false, "mined_ahead"]]);
    expect([...calls[1].form.keys()].sort()).toEqual(["log", "mined_ahead", "mining_request_id"]);
    expect(calls[1].form.get("mined_ahead")).toBe(calls[0].form.get("mining_request_id"));
    expect(calls[1].form.get("mining_request_id")).toBe("00000000-0000-4000-8000-000000000001");
    expect(posting).toHaveBeenCalledTimes(1);
    // Its filters name the upload.
    await mineActiveDataset(opened, options);
    expect(sent(calls[2])).toEqual(["orders.csv", false, "kept_upload"]);
  });

  it("is waited for while it is still being mined", async () => {
    let finish = (_: Response) => {};
    const calls = backend({ ahead: () => new Promise(resolve => { finish = resolve; }) });
    const mining = startMineAhead(table("1,Place,2024-01-01\n"), options);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await mineActiveDataset(table("1,Place,2024-01-01\n"), options);
    expect(sent(calls[1])).toEqual(["orders.csv", false, "mined_ahead"]);
    // Its own request must not be cut: the backend would stop the mine.
    expect(calls[0].signal?.aborted).toBe(false);
    finish(json({ family: "MINED_AHEAD" }));
    await mining;
  });

  for (const [what, other, read] of [["another file", "1,Ship,2024-01-01\n", options], ["other columns", "1,Place,2024-01-01\n", { ...options, resourceColumn: "Step" }]] as const)
    it(`makes way for ${what}`, async () => {
      const calls = backend();
      await startMineAhead(table("1,Place,2024-01-01\n"), options);
      await mineActiveDataset(table(other), read);
      const [ahead, canceled, mined] = calls;
      expect(canceled.path).toBe(`cancel-mine?request_id=${ahead.form.get("mining_request_id")}`);
      expect(sent(mined)).toEqual(["orders.csv", true, "keep_upload"]);
    });

  it("is sent as any other when the backend no longer has it, or could not mine it", async () => {
    const calls = backend({ taken: gone });
    await startMineAhead(table("1,Place,2024-01-01\n"), options);
    await mineActiveDataset(table("1,Place,2024-01-01\n"), options);
    expect(calls.map(call => call.path.replace(/\?.*/, ""))).toEqual(["mine", "mine", "cancel-mine", "mine"]);
    const failed = backend({ ahead: async () => json({ error: "no room" }, 400) });
    await startMineAhead(table("1,Place,2024-01-01\n"), options);
    await mineActiveDataset(table("1,Place,2024-01-01\n"), options);
    expect(failed.map(sent)).toEqual([["orders.csv", true, "keep_upload", "mine_ahead"], ["orders.csv", true, "keep_upload"]]);
  });

  it("is let go when the columns change or the picker closes", async () => {
    const calls = backend();
    await startMineAhead(table("1,Place,2024-01-01\n"), options);
    await startMineAhead(table("1,Place,2024-01-01\n"), { ...options, resourceColumn: "Step" });
    await dropMineAhead();
    await dropMineAhead();
    await settled();
    expect(calls.map(call => call.path.replace(/\?.*/, "")).sort()).toEqual(["cancel-mine", "cancel-mine", "mine", "mine"]);
  });
});

describe("a table readied ahead", () => {
  const rows = "1,Place,1704103200\n1,Ship,1704189600\n", sample = `Order,Step,When\n${rows}`;
  const toOpen = (file: File, change: Partial<TableToOpen> = {}): TableToOpen => ({ file, picked: file, options, miningOptions: options, header: "Order,Step,When", sample, delimiter: ",", joinSteps: true, ...change });

  it("is the one the open asks for, once", async () => {
    const file = table(rows), ahead = await readyTableAhead(toOpen(file), () => true);
    expect(await ahead!.file.text()).toContain("2024-01-01T10:00:00");
    const opened = await readiedTable(toOpen(file, { options: { ...options, miningRequestId: "00000000-0000-4000-8000-000000000001" } }));
    expect(opened).toBe(ahead);
    const again = await readiedTable(toOpen(file));
    expect(again).not.toBe(ahead);
    expect(await again!.file.text()).toBe(await ahead!.file.text());
  });

  it("is readied anew for other columns or another file picked", async () => {
    const file = table(rows), ahead = await readyTableAhead(toOpen(file), () => true);
    expect(await readiedTable(toOpen(file, { options: { ...options, resourceColumn: "Step" } }))).not.toBe(ahead);
    const next = await readyTableAhead(toOpen(file), () => true);
    expect(await readiedTable(toOpen(file, { picked: table(rows) }))).not.toBe(next);
    expect(await readyTableAhead(toOpen(file), () => false)).toBeNull();
  });
});

it("reads the handovers between resources written by columns", () => {
  const value = { resources: { total_handovers: 6, resources: [], handovers: { rows: 3, columns: { source: { runs: [0, 2, 1, 1] }, target: [0, 1, 0], count: [1, 2, 3] } } } };
  expandCompactAnalysis(value);
  expect(value.resources.handovers).toEqual([{ source: 0, target: 0, count: 1 }, { source: 0, target: 1, count: 2 }, { source: 1, target: 0, count: 3 }]);
});
