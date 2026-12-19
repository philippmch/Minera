import { describe, expect, it } from "vitest";
import {
  APP_IMF_NOISE, appWorkflowForm, defaultWorkflowForm, plainDiscoveryError, workflowRunLabel,
} from "../src/workflow-discovery";
import { defaultAlignmentOptionsFor } from "../src/components/Conformance";
import { DEFAULT_ALIGNMENT_OPTIONS } from "../src/types";
import { MINER_GROUPS } from "../src/miners";

describe("round LM-B: discovery and conformance in plain use", () => {
  it("starts Inductive Miner infrequent with a noise threshold so it differs from the plain miner", () => {
    expect(appWorkflowForm("imf").noise).toBe(APP_IMF_NOISE);
    expect(appWorkflowForm("log").noise).toBe("");
    // The reference-call form keeps the library default for fixtures.
    expect(defaultWorkflowForm("imf").noise).toBe("");
  });

  it("names the run that produced the model", () => {
    const label = workflowRunLabel("inductive", appWorkflowForm("imf"));
    expect(label).toContain("noise 0.2");
    expect(label).not.toMatch(/native/i);
    expect(workflowRunLabel("inductive", appWorkflowForm("log"))).not.toContain("noise");
  });

  it("explains the brute-force grouping limit in words", () => {
    const text = plainDiscoveryError("POWL brute force would enumerate 678570 partitions of 12 activities (limit 100000)");
    expect(text).toContain("678,570");
    expect(text).toContain("12 activities");
    expect(text).toMatch(/Maximal or Dynamic clustering/);
    expect(plainDiscoveryError("something else")).toBe("something else");
  });

  it("aligns an uploaded model with the fast search like a mined one", () => {
    expect(defaultAlignmentOptionsFor("IMPORTED")).toEqual(DEFAULT_ALIGNMENT_OPTIONS);
    expect(defaultAlignmentOptionsFor("INDUCTIVE")).toEqual(DEFAULT_ALIGNMENT_OPTIONS);
  });

  it("tells what the slower miners give and cost", () => {
    const ilp = MINER_GROUPS.find((group) => group.id === "ilp");
    const genetic = MINER_GROUPS.find((group) => group.id === "genetic");
    expect(ilp?.tagline).toMatch(/Petri net/);
    expect(genetic?.tagline).toMatch(/Slow/);
  });
});
