import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import ocpn from "./fixtures/ocel-execution-ocpn.json";
import { OcelWorkspaceHub } from "../src/components/OcelWorkspaceHub";
import { fileSha256 } from "../src/file-digest";
import { hashHere, useHashHelper, type HashThread } from "../src/file-hash";
import { requestOcelAnalysis } from "../src/ocel-analysis";
import { requestOcelPreparation } from "../src/ocel-preparation";
import { syncScrollableFocus } from "../src/scrollable-focus";
import { defaultOcelPlayout, playsLikeLog, requestExecutionPlayout, type OcelPlayoutForm } from "../src/ocel-execution";
import { playoutNote } from "../src/ocel-execution-summary";
import { isOcelPlayoutResult, type OcelDiscoveryResult, type OcelPlayoutResult } from "../src/types";

describe("round OL: a simulated log like the one it comes from", () => {
  afterEach(() => vi.unstubAllGlobals());
  const file = new File(['{"events":[],"objects":[]}'], "orders.json", { type: "application/json" });
  const asked = async (form: OcelPlayoutForm) => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ ...ocpn, sampled_runs: 20, times_from_log: true })));
    vi.stubGlobal("fetch", fetch);
    const run = await requestExecutionPlayout(file, form);
    expect(fetch).toHaveBeenCalledTimes(1);
    return { query: new URL(fetch.mock.calls[0][0], "http://localhost").searchParams, result: run.result as OcelPlayoutResult };
  };

  it("is asked for where no setting of the search is chosen", async () => {
    const plain = defaultOcelPlayout();
    const { query, result } = await asked(plain);
    expect(query.get("like_log")).toBe("true");
    expect(query.has("within_seconds") || query.has("sample_runs")).toBe(false);
    expect(result.times_from_log).toBe(true);
    // The number of runs and the seed go along.
    const chosen = await asked({ ...plain, integers: { ...plain.integers, max_traces: "20", seed: "3" } });
    expect([chosen.query.get("like_log"), chosen.query.get("max_traces"), chosen.query.get("seed")]).toEqual(["true", "20", "3"]);
  });

  it("gives way to every setting of the search", () => {
    const plain = defaultOcelPlayout();
    expect(playsLikeLog(plain) && playsLikeLog({ ...plain, model: "causal_net", discovery: "dfg", activity: "x" })).toBe(true);
    const searched: Partial<OcelPlayoutForm>[] = [
      { binding: "reference" }, { objects: '{"orders":["o1"]}' }, { initial: '{"orders":[1]}' }, { final: '{"orders":[1]}' },
      { integers: { ...plain.integers, max_states: "5" } }, { integers: { ...plain.integers, max_traces: "0" } },
      { numbers: { ...plain.numbers, event_interval: "60" } }, { switches: { ...plain.switches, return_traces: "false" } },
    ];
    for (const change of searched) expect(playsLikeLog({ ...plain, ...change }), JSON.stringify(change)).toBe(false);
  });

  it("is described in a sentence", () => {
    expect(playoutNote({ sampled_runs: 100, times_from_log: true })).toContain("It holds 100 runs drawn at random");
    expect(playoutNote({ sampled_runs: 100, times_from_log: true })).toContain("the time between steps are drawn from this log");
    expect(playoutNote({ sampled_runs: 100, times_from_log: true })).not.toContain("No run");
    expect(isOcelPlayoutResult({ ...ocpn, times_from_log: "yes" })).toBe(false);
  });
});

describe("round OL: a log of many object types", () => {
  const log = (types: number): OcelDiscoveryResult => ({
    family: "OCEL_DISCOVERY", variant: "ocdfg",
    result: { object_types: Array.from({ length: types }, (_, i) => `type ${i + 1}`), activities: ["a"], activities_indep: { a: { events: 1 } },
      activities_ot: Object.fromEntries(Array.from({ length: types }, (_, i) => [`type ${i + 1}`, { a: { events: 1, unique_objects: 2 + i, total_objects: 2 + i } }])), edges: {} },
  } as unknown as OcelDiscoveryResult);
  const page = (types: number) => renderToStaticMarkup(createElement(OcelWorkspaceHub, { result: log(types), file: new File(["{}"], "erp.json"), busy: false, onDiscover: () => {}, onOpenObjectType: () => {} }));

  it("offers them in one list instead of rows of buttons", () => {
    const many = page(24);
    expect(many).toContain('aria-label="Object type to analyze"');
    expect(many.match(/<option value="type \d+"/g)).toHaveLength(24);
    expect(many).toContain("Open as an event log");
    expect(page(10)).not.toContain("Object type to analyze");
  });
});

describe("round OL: the page keeps moving beside a large log", () => {
  afterEach(() => { useHashHelper(null); vi.unstubAllGlobals(); });

  it("lets a helper thread hash it", async () => {
    let started = 0;
    const helper = (): HashThread => {
      const thread: HashThread = { postMessage: (file) => { started++; void hashHere(file).then((data) => thread.onmessage?.({ data } as MessageEvent)); }, terminate: () => {}, onmessage: null, onerror: null };
      return thread;
    };
    useHashHelper(helper, 3);
    const large = new File(["abc"], "large.json");
    expect(await fileSha256(large)).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    await fileSha256(large);
    await fileSha256(new File(["ab"], "small.json"));
    expect(started).toBe(1);
  });

  it("sends a request before the log is hashed", async () => {
    useHashHelper(() => ({ postMessage: () => {}, terminate: () => {}, onmessage: null, onerror: null }), 1);
    const fetch = vi.fn(async () => new Response('{"error":"no"}', { status: 400 }));
    vi.stubGlobal("fetch", fetch);
    const file = (name: string) => new File(['{"events":[]}'], name);
    const cancel = new AbortController();
    void requestOcelAnalysis("statistics", file("a.json"), {} as never, cancel.signal);
    void requestOcelPreparation("filter", file("b.json"), "variant=timestamp", cancel.signal);
    void requestExecutionPlayout(file("c.json"), defaultOcelPlayout(), cancel.signal);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    cancel.abort();
    await expect(requestOcelPreparation("filter", file("d.json"), "variant=timestamp", cancel.signal)).rejects.toThrow("cancelled");
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("does not measure what stands in closed details", () => {
    vi.stubGlobal("getComputedStyle", () => ({ overflowX: "auto", overflowY: "auto" }));
    let measured = 0;
    const block = (closed: boolean) => {
      const attributes = new Map<string, string>();
      return {
        attributes, get scrollWidth() { measured++; return 900; }, clientWidth: 300, scrollHeight: 10, clientHeight: 10,
        closest: (selector: string) => closed && selector === "details:not([open])" ? {} : null,
        hasAttribute: (name: string) => attributes.has(name), setAttribute: (name: string, value: string) => { attributes.set(name, value); }, removeAttribute: (name: string) => { attributes.delete(name); },
      };
    };
    const shown = block(false), hidden = block(true);
    expect(syncScrollableFocus({ querySelectorAll: () => [shown, hidden] } as unknown as ParentNode)).toBe(1);
    expect([shown.attributes.get("tabindex"), hidden.attributes.size, measured]).toEqual(["0", 0, 1]);
  });
});
