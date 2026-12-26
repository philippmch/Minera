import { afterEach, describe, expect, it, vi } from "vitest";
import ocpn from "./fixtures/ocel-execution-ocpn.json";
import { defaultOcelPlayout, requestExecutionPlayout } from "../src/ocel-execution";
import { playoutNote } from "../src/ocel-execution-summary";
import { isOcelPlayoutResult, type OcelPlayoutResult } from "../src/types";

describe("round OK: simulating an object-centric Petri net", () => {
  afterEach(() => vi.unstubAllGlobals());
  const file = new File(['{"events":[],"objects":[]}'], "orders.json", { type: "application/json" });
  const answers = (value: unknown) => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(value)));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };

  it("searches for five seconds and takes runs drawn at random after that, with one request", async () => {
    const fetch = answers({ ...ocpn, sampled_runs: 100 });
    // Round OL: a search only where one of its settings is chosen.
    const form = defaultOcelPlayout();
    const run = await requestExecutionPlayout(file, { ...form, integers: { ...form.integers, max_bindings_per_activity: "1" } });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toContain("within_seconds=5&sample_runs=true");
    expect((run.result as OcelPlayoutResult).sampled_runs).toBe(100);
  });

  it("draws none where somebody chose how events bind their objects", async () => {
    const fetch = answers({ ...ocpn, event_binding: "reference" });
    await requestExecutionPlayout(file, { ...defaultOcelPlayout(), binding: "reference" });
    expect(fetch.mock.calls[0][0]).not.toContain("sample_runs");
  });

  it("takes only a whole number of runs", () => {
    for (const sampled_runs of [0, -1, 1.5, "100"]) expect(isOcelPlayoutResult({ ...ocpn, sampled_runs })).toBe(false);
    expect(isOcelPlayoutResult({ ...ocpn, sampled_runs: 1 })).toBe(true);
  });

  it("says which runs the simulated log has", () => {
    expect(playoutNote({})).toBe("");
    expect(playoutNote({ partial_sequences: 1 })).toContain("this is the first one.");
    expect(playoutNote({ partial_sequences: 1200 })).toContain("these are the first 1,200.");
    expect(playoutNote({ sampled_runs: 100 })).toContain("No run through the whole model was found, so these are 100 runs drawn at random");
  });
});
