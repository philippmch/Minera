// Round MH: the Timing view asks for the spectrum alone.
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultTimingForm, runTimingDiscovery, type TimingDiscovery } from "../src/timing-discovery";
import { parseNativeJson } from "../src/native-json";
import type { LogQuerySchema } from "../src/log-query";
import raw from "./fixtures/timing-discovery-spectrum-log.json?raw";

afterEach(() => { vi.unstubAllGlobals(); });

const full = parseNativeJson(raw) as TimingDiscovery;
const spectrum = full.result.performance_spectrum!;
const source = { source_id: full.source_id, case_count: 80, event_count: 320 } as LogQuerySchema;
// The answer to spectrum_only=true: no log analysis, the native spectrum and the source's counts.
const alone = {
  family: full.family, method: full.method, variant: full.variant, source_id: full.source_id, dataset: full.dataset,
  source: { case_count: 80, event_count: 320 }, result: null, result_error: null,
  native_result: {
    activities: spectrum.activities, observations: spectrum.observations, variant: "LOG", variant_index: 3,
    activity_attribute: spectrum.activity_attribute, timestamp_attribute: spectrum.timestamp_attribute, case_id_attribute: spectrum.case_id_attribute,
  },
};
const form = () => Object.assign(defaultTimingForm("spectrum"), { pattern: spectrum.activities.join(",") });

describe("the Timing view's spectrum", () => {
  it("asks for the spectrum alone and draws the same spectrum from the native answer", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(alone)));
    vi.stubGlobal("fetch", fetch);
    const run = await runTimingDiscovery("spectrum", form(), source);
    const [url] = fetch.mock.calls[0] as unknown as [string];
    expect(url).toContain("spectrum_only=true");
    expect(run.value.result.performance_spectrum).toEqual(spectrum);
    expect(run.value.result.trace_count).toBe(80);
    expect(run.value.result.event_count).toBe(320);
    expect(JSON.parse(run.raw).result).toBeNull();
    expect(run.tables.some(table => table.rows.length > 0)).toBe(true);
  });
  it("offers the complete answer for downloads, asked without spectrum_only", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(alone))));
    const run = await runTimingDiscovery("spectrum", form(), source);
    expect(run.complete?.path).toContain("/api/discover-timing?");
    expect(run.complete?.path).not.toContain("spectrum_only");
    expect(run.complete?.path).toContain("spectrum_activities=");
  });
  it("still reads a full answer from a server that answers in full", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(raw)));
    const run = await runTimingDiscovery("spectrum", form(), source);
    expect(run.value.result.performance_spectrum).toEqual(spectrum);
    expect(run.raw).toBe(raw);
  });
  it("refuses a spectrum-alone answer for another source", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ...alone, source: { case_count: 81, event_count: 320 } }))));
    await expect(runTimingDiscovery("spectrum", form(), source)).rejects.toThrow(/source/);
  });
  it("leaves spectrum_only out of batch requests", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ error: "stop here" }), { status: 400 }));
    vi.stubGlobal("fetch", fetch);
    await expect(runTimingDiscovery("batches", defaultTimingForm("batches"), source)).rejects.toThrow();
    const [url] = fetch.mock.calls[0] as unknown as [string];
    expect(url).not.toContain("spectrum_only");
  });
});
