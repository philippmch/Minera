import {afterEach, describe, expect, it, vi} from "vitest";
import {MAX_LOG_BYTES, MAX_UPLOAD_BYTES, mineActiveDataset, uploadTooLargeMessage} from "../src/api";

afterEach(() => vi.unstubAllGlobals());

describe("upload size limit", () => {
  it("matches the server's limits and suggests gzip", () => {
    expect(MAX_UPLOAD_BYTES).toBe(128 * 1024 * 1024);
    expect(MAX_LOG_BYTES).toBe(1024 * 1024 * 1024);
    expect(uploadTooLargeMessage()).toContain("1 GiB");
    expect(uploadTooLargeMessage()).toContain(".xes.gz");
    expect(uploadTooLargeMessage(200 * 1024 * 1024)).toContain("(200.0 MiB)");
  });

  it("refuses an oversized file before uploading it", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    // Round LM-C6: a CSV or XES log over the limit is compressed first; another file is refused as it stands.
    const file = new File(["x"], "big.json");
    Object.defineProperty(file, "size", {value: MAX_LOG_BYTES + 1});
    await expect(mineActiveDataset(file)).rejects.toThrow("1 GiB limit");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("names the limit when the server answers 413", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", {status: 413})));
    await expect(mineActiveDataset(new File(["x"], "log.xes"))).rejects.toThrow("1 GiB limit");
  });
});
