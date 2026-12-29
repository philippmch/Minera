import { afterEach, describe, expect, it, vi } from "vitest";
import { requestOcelDiscovery } from "../src/api";
import { preparedOcelResultFile, requestOcelPreparation } from "../src/ocel-preparation";

afterEach(() => vi.unstubAllGlobals());

const filtered = { family: "OCEL_FILTER", variant: "OBJECT_TYPES", log: { "ocel:events": {}, "ocel:objects": {}, "ocel:objectChanges": [] },
  preview: { rows: 500, outputs: [{ events: 9000, objects: 900, relations: 18000, object_links: 0, object_changes: 0 }] } };
const source = new File([new Uint8Array(2 ** 20)], "orders.json");
const answer = `{"objectTypes":[],"events":[],"objects":[]${" ".repeat(2 ** 20)}}`;

/** Requests as "path: file or name of the log", answered in turn. */
function backend(...answers: Response[]) {
  const seen: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const form = init.body as FormData, name = form.get("kept_log");
    seen.push(`${url}: ${name === null ? (form.get("log") as File).name : `name ${String(name)}`}`);
    return answers.shift()!;
  }));
  return seen;
}
const prepared = async () => {
  backend(new Response(JSON.stringify(filtered)));
  return requestOcelPreparation("filter", source, "variant=object_types&types=orders", undefined, 500);
};

describe("a prepared object-centric log", () => {
  it("is opened without going back to the backend that wrote it", async () => {
    const run = await prepared();
    const seen = backend(new Response(answer, { headers: { "X-Minera-Kept-Output": "kept-2" } }), new Response("{}", { status: 400 }));
    const file = await preparedOcelResultFile(run, 0, source, undefined, true);
    expect(await file.text()).toBe(answer);
    await requestOcelDiscovery(file, { variant: "ocdfg" }).catch(() => undefined);
    expect(seen[0]).toBe("/api/ocel/filter?variant=object_types&types=orders&output=0&open_output=true: orders.json");
    expect(seen[1]).toMatch(/^\/api\/ocel\/discover\?.*: name kept-2$/);
  });

  it("is sent where the backend kept none, or no longer has it", async () => {
    const run = await prepared();
    let seen = backend(new Response(answer), new Response("{}", { status: 400 }));
    await requestOcelDiscovery(await preparedOcelResultFile(run, 0, source, undefined, true), {}).catch(() => undefined);
    expect(seen[1]).toMatch(/: orders \(filtered\)\.json$/);
    seen = backend(new Response(answer, { headers: { "X-Minera-Kept-Output": "kept-3" } }), new Response("{}", { status: 410 }), new Response("{}", { status: 400 }));
    await requestOcelDiscovery(await preparedOcelResultFile(run, 0, source, undefined, true), {}).catch(() => undefined);
    expect(seen.slice(1).map(request => request.replace(/.*: /, ""))).toEqual(["name kept-3", "orders (filtered).json"]);
  });

  it("is only saved where it is not opened", async () => {
    const run = await prepared(), seen = backend(new Response(answer));
    await preparedOcelResultFile(run, 0, source);
    expect(seen).toEqual(["/api/ocel/filter?variant=object_types&types=orders&output=0: orders.json"]);
  });
});
