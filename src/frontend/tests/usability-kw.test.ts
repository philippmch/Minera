import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hasStatusSteps, lifecycleStatusState } from "../src/lifecycle-steps";
import { LifecycleStatusNotice } from "../src/components/LifecycleStepsNotice";
import { mineFormEntries } from "../src/api";
import { hasActiveFilters } from "../src/app-logic";
import { socialNetworkError } from "../src/components/SocialNetwork";

const BPIC_2013 = ["In Progress", "Awaiting Assignment", "Resolved", "Closed", "Wait - User"];
const notice = (state: "offer" | "merged", activities: string[]) =>
  renderToStaticMarkup(createElement(LifecycleStatusNotice, {state, lifecycles: BPIC_2013, activities, onApply: () => {}}));

describe("steps named by activity and status", () => {
  it("offers only for status transitions, not for start/complete logs", () => {
    expect(hasStatusSteps(BPIC_2013)).toBe(true);
    expect(hasStatusSteps(["start", "complete"])).toBe(false);
    expect(hasStatusSteps(["complete"])).toBe(false);
    expect(hasStatusSteps(["", "Closed"])).toBe(false);
    expect(hasStatusSteps(["start", "end"])).toBe(true);
  });
  it("offers on a fresh open, says named after the notice, and steps aside for other filters", () => {
    expect(lifecycleStatusState(BPIC_2013, null)).toBe("offer");
    expect(lifecycleStatusState(BPIC_2013, {activityWithLifecycle: true})).toBe("merged");
    expect(lifecycleStatusState(BPIC_2013, {activityWithLifecycle: true, removeActivities: ["Accepted+Wait"]})).toBeNull();
    expect(lifecycleStatusState(BPIC_2013, {removeActivities: ["Accepted"]})).toBeNull();
    expect(lifecycleStatusState(["start", "complete"], null)).toBeNull();
  });
  it("words the notice for the log", () => {
    const offer = notice("offer", ["Accepted", "Queued", "Completed"]);
    expect(offer).toContain("5 statuses");
    expect(offer).toContain("and 2 more");
    expect(offer).toContain("only 3 steps");
    expect(offer).toContain("activity+status");
    expect(offer).toContain("Name steps by status too");
    const merged = notice("merged", ["Accepted+In Progress", "Queued+Awaiting Assignment"]);
    expect(merged).toContain("“Accepted+In Progress”");
    expect(merged).toContain("Use activity names only");
  });
  it("sends the option and counts it as a filter", () => {
    expect(mineFormEntries({activityWithLifecycle: true})).toContainEqual(["activity_with_lifecycle", "true"]);
    expect(mineFormEntries({}).some(([name]) => name === "activity_with_lifecycle")).toBe(false);
    expect(hasActiveFilters({activityWithLifecycle: true})).toBe(true);
  });
});

describe("social network errors in words", () => {
  it("names the missing field", () => {
    expect(socialNetworkError("KeyError: 'org:resource'")).toContain("no “org:resource” field");
    expect(socialNetworkError("something else")).toBe("something else");
  });
});

import { precomputedQualityRows } from "../src/model-comparison";

describe("Conformance opens on the models' scores", () => {
  const replay = (fitness: number, precision: number | null) => ({token_replay: {fitness, precision, generalization: 0.9, simplicity: 0.6}});
  it("reads the token replay every mined model already has, in the usual order", () => {
    const rows = precomputedQualityRows(["alpha", "inductive", "heuristic"], {inductive: replay(1, 0.25), alpha: replay(0.5, 0.5), heuristic: replay(0.9, null)});
    expect(rows?.map(row => row.id)).toEqual(["inductive", "heuristic", "alpha"]);
    expect(rows?.[0].fscore).toBeCloseTo(0.4);
    expect(rows?.[1].fscore).toBeNull();
    expect(rows?.[2].fscore).toBeCloseTo(0.5);
  });
  it("falls back to asking when a model has no scores", () => {
    expect(precomputedQualityRows(["inductive", "alpha"], {inductive: replay(1, 1), alpha: {token_replay: null}})).toBeNull();
    expect(precomputedQualityRows(["inductive"], undefined)).toBeNull();
  });
});

import { visibleChips } from "../src/components/FilterChips";

describe("long chip lists in the Filters bar", () => {
  const names = Array.from({length: 100}, (_, i) => `Person ${i}`);
  it("shows the first ones and every dropped one", () => {
    const shown = visibleChips(names, name => name === "Person 90", "", false);
    expect(shown).toHaveLength(41);
    expect(shown).toContain("Person 90");
    expect(visibleChips(names, () => false, "", true)).toHaveLength(100);
  });
  it("finds names by search", () => {
    expect(visibleChips(names, () => false, "son 9", false)).toEqual(["Person 9", ...Array.from({length: 10}, (_, i) => `Person ${90 + i}`)]);
    expect(visibleChips(["A", "B"], () => false, "", false)).toEqual(["A", "B"]);
  });
});
