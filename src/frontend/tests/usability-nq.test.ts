// Round NQ: the amount picked on the page is the one its helper threads go by; and long lists are sorted in space that is kept.
// (A very large log's helper thread, which was given its case table alone, reads the cases since round NS: usability-ns.test.ts.)
import { afterEach, describe, expect, it } from "vitest";
import { amountPicks, picksGiven } from "../src/case-amounts";
import { ascending, orderOf, ranks, shareRanks } from "../src/sorted";

afterEach(() => picksGiven([]));

describe("the amount picked on the page", () => {
  it("is the one a helper goes by", () => {
    const picks = [{ ids: ["case:Amount"], how: "last" as const }];
    picksGiven(picks);
    expect(amountPicks()).toBe(picks);
    picksGiven([{ ids: ["case:Amount"], how: "last" }]);
    expect(amountPicks()).toBe(picks);
  });
});

describe("long lists in order", () => {
  it("are sorted right in the space of the lists before them", () => {
    let seed = 7;
    const next = () => (seed = (seed * 48_271) % 2_147_483_647);
    for (const size of [3_000, 200_000, 5_000, 300_000, 140_000]) {
      const values = Float64Array.from({ length: size }, () => next() % 50_000), sorted = Float64Array.from(values).sort();
      expect(ascending(values)).toEqual(sorted);
      const order = orderOf(values);
      expect(order.every((place, at) => values[place] === sorted[at] && (!at || values[order[at - 1]] < values[place] || order[at - 1] < place))).toBe(true);
      const places = ranks(values), shares = shareRanks(values);
      expect(shares.every((share, at) => share === (places[at] + 0.5) / size)).toBe(true);
    }
  });
});
