import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import ModelsPending from "../src/components/ModelsPending";
import { loadModels, modelsLoad } from "../src/pending-models";
import { activitiesAtDetail, defaultActivityDetail } from "../src/process-map-detail";
import type { MineraExport } from "../src/types";
import type { LogQuerySchema } from "../src/log-query";
import { defaultWorkflowForm, runWorkflowDiscovery } from "../src/workflow-discovery";

// Round OG: a column of remarks or ticket subjects taken for the step has thousands of different "steps". The backend works
// out no models for more than 1,000 (they filled its memory), and the page says so and what to do, without "Try again".
const data = () => ({ dataset: "tickets.csv", source_id: "7", trace_count: 2, event_count: 4, activities: [], variants: [], models_pending: true }) as unknown as MineraExport;
const answer = (error: string, status: number) => vi.stubGlobal("fetch", vi.fn(async () =>
  new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json" } })));
const panel = (log: MineraExport) => renderToStaticMarkup(createElement(ModelsPending, { data: log }));

afterEach(() => { vi.unstubAllGlobals(); });

describe("a log of too many different steps for models", () => {
  it("says how many there are and what to do", async () => {
    answer("this log has 20314 different steps, and models are worked out for up to 1000", 413);
    const log = data();
    await expect(loadModels(log)).rejects.toThrow("20314 different steps");
    expect(modelsLoad(log)).toMatchObject({ status: "error", tooManySteps: true });
    const shown = panel(log);
    expect(shown).toContain("Too many different steps for a model");
    expect(shown).toContain("This log has 20,314 different steps, and models are worked out for up to 1,000.");
    expect(shown).toContain("Choose other columns");
    expect(shown).not.toContain("Try again");
  });

  it("says so on the Process models page too", async () => {
    answer("this log has 2000 different steps, and models are worked out for up to 1000", 413);
    await expect(runWorkflowDiscovery("inductive", defaultWorkflowForm("log"), { source_id: "7" } as unknown as LogQuerySchema))
      .rejects.toThrow("This log has 2,000 different steps, and models are worked out for up to 1,000. If another column names the steps");
  });

  it("offers another try where something else went wrong", async () => {
    answer("the disk is full", 400);
    const log = data();
    await expect(loadModels(log)).rejects.toThrow("the disk is full");
    expect(modelsLoad(log)).toEqual({ status: "error", error: "the disk is full" });
    expect(panel(log)).toContain("Try again");
  });
});

describe("the process map of a log of very many steps", () => {
  // Drawing 2,000 boxes stopped the page for 26 seconds.
  const log = (steps: number) => ({
    activities: Array.from({ length: steps }, (_, id) => ({ name: `s${id}`, count: 1 + (id % 7), start_count: 1, end_count: 1 })),
    edges: [], variants: Array.from({ length: steps }, (_, id) => ({ activities: [id], count: 1 + (id % 7) })),
  }) as unknown as MineraExport;
  // Round ON: 50 instead of 300, and from 100 steps on instead of 400.
  it("opens with the 50 most common ones", () => {
    for (const steps of [101, 401, 600, 2000, 9999]) expect(activitiesAtDetail(log(steps), defaultActivityDetail(log(steps))).shown).toBe(50);
  });
  it("shows every step of a log of up to 100", () => {
    expect(defaultActivityDetail(log(100))).toBe(100);
    expect(defaultActivityDetail(log(3))).toBe(100);
  });
});
