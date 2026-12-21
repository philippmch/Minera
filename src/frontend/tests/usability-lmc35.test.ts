import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fetchXes, xesExportQuery } from "../src/api";
import { XES_GZIP_DEFAULT_EVENTS, XesButton } from "../src/components/EventLogView";

afterEach(() => vi.unstubAllGlobals());

describe("round LM-C35: the XES download", () => {
  it("asks for the fast gzip only when the download is compressed", () => {
    expect(xesExportQuery({ compress: true, compressFast: true })).toBe("xes_compress=true&xes_compress_fast=true");
    expect(xesExportQuery({ compress: false, compressFast: true })).toBe("xes_compress=false");
    expect(xesExportQuery({ compressFast: true })).toBe("");
    // Without it, Python's level 9 as before.
    expect(xesExportQuery({ compress: true })).toBe("xes_compress=true");
  });

  it("sends the app's settings with the fast gzip", async () => {
    const payload = new Blob(["gz"], { type: "application/gzip" });
    const fetch = vi.fn(async (_path: string) => ({ ok: true, blob: async () => payload }));
    vi.stubGlobal("fetch", fetch);
    await expect(fetchXes({ variant: "line_by_line", compress: true, keepOffsets: true, standardRoles: true, compressFast: true })).resolves.toBe(payload);
    expect(fetch.mock.calls[0][0]).toBe("/api/xes?xes_export_variant=line_by_line&xes_compress=true&xes_keep_offsets=true&xes_standard_roles=true&xes_compress_fast=true");
  });

  it("ticks gzip for a big log, not for a small one", () => {
    const ticked = (events: number) => /<input type="checkbox" checked=""/.test(renderToStaticMarkup(createElement(XesButton, { dataset: "log.csv", events })));
    expect(ticked(XES_GZIP_DEFAULT_EVENTS)).toBe(true);
    expect(ticked(1_057_687)).toBe(true);
    expect(ticked(XES_GZIP_DEFAULT_EVENTS - 1)).toBe(false);
    expect(ticked(0)).toBe(false);
    expect(renderToStaticMarkup(createElement(XesButton, { dataset: "log.csv", events: 5 }))).toContain("ProM, Disco and pm4py read it");
  });
});
