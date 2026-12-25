// Round NX: the cases a query or a group of similar cases finds in a big log open as a log of their own.
import { afterEach, describe, expect, it, vi } from "vitest";
import { GZIP_XES_CEILING_BYTES, mineActiveDataset } from "../src/api";
import { keptUpload, keptXesFile, rememberKeptUpload } from "../src/kept-uploads";
import { requestQueryFilter, type LogQuerySchema } from "../src/log-query";

const schema = { source_id: "7" } as LogQuerySchema, sql = "SELECT * FROM dataframe";
const refusal = (error: string) => new Response(JSON.stringify({ error }), { status: 400, headers: { "Content-Type": "application/json" } });
const uploads = (fetch: ReturnType<typeof vi.fn>) => fetch.mock.calls.filter(([url]) => String(url).startsWith("/api/mine")).map(([, init]) => (init as RequestInit).body as FormData);
const sized = (size: number) => { const file = new File(["<log/>"], "claims - group 1.xes"); Object.defineProperty(file, "size", { value: size }); return file; };
afterEach(() => vi.unstubAllGlobals());

describe("a query's cases open by the name the backend keeps them under", () => {
  it("asks for the file to be kept only to open it", async () => {
    const fetch = vi.fn(async (url: string) => new Response("<log/>", { headers: url.includes("keep=true") ? { "X-Minera-Kept-Upload": "kept-9" } : {} }));
    vi.stubGlobal("fetch", fetch);
    const file = keptXesFile(await requestQueryFilter(schema, "sqlite", sql, "cases", "xes", undefined, true), "claims - query.xes");
    expect([file.name, await file.text(), keptUpload(file)]).toEqual(["claims - query.xes", "<log/>", "kept-9"]);
    expect(keptUpload(await requestQueryFilter(schema, "sqlite", sql, "cases", "xes"))).toBeUndefined();
    expect(fetch.mock.calls.map(([url]) => new URL(url, "http://localhost").searchParams.get("keep"))).toEqual(["true", null]);
  });
});

describe("a large kept file", () => {
  it("is read above the size a request without a word on it may have", async () => {
    const fetch = vi.fn(async () => refusal("no events"));
    vi.stubGlobal("fetch", fetch);
    for (const size of [6, 268435456, 268435457]) {
      const file = sized(size);
      rememberKeptUpload(file, "kept-4");
      await expect(mineActiveDataset(file)).rejects.toThrow("no events");
    }
    expect(uploads(fetch).map(form => [form.get("kept_upload"), form.get("xes_max_decompressed_bytes")])).toEqual([
      ["kept-4", null], ["kept-4", null], ["kept-4", String(GZIP_XES_CEILING_BYTES)]]);
  });

  it("is asked for as before where the server allows less", async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => (init?.body as FormData).has("xes_max_decompressed_bytes")
      ? refusal("xes_max_decompressed_bytes 2147483648 is above the server's ceiling") : refusal("XES input exceeds the XES size limit"));
    vi.stubGlobal("fetch", fetch);
    const file = sized(300000000);
    rememberKeptUpload(file, "kept-4");
    await expect(mineActiveDataset(file)).rejects.toThrow("size limit");
    expect(uploads(fetch)).toHaveLength(2);
  });
});
