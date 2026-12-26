import { afterEach, describe, expect, it, vi } from "vitest";
import { mineActiveDataset } from "../src/api";
import { requestClusterLog, type ClusterAnalysis } from "../src/clustering-workspace";
import { keptUpload, rememberKeptUpload } from "../src/kept-uploads";

// Round MN: "Open these cases" downloaded a group's cases, compressed them and sent them back (4 of 11 seconds for the
// largest group of the Road Traffic log). The backend keeps the file it wrote and the open names it.
const analysis = { analysis_id: "3", source_id: "7" } as ClusterAnalysis;
const refusal = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json" } });
const uploads = (fetch: ReturnType<typeof vi.fn>) => fetch.mock.calls.filter(([url]) => String(url).startsWith("/api/mine")).map(([, init]) => (init as RequestInit).body as FormData);
afterEach(() => vi.unstubAllGlobals());

describe("a group's cases open by the name the backend keeps them under", () => {
  it("asks for the file to be kept and remembers its name", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response("<log/>", { headers: { "X-Minera-Kept-Upload": "kept-4" } }));
    vi.stubGlobal("fetch", fetch);
    const file = await requestClusterLog(analysis, "c/1", "orders - group 2.xes");
    const asked = new URL(String(fetch.mock.calls[0][0]), "http://localhost");
    expect(asked.pathname).toBe("/api/clustering/export");
    expect(Object.fromEntries(asked.searchParams)).toEqual({ analysis_id: "3", source_id: "7", selection: "c/1", format: "xes", keep: "true", rows: "true" });
    expect([file.name, await file.text(), keptUpload(file)]).toEqual(["orders - group 2.xes", "<log/>", "kept-4"]);
    // A backend that keeps nothing: the file is sent as any other.
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<log/>")));
    expect(keptUpload(await requestClusterLog(analysis, "c/1", "orders.xes"))).toBeUndefined();
  });

  it("names the file instead of sending it, each time it is mined", async () => {
    const file = new File(["<log/>"], "orders - group 2.xes");
    rememberKeptUpload(file, "kept-4");
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => refusal(400, "no events"));
    vi.stubGlobal("fetch", fetch);
    for (let again = 0; again < 2; again++) await expect(mineActiveDataset(file)).rejects.toThrow("no events");
    for (const form of uploads(fetch)) {
      const log = form.get("log") as File;
      expect([log.name, log.size, form.get("kept_upload")]).toEqual(["orders - group 2.xes", 0, "kept-4"]);
    }
    expect(uploads(fetch)).toHaveLength(2);
  });

  it("sends the file when the backend no longer has it", async () => {
    const file = new File(["<log/>"], "orders - group 2.xes");
    rememberKeptUpload(file, "kept-4");
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => (init?.body as FormData).has("kept_upload") ? refusal(410, "the server no longer has this file") : refusal(400, "no events"));
    vi.stubGlobal("fetch", fetch);
    await expect(mineActiveDataset(file)).rejects.toThrow("no events");
    const [named, sent] = uploads(fetch);
    expect(named.get("kept_upload")).toBe("kept-4");
    expect([(sent.get("log") as File).size, sent.has("kept_upload")]).toEqual([6, false]);
    expect(keptUpload(file)).toBeUndefined();
  });
});
