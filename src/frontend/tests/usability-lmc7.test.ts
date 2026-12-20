import { afterEach, describe, expect, it, vi } from "vitest";
import { guessCsvRoles } from "../src/csv-column-guess";
import { caseHash, caseInSample, logSampleOf, sampleName, sampleNotice, sampleOfferLabel, sampledLogFile, sampleShare } from "../src/log-sample";
import { MineLimitError, mineActiveDataset } from "../src/api";
import { findStartSource } from "../src/step-durations";
import type { Trace } from "../src/types";

afterEach(() => vi.unstubAllGlobals());

const gzip = async (text: string) => new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob();

describe("the time column guess takes what happened over the plan (round LM-C7)", () => {
  it("takes Actual End over Planned End", () => {
    const names = ["Case", "Activity", "Planned Start", "Planned End", "Actual Start", "Actual End"];
    const rows = [["1", "a", "2024-01-01 08:00", "2024-01-02 08:00", "2024-01-01 09:00", "2024-01-03 10:00"],
      ["1", "b", "2024-01-02 08:00", "2024-01-03 08:00", "2024-01-03 11:00", "2024-01-04 12:00"]];
    expect(guessCsvRoles(names, rows).timestampColumn).toBe("Actual End");
  });
  it("leaves a due date or a schedule for the event's own time", () => {
    const rows = [["7", "x", "2024-02-01", "2024-01-15 08:00"], ["7", "y", "2024-02-01", "2024-01-16 09:30"]];
    expect(guessCsvRoles(["Ticket", "Status", "Due Date", "Changed"], rows).timestampColumn).toBe("Changed");
    expect(guessCsvRoles(["Ticket", "Status", "Scheduled", "Logged"], rows).timestampColumn).toBe("Logged");
    expect(guessCsvRoles(["Ticket", "Status", "Soll-Termin", "Zeitpunkt"], rows).timestampColumn).toBe("Zeitpunkt");
  });
  it("still takes a planned time when it is the only date", () => {
    expect(guessCsvRoles(["Case", "Step", "Planned End"], [["1", "a", "2024-01-01 08:00"], ["1", "b", "2024-01-02 08:00"]]).timestampColumn).toBe("Planned End");
  });
  it("measures steps from the actual start, not the planned one", () => {
    const traces = [{case_id: "3", events: [
      {activity: 0, timestamp: "2010-12-30T14:32:00+01:00", attributes: {"Planned Start": "2010-12-30T12:32:00+01:00", "Planned End": "2010-12-30T13:32:00+01:00", "Actual Start": "2010-12-30T14:02:00+01:00"}},
      {activity: 1, timestamp: "2010-12-30T15:06:00+01:00", attributes: {"Planned Start": "2010-12-30T13:06:00+01:00", "Planned End": "2010-12-30T14:06:00+01:00", "Actual Start": "2010-12-30T14:36:00+01:00"}},
    ]}] as unknown as Trace[];
    expect(findStartSource(traces)).toEqual({kind: "column", key: "Actual Start", dayFirst: false});
    const planOnly = traces.map(trace => ({...trace, events: trace.events.map(event => ({...event, attributes: {"Planned Start": event.attributes!["Planned Start"]}}))})) as Trace[];
    expect(findStartSource(planOnly)).toEqual({kind: "column", key: "Planned Start", dayFirst: false});
  });
  it("does not read 'procedure' as due", () => {
    const rows = [["1", "a", "2024-01-01 08:00", "2024-01-03 08:00"], ["1", "b", "2024-01-02 08:00", "2024-01-04 08:00"]];
    expect(guessCsvRoles(["Case", "Step", "Created", "Procedure end"], rows).timestampColumn).toBe("Procedure end");
  });
});

describe("a log too large for the backend opens as a sample of its cases (round LM-C7)", () => {
  it("plans the share that fits", () => {
    expect(sampleShare({events: 2_100_000, bytes: 13_000_000_000, budgetBytes: 8_000_000_000, limit: "mine_memory_budget"})).toBe(0.52);
    expect(sampleShare({events: 3_000_000, bytes: 1, budgetBytes: 1, maxEvents: 1_000_000, limit: "max_mine_events"})).toBe(0.31);
    expect(sampleShare({events: 10, bytes: 1e12, budgetBytes: 1e6, limit: "mine_memory_budget"})).toBe(0.01);
    expect(sampleShare({events: 10})).toBeNull();
  });
  it("hashes case ids evenly and the same every time", () => {
    expect(caseHash("C1")).toBe(caseHash("C1"));
    let kept = 0;
    for (let i = 0; i < 20_000; i += 1) if (caseInSample(`C${i}`, 0.4)) kept += 1;
    expect(kept / 20_000).toBeGreaterThan(0.38);
    expect(kept / 20_000).toBeLessThan(0.42);
  });
  it("names the sample", () => {
    expect(sampleName("orders.csv", 0.4)).toBe("orders (40% of cases).csv");
    expect(sampleName("BPIC.xes.gz", 0.52)).toBe("BPIC (52% of cases).xes");
    expect(sampleName("big.xlsx.csv", 0.3)).toBe("big.xlsx (30% of cases).csv");
    expect(sampleName("orders (40% of cases).csv", 0.2)).toBe("orders (20% of cases).csv");
  });
  const estimate = {events: 600, bytes: 20e9, budgetBytes: 8e9, limit: "mine_memory_budget"};
  const csv = (delimiter: string) => {
    const lines = [["Case ID", "Activity", "Time", "Note"].join(delimiter)];
    for (let c = 0; c < 200; c += 1) for (const a of ["a", "b", "c"]) lines.push([`K${c}`, a, `2024-01-01T0${c % 10}:00:00`, `"x${delimiter}\ny"`].join(delimiter));
    return lines.join("\n") + "\n";
  };
  it("keeps whole cases of a CSV, its header and quoted cells", async () => {
    const whole = new File([csv(";")], "orders.csv", {type: "text/csv"});
    const sample = await sampledLogFile(whole, {delimiter: ";", caseColumn: "Case ID"}, 0.4, estimate);
    expect(sample.name).toBe("orders (40% of cases).csv");
    const text = await sample.text();
    expect(text.startsWith("Case ID;Activity;Time;Note\n")).toBe(true);
    const info = logSampleOf(sample)!;
    expect(info).toMatchObject({whole, share: 0.4, cases: 200, events: 600});
    expect(info.keptEvents).toBe(info.keptCases * 3);
    expect(info.keptCases).toBeGreaterThan(60);
    expect(info.keptCases).toBeLessThan(100);
    for (let c = 0; c < 200; c += 1) expect(text.includes(`K${c};`)).toBe(caseInSample(`K${c}`, 0.4));
    expect(text).toContain('"x;\ny"');
    expect(sampleNotice(info)).toBe(`This is a sample: ${info.keptCases} of the 200 cases (${info.keptEvents} of 600 events), each case with all its events, because mining the whole log would need about 18.6 GB and this server mines up to 7.5 GB. Counts, frequencies and times describe the sample; shares and averages are close to the whole log's.`);
    // A sample of the sample is drawn from the whole log at the product of the shares.
    const smaller = await sampledLogFile(sample, {delimiter: ";", caseColumn: "Case ID"}, 0.5, estimate);
    expect(smaller.name).toBe("orders (20% of cases).csv");
    expect(logSampleOf(smaller)).toMatchObject({whole, share: 0.2, cases: 200});
    for (let c = 0; c < 200; c += 1) expect((await smaller.text()).includes(`K${c};`)).toBe(caseInSample(`K${c}`, 0.2));
  });
  it("reads a CSV over several pieces", async () => {
    const lines = ["case_id,activity,timestamp"];
    for (let c = 0; c < 60_000; c += 1) for (const a of ["register", "check", "decide"]) lines.push(`case-${c},${a},2024-01-01T00:00:00`);
    const whole = new File([lines.join("\n") + "\n"], "big.csv");
    expect(whole.size).toBeGreaterThan(1 << 22);
    const sample = await sampledLogFile(whole, {}, 0.25, estimate);
    const info = logSampleOf(sample)!;
    expect(info).toMatchObject({cases: 60_000, events: 180_000});
    const text = await sample.text();
    expect(text.split("\n").filter(line => line.startsWith("case_id")).length).toBe(1);
    expect(text.split("\n").length - 2).toBe(info.keptEvents);
    expect(info.keptEvents).toBe(info.keptCases * 3);
  });
  const xes = (traces: number) => `<?xml version="1.0" encoding="UTF-8"?>
<log xes.version="1.0">
  <extension name="Concept" prefix="concept" uri="http://www.xes-standard.org/concept.xesext"/>
  <global scope="trace"><string key="concept:name" value="name"/></global>
  <string key="concept:name" value="the log"/>
${Array.from({length: traces}, (_, t) => `  <trace>
    <string key="concept:name" value="T&amp;${t}"/>
    <event><string key="concept:name" value="a"/><date key="time:timestamp" value="2024-01-01T00:00:00"/></event>
    <event><string key="concept:name" value="b"/><date key="time:timestamp" value="2024-01-01T01:00:00"/></event>
  </trace>`).join("\n")}
  <trace/>
</log>
`;
  it("keeps whole traces of an XES log, its head and its end, also compressed", async () => {
    for (const [whole, name] of [[new File([xes(300)], "log.xes"), "log (30% of cases).xes"], [new File([await gzip(xes(300))], "log.xes.gz"), "log (30% of cases).xes"]] as const) {
      const sample = await sampledLogFile(whole, {}, 0.3, estimate);
      expect(sample.name).toBe(name);
      const text = await sample.text();
      expect(text).toContain('<global scope="trace"><string key="concept:name" value="name"/></global>');
      expect(text).toContain('<string key="concept:name" value="the log"/>');
      expect(text.trimEnd().endsWith("</log>")).toBe(true);
      const info = logSampleOf(sample)!;
      expect(info).toMatchObject({cases: 301, events: 600});
      expect(info.keptEvents).toBe((text.match(/<event>/g) ?? []).length);
      for (let t = 0; t < 300; t += 1) expect(text.includes(`value="T&amp;${t}"/>`)).toBe(caseInSample(`T&${t}`, 0.3));
      expect((text.match(/<trace>/g) ?? []).length).toBe((text.match(/<\/trace>/g) ?? []).length);
      expect(text.includes("<trace/>")).toBe(caseInSample("#300", 0.3));
    }
  });
  it("labels the offer", () => {
    expect(sampleOfferLabel({events: 2_100_000}, 0.4)).toBe("Open 40% of the cases (about 840,000 of the 2,100,000 events)");
    expect(sampleOfferLabel({}, 0.4)).toBe("Open 40% of the cases");
  });
  it("reads the budget from the refusal", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({family: "MINE_LIMIT", error: "mining this log would need about 12000 MiB", limit: "mine_memory_budget",
      estimated_events: 2_100_000, estimated_bytes: 12e9, memory_budget_bytes: 8e9, max_mine_events: null}), {status: 413})));
    const refusal = await mineActiveDataset(new File(["case_id,activity,timestamp\n"], "x.csv")).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(MineLimitError);
    expect(refusal).toMatchObject({estimatedEvents: 2_100_000, estimatedBytes: 12e9, memoryBudgetBytes: 8e9, maxMineEvents: undefined, limit: "mine_memory_budget"});
  });
});
