import { afterEach, describe, expect, it, vi } from "vitest";
import { dropMineAhead, GZIP_XES_CEILING_BYTES, mineActiveDataset, startMineAhead } from "../src/api";
import type { MineraExport } from "../src/types";

// Round NZ: a large XES log was packed in the browser before it was sent (483 MB: 3.6 s of nothing to see). It goes as it
// is now, and asks for the size the server reads of a packed one.
const analysis = { dataset: "claims.xes", generator: "minera", trace_count: 1, event_count: 1, log_attributes: {}, activities: [], edges: [], variants: [] } as unknown as MineraExport;
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", ...headers } });

function backend(refuses: (form: FormData) => string | undefined = () => undefined) {
  const mines: FormData[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^.*\/api\//, "");
    if (path.startsWith("mine-progress")) return json({ family: "MINE_PROGRESS", running: false });
    if (path.startsWith("cancel-mine")) return json({ family: "ACTIVE_SOURCE_CANCEL", canceled: true, active_source_id: null });
    const form = init?.body as FormData, error = refuses(form);
    mines.push(form);
    if (error) return json({ error }, 400);
    return form.has("mine_ahead") ? json({ family: "MINED_AHEAD" }) : json(analysis, 200, { "X-Minera-Kept-Upload": `kept-${mines.length}` });
  }));
  return mines;
}
const MIB = 2 ** 20, ceiling = String(GZIP_XES_CEILING_BYTES);
const log = (name: string, size: number) => Object.defineProperty(new File(["<log/>"], name), "size", { value: size });
const told = (form: FormData) => [(form.get("log") as File).name, form.get("xes_max_decompressed_bytes"), form.has("kept_upload")];

afterEach(async () => { await dropMineAhead(); vi.unstubAllGlobals(); });

describe("a large XES log", () => {
  it("is sent as it is and may be as large as a packed one", async () => {
    const mines = backend(), file = log("claims.xes", 483 * MIB);
    await mineActiveDataset(file);
    // A filter names the file and reads as much of it, so the server takes what it read before.
    await mineActiveDataset(file, { topVariants: 5 });
    expect(mines.map(told)).toEqual([["claims.xes", ceiling, false], ["claims.xes", ceiling, true]]);
  });

  it("asks for nothing more when it is within what every request may read, nor does a table", async () => {
    const mines = backend();
    await mineActiveDataset(log("claims.xes", 200 * MIB));
    await mineActiveDataset(log("claims.csv", 483 * MIB));
    await mineActiveDataset(log("claims.xes", 483 * MIB), { xesMaxDecompressedBytes: 500 * MIB });
    expect(mines.map(told)).toEqual([["claims.xes", null, false], ["claims.csv", null, false], ["claims.xes", String(500 * MIB), false]]);
  });

  it("is mined ahead with the same size", async () => {
    const mines = backend();
    await startMineAhead(log("claims.xes", 483 * MIB), {});
    expect(mines.map(form => [...told(form), form.has("mine_ahead")])).toEqual([["claims.xes", ceiling, false, true]]);
  });

  it("asks again without it where the server was started with less", async () => {
    const mines = backend(form => form.has("xes_max_decompressed_bytes") ? `xes_max_decompressed_bytes ${ceiling} is above the server's ceiling` : undefined);
    await mineActiveDataset(log("claims.xes", 483 * MIB));
    expect(mines.map(told)).toEqual([["claims.xes", ceiling, false], ["claims.xes", null, false]]);
  });
});
