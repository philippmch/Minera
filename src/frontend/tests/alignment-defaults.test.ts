import { describe, expect, it } from "vitest";
import { defaultAlignmentOptionsFor } from "../src/components/Conformance";
import { DEFAULT_ALIGNMENT_OPTIONS } from "../src/types";

// Round AI started a supplied model on the reference's public default
// (state-equation A*); round LM-B moved it back to the less-memory search,
// which aligns fitting cases along their token replay (receipt against its own
// BPMN model: 54 s -> under a second).
describe("defaultAlignmentOptionsFor", () => {
  it("starts an imported model on the less-memory search too", () => {
    expect(defaultAlignmentOptionsFor("imported")).toEqual(DEFAULT_ALIGNMENT_OPTIONS);
  });

  it("keeps the less-memory default for discovered models", () => {
    for (const miner of ["inductive", "alpha", "heuristics"])
      expect(defaultAlignmentOptionsFor(miner)).toEqual(DEFAULT_ALIGNMENT_OPTIONS);
    expect(DEFAULT_ALIGNMENT_OPTIONS.variant).toBe("dijkstra_less_memory");
  });
});
