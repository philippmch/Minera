// Round MG: the views a big log opens on answer sooner.
import { describe, expect, it } from "vitest";
import { rasterDots } from "../src/dotted-raster";
import { eventInstants, instantAt, parseInstant } from "../src/log-clock";

describe("the dotted chart's dots in pixels", () => {
  const alpha = (pixels: Uint8ClampedArray, width: number, x: number, y: number) => pixels[(y * width + x) * 4 + 3];
  const colour = (pixels: Uint8ClampedArray, width: number, x: number, y: number) => Array.from(pixels.slice((y * width + x) * 4, (y * width + x) * 4 + 3));

  it("draws a dot in its colour at the dots' opacity, transparent elsewhere", () => {
    const pixels = rasterDots(12, 12, [{ color: "#ff0000", centres: [6, 6] }], 1.5, 0.78);
    expect(colour(pixels, 12, 5, 5)).toEqual([255, 0, 0]);
    expect(alpha(pixels, 12, 5, 5)).toBe(Math.round(0.78 * 255));
    expect(alpha(pixels, 12, 0, 0)).toBe(0);
    expect(alpha(pixels, 12, 11, 11)).toBe(0);
  });
  it("counts overlapping dots of one colour once, as one filled path does", () => {
    const one = rasterDots(12, 12, [{ color: "#0000ff", centres: [6, 6] }], 1.5, 0.5);
    const three = rasterDots(12, 12, [{ color: "#0000ff", centres: [6, 6, 6, 6, 6.01, 6] }], 1.5, 0.5);
    expect(alpha(three, 12, 5, 5)).toBe(alpha(one, 12, 5, 5));
  });
  it("lays each colour over the ones before it", () => {
    const pixels = rasterDots(12, 12, [{ color: "#ff0000", centres: [6, 6] }, { color: "#00ff00", centres: [6, 6] }], 1.5, 0.5);
    const [red, green] = colour(pixels, 12, 5, 5);
    expect(green).toBeGreaterThan(red);
    expect(red).toBeGreaterThan(0);
    expect(alpha(pixels, 12, 5, 5)).toBeGreaterThan(Math.round(0.5 * 255));
  });
  it("leaves out dots off the canvas or without a place, and an empty canvas", () => {
    const pixels = rasterDots(8, 8, [{ color: "#123456", centres: [-50, 4, 4, Number.NaN, 400, 400, 7.9, 7.9] }], 1.5, 1);
    expect(alpha(pixels, 8, 7, 7)).toBeGreaterThan(0);
    expect(alpha(pixels, 8, 0, 4)).toBe(0);
    expect(rasterDots(0, 5, [{ color: "#123456", centres: [1, 1] }], 1.5, 1).length).toBe(0);
  });
});

describe("event times read once", () => {
  it("parses each timestamp once for an events list, NaN where it does not parse", () => {
    const events = [{ timestamp: "2024-03-01T10:00:00+01:00" }, { timestamp: "" }, { timestamp: "soon" }, { timestamp: null }, {}];
    const instants = eventInstants(events);
    expect(instants[0]).toBe(parseInstant("2024-03-01T10:00:00+01:00"));
    expect(instantAt(instants, 0)).toBe(Date.parse("2024-03-01T09:00:00Z"));
    for (const index of [1, 2, 3, 4]) expect(instantAt(instants, index)).toBeNull();
    expect(eventInstants(events)).toBe(instants);
  });
  it("reads a list again once it has grown", () => {
    const events = [{ timestamp: "2024-03-01T10:00:00Z" }];
    const first = eventInstants(events);
    events.push({ timestamp: "2024-03-02T10:00:00Z" });
    const second = eventInstants(events);
    expect(second).not.toBe(first);
    expect(second.length).toBe(2);
    expect(instantAt(second, 1)).toBe(Date.parse("2024-03-02T10:00:00Z"));
  });
});
