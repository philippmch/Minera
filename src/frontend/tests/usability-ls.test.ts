import { describe, expect, it } from "vitest";
import { PROFILE_CASE_LIMIT, caseLimitNotice, plainClusteringError } from "../src/components/ClusteringWorkspace";

describe("grouping cases on a log with more cases than one run compares", () => {
  it("says how many cases the log has and how to narrow it", () => {
    const notice = caseLimitNotice(150370);
    expect(notice).toContain("150,370 cases");
    expect(notice).toContain(PROFILE_CASE_LIMIT.toLocaleString("en-US"));
    expect(notice).toContain("Filters");
  });

  it("turns the server's trace bound error into the same notice on a big log", () => {
    expect(plainClusteringError("trace bound exceeded", PROFILE_CASE_LIMIT + 1)).toBe(caseLimitNotice(PROFILE_CASE_LIMIT + 1));
  });

  it("points at the Maximum traces setting when the log is under the limit", () => {
    const message = plainClusteringError("trace bound exceeded", 5000);
    expect(message).toContain("Maximum traces");
    expect(message).toContain(PROFILE_CASE_LIMIT.toLocaleString("en-US"));
  });

  it("leaves other errors as they are", () => {
    expect(plainClusteringError("no numeric features", 10)).toBe("no numeric features");
    expect(plainClusteringError("trace bound exceeded", undefined)).toContain("Maximum traces");
  });
});
