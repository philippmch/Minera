import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { UnalignedNotice } from "../src/components/Conformance";
import { vectorPreview } from "../src/components/EmbeddingSearch";
import { DEFAULT_PROFILE, profileOptions } from "../src/clustering-workspace";
import { profileClusteringQuery } from "../src/api";

describe("alignments that run out of their time budget (round LF)", () => {
  it("reports the cases aligned in time and how to align the rest", () => {
    const html = renderToStaticMarkup(createElement(UnalignedNotice, {
      unaligned: [
        { activity_names: ["A", "B"], count: 200, time_limit_reached: true, total_time_reached: true },
        { activity_names: ["A"], count: 64, time_limit_reached: true, total_time_reached: true },
        { activity_names: Array.from({ length: 90 }, () => "C"), count: 92, time_limit_reached: false },
      ],
      unalignedCases: 356, alignedCases: 664,
    }));
    expect(html).toContain("The time budget ran out after 664 of 1,020 cases were aligned");
    expect(html).toContain("cover those 664");
    expect(html).toContain("264 cases were not finished");
    expect(html).toContain("Another 92 cases could not be aligned within the state limit");
    expect(html).toContain("<strong>Global timeout</strong>");
  });

  it("keeps the state-limit wording when the budget did not run out", () => {
    const html = renderToStaticMarkup(createElement(UnalignedNotice, {
      unaligned: [{ activity_names: ["A", "B"], count: 1, time_limit_reached: false }], unalignedCases: 1, alignedCases: 9,
    }));
    expect(html).toContain("<strong>1 case could not be aligned</strong>");
    expect(html).not.toContain("time budget");
  });
});

describe("the Search view's vector preview (round LF)", () => {
  it("shows the strongest entries with their dimensions instead of leading zeros", () => {
    const vector = Array.from({ length: 64 }, () => 0);
    vector[13] = 0.5; vector[40] = -0.7; vector[2] = 0.1;
    expect(vectorPreview(vector)).toBe("2: 0.100, 13: 0.500, 40: -0.700");
    expect(vectorPreview(vector, 2)).toBe("13: 0.500, 40: -0.700 · 1 more non-zero");
    expect(vectorPreview([0, 0])).toBe("all zeros");
    expect(vectorPreview([])).toBe("empty vector");
  });
});

describe("clustering scales numbers by default (round LF)", () => {
  it("asks for numbers rescaled to 0..1 unless the box is cleared", () => {
    expect(new URLSearchParams(profileClusteringQuery(profileOptions(DEFAULT_PROFILE))).get("profile_scale_numeric")).toBe("true");
    expect(profileClusteringQuery(profileOptions({ ...DEFAULT_PROFILE, scaleNumeric: false }))).not.toContain("profile_scale_numeric");
  });
});
