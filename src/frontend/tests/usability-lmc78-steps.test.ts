import { describe, expect, it } from "vitest";
import { attributeBreakdowns, waitStandOuts } from "../src/attribute-breakdown";
import { spanTime } from "../src/components/EventLogView";
import { guessLifecycleColumn } from "../src/csv-column-guess";
import { fileWithStepMarks, fileWithStepsTogether, lifecycleWords, namedMark, stepMark, stepMarksText, stepsNamedTwice, stepsReadTogether } from "../src/csv-step-marks";
import type { Trace } from "../src/types";

const rowsOf = (text: string, delimiter = ",") => text.trim().split("\n").slice(1).map((line) => line.split(delimiter));

describe("words for the start and the end of a step (round LM-C78)", () => {
  const names = ["Case", "Step", "Status", "Time"], columns = { id: "Case", step: "Step", lifecycle: "Status" };
  it("knows them in several languages, and no other word", () => {
    expect(["Started", "BEGIN", " Beginn ", "gestartet", "début", "Inicio"].map(stepMark)).toEqual(Array(6).fill("start"));
    expect(["completed", "End", "Ende", "beendet", "terminé", "Done"].map(stepMark)).toEqual(Array(6).fill("complete"));
    expect(["", "in progress", "assigned", "approved"].map(stepMark)).toEqual([null, null, null, null]);
  });

  it("are read as start and complete where a step has both", () => {
    const rows = [["1", "Check", "started", "t1"], ["1", "Check", "completed", "t2"], ["2", "Check", "started", "t3"], ["2", "Check", "completed", "t4"]];
    expect([...lifecycleWords(names, rows, columns)!]).toEqual([["started", "start"], ["completed", "complete"]]);
    // Written latest first, too.
    expect(lifecycleWords(names, [...rows].reverse(), columns)).not.toBeNull();
  });

  it("stay as they are where they are statuses, or known already", () => {
    expect(lifecycleWords(names, [["1", "Order", "started", ""], ["1", "Ship", "completed", ""], ["2", "Order", "started", ""], ["2", "Ship", "completed", ""]], columns)).toBeNull();
    expect(lifecycleWords(names, [["1", "Check", "start", ""], ["1", "Check", "complete", ""]], columns)).toBeNull();
    expect(lifecycleWords(names, [["1", "Check", "started", ""], ["1", "Check", "finished", ""], ["2", "Check", "started", ""], ["2", "Check", "completed", ""]], columns)).toBeNull();
  });

  it("make a column the lifecycle in German too, but not one of ends alone", () => {
    const header = ["Fall", "Schritt", "Ereignisart"];
    expect(guessLifecycleColumn(header, [["1", "A", "Beginn"], ["1", "A", "Ende"], ["1", "B", "Beginn"]], new Set(["Fall", "Schritt"]))).toBe("Ereignisart");
    expect(guessLifecycleColumn(header, [["1", "A", "fertig"], ["1", "A", "beendet"]], new Set(["Fall", "Schritt"]))).toBeUndefined();
  });

  it("are written anew in the file, which says so", async () => {
    const file = new File(['Case,Step,Status,Note\n1,Check,started,"a, b"\n1,Check,completed,\n1,Check,on hold,\n'], "log.csv");
    const written = await fileWithStepMarks(file, ",", "Status", new Map([["started", "start"], ["completed", "complete"]]));
    expect(await written.text()).toBe('Case,Step,Status,Note\n1,Check,start,"a, b"\n1,Check,complete,\n1,Check,on hold,\n');
    expect(stepMarksText(written)).toBe("“started” and “completed” in “Status” are the start and the end of a step.");
    expect(stepMarksText(file)).toBe("");
  });
});

describe("a step written as two rows read as one (round LM-C78)", () => {
  const columns = { id: "Case", step: "Step", time: "Time" };
  it("knows the word at either end of a step's name", () => {
    expect(namedMark("Triage started")).toEqual({ step: "Triage", mark: "start" });
    expect(namedMark("Triage (END)")).toEqual({ step: "Triage", mark: "complete" });
    expect(namedMark("Start - Assess credit")).toEqual({ step: "Assess credit", mark: "start" });
    expect(["Start", "Restart server", "Send letter", "Weekend shift"].map(namedMark)).toEqual([null, null, null, null]);
  });

  it("is offered where start and end follow each other, not for an order started and completed around the rest", () => {
    const traces = (...paths: number[][]) => paths.map((path) => ({ events: path.map((activity) => ({ activity })) }));
    expect([...stepsNamedTwice(["Triage started", "Triage completed", "Leave"], traces([0, 1, 2], [0, 1, 2]))!]).toEqual([["Triage", ["Triage started", "Triage completed"]]]);
    expect(stepsNamedTwice(["Order started", "Pack", "Ship", "Order completed"], traces([0, 1, 2, 3], [0, 1, 2, 3]))).toBeNull();
    expect(stepsNamedTwice(["Triage started", "Exam", "Leave"], traces([0, 1, 2]))).toBeNull();
    expect(stepsNamedTwice(["Triage started", "Triage completed", "Triage"], traces([0, 1, 2]))).toBeNull();
  });

  it("puts each start beside its end, in the order of time, and keeps a step not yet done", async () => {
    // Written latest first; case 1 does Check twice, case 2 has begun its Check, case 3 has an end without a start.
    const file = new File([["Case,Step,Status,Time,Who", "2,Check,start,05.03.2025 10:00,Bo", "3,Check,complete,04.03.2025 09:00,Cy", "1,Check,complete,03.03.2025 12:00,Al", "1,Check,start,03.03.2025 11:00,Al", "1,Check,complete,03.03.2025 09:30,Al", "1,Check,start,03.03.2025 09:00,Di"].join("\n")], "log.csv");
    const written = await fileWithStepsTogether(file, ",", { ...columns, lifecycle: "Status" }, file), text = await written.text();
    expect(text.split("\n")[0]).toBe("Case,Step,Time,Who,start_timestamp");
    expect(rowsOf(text)).toEqual([["2", "Check", "05.03.2025 10:00", "Bo", ""], ["3", "Check", "04.03.2025 09:00", "Cy", ""], ["1", "Check", "03.03.2025 12:00", "Al", "03.03.2025 11:00"], ["1", "Check", "03.03.2025 09:30", "Al", "03.03.2025 09:00"]]);
    expect(stepsReadTogether(written)?.apart).toBe(file);
    expect(stepsReadTogether(file)).toBeNull();
  });

  it("goes by the steps' names where those say it", async () => {
    const file = new File(["Case,Step,Time\n1,Triage started,2025-03-03 09:00\n1,Triage completed,2025-03-03 09:10\n1,Leave,2025-03-03 10:00\n"], "log.csv");
    const written = await fileWithStepsTogether(file, ",", { ...columns, steps: new Map([["Triage", ["Triage started", "Triage completed"] as const]]) }, file);
    expect(rowsOf(await written.text())).toEqual([["1", "Triage", "2025-03-03 09:10", "2025-03-03 09:00"], ["1", "Leave", "2025-03-03 10:00", ""]]);
    expect(stepsReadTogether(written)?.text).toContain("“Triage started” and “Triage completed” are the start and the end of “Triage”");
  });
});

describe("waits run to when the next step starts (round LM-C78)", () => {
  it("tells a slow step once, not as a wait before it too", () => {
    const at = (minutes: number) => new Date(Date.UTC(2025, 2, 3) + minutes * 60_000).toISOString();
    const traces = Array.from({ length: 300 }, (_, index) => {
      const slow = index % 3 === 0, from = index * 300, wait = 20 + (index * 7) % 11, work = (slow ? 60 : 20) + (index * 5) % 7;
      return { case_id: `c${index}`, attributes: {}, events: [
        { activity: 0, timestamp: at(from), attributes: { Room: "A", start_timestamp: at(from - 5) } },
        { activity: 1, timestamp: at(from + wait + work), attributes: { Room: slow ? "B" : `C${index % 2}`, start_timestamp: at(from + wait) } },
      ] };
    }) as unknown as Trace[];
    expect(waitStandOuts(traces, attributeBreakdowns(traces), ["Prepare", "Operate"])).toEqual([]);
    const ends = traces.map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, attributes: { Room: event.attributes!.Room } })) })) as unknown as Trace[];
    expect(waitStandOuts(ends, attributeBreakdowns(ends), ["Prepare", "Operate"]).map((item) => item.value)).toContain("B");
  });

  it("shows a case's span to the second", () => {
    expect(spanTime("2025-09-03T13:06:41.437Z", "2025-09-03T15:15:24.978Z")).toBe("2025-09-03 13:06:41 UTC");
    expect(spanTime("2025-09-03T13:06:41.437Z", "2025-09-03T13:06:41.978Z")).toBe("2025-09-03 13:06:41.437 UTC");
  });
});
