// Round QN: the main steps of a log whose cases hardly share a path, Transform and Query in plain words, cases a query found kept on every view.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KeepCommonStepsContext } from "../src/components/CommonStepsOffer";
import { MainStepsOffer } from "../src/components/MainStepsOffer";
import { AIMS, TransformationHub } from "../src/components/TransformationHub";
import { featureWords, namedByEnd, placeShown, placeText, placeWords, shownColumn } from "../src/feature-words";
import { mainSteps, mainStepsWords, offeredPaths } from "../src/main-steps";
import { openingPaths } from "../src/model-paths";
import { caseIdsFoundSql, casesFoundSql } from "../src/query-starters";
import type { MineraExport, VariantStat } from "../src/types";

const NAMES = ["Registered", "Triage", "Seen", "Discharged", "Blood count", "Vital signs", "X-ray", "Visit"];
/** Stays that go through four steps; tests and visits come between them in an order of their own. */
function ward(cases = 200, skip = 0): MineraExport {
  const variants: VariantStat[] = [], counts = new Array<number>(NAMES.length).fill(0);
  for (let own = 0; own < cases; own++) {
    const path = [0, 1], between = [own % 4, Math.floor(own / 4) % 4, Math.floor(own / 16) % 4, Math.floor(own / 64) % 4].map((id) => id + 4);
    path.push(...between.slice(0, 2));
    if (own >= skip) path.push(2);
    path.push(...between.slice(2), 3);
    path.forEach((id) => counts[id]++);
    variants.push({ activities: path, count: 1 });
  }
  return { dataset: "ward.csv", trace_count: cases, event_count: counts.reduce((a, b) => a + b, 0), variants, activities: NAMES.map((name, id) => ({ id, name, count: counts[id] })) } as unknown as MineraExport;
}

describe("the main steps of a log whose cases hardly share a path", () => {
  it("are those that most cases do, and do once", () => {
    const found = mainSteps(ward(200, 20))!;
    expect(new Set(found.steps)).toEqual(new Set(["Registered", "Triage", "Seen", "Discharged"]));
    expect(new Set(found.without)).toEqual(new Set(["Blood count", "Vital signs", "X-ray", "Visit"]));
    expect(found.between.map(({ activities, count }) => [activities.join(), count])).toEqual([["0,1,2,3", 180], ["0,1,3", 20]]);
  });
  it("are not looked for where the cases share their paths, or no step is done once by most", () => {
    const log = ward();
    expect(mainSteps({ ...log, variants: [{ activities: [0, 1, 2, 3], count: 150 }, ...log.variants.slice(0, 50)] } as MineraExport)).toBeNull();
    expect(mainSteps({ ...log, variants: log.variants.map(({ count }, own) => ({ activities: [4 + own % 4, 4 + Math.floor(own / 4) % 4, 4 + own % 4], count })) } as MineraExport)).toBeNull();
    // Paths the page does not know all of say nothing.
    expect(mainSteps({ ...log, trace_count: 900 } as MineraExport)).toBeNull();
  });
  it("are what the model opens on where every path is a thicket, and stay a choice beside every path", () => {
    const offered = offeredPaths(ward());
    expect(offered.map(({ label }) => label)).toEqual(["Every path", "Main steps"]);
    expect(openingPaths(offered, 20, null)?.label).toBe("Main steps");
    expect(openingPaths(offered, 3, null)).toBeNull();
    expect(openingPaths(offered, 20, "Every path")).toBeNull();
  });
  it("are told with what is left out and how many cases do them so", () => {
    expect(mainStepsWords({ steps: ["A", "B", "C"], without: ["X", "Y", "Z"] }, { cases: 100, through: 93 }))
      .toBe("Of the 6 steps these are the 3 that most cases do, and do once. The other 3, such as “X” or “Y”, come at any time, again or seldom, and are left out. 93% of the cases do these 3 as drawn, the other 7 do not.");
    expect(mainStepsWords({ steps: ["A", "B", "C"], without: ["X"] }, { cases: 100, through: null })).toContain("The other one, “X”, comes at any time");
  });
  it("can be kept with a click, where the log can be filtered", () => {
    const shown = (value: unknown) => renderToStaticMarkup(createElement(KeepCommonStepsContext.Provider, { value: value as never }, createElement(MainStepsOffer, { data: ward() })));
    expect(shown({ keep: () => {}, drop: () => {}, busy: false })).toContain("Keep only the 4 main steps");
    expect(shown(null)).toBe("");
  });
});

describe("a table of numbers in words", () => {
  it("names its columns", () => {
    expect(featureWords("event:concept:name@Refund paid")).toBe("Refund paid");
    expect(featureWords("succession:concept:name@Label sent#Label expired")).toBe("Label sent, then Label expired");
    expect(featureWords("event:org:resource@Ann")).toBe("By: Ann");
    expect(featureWords("trace:case:region@North")).toBe("region: North");
    expect(featureWords("something else")).toBe("something else");
  });
  it("shows seconds as times and numbers without a tail; the files keep both", () => {
    const took = shownColumn("@@caseDuration");
    expect([took.heading, took.shown(1177844.0625)]).toEqual(["How long it took", "13.6 days"]);
    expect(shownColumn("num_events").shown(2238.2727272727275)).toBe(2238.273);
    expect(shownColumn("price (seconds)")).toMatchObject({ heading: "price (seconds)" });
    expect(shownColumn("@@next_time").shown(null)).toBeNull();
  });
  it("counts from 1, and says of a week when it ends", () => {
    expect([placeText("source_case_position", 0), placeText("event_position", 2), placeText("timestamp_epoch_seconds", Date.UTC(2025, 2, 2) / 1000)]).toEqual([1, 3, "2025-03-02"]);
    const weeks = "/api/log-to-features?features_variant=temporal&features_grouper_freq=W&rows=5000";
    expect([namedByEnd(weeks), namedByEnd(weeks.replace("=W", "=D")), namedByEnd(undefined)]).toEqual([true, false, false]);
    expect([placeWords("timestamp_epoch_seconds", true), placeWords("timestamp_epoch_seconds")]).toEqual(["Up to", "From"]);
    expect(placeShown("timestamp_epoch_nanoseconds")).toBe(false);
  });
});

describe("Transform", () => {
  const hub = (initialAim?: string) => renderToStaticMarkup(createElement(TransformationHub, { data: { dataset: "a.csv", trace_count: 3, event_count: 9, variants: [], activities: [] } as unknown as MineraExport, available: true, mining: false, onOpenTransformed: () => {}, initialAim }));
  it("asks what somebody wants to make", () => {
    const html = hub(), titles = AIMS.flatMap(({ aims }) => aims.map(({ title }) => title));
    expect(new Set(titles).size).toBe(titles.length);
    for (const title of titles) expect(html).toContain(title);
  });
  it("opens each of them, with a way back", () => {
    for (const { aims } of AIMS) for (const { title } of aims) expect(hub(title), title).toContain("Everything you can make");
  });
});

describe("the cases a query found", () => {
  it("are counted and named from its own SQL", () => {
    expect(casesFoundSql('SELECT * FROM log WHERE a = 1;\n', "Case ID")).toBe('SELECT COUNT(DISTINCT "Case ID") AS cases\nFROM (SELECT * FROM log WHERE a = 1\n)');
    // A comment at the end does not swallow the bracket.
    expect(caseIdsFoundSql("SELECT * FROM log -- all", "case_id")).toMatch(/-- all\n\)$/);
  });
});
