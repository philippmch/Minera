// Round ON: logs of a million rows whose texts hold separators, of 1,500 different steps, of more than a million events, and without people.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { profileClusteringQuery } from "../src/api";
import { NO_PEOPLE } from "../src/batches-on-demand";
import { leftOutIdentifiers, leftOutRarer } from "../src/cluster-overview";
import { DEFAULT_PROFILE, profileOptions } from "../src/clustering-workspace";
import { Batches } from "../src/components/Batches";
import { organizationalErrorText } from "../src/components/OrganizationalWorkspace";
import { CommonStepsOffer, commonStepsShare, KeepCommonStepsContext } from "../src/components/CommonStepsOffer";
import { fileMended, mendedNote } from "../src/csv-mended";
import { paddedCells } from "../src/csv-padded";
import { filterFormSeed } from "../src/filter-form-seed";
import { filterParts } from "../src/filter-parts";
import { describeFilters } from "../src/filter-summary";
import { activitiesAtDetail, defaultActivityDetail, withCommonVariants } from "../src/process-map-detail";
import { openLogEventCsv } from "../src/stream-open-log";
import type { MineraExport } from "../src/types";

afterEach(() => { vi.unstubAllGlobals(); });

describe("a table whose texts hold its separator", () => {
  const day = (n: number) => `2024-03-${String(1 + n % 28).padStart(2, "0")} 10:00:00`;
  const rows = Array.from({ length: 60 }, (_, n) => `${1000 + n};${["Saw", "Drill", "Pack"][n % 3]};${day(n)};${n % 7};${n % 4 ? "fine" : "within tolerance; released"};M${n % 3}`);
  const text = ["order;step;time;pieces;note;machine", ...rows].join("\n") + "\n";
  it("has it read as part of the text, wherever the column stands", async () => {
    const mended = await fileMended(new File([text], "prod.csv"), text, false);
    const lines = (await mended!.text()).trim().split("\n");
    expect(lines[1]).toBe('1000;Saw;2024-03-01 10:00:00;0;"within tolerance; released";M0');
    expect(lines[2]).toBe(rows[1]);
    expect(mendedNote(mended)).toMatchObject({ rows: 15, columns: ["note"] });
    // The same with two separators in the text, and with the text in the first or last column.
    const moved = (cells: (own: string[]) => string[]) => text.trim().split("\n").map((line, at) => { const own = line.split(";"); return cells([...own.slice(0, 4), own.slice(4, -1).join(";") + (at === 5 ? "; twice; more" : ""), own[own.length - 1]]).join(";"); }).join("\n") + "\n";
    for (const order of [[4, 0, 1, 2, 3, 5], [0, 1, 2, 3, 5, 4], [0, 1, 2, 3, 4, 5]]) {
      const other = moved((own) => order.map((at) => own[at])), put = await fileMended(new File([other], "prod.csv"), other, false);
      const quoted = (await put!.text()).split("\n").filter((line) => line.includes('"'));
      expect(quoted.length).toBe(15);
      expect(quoted.every((line) => /"within tolerance; released(; twice; more)?"/.test(line))).toBe(true);
    }
  });
  it("is left as it is where nothing is to be mended", async () => {
    const well = text.replaceAll("tolerance; ", "tolerance, ");
    expect(await fileMended(new File([well], "prod.csv"), well, false)).toBeNull();
  });
  it("is not taken for one with blanks around its values", () => {
    expect(paddedCells("prod.csv", text, false)).toBeNull();
    expect(paddedCells("padded.csv", text.replaceAll(";", " ; "), false)).toMatchObject({ all: true });
  });
});

/** A log of `steps` steps whose first ones are the most common. */
const many = (steps: number, variants: number): MineraExport => {
  let seed = 7;
  const next = (bound: number) => { seed = (seed * 48271) % 2147483647; return seed % bound; };
  const paths = Array.from({ length: variants }, () => ({ count: 1 + next(5), activities: Array.from({ length: 1 + next(9) }, () => Math.floor(steps * (next(1000) / 1000) ** 3)) }));
  const counts = new Float64Array(steps);
  for (const { count, activities } of paths) for (const id of activities) counts[id] += count;
  return { trace_count: 0, event_count: 0, edges: [], variants: paths, activities: Array.from(counts, (count, id) => ({ name: `s${id}`, count, start_count: 0, end_count: 0 })) } as unknown as MineraExport;
};

describe("a log of very many different steps", () => {
  it("opens its map with the 50 most common ones, and with all up to 100", () => {
    for (const steps of [101, 400, 1502]) expect(activitiesAtDetail(many(steps, 50), defaultActivityDetail(many(steps, 50))).shown).toBe(50);
    expect(defaultActivityDetail(many(100, 10))).toBe(100);
  });
  it("gives a page's map the same steps and paths from its variants taken together", () => {
    const log = many(300, 6000), common = withCommonVariants(log, 40);
    expect(common.variants.length).toBeLessThan(log.variants.length);
    for (const steps of [40, 23, 5]) {
      const whole = activitiesAtDetail(log, 100 * steps / 300, "cases"), short = activitiesAtDetail(common, 100 * steps / 300, "cases");
      expect(short.hidden).toEqual(whole.hidden);
      expect(short.data.edges).toEqual(whole.data.edges);
      expect(short.data.activities).toEqual(whole.data.activities);
    }
    const small = many(300, 100);
    expect(withCommonVariants(small, 40)).toBe(small);
  });
  it("offers to keep the most common ones, with their share of the events", () => {
    const log = many(300, 500), offer = (data: MineraExport, keep: boolean) => renderToStaticMarkup(createElement(KeepCommonStepsContext.Provider, { value: keep ? { keep: () => {}, drop: () => {}, busy: false } : null }, createElement(CommonStepsOffer, { data })));
    expect(offer(log, true)).toContain("Keep the 50 most common steps");
    expect(offer(log, true)).toContain(commonStepsShare(log));
    expect(offer(many(50, 500), true)).toBe("");
    expect(offer(log, false)).toBe("");
    const share = (...counts: number[]) => commonStepsShare({ activities: counts.map((count) => ({ count })) } as unknown as MineraExport, 1);
    expect([share(3, 1), share(999, 1), share(...Array<number>(500).fill(1)), share()]).toEqual(["75% of the events", "99% of the events", "less than 1% of the events", "0% of the events"]);
  });
  it("names that filter, takes it off by itself and shows it in the form", () => {
    expect(describeFilters({ maxActivities: 50 })).toEqual(["only the 50 most common steps"]);
    expect(describeFilters({ maxActivities: 50, topActivitiesAttributeKey: "kind" })).toEqual(["1 filter"]);
    expect(filterParts({ maxActivities: 50, minLength: 2 }).map(({ text, without }) => [text, without])).toContainEqual(["only the 50 most common steps", { minLength: 2 }]);
    expect(filterFormSeed({ maxActivities: 50 })).toEqual({ seed: { maxActivities: "50" }, carried: {} });
    expect(filterFormSeed({ maxActivities: 50, topActivitiesAttributeKey: "kind" }).seed.maxActivities).toBeUndefined();
  });
  it("is grouped by the features most cases have", () => {
    expect(new URLSearchParams(profileClusteringQuery(profileOptions(DEFAULT_PROFILE))).get("profile_common_features")).toBe("500");
    expect(profileClusteringQuery(profileOptions({ ...DEFAULT_PROFILE, scaleNumeric: false }))).not.toContain("common_features");
    const message = "3 groups; identifier columns left out: Ticket; rarer features left out: 40023";
    expect(leftOutRarer(message)).toBe(40023);
    expect(leftOutIdentifiers(message)).toEqual(["Ticket"]);
    expect(leftOutRarer("3 groups")).toBe(0);
  });
});

describe("the open log as a stream", () => {
  it("is taken in several answers when it has more than a million events", async () => {
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
    const asked: { sql: string; limit: string | null }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/schema")) return json({ family: "LOG_QUERY_SCHEMA", source_id: "7", dataset: "shop.csv", event_count: 2_400_000, case_count: 9, table_name: "dataframe", event_index_column: "__minera_event_index", sqlite_available: true, duckdb_configured: false, columns: ["case", "step", "time", "__minera_event_index"], roles: { case: "case", activity: "step", timestamp: "time", resource: null } });
      asked.push({ sql: new TextDecoder().decode(await new Response(init?.body).arrayBuffer()), limit: new URL(url, "http://x").searchParams.get("limit") });
      return json({ family: "LOG_QUERY", engine: "sqlite", source_id: "7", sql: "", event_index_column: "__minera_event_index", columns: ["a", "b", "c"], rows: [[String(asked.length), "Pay", "2024-01-01"]], output_truncated: false, can_filter: false, selected_event_indices: [] });
    }));
    const file = await openLogEventCsv();
    expect(await file.text()).toBe("case_id,activity,timestamp\n1,Pay,2024-01-01\n2,Pay,2024-01-01\n3,Pay,2024-01-01\n");
    expect(asked.map(({ sql, limit }) => [/ORDER BY "time", "__minera_event_index"( LIMIT .*)$/.exec(sql)?.[1], limit])).toEqual([[" LIMIT 1000000 OFFSET 0", "1000000"], [" LIMIT 1000000 OFFSET 1000000", "1000000"], [" LIMIT 400000 OFFSET 2000000", "400000"]]);
  });
});

describe("batches of a log that names nobody", () => {
  const shown = (resources: unknown) => renderToStaticMarkup(createElement(Batches, { sourceId: "4", data: { activities: [], edges: [], variants: [], traces: [], trace_count: 5, event_count: 9, ...(resources ? { resources } : {}) } as unknown as MineraExport }));
  it("are not looked for", () => {
    expect(shown({ total_handovers: 0, resources: [], handovers: [] })).toContain(NO_PEOPLE);
    expect(shown({ total_handovers: 0, resources: [], handovers: [] })).not.toContain("Find batches");
  });
  it("are offered where it names someone, or where it is not known", () => {
    expect(shown({ total_handovers: 0, resources: [{ name: "Ann", event_count: 9 }], handovers: [] })).toContain("Find batches");
    expect(shown(null)).toContain("Find batches");
  });
  it("have it said in words by the tools for people as well", () => {
    expect(organizationalErrorText("KeyError: 'resource'")).toBe("This log has no “resource” field. Name the field to use in the form above, if one says who did the work.");
    expect(organizationalErrorText("KeyError: 'Team'")).toBe("This log has no “Team” field. Name the field to use in the form above.");
  });
});
