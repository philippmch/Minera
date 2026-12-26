import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import causal from "./fixtures/ocel-execution-causal_net.json";
import ocpn from "./fixtures/ocel-execution-ocpn.json";
import { defaultOcelPlayout, requestExecutionPlayout } from "../src/ocel-execution";
import { defaultOcelIo, requestOcelIo } from "../src/ocel-io";
import { FLATTENED_WHOLE_CHARACTERS, flattenedXesTables, ocelPreparedCsv, ocelPreparationSummary, requestOcelPreparation, type OcelPreparedTable } from "../src/ocel-preparation";
import { isOcelPlayoutResult, type OcelPlayoutResult } from "../src/types";

/** A flattened log as the backend writes it: every 7th case without events. */
function flattened(cases: number, nameless = -1): string {
  let text = '<?xml version="1.0" encoding="UTF-8"?>\n<log xes.version="1849-2016" xmlns="http://www.xes-standard.org/">\n  <string key="concept:name" value="ocel flatten"/>\n', event = 0;
  for (let c = 0; c < cases; c++) {
    text += `  <trace>\n    <string key="concept:name" value="o-${c} &lt;event&gt; &amp; more"/>\n    <float key="price" value="${c}.5"/>\n`;
    for (let e = 0; e < c % 7; e++, event++)
      text += `    <event>\n${event === nameless ? "" : `      <string key="concept:name" value="step ${e}"/>\n`}      <date key="time:timestamp" value="2024-01-0${e + 1}T00:00:00+00:00"/>\n      <string key="ocel:eid" value="e-${event}"/>\n    </event>\n`;
    text += "  </trace>\n";
  }
  return `${text}</log>\n`;
}
/** Node has no XML parser: this one reads the elements and attributes the backend writes. */
class XmlParser {
  parseFromString(text: string) {
    const element = (localName: string, attributes: { name: string; value: string }[]) => ({
      localName, attributes, children: [] as unknown[],
      getAttribute: (name: string) => attributes.find((entry) => entry.name === name)?.value ?? null,
    });
    const root = element("", []), open = [root];
    for (const [, close, name, attributes, empty] of text.replace(/^<\?.*?\?>/, "").matchAll(/<(\/?)([\w:]+)((?:\s+[\w:.]+="[^"]*")*)\s*(\/?)>/g)) {
      if (close) { open.pop(); continue; }
      const child = element(name, [...attributes.matchAll(/([\w:.]+)="([^"]*)"/g)].map(([, key, value]) =>
        ({ name: key, value: value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&") })));
      open[open.length - 1].children.push(child);
      if (!empty) open.push(child);
    }
    return { documentElement: root.children[0], getElementsByTagName: () => [] };
  }
}
const rows = (table: OcelPreparedTable) => Array.from({ length: table.count }, (_, i) => table.rowAt(i));

describe("round OJ: a flattened log's tables", () => {
  beforeEach(() => { vi.stubGlobal("DOMParser", XmlParser); });
  afterEach(() => vi.unstubAllGlobals());

  it.each([1, 199, 200, 201, 1000])("are the same read a few cases at a time (%i cases)", (cases) => {
    const text = flattened(cases), whole = flattenedXesTables(text), parts = flattenedXesTables(text, 0);
    expect(Object.keys(parts)).toEqual(Object.keys(whole));
    for (const name of Object.keys(whole)) {
      expect(parts[name].columns).toEqual(whole[name].columns);
      expect(rows(parts[name])).toEqual(rows(whole[name]));
    }
    expect(parts.events.named).toBe(whole.events.named);
    expect(parts.events.rowAt(parts.events.count)).toBeUndefined();
  });

  it("say when an event has no activity, wherever it stands", () => {
    const events = rows(flattenedXesTables(flattened(50)).events).length;
    for (const at of [0, 1, 20, events - 1]) for (const limit of [0, Infinity])
      expect(flattenedXesTables(flattened(50, at), limit).events.named).toBe(false);
    expect(flattenedXesTables(flattened(50), 0).events.named).toBe(true);
    expect(flattenedXesTables(flattened(50).replace('value="step 3"', 'value=""'), 0).events.named).toBe(false);
  });

  it("are read whole where the text is written in another way", () => {
    const other = flattened(20).replaceAll("<trace>", "<trace >");
    expect(rows(flattenedXesTables(other, 0).cases)).toEqual(rows(flattenedXesTables(flattened(20)).cases));
    expect(() => flattenedXesTables("<other/>", 0)).toThrow("invalid flattened XES");
  });

  it("of a large log read only the cases that are shown", async () => {
    const text = flattened(9000);
    expect(text.length).toBeGreaterThan(FLATTENED_WHOLE_CHARACTERS);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(text, { headers: { "Content-Type": "application/xml" } })));
    const parse = vi.spyOn(XmlParser.prototype, "parseFromString");
    const run = await requestOcelPreparation("flatten", new File(["{}"], "orders.json"), "object_type=orders");
    const events = run.flattened!.events;
    expect(ocelPreparationSummary(run).headline).toBe("9,000 cases, one for each orders object, with 26,995 events.");
    for (let i = 0; i < 25; i++) events.rowAt(i);
    expect(events.rowAt(events.count - 1).slice(1, 3)).toEqual(["o-8999 <event> & more", 3]);
    expect(parse.mock.calls.length).toBeLessThanOrEqual(3);
    expect(Math.max(...parse.mock.calls.map(([part]) => String(part).length))).toBeLessThan(text.length / 20);
    expect(JSON.parse(run.report_json).response).toEqual({ format: "xes", data: text });
    parse.mockRestore();
  });

  it("are saved as CSV with every row", async () => {
    const text = flattened(450);
    const csv = (limit: number) => ocelPreparedCsv(flattenedXesTables(text, limit).events).text();
    expect(await csv(0)).toBe(await csv(Infinity));
  });
});

describe("round OJ: simulating a causal net", () => {
  afterEach(() => vi.unstubAllGlobals());
  const file = new File(['{"events":[],"objects":[]}'], "orders.json", { type: "application/json" });
  const answer = (value: unknown) => vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(value)));

  it("asks for the runs found within ten seconds, a Petri net as before", async () => {
    const form = defaultOcelPlayout();
    let fetch = answer(ocpn);
    vi.stubGlobal("fetch", fetch);
    await requestExecutionPlayout(file, form);
    expect(fetch.mock.calls[0][0]).not.toContain("within_seconds");
    form.model = "causal_net";
    fetch = answer({ ...causal, partial_sequences: 100 });
    vi.stubGlobal("fetch", fetch);
    const run = await requestExecutionPlayout(file, form);
    expect(fetch.mock.calls[0][0]).toContain("within_seconds=10");
    expect((run.result as OcelPlayoutResult).partial_sequences).toBe(100);
  });

  it("takes only a whole number of runs", () => {
    for (const partial_sequences of [0, -1, 1.5, "100"]) expect(isOcelPlayoutResult({ ...causal, partial_sequences })).toBe(false);
    expect(isOcelPlayoutResult({ ...causal, partial_sequences: 1 })).toBe(true);
  });
});

describe("round OJ: saving one large log after another", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("says when the browser has no room left, and nothing else of a file it cannot read", async () => {
    const unread = () => Promise.reject(new DOMException("The requested file could not be read", "NotReadableError"));
    const file = new File(['{"events":[],"objects":[]}'], "orders.json");
    const form = { ...defaultOcelIo(), mode: "export" as const, format: "xml_standard" as const };
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, blob: unread })));
    await expect(requestOcelIo(form, file)).rejects.toThrow("Wait a minute, then save it again");
    // The log itself, changed on the disk since it was opened.
    const gone = new File(["{}"], "gone.json");
    Object.defineProperty(gone, "arrayBuffer", { value: unread });
    Object.defineProperty(gone, "slice", { value: () => ({ arrayBuffer: unread, text: unread, stream: () => { throw new DOMException("x", "NotReadableError"); } }) });
    await expect(requestOcelIo(form, gone)).rejects.not.toThrow("Wait a minute");
  });
});
