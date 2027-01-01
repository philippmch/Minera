// Round LM-C352: a picture of any chart or table in two clicks, the app's own fonts, and Safari's engine.
import { afterEach, describe, expect, it, vi } from "vitest";
import { copiesPictures, copyPicture } from "../src/copy-picture";
import { letterRanges } from "../src/drawing-fonts";
import { serializeStyledSvg } from "../src/visualization-download";
import { partsOf, PICTURE_ACTIONS, type VisualizationTarget } from "../src/visualization-explanation";
import page from "../index.html?raw";
import main from "../src/main.tsx?raw";

// Vitest blanks imported CSS, so the stylesheet is read from disk.
const { readFileSync }: { readFileSync(path: URL, encoding: string): string } = await import(/* @vite-ignore */ String("node:fs"));
const fonts = readFileSync(new URL("../src/fonts.css", import.meta.url), "utf8");

afterEach(() => { vi.unstubAllGlobals(); });

describe("the fonts come with the app", () => {
  it("asks no other computer for them", () => {
    expect(page).not.toMatch(/(?:href|src)="(?:https?:)?\/\//);
    expect(fonts).not.toMatch(/url\(["']?(?:https?:)?\/\//);
    expect(main).toContain("./fonts.css");
    for (const family of ["Familjen Grotesk", "Spline Sans Mono"]) expect(fonts).toContain(family);
  });
  it("tells which letters a font file holds", () => {
    expect(letterRanges("U+0000-00FF, U+0131, U+4??")).toEqual([[0, 0xff], [0x131, 0x131], [0x400, 0x4ff]]);
    expect(letterRanges("")).toEqual([[0, 0x10ffff]]);
  });
  it("puts them into a saved drawing", () => {
    const drawing = { tag: "svg", attributes: [["viewBox", "0 0 10 10"]] as Array<[string, string]>, styles: [], children: [] };
    const face = '@font-face{font-family:"A";src:url(data:font/woff2;base64,AA==)}';
    expect(serializeStyledSvg(drawing, 10, 10, "#fff", "T", "http://localhost/", face)).toMatch(/<title>T<\/title><style>@font-face\{/);
    const without = serializeStyledSvg(drawing, 10, 10, "#fff", "T", "http://localhost/");
    expect(without).not.toContain("<style>");
    expect(without).not.toContain("not embedded");
  });
});

/** As much of an element as partsOf looks at. */
interface Piece { heading?: string; shows?: boolean; hidden?: boolean; }
const panel = (title: string, pieces: Piece[]) => {
  const children = pieces.map(({ heading, shows, hidden }) => {
    const own = heading === undefined ? [] : [{ textContent: heading, getClientRects: () => ({ length: hidden ? 0 : 1 }), closest: () => null }];
    return {
      matches: () => false,
      querySelector: () => shows ? {} : null,
      querySelectorAll: (what: string) => what === "h3" ? own : what === "svg" && shows ? [{}] : [],
      getBoundingClientRect: () => ({ height: 100 }),
    };
  });
  return { children, querySelector: () => ({ textContent: title }) } as unknown as HTMLElement;
};

describe("the parts of a long panel", () => {
  it("go from one heading to the next", () => {
    const whole = panel("How long cases take", [{}, { shows: true }, { heading: "By weekday" }, { shows: true }, { heading: "By month", shows: true }]);
    const parts = partsOf(whole);
    expect(parts.map(({ title, svgCount }) => [title, svgCount])).toEqual([["How long cases take, the first part", 1], ["By weekday", 1], ["By month", 1]]);
    expect(parts[1].part).toEqual([...whole.children].slice(2, 4));
  });
  it("has no first part where only words come before the first heading", () => {
    expect(partsOf(panel("Timing", [{}, { heading: "A", shows: true }, { heading: "B", shows: true }])).map(({ title }) => title)).toEqual(["A", "B"]);
  });
  it("leaves a panel of one thing whole, and a heading that is not shown out", () => {
    expect(partsOf(panel("Map", [{ shows: true }]))).toEqual([]);
    expect(partsOf(panel("Map", [{ heading: "A", shows: true }, { heading: "B", hidden: true }]))).toEqual([]);
  });
});

describe("a picture on the clipboard", () => {
  const gone = { element: { isConnected: false }, title: "Map", svgCount: 1 } as unknown as VisualizationTarget;
  it("is not offered where the browser takes none", () => {
    vi.stubGlobal("navigator", {});
    expect(copiesPictures()).toBe(false);
  });
  it("asks the clipboard at once, as Safari wants it, and says why the picture failed", async () => {
    const asked: unknown[] = [];
    vi.stubGlobal("ClipboardItem", class { constructor(public held: Record<string, Promise<Blob>>) {} });
    vi.stubGlobal("navigator", { clipboard: { write: (items: { held: Record<string, Promise<Blob>> }[]) => { asked.push(items[0].held["image/png"]); return items[0].held["image/png"]; } } });
    const copied = copyPicture(gone);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toBeInstanceOf(Promise);
    await expect(copied).rejects.toThrow("The visualization changed");
  });
});

it("leaves the row buttons out of a picture", () => {
  for (const what of ["button.btn-ghost", "button.btn-open", ".table-export", ".dotted-raster-note"]) expect(PICTURE_ACTIONS).toContain(what);
});
