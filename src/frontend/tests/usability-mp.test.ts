import { expandCompactAnalysis, wasCompactAnalysis } from "../src/compact-analysis";
import { nativeCell, parseNativeJson } from "../src/native-json";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DeclareModel } from "../src/components/DeclareModel";
import { LogSkeletonModel } from "../src/components/LogSkeletonModel";
import { activitiesNamed, RULES_STEP, rulesAbout, shownRules } from "../src/rule-lists";
import type { MineraExport } from "../src/types";

// Round MP: a log of 300 different steps holds more than 100,000 Declare rules
// and as many log skeleton relations; written out at once they held the page.
const names = Array.from({ length: 40 }, (_, id) => `${id % 2 ? "check" : "send"} ${id}`);
const data = { activities: names.map((name) => ({ name })), dataset: "wide.csv" } as unknown as MineraExport;
const pairs = names.flatMap((_, source) => names.map((__, target) => ({ source, target }))).filter((pair) => pair.source !== pair.target);

describe("long rule lists show a part at a time", () => {
  it("starts with the rules that apply to most cases, and leaves a short list as it is", () => {
    const rules = Array.from({ length: 200 }, (_, id) => ({ id, support: id === 150 ? 9 : id === 160 ? 9 : 1 }));
    const shown = shownRules(rules, RULES_STEP, (rule) => rule.support);
    expect(shown).toHaveLength(RULES_STEP);
    expect(shown.slice(0, 3).map((rule) => rule.id)).toEqual([150, 160, 0]);
    expect(shownRules(rules.slice(0, RULES_STEP + 10), RULES_STEP, (rule) => rule.support)).toEqual(rules.slice(0, RULES_STEP + 10));
    expect(shownRules(rules, 190)).toHaveLength(200);
  });

  it("finds the rules about a step by part of its name", () => {
    expect(activitiesNamed(data.activities, "  ")).toBeNull();
    const ids = activitiesNamed(data.activities, "CHECK 1")!;
    expect([...ids]).toEqual([1, 11, 13, 15, 17, 19]);
    expect(rulesAbout([{ source: 0, target: 1 }, { source: 2, target: 4 }, { source: 11, target: 0 }], ids)).toHaveLength(2);
    expect(rulesAbout([{ activity: 0 }, { activity: 1 }], ids)).toEqual([{ activity: 1 }]);
    expect(rulesAbout(pairs, null)).toBe(pairs);
  });

  it("keeps the Declare model and the log skeleton short on a log with many steps", () => {
    const declare = renderToStaticMarkup(createElement(DeclareModel, { data, model: { noncoexistence: pairs.map((pair, at) => ({ ...pair, support: at, confidence: at })) } }));
    expect(declare).toContain("1,560 rules in 1 template family");
    expect(declare.split("<li").length - 1).toBe(RULES_STEP);
    expect(declare).toContain("The most widely applicable 50 of 1,560.");
    expect(declare).toContain("Rules about a step");
    const relations = { equivalence: [], always_after: pairs, always_before: [], never_together: pairs, directly_follows: pairs.slice(0, 5), activ_freq: { 0: [0, 1] } };
    const skeleton = renderToStaticMarkup(createElement(LogSkeletonModel, { data, model: relations as never, conformance: [] }));
    expect(skeleton.split("<li").length - 1).toBe(2 * RULES_STEP + 5 + 1);
    expect(skeleton).toContain("The first 50 of 1,560.");
  });
});

describe("lists written by columns", () => {
  const answer = (text: string) => parseNativeJson(text) as Record<string, any>;

  it("reads them back as rows, in every place they may stand", () => {
    const pairs = '{"rows": 3, "columns": {"source": {"runs": [4, 3]}, "target": [1,2,5]}}';
    const rows = [{ source: 4, target: 1 }, { source: 4, target: 2 }, { source: 4, target: 5 }];
    const value = answer(`{"temporal_profile": ${pairs}, "declare": {"response": ${pairs}, "absence": []},
      "log_skeleton": {"equivalence": ${pairs}, "activ_freq": {"1": [0, 2]}},
      "footprints": {"discovery": {"entire_event_log": {"sequence": ${pairs}, "activities": [1]}}},
      "conformance": {"alpha": {"footprints": {"fitness": 1, "model_only": ${pairs}}}},
      "heuristics_net": {"variant": "classic", "raw_dfg": ${pairs}, "classic_public_fields": {"freq_triples": ${pairs}, "dfg_window_2": null}},
      "transition_system": {"states": [], "transitions": ${pairs}}}`);
    expandCompactAnalysis(value);
    expect(wasCompactAnalysis(value)).toBe(true);
    expect(value).toEqual({
      temporal_profile: rows, declare: { response: rows, absence: [] },
      log_skeleton: { equivalence: rows, activ_freq: { "1": [0, 2] } },
      footprints: { discovery: { entire_event_log: { sequence: rows, activities: [1] } } },
      conformance: { alpha: { footprints: { fitness: 1, model_only: rows } } },
      heuristics_net: { variant: "classic", raw_dfg: rows, classic_public_fields: { freq_triples: rows, dfg_window_2: null } },
      transition_system: { states: [], transitions: rows },
    });
  });

  it("gives a case the rules it breaks, each with the steps it has", () => {
    const value = answer(`{"declare_deviation_rules": {"rows": 2, "columns": {"template": ["existence","response"], "source": [null,3], "target": [null,0], "activity": [7,null]}},
      "declare_conformance": [{"trace_index": 0, "deviations": [1, 0]}]}`);
    expandCompactAnalysis(value);
    expect(value).toEqual({ declare_conformance: [{ trace_index: 0,
      deviations: [{ template: "response", source: 3, target: 0 }, { template: "existence", activity: 7 }] }] });
  });

  it("keeps the digits of counts past 2^53", () => {
    const value = answer('{"eventually_follows": {"rows": 3, "columns": {"source": [0,1,2], "count": {"runs": [1, 1, 9007199254740993, 2]}}}, "temporal_profile": {"rows": 1, "columns": {"count": [18446744073709551615]}}}');
    expandCompactAnalysis(value);
    expect(value.eventually_follows.map((edge: object) => String(nativeCell(edge, "count")))).toEqual(["1", "9007199254740993", "9007199254740993"]);
    expect(nativeCell(value.temporal_profile[0], "count")).toBe("18446744073709551615");
  });

  it("leaves an incomplete list and a log's own attributes as they are", () => {
    const list = { rows: 2, columns: { source: [1] } }, runs = { rows: 2, columns: { source: { runs: [1, 3] } } };
    const attributes = { note: { rows: 1, columns: { a: [1] } } };
    const value: Record<string, unknown> = { temporal_profile: list, eventually_follows: runs, log_attributes: attributes };
    expandCompactAnalysis(value);
    expect(value).toEqual({ temporal_profile: list, eventually_follows: runs, log_attributes: attributes });
    expect(wasCompactAnalysis(value)).toBe(false);
  });
});
