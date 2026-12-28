// Round PM: the groups that roles gave work on a table, however many people they name.
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseNativeJson } from "../src/native-json";
import { ORGANIZATIONAL_PATHS, organizationalRoleGroups, runOrganizationalWorkbench, withRoleGroups, type OrganizationalWorkbenchRun } from "../src/organizational-workbench";

afterEach(() => vi.unstubAllGlobals());

const source = { source_id: "3", dataset: "parcels.csv", case_count: 2, event_count: 800 };
const people = (count: number) => Array.from({ length: count }, (_, index) => ({ name: `Scanner ${1000 + index}`, count: 2 }));
const rolesRun = (count: number) => ({
  family: "roles", source, fields: [["source_id", "3"], ["roles_resource_attribute", "scanner"]], raw: "", tables: [],
  value: { family: "ROLE_DISCOVERY", variant: "log", roles: [{ activities: ["Sorted"], resources: people(count) }], diagnostics: { computed: true } },
}) as unknown as OrganizationalWorkbenchRun;
const diagnostics = `{"family":"LOCAL_DIAGNOSTICS","group_relative_focus":{},"group_relative_stake":{},"group_coverage":{},"group_member_contribution":{},
"diagnostics":{"computed":true,"output_truncated":false,"trace_count":2,"event_count":800,"group_count":0,"resource_count":0,"row_count":0,"skipped_events":0,"message":"ok"},
"input_context":{"source_id":"3","dataset":"parcels.csv","case_count":2,"event_count":800}}`;
const asked = async (count: number) => {
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => new Response(diagnostics));
  vi.stubGlobal("fetch", fetcher);
  const form = withRoleGroups({ fields: {} }, organizationalRoleGroups(rolesRun(count), source));
  const run = await runOrganizationalWorkbench("diagnostics", source, form);
  const [url, init] = fetcher.mock.calls[0];
  return { form, run, url: String(url), init: init as RequestInit };
};

describe("completed roles as diagnostics groups", () => {
  it("name a column every event has, where none was chosen", () => {
    const generated = organizationalRoleGroups(rolesRun(3), source);
    expect(withRoleGroups({ fields: {} }, generated).fields.local_diagnostics_group_attribute).toBe("case:concept:name");
    expect(withRoleGroups({ fields: { local_diagnostics_group_attribute: "" } }, generated).fields.local_diagnostics_group_attribute).toBe("case:concept:name");
    const kept = withRoleGroups({ fields: { local_diagnostics_group_attribute: "team", local_diagnostics_max_rows: "9" } }, generated);
    expect(kept.fields).toMatchObject({ local_diagnostics_group_attribute: "team", local_diagnostics_max_rows: "9", local_diagnostics_resource_attribute: "scanner" });
    expect(kept.roles_source_id).toBe("3");
  });
  it("are sent in the request line where they are few", async () => {
    const { url, init } = await asked(3);
    expect(url.startsWith(`${ORGANIZATIONAL_PATHS.diagnostics}?source_id=3`)).toBe(true);
    expect(init.body).toBeUndefined();
  });
  it("are sent in the body where a request line cannot hold them", async () => {
    const { url, init, run, form } = await asked(400);
    expect(url).toBe(ORGANIZATIONAL_PATHS.diagnostics);
    const sent = new URLSearchParams(String(init.body));
    expect(sent.get("source_id")).toBe("3");
    expect(sent.get("local_diagnostics_groups_json")).toBe(form.fields.local_diagnostics_groups_json);
    expect((parseNativeJson(sent.get("local_diagnostics_groups_json")!) as Record<string, string[]>)["Role 1"]).toHaveLength(400);
    expect(run.fields).toEqual([...sent]);
  });
});
