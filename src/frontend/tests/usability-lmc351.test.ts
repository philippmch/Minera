// Round LM-C351: the first open, the downloads and the app on a phone.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Landing } from "../src/components/Landing";
import { MapHint } from "../src/components/MapHint";
import { useFirstTap } from "../src/first-tap";
import { fingersViewBox } from "../src/map-fingers";
import { ownStyles, pictureStyles, plainColours } from "../src/svg-styles";
import { animationsOver, downloadScale, foldedAway } from "../src/visualization-explanation";
import { wholePicture } from "../src/whole-picture";
import { workflowDownloadName, type WorkflowRun } from "../src/workflow-discovery";
import claimsText from "../public/sample-claims.csv?raw";
import shopText from "../public/sample-shop.json?raw";

const nothing = () => {};
const landing = (more: object = {}) => renderToStaticMarkup(createElement(Landing, { onOpenFile: nothing, onLoadSample: nothing, onLoadOcelSample: nothing, onLoadClaimsSample: nothing, error: null, mining: false, ...more }));

describe("the start page", () => {
  it("shows what a file must hold, with an example to download", () => {
    const page = landing();
    expect(page).toContain("a row for each step");
    expect(page).toContain("<td>Payment checked</td>");
    expect(page).toContain('download="minera-example.csv"');
  });
  it("keeps it out of the way while columns are checked or a log is read", () => {
    expect(landing({ mining: true })).not.toContain("What to open");
    expect(landing({ columnPicker: "Columns" })).not.toContain("What to open");
  });
  it("says of each sample what is in it", () => {
    const claims = claimsText.trim().split("\n").slice(1), page = landing();
    expect(page).toContain(`${new Set(claims.map((row) => row.split(",")[0])).size} claims · ${claims.length.toLocaleString("en")} steps`);
    const shop = JSON.parse(shopText) as { objects: { type: string }[] };
    expect(page).toContain(`${shop.objects.filter((object) => object.type === "orders").length} orders`);
  });
});

describe("a map under two fingers", () => {
  const view = { x: 0, y: 0, w: 400, h: 400 }, rect = { left: 0, top: 0, width: 400, height: 400 };
  const at = (clientX: number, clientY: number) => ({ clientX, clientY });
  it("moves along with them", () => {
    expect(fingersViewBox(view, rect, [at(100, 100), at(200, 100)], [at(130, 150), at(230, 150)], 100, 1600)).toEqual({ x: -30, y: -50, w: 400, h: 400 });
  });
  it("grows around what is between them, up to a limit", () => {
    expect(fingersViewBox(view, rect, [at(150, 200), at(250, 200)], [at(100, 200), at(300, 200)], 100, 1600)).toEqual({ x: 100, y: 100, w: 200, h: 200 });
    expect(fingersViewBox(view, rect, [at(199, 200), at(201, 200)], [at(0, 200), at(400, 200)], 100, 1600).w).toBe(100);
  });
  it("says so where there is no mouse", () => {
    const hint = renderToStaticMarkup(createElement(MapHint, { mouse: "click a step", finger: "tap a step" }));
    expect(hint).toContain("scroll to zoom · drag to pan · click a step");
    expect(hint).toContain("two fingers move and zoom it · tap a step");
  });
});

describe("a bar that is tapped", () => {
  // The hook as a chart calls it, with what is shown at the time of the tap.
  const tapOf = (shown: number | null) => { let tap: ReturnType<typeof useFirstTap> | undefined; renderToStaticMarkup(createElement(() => { tap = useFirstTap(shown); return null; })); return tap!; };
  it("shows its figures first and acts on the second tap", () => {
    const first = tapOf(null), second = tapOf(4), other = tapOf(3);
    for (const tap of [first, second, other]) tap.down({ pointerType: "touch" });
    expect([first.acts(4), second.acts(4), other.acts(4)]).toEqual([false, true, false]);
  });
  it("acts at once for a mouse, whose leaving clears the figures", () => {
    const tap = tapOf(4);
    tap.down({ pointerType: "mouse" });
    expect([tap.acts(2), tap.left()]).toEqual([true, true]);
    tap.down({ pointerType: "touch" });
    expect(tap.left()).toBe(false);
  });
});

describe("a saved picture", () => {
  it("has twice the pixels of the screen, as far as a browser can paint them", () => {
    expect(downloadScale(800, 600)).toBe(2);
    expect(downloadScale(4000, 2000)).toBeCloseTo(Math.SQRT2);
    expect(downloadScale(6000, 5000)).toBe(1);
  });
  it("has all of a map that opened on its first steps, as large as it is seen", () => {
    expect(wholePicture("0 0 400 2000", "0 0 400 600", 400, 600)).toEqual({ viewBox: "0 0 400 2000", width: 400, height: 2000 });
    expect(wholePicture("0 0 3000 300", "0 0 1000 300", 1000, 300)).toEqual({ viewBox: "0 0 3000 300", width: 3000, height: 300 });
  });
  it("keeps what is seen where that is all of it, or a part somebody chose", () => {
    expect(wholePicture("0 0 400 300", "0 0 400 300", 800, 600)).toBeNull();
    // A view narrower than its drawing's room shows what is beside it too.
    expect(wholePicture("-50 0 500 300", "0 0 400 300", 1200, 600)).toBeNull();
    expect(wholePicture(null, "0 0 400 600", 400, 600)).toBeNull();
  });
  it("draws a graph of hundreds of steps smaller", () => {
    const all = wholePicture("0 0 20000 10000", "0 0 1000 500", 1000, 500)!;
    expect(all.width * all.height).toBeLessThan(12_100_000);
  });
  it("knows mixed colours", () => {
    expect(plainColours("color(srgb 1 0.5 0 / 0.25)")).toBe("rgba(255, 128, 0, 0.25)");
    expect(plainColours("linear-gradient(color(srgb 0 0 0), rgb(1, 2, 3))")).toBe("linear-gradient(rgba(0, 0, 0, 1), rgb(1, 2, 3))");
  });
  it("gives an element of a drawing what its parent does not", () => {
    const element = (attributes: string[] = []) => ({ hasAttribute: (name: string) => attributes.includes(name) }) as unknown as Element;
    const style = (values: Record<string, string>) => ({ getPropertyValue: (name: string) => values[name] ?? "none" }) as unknown as CSSStyleDeclaration;
    const group = pictureStyles(element(), style({ fill: "rgb(1, 2, 3)", opacity: "1" }));
    expect(group.has("opacity")).toBe(false);
    const same = pictureStyles(element(), style({ fill: "rgb(1, 2, 3)", opacity: "0.5" }));
    expect(ownStyles(element(), same, group)).toEqual([["opacity", "0.5"]]);
    expect(ownStyles(element(["fill"]), same, group)).toContainEqual(["fill", "rgb(1, 2, 3)"]);
  });
  it("does not wait for an animation that is over but never said so", async () => {
    const never = new Promise<never>(() => {}), view = (playState: string) => ({ getAnimations: () => [{ playState, finished: never, effect: { getComputedTiming: () => ({ endTime: 550 }) } }] }) as unknown as Element;
    const began = Date.now();
    await animationsOver(view("finished"));
    expect(Date.now() - began).toBeLessThan(500);
    await animationsOver(view("running"));
    expect(Date.now() - began).toBeLessThan(4000);
  });
  it("leaves out what is folded away", () => {
    const part = (localName: string) => ({ localName, style: { display: "", listStyle: "" }, ownerDocument: { defaultView: null } });
    const closed = { open: false, children: [part("summary"), part("p")] }, open = { open: true, children: [part("summary"), part("p")] };
    foldedAway({ querySelectorAll: () => [closed, open] } as unknown as HTMLElement);
    expect(closed.children.map(({ style }) => style.display)).toEqual(["", "none"]);
    expect(open.children.map(({ style }) => style.display)).toEqual(["", ""]);
  });
});

describe("a saved model", () => {
  const run = (method: string, variant: string, fileName?: string) => ({ value: { method, variant }, fileName }) as unknown as WorkflowRun;
  it("is named after its log", () => {
    expect(workflowDownloadName(run("inductive", "log"), "pnml", "claims 2026.csv")).toBe("claims 2026 - inductive model.pnml");
    expect(workflowDownloadName(run("alpha", "plus"), "bpmn", "claims.csv")).toBe("claims - alpha plus model.bpmn");
    expect(workflowDownloadName(run("inductive", "log", "minera-inductive-main-paths"), "ptml", "claims.csv")).toBe("claims - inductive main paths.ptml");
  });
});
