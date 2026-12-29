// Round PZ: what makes some objects of an object-centric log stay longer at a value, in words.
import { describe, expect, it } from "vitest";
import { countedFrom, dimensionName, findingText, groupName, mostly, whereGroup, type OcelValueDimension, type OcelValueHistory } from "../src/ocel-values";
import { durationCell } from "../src/timing-overview";

const dimensions: OcelValueDimension[] = [
  { type: null, attribute: "brand", different: 5, groups: [] },
  { type: "technician", attribute: null, different: 60, groups: [] },
  { type: "customer", attribute: "contract", different: 2, groups: [] },
  { type: null, attribute: "weight", different: 0, groups: [] },
];
const say = (finding: Partial<Parameters<typeof findingText>[0]>) =>
  findingText({ value: "in repair", dimension: 0, count: 100, others: 900, typical: 172_800, others_typical: 43_200, ...finding }, dimensions, durationCell);

describe("round PZ: what makes a difference", () => {
  it("says who stays longer, by whatever the objects are parted", () => {
    expect(say({ name: "Norda" })).toBe("“in repair” usually lasts 2 days where the brand is Norda, otherwise 12 hours.");
    expect(say({ dimension: 1, name: "T07" })).toBe("“in repair” usually lasts 2 days with technician T07, otherwise 12 hours.");
    expect(say({ dimension: 2, name: "premium" })).toContain("where the customer’s contract is premium,");
    expect(say({ dimension: 3, from: 1400 })).toContain("where the weight is 1,400 or more,");
  });
  it("says what comes then more often", () => {
    expect(say({ value: "testing", next: "in repair", dimension: 1, name: "T07", typical: 0.449, others_typical: 0.004 }))
      .toBe("After “testing” comes “in repair” in 45% with technician T07, otherwise in under 1%.");
  });
  it("names groups and the ways to part the objects", () => {
    expect([{ from: null, below: 0.3 }, { from: 0.3, below: 12.5 }, { from: 12.5, below: null }, { name: "" }].map(groupName)).toEqual(["under 0.3", "0.3 to under 12.5", "12.5 or more", "(empty)"]);
    expect(dimensions.map(dimensionName)).toEqual(["brand", "technician", "customer’s contract", "weight"]);
    expect(whereGroup(dimensions[3], { from: 0, below: 5 })).toBe("where the weight is 0 to under 5");
  });
  it("tells the usual next value, with shares where there are several", () => {
    expect(mostly([["sold", 100]], 100)).toBe("sold");
    expect(mostly([["invoiced", 90], ["in repair", 8], ["lost", 2]], 100)).toBe("invoiced 90%, in repair 8%");
    expect(mostly([[null, 60], ["a", 40]], 100)).toBe("no value 60%, a 40%");
  });
  it("quotes each step that ends an object", () => {
    const history = { object_type: "repair", ended_by: ["Close repair", "Decline quote"], objects: 5, in_progress: 1 } as OcelValueHistory;
    expect(countedFrom(history)).toBe("A repair counts from its first event until its last “Close repair” or “Decline quote”.");
  });
});
