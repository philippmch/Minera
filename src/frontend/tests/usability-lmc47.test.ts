import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { socialNetworkGraph } from "../src/model-view-data";
import { DEFAULT_SOCIAL_NETWORK, networkTieCases, networkTieText, networkWeightMeaning } from "../src/social-network-options";
import { resourceTiesText } from "../src/components/SocialNetwork";
import { ModelGraph } from "../src/components/ModelGraph";
import type { OrganizationalSnaResult } from "../src/types";
import { sessionQueryRoles, casesWithValuesSql, columnValuesSql, queryRoles, queryValues, sqlLiteral, valueColumns, valueLookalikes } from "../src/query-starters";

// Round LM-C47: the social network's ties keep or leave out the cases they stand for, a picked person's ties are
// listed in words and in the table, and the graph names people instead of their place in the output.

const network = (directed = true): OrganizationalSnaResult => ({
  family: "ORGANIZATIONAL_SNA", variant: directed ? "handover" : "working_together", directed,
  resources: ["Huber", "Kaya", "Schulz, Anna"],
  edges: [{ source: 0, target: 1, weight: 307 }, { source: 1, target: 0, weight: 197 }, { source: 2, target: 1, weight: 12 }, { source: 0, target: 0, weight: 40 }],
  diagnostics: { computed: true, message: "", trace_count: 2000, event_count: 8860, output_truncated: false },
} as unknown as OrganizationalSnaResult);

describe("what a tie of the social network stands for (round LM-C47)", () => {
  it("keeps handovers only without distance decay, and people who worked together", () => {
    expect(networkTieCases(DEFAULT_SOCIAL_NETWORK)).toBe("handover");
    expect(networkTieCases({ ...DEFAULT_SOCIAL_NETWORK, beta: "0.5" })).toBeNull();
    expect(networkTieCases({ ...DEFAULT_SOCIAL_NETWORK, variant: "working_together" })).toBe("together");
    expect(networkTieCases({ ...DEFAULT_SOCIAL_NETWORK, variant: "working_together_pandas" })).toBe("together");
    expect(networkTieCases({ ...DEFAULT_SOCIAL_NETWORK, variant: "subcontracting" })).toBeNull();
    expect(networkTieCases({ ...DEFAULT_SOCIAL_NETWORK, variant: "jointactivities" })).toBeNull();
    // Another resource field names other people than the filters see.
    expect(networkTieCases({ ...DEFAULT_SOCIAL_NETWORK, resource: "Bearbeiter" }, "Bearbeiter")).toBe("handover");
    expect(networkTieCases({ ...DEFAULT_SOCIAL_NETWORK, resource: "Abteilung" }, "Bearbeiter")).toBeNull();
    expect(networkTieCases({ ...DEFAULT_SOCIAL_NETWORK, variant: "handover_pandas", caseId: "Auftrag" })).toBeNull();
  });
  it("says the cases in words", () => {
    expect(networkTieText("handover", "Huber", "Kaya")).toBe("cases where work went from “Huber” to “Kaya”");
    expect(networkTieText("handover", "Huber", "Huber")).toBe("cases where “Huber” did two steps in a row");
    expect(networkTieText("together", "Huber", "Kaya")).toBe("cases “Huber” and “Kaya” both worked on");
  });
});

describe("what a weight means (round LM-C47)", () => {
  it("reads the strongest tie as a share", () => {
    expect(networkWeightMeaning("handover", DEFAULT_SOCIAL_NETWORK, "Huber", "Kaya", 0.04475)).toBe("A weight is the tie's share of all handovers: 4.48% of them went from “Huber” to “Kaya”.");
    expect(networkWeightMeaning("together", { ...DEFAULT_SOCIAL_NETWORK, variant: "working_together" }, "Huber", "Kaya", 0.376)).toBe("A weight is the share of the cases both people worked on: “Huber” and “Kaya” worked on 37.6% of the cases together.");
    expect(networkWeightMeaning("handover", { ...DEFAULT_SOCIAL_NETWORK, normalize: true }, "Huber", "Kaya", 0.5)).toBeNull();
    expect(networkWeightMeaning(null, DEFAULT_SOCIAL_NETWORK, "Huber", "Kaya", 0.5)).toBeNull();
  });
});

describe("a picked person and the graph (round LM-C47)", () => {
  it("lists a person's ties strongest first, with their direction", () => {
    const result = network();
    expect(resourceTiesText(result, result.resources, 0)).toBe("→ “Kaya” 307 · ← “Kaya” 197 · with themselves 40");
    expect(resourceTiesText(result, result.resources, 1, 2)).toBe("← “Huber” 307 · → “Huber” 197 · 1 more in the table below");
    const together = network(false);
    expect(resourceTiesText(together, together.resources, 2)).toBe("“Kaya” 12");
  });
  it("names a person's ties on their node and both ends in a tie's tooltip", () => {
    const graph = socialNetworkGraph(network());
    expect(graph.nodes.map((node) => node.detail)).toEqual(["3 ties", "3 ties", "1 tie"]);
    const html = renderToStaticMarkup(createElement(ModelGraph, { graph, title: "Resource network", style: "network" }));
    expect(html).toContain("<title>Huber → Kaya: 307.0000</title>");
    expect(html).not.toContain("r0 → r1");
  });
});

describe("Keep cases where a column is a value, on the Query page (round LM-C47)", () => {
  const columns = ["Auftrag", "Tätigkeit", "Beginn", "Bearbeiter", "Region", "Menge", "__minera_event_index"];
  const opened = { active_source: { source_selectors: { case_id_key: "Auftrag", activity_key: "Tätigkeit", timestamp_key: "Beginn", resource_key: "Bearbeiter", lifecycle_key: "" } } };
  const roles = queryRoles(columns, "__minera_event_index", sessionQueryRoles(opened));
  it("reads the roles the log was opened with before guessing them from the names", () => {
    // Only the step and the person are guessed from the German names; the case and the time come from the open.
    expect(queryRoles(columns, "__minera_event_index")).toEqual({ activity: "Tätigkeit", resource: "Bearbeiter" });
    expect(queryRoles(["case:concept:name", "concept:name", "time:timestamp"], undefined, sessionQueryRoles(null))).toEqual({ case: "case:concept:name", activity: "concept:name", timestamp: "time:timestamp" });
    // A selector the table lacks is guessed instead.
    expect(queryRoles(["case_id", "activity"], undefined, { case: "Auftrag" })).toEqual({ case: "case_id", activity: "activity" });
  });
  it("offers the columns other than the case id, the time and the event index", () => {
    expect(roles).toMatchObject({ case: "Auftrag", activity: "Tätigkeit", timestamp: "Beginn", resource: "Bearbeiter" });
    expect(valueColumns(columns, roles, "__minera_event_index")).toEqual(["Tätigkeit", "Bearbeiter", "Region", "Menge"]);
    // A step's start and end times are not offered either, whatever role they were opened with.
    expect(valueColumns(["case:concept:name", "concept:name", "time:timestamp", "Beginn", "Ende", "start_timestamp", "Region"], {}, "i")).toEqual(["case:concept:name", "concept:name", "Region"]);
  });
  it("lists a column's values with their cases", () => {
    expect(columnValuesSql(roles, "dataframe", "Region")).toBe('SELECT "Region" AS value, COUNT(DISTINCT "Auftrag") AS cases\nFROM "dataframe"\nGROUP BY 1\nORDER BY 2 DESC, 1');
    expect(columnValuesSql({}, "dataframe", "Region")).toContain("COUNT(*) AS events");
    const values = queryValues([["Nord", 685], ["Süd", 456], [null, 3], [["a"], 2], [2.5000000001, 1]]);
    expect(values.map((value) => value.text)).toEqual(["Nord", "Süd", "(empty)", "2.5"]);
  });
  it("writes the values as the engine compares them", () => {
    expect(sqlLiteral("O'Brien", "sqlite")).toBe("'O''Brien'");
    expect(sqlLiteral(12, "duckdb")).toBe("12");
    expect(sqlLiteral(true, "sqlite")).toBe("1");
    expect(sqlLiteral(false, "duckdb")).toBe("FALSE");
  });
  it("keeps the cases holding a value, its other spellings, or none of them", () => {
    expect(casesWithValuesSql(roles, "dataframe", "sqlite", "Region", ["Nord"])).toBe('SELECT *\nFROM "dataframe"\nWHERE "Auftrag" IN (SELECT "Auftrag" FROM "dataframe" WHERE "Region" = \'Nord\')');
    expect(casesWithValuesSql(roles, "dataframe", "sqlite", "Region", ["Nord", "nord", "NORD"], true)).toBe('SELECT *\nFROM "dataframe"\nWHERE "Auftrag" NOT IN (SELECT "Auftrag" FROM "dataframe" WHERE "Region" IN (\'Nord\', \'nord\', \'NORD\'))');
    expect(casesWithValuesSql(roles, "dataframe", "sqlite", "Region", [null])).toContain('WHERE "Region" IS NULL)');
    expect(casesWithValuesSql({}, "dataframe", "sqlite", "Menge", [3], true)).toBe('SELECT *\nFROM "dataframe"\nWHERE NOT ("Menge" = 3)');
    expect(casesWithValuesSql(roles, "dataframe", "sqlite", "Region", [])).toBeNull();
  });
  it("finds the picked value written in other ways, never numbers or empty cells", () => {
    const values = queryValues([["Nord", 685], ["Süd", 456], ["nord", 40], ["Sued", 33], ["NORD", 11], ["10", 2], ["1.0", 1], [null, 1]]);
    expect(valueLookalikes(values, values[0]).map((value) => value.text)).toEqual(["nord", "NORD"]);
    expect(valueLookalikes(values, values[1]).map((value) => value.text)).toEqual(["Sued"]);
    expect(valueLookalikes(values, values[5])).toEqual([]);
    expect(valueLookalikes(values, values[7])).toEqual([]);
  });
});
