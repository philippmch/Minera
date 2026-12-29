// Round PU: an evaluation that stopped shows no figure and says why in words, and a log that suppliers and users tie together
// says so when it is split and offers to leave them out.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { evaluationStoppedWords, ModelEvaluationResultView } from "../src/components/Conformance";
import { ocelPreparationSummary, sharedObjectTypes, type OcelPreparationRun } from "../src/ocel-preparation";
import type { ModelEvaluation } from "../src/types";

const precision = (computed: boolean, error: string) => ({
  miner: "Heuristics Miner", family: "precision",
  precision: { variant: "ALIGN_ETCONFORMANCE", precision: computed ? 0.75 : 1, computed, exhausted: !computed, error },
}) as unknown as ModelEvaluation;
const shown = (result: ModelEvaluation) => renderToStaticMarkup(createElement(ModelEvaluationResultView, { result }));

describe("round PU: evaluations that stop", () => {
  it("show no figure where a check stopped", () => {
    const html = shown(precision(false, "precision search exhausted"));
    expect(html).not.toContain("100");
    expect(html).toContain("—");
    expect(html).not.toContain("exhausted");
    expect(html).toContain("Token escaping edges");
  });
  it("show the figure of one that ended", () => {
    const html = shown(precision(true, ""));
    expect(html).toContain("75");
    expect(html).not.toContain("not computed");
  });
  it("say why in words, and what gives a figure instead", () => {
    expect(evaluationStoppedWords("alignment search exhausted", "fitness")).toMatch(/too many ways.*“Token based”/);
    expect(evaluationStoppedWords("silent closure state cap exceeded", null)).toMatch(/too many ways open to go through them all\.$/);
    expect(evaluationStoppedWords("model is not easy sound", "precision")).toMatch(/no run of this model gets to its end/);
    expect(evaluationStoppedWords("something else", "precision")).toBe("something else");
  });
});

describe("round PU: splitting a log that shared objects tie together", () => {
  const run = (variant: string, parts: number) => ({
    method: "split", variant, query: "variant=x", source: { name: "p2p.json" }, outputs: Array.from({ length: parts }, (_, position) => ({ position })),
    result: { family: "OCEL_SPLIT", variant, truncated: false },
  }) as unknown as OcelPreparationRun;
  it("names the few objects that most others share", () => {
    const types = [{ type: "order item", objects: 128849 }, { type: "invoice", objects: 60000 }, { type: "payment", objects: 32769 },
      { type: "supplier", objects: 900 }, { type: "user", objects: 220 }];
    expect(sharedObjectTypes(types)).toEqual(["supplier", "user"]);
    expect(ocelPreparationSummary(run("CONNECTED_COMPONENTS", 1), null, ["supplier", "user"]).headline)
      .toBe("Only one part: all objects are connected through the events they share. The few supplier and user objects take part in the events of many others. Leave them out, open the filtered log and split that.");
  });
  it("names none where all kinds are about as many, or only one would be left", () => {
    expect(sharedObjectTypes([{ type: "order", objects: 100 }, { type: "item", objects: 250 }])).toEqual([]);
    expect(sharedObjectTypes([{ type: "order", objects: 1000 }, { type: "customer", objects: 10 }])).toEqual([]);
    expect(sharedObjectTypes([])).toEqual([]);
    expect(ocelPreparationSummary(run("CONNECTED_COMPONENTS", 1)).headline).toMatch(/leave out the kind of object that most others share/);
  });
  it("counts all parts where only the first are shown", () => {
    const some = run("CONNECTED_COMPONENTS", 100);
    Object.assign(some.result as object, { truncated: true, returned_count: 100, candidate_count: 36455 });
    expect(ocelPreparationSummary(some).headline)
      .toBe("36,455 separate parts: groups of objects that never share an event. Showing the first 100. Pick one to open.");
  });
  it("keeps the words for several parts", () => {
    expect(ocelPreparationSummary(run("CONNECTED_COMPONENTS", 3), null, ["user"]).headline).toMatch(/^3 separate parts/);
  });
});
