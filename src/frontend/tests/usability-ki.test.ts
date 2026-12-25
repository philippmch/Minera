import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { formatTimestamp } from "../src/components/EventLogView";
import { durationLabel, DurationValue } from "../src/components/DurationValue";
import { RawJsonDetails, RAW_JSON_INLINE_LIMIT } from "../src/components/RawJsonDetails";
import { tokenReplayLogScores } from "../src/token-replay-workbench";
import { inputFileHint, sniffInputKind } from "../src/input-file-hint";
import { readableViewBoxAt } from "../src/graph-viewport";

describe("event times", () => {
  it("drops all-zero fractions and names UTC", () => {
    expect(formatTimestamp("2011-01-01T10:00:00.000Z")).toBe("2011-01-01 10:00:00 UTC");
    expect(formatTimestamp("2011-01-01T10:00:00.000+01:00")).toBe("2011-01-01 10:00:00 +01:00");
    expect(formatTimestamp("2011-01-01T10:00:00.250000")).toBe("2011-01-01 10:00:00.25");
    expect(formatTimestamp("2011-01-01T10:00:00")).toBe("2011-01-01 10:00:00");
    expect(formatTimestamp("")).toBe("—");
    expect(formatTimestamp("yesterday")).toBe("yesterday");
  });
});

describe("durations in advanced tables", () => {
  it("print readable units with the exact seconds on hover", () => {
    expect(durationLabel(72001.666667)).toBe("20 hours");
    expect(durationLabel(-5.25)).toBe("-5.3 seconds");
    expect(durationLabel(null)).toBe("—");
    const html = renderToStaticMarkup(createElement(DurationValue, { seconds: 72001.666667 }));
    expect(html).toBe('<span title="72,001.666667 s">20 hours</span>');
  });
});

describe("raw native JSON", () => {
  it("renders small payloads inline and defers large ones", () => {
    expect(renderToStaticMarkup(createElement(RawJsonDetails, { summary: "Raw", text: '{"a":1}' }))).toContain("<pre>{&quot;a&quot;:1}</pre>");
    const big = "x".repeat(RAW_JSON_INLINE_LIMIT + 1);
    const html = renderToStaticMarkup(createElement(RawJsonDetails, { summary: "Raw", text: big }));
    expect(html).not.toContain("<pre>");
    expect(html).toContain("1.0 MB");
  });
});

describe("token replay scores", () => {
  const row = (fit: boolean, fitness: number, p: number, c: number, m: number, r: number, unknown: string[] = []) => ({
    trace_is_fit: fit, trace_fitness: fitness, produced: p, consumed: c, missing: m, remaining: r,
    unknown_event_indices: unknown.map((_, i) => i), unknown_activities: unknown,
  });
  it("aggregate like pm4py's token-based fitness evaluator", () => {
    const scores = tokenReplayLogScores([row(true, 1, 5, 5, 0, 0), row(false, 0.5, 4, 4, 2, 2, ["X", "Y", "X"])])!;
    expect(scores.fitness).toBeCloseTo(0.5 * (1 - 2 / 9) + 0.5 * (1 - 2 / 9));
    expect(scores.fitting).toBe(1);
    expect(scores.averageTraceFitness).toBe(0.75);
    expect(scores.unknownEvents).toBe(3);
    expect(scores.unknownLabels).toEqual(["X", "Y"]);
    expect(tokenReplayLogScores([])).toBeNull();
  });
});

describe("wrong input files", () => {
  it("names a swapped log and model", () => {
    expect(sniffInputKind("a.xes", '<?xml version="1.0"?>\n<!-- x --><log xes.version="1.0">')).toBe("xes");
    expect(sniffInputKind("m.bpmn", '<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="x">')).toBe("bpmn");
    expect(inputFileHint("m.pnml", "<pnml><net/>", "log")).toContain("not an event log");
    expect(inputFileHint("a.xes", "<log>", "pnml")).toContain("not a process model");
    expect(inputFileHint("a.csv", "case;activity\n1;A", "model")).toContain("CSV event log");
    expect(inputFileHint("m.bpmn", "<definitions>", "pnml")).toContain("needs a PNML Petri net");
    expect(inputFileHint("m.pnml", "<pnml>", "pnml")).toBeNull();
    expect(inputFileHint("a.xes", "<log>", "log")).toBeNull();
  });
});

describe("model graphs open readable", () => {
  it("anchors a large left-to-right graph on its start node", () => {
    const rect = { left: 0, top: 0, width: 1000, height: 500 };
    expect(readableViewBoxAt({ x: 0, y: 0, w: 1000, h: 500 }, rect, 250)).toEqual({ x: 0, y: 0, w: 1000, h: 500 });
    const view = readableViewBoxAt({ x: 0, y: 0, w: 1200, h: 20000 }, rect, 10000);
    expect(view.x).toBe(0);
    expect(view.y + view.h / 2).toBe(10000);
    expect(view.h).toBe(675);
  });
});
