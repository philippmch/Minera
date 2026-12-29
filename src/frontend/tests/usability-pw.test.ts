import { afterEach, describe, expect, it, vi } from "vitest";
import { ocelDiscoveryQuery } from "../src/api";
import { changingValueRows } from "../src/ocel-overview";

afterEach(() => vi.unstubAllGlobals());

describe("the values that change in an object-centric log", () => {
  it("are asked for beside the OC-DFG alone", () => {
    expect(ocelDiscoveryQuery({ variant: "ocdfg", changing_values: true })).toContain("include_changing_values=true");
    expect(ocelDiscoveryQuery({ changing_values: true })).toContain("include_changing_values=true");
    expect(ocelDiscoveryQuery({ variant: "ocpn", changing_values: true })).not.toContain("changing");
    expect(ocelDiscoveryQuery({ variant: "ocdfg" })).not.toContain("changing");
  });

  it("are listed by how often they change, with what the objects end with", () => {
    const rows = changingValueRows([
      { object_type: "truck", attribute: "mileage", objects: 90, changed: 90, changes: 1800, last_values: [["103", 1], ["108", 1], ["109", 1]], different_last_values: 90 },
      { object_type: "parcel", attribute: "status", objects: 1000, changed: 800, changes: 4000, last_values: [["delivered", 995], ["lost", 5]], different_last_values: 2 },
      { object_type: "parcel", attribute: "place", objects: 1000, changed: 500, changes: 1800, last_values: [["Hamburg", 400], ["", 300], ["Berlin", 200]], different_last_values: 1203 },
      { object_type: "parcel", attribute: "scan", objects: 5000, changed: 5000, changes: 5000, last_values: [], different_last_values: null },
    ]);
    expect(rows.map(row => [row.type, row.attribute, row.perObject, row.end])).toEqual([
      ["parcel", "scan", 1, "over 1,000 different values"],
      ["parcel", "status", 5, "delivered (over 99%), lost (under 1%)"],
      ["parcel", "place", 3.6, "Hamburg (40%), (empty) (30%), Berlin (20%) and 1,200 more"],
      ["truck", "mileage", 20, "90 different values"],
    ]);
  });

  it("are none where the backend says nothing of them", () => {
    expect(changingValueRows(undefined)).toEqual([]);
  });
});
