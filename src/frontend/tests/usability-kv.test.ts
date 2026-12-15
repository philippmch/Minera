import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { lifecycleSteps, lifecycleStepsState, oneEventPerStepFilters } from "../src/lifecycle-steps";
import { LifecycleStepsNotice } from "../src/components/LifecycleStepsNotice";

const notice = (state: "offer" | "merged", timing: boolean, lifecycles: string[]) => renderToStaticMarkup(createElement(LifecycleStepsNotice, {state, timing, lifecycles, onApply: () => {}}));

describe("one event per step on start/complete logs", () => {
  it("finds the complete transition and the ones to drop", () => {
    expect(lifecycleSteps(["COMPLETE", "SCHEDULE", "START"])).toEqual({complete: "COMPLETE", others: ["SCHEDULE", "START"]});
    expect(lifecycleSteps(["start", "complete"])).toEqual({complete: "complete", others: ["start"]});
    expect(lifecycleSteps(["complete"])).toBeNull();
    expect(lifecycleSteps([])).toBeNull();
    expect(lifecycleSteps(["start", "end"])).toBeNull();
    expect(oneEventPerStepFilters(["start", "complete"])).toEqual({removeLifecycles: ["start"]});
  });
  it("offers on a fresh open, says merged after the notice, and steps aside for other filters", () => {
    const lifecycles = ["complete", "start"];
    expect(lifecycleStepsState(lifecycles, null)).toBe("offer");
    expect(lifecycleStepsState(lifecycles, {})).toBe("offer");
    expect(lifecycleStepsState(lifecycles, {removeLifecycles: ["start"]})).toBe("merged");
    expect(lifecycleStepsState(lifecycles, {removeLifecycles: ["start"], removeActivities: ["Pay"]})).toBeNull();
    expect(lifecycleStepsState(lifecycles, {removeActivities: ["Pay"]})).toBeNull();
    expect(lifecycleStepsState(["complete"], null)).toBeNull();
  });
  it("words the notice for the log and keeps Timing's start events", () => {
    const offer = notice("offer", false, ["START", "COMPLETE", "SCHEDULE"]);
    expect(offer).toContain("“start” and “schedule”");
    expect(offer).toContain("up to 3 times");
    expect(offer).toContain("Count each step once");
    expect(notice("offer", false, ["start", "complete"])).toContain("each step twice");
    expect(notice("offer", true, ["start", "complete"])).toBe("");
    expect(notice("merged", true, ["start", "complete"])).toContain("needs the start events");
  });
});
