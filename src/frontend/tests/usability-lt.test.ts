import { describe, expect, it } from "vitest";
import { PROFILE_CASE_LIMIT, memoryLimitNotice, plainClusteringError } from "../src/components/ClusteringWorkspace";
import { DEFAULT_PROFILE, profileOptions } from "../src/clustering-workspace";

describe("grouping the cases of a big log (round LT)", () => {
  it("sends logs of more than 100,000 cases, such as Road Traffic Fines, to the server", () => {
    expect(PROFILE_CASE_LIMIT).toBeGreaterThan(150370);
    expect(profileOptions(DEFAULT_PROFILE).profile_max_traces).toBe(PROFILE_CASE_LIMIT);
    expect(() => profileOptions({ ...DEFAULT_PROFILE, traces: String(PROFILE_CASE_LIMIT + 1) })).toThrow(/Maximum traces/);
  });

  it("says in words when the log would not fit the server's memory", () => {
    const message = "profile clustering: memory bound exceeded (251734 cases, 1595923 events)";
    const notice = plainClusteringError(message, 251734);
    expect(notice).toBe(memoryLimitNotice(message));
    expect(notice).toContain("251,734 cases, 1,595,923 events");
    expect(notice).toContain("Filters");
    expect(notice).not.toContain("memory bound");
  });

  it("keeps the wording without counts", () => {
    expect(memoryLimitNotice("profile clustering: memory bound exceeded")).toMatch(/^This log is too big to group/);
  });
});

describe("people named by number in the resource network (round LT)", () => {
  it("drops the .0 a column of staff numbers read as floats gives every name", async () => {
    const { plainResourceNames } = await import("../src/components/SocialNetwork");
    expect(plainResourceNames(["561.0", "10.0", "nan", "0.0"])).toEqual(["561", "10", "nan", "0"]);
  });
  it("leaves names alone when any is not a whole number", async () => {
    const { plainResourceNames } = await import("../src/components/SocialNetwork");
    expect(plainResourceNames(["561.0", "10.5"])).toEqual(["561.0", "10.5"]);
    expect(plainResourceNames(["Anna", "1.0"])).toEqual(["Anna", "1.0"]);
    expect(plainResourceNames(["nan"])).toEqual(["nan"]);
  });
});

describe("the grouping request for a million cases (round LT)", () => {
  it("builds the query the app sends by default", async () => {
    const { profileClusteringQuery } = await import("../src/api");
    const query = new URLSearchParams(profileClusteringQuery(profileOptions(DEFAULT_PROFILE)));
    expect(query.get("profile_max_traces")).toBe("1000000");
    expect(() => profileClusteringQuery({ profile_max_traces: 1000001 })).toThrow(/safety limit/);
    expect(() => profileClusteringQuery({ profile_max_features: 100001 })).toThrow(/safety limit/);
  });
});
