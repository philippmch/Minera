// Round ML: copying a big table, a resource network of one person, columns clicked into a query.
import {afterEach, describe, expect, it, vi} from "vitest";
import {copyText} from "../src/sheet-export";
import {emptyNetworkText} from "../src/components/SocialNetwork";
import {withColumn} from "../src/query-starters";

afterEach(() => vi.unstubAllGlobals());

describe("copying where the browser gives no clipboard permission", () => {
  const page = (execCommand: (listener: ((event: unknown) => void) | undefined) => boolean) => {
    let listener: ((event: unknown) => void) | undefined;
    const area = {value: "", style: {}, setAttribute: vi.fn(), select: vi.fn(), remove: vi.fn()};
    vi.stubGlobal("navigator", {clipboard: {writeText: () => Promise.reject(new Error("denied"))}});
    vi.stubGlobal("document", {
      createElement: () => area, body: {appendChild: vi.fn()},
      addEventListener: (_: string, added: (event: unknown) => void) => {listener = added;},
      removeEventListener: () => {listener = undefined;},
      execCommand: () => execCommand(listener),
    });
    return {area, listening: () => listener !== undefined};
  };
  it("hands the text to the copy event instead of laying it out as a selection", async () => {
    const setData = vi.fn(), preventDefault = vi.fn(), text = "a\tb\n".repeat(50_000);
    const {area, listening} = page(listener => {listener?.({clipboardData: {setData}, preventDefault}); return true;});
    await copyText(text);
    expect(setData).toHaveBeenCalledWith("text/plain", text);
    expect(preventDefault).toHaveBeenCalled();
    expect(area.value.length).toBe(1);
    expect(area.remove).toHaveBeenCalled();
    expect(listening()).toBe(false);
  });
  it("says so when the browser refuses", async () => {
    const {area, listening} = page(() => false);
    await expect(copyText("x")).rejects.toThrow("the browser refused to copy.");
    expect(area.remove).toHaveBeenCalled();
    expect(listening()).toBe(false);
    page(() => true);  // nothing took the text
    await expect(copyText("x")).rejects.toThrow("the browser refused to copy.");
  });
});

describe("a resource network without ties", () => {
  const message = "the reference raises ValueError: zero-size array to reduction operation maximum which has no identity (no connections)";
  const result = (resources: string[], text = message) => ({resources, diagnostics: {computed: false, message: text}}) as unknown as Parameters<typeof emptyNetworkText>[0];
  it("is explained in words", () => {
    expect(emptyNetworkText(result(["Ann"]))).toContain("Only “Ann” worked on the cases shown");
    expect(emptyNetworkText(result(["Ann", "Bob"]))).toContain("Nobody in the cases shown is connected by this metric.");
    expect(emptyNetworkText(result(["Ann"], "stopped at the limit"))).toBe("stopped at the limit");
  });
});

describe("columns clicked into a query", () => {
  const click = (sql: string, name: string, at = sql.length) => withColumn(sql, at, at, name);
  it("read as a list", () => {
    const first = click("SELECT ", '"a"');
    expect(first).toEqual({sql: 'SELECT "a"', cursor: 10});
    expect(click(first.sql, '"b c"').sql).toBe('SELECT "a", "b c"');
    expect(click("SELECT\nFROM", '"a"', 6)).toEqual({sql: 'SELECT "a"\nFROM', cursor: 10});
    expect(click('SELECT * FROM "log"', '"a"').sql).toBe('SELECT * FROM "log" "a"');
    expect(click('SELECT * FROM "log" WHERE ', '"a"').sql).toBe('SELECT * FROM "log" WHERE "a"');
  });
});
