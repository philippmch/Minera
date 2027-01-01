// The dots of a large dotted chart written straight into pixels (round MG).
// One canvas path of hundreds of thousands of circles took the browser 2.3 s
// to draw on BPIC 2017's applications (771,148 events), and stamping a drawn
// dot as an image was slower still. Here each colour's dots are laid into a
// coverage mask (overlapping dots of a colour count once, as one path filled
// them), and each colour's mask is laid over the pixels below it at the dots'
// opacity, in the order given.

import { inChunks, wholly, type Slices } from "./slices";

/** One colour's dots: "#rrggbb" and the dots' centres in pixels, x and y in turn. */
export interface DotLayer {
  readonly color: string;
  readonly centres: ArrayLike<number>;
}

const SUBPIXEL = 4;

/** Coverage (0..255) of a disc of `radius` around a centre at (dx, dy) of its pixel's corner, for each subpixel offset. */
function stamps(radius: number): { size: number; reach: number; cover: Uint8Array[] } {
  const reach = Math.ceil(radius) + 1, size = 2 * reach + 1;
  const cover: Uint8Array[] = [];
  for (let sy = 0; sy < SUBPIXEL; sy++)
    for (let sx = 0; sx < SUBPIXEL; sx++) {
      const stamp = new Uint8Array(size * size);
      const cx = (sx + 0.5) / SUBPIXEL, cy = (sy + 0.5) / SUBPIXEL;
      for (let py = 0; py < size; py++)
        for (let px = 0; px < size; px++) {
          // The pixel's centre against the disc's edge, one pixel of soft edge.
          const distance = Math.hypot(px - reach + 0.5 - cx, py - reach + 0.5 - cy);
          const share = Math.min(1, Math.max(0, radius + 0.5 - distance));
          stamp[py * size + px] = Math.round(share * 255);
        }
      cover.push(stamp);
    }
  return { size, reach, cover };
}

/** Each stamp as the pixels it covers: how far from the dot's pixel, and how much. */
function stampParts(radius: number, width: number) {
  const { size, reach, cover } = stamps(radius);
  return { reach, parts: cover.map((stamp) => {
    const at = [...stamp.keys()].filter((cell) => stamp[cell] > 0);
    return {
      columns: Int32Array.from(at, (cell) => (cell % size) - reach), rows: Int32Array.from(at, (cell) => Math.floor(cell / size) - reach),
      steps: Int32Array.from(at, (cell) => (Math.floor(cell / size) - reach) * width + (cell % size) - reach), shares: Uint8Array.from(at, (cell) => stamp[cell]),
    };
  }) };
}

function rgb(color: string): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1] ?? "9a9a9a";
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

/** Dots laid down between two pauses of `rasterDotSlices`. */
const SLICE_DOTS = 8192;

/**
 * RGBA pixels (width x height, not premultiplied, transparent where no dot
 * lies) of the layers drawn in order, each dot a disc of `radius` pixels at
 * `opacity`.
 */
export function rasterDots(width: number, height: number, layers: readonly DotLayer[], radius: number, opacity: number): Uint8ClampedArray<ArrayBuffer> {
  return wholly(rasterDotSlices(width, height, layers, radius, opacity));
}

/** Round MM: `rasterDots` in slices (560,000 dots took 0.4 s, on every click in the legend). */
export function* rasterDotSlices(width: number, height: number, layers: readonly DotLayer[], radius: number, opacity: number): Slices<Uint8ClampedArray<ArrayBuffer>> {
  const pixels = new Uint8ClampedArray(width * height * 4);
  if (width <= 0 || height <= 0) return pixels;
  const { reach, parts } = stampParts(radius, width);
  const mask = new Uint8Array(width * height);
  // The pixels a layer touches, each once: never more than there are.
  let touched = new Int32Array(1024), count = 0;
  const lay = (centres: ArrayLike<number>, from: number, to: number) => {
    for (let at = from; at < to; at += 2) {
      const x = centres[at], y = centres[at + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const fx = Math.floor(x), fy = Math.floor(y);
      const sx = Math.min(SUBPIXEL - 1, Math.floor((x - fx) * SUBPIXEL)), sy = Math.min(SUBPIXEL - 1, Math.floor((y - fy) * SUBPIXEL));
      const { columns, rows, steps, shares } = parts[sy * SUBPIXEL + sx];
      const inside = fx >= reach && fy >= reach && fx + reach < width && fy + reach < height, centre = fy * width + fx;
      if (count + shares.length > touched.length) { const grown = new Int32Array(Math.max(touched.length * 2, count + shares.length)); grown.set(touched); touched = grown; }
      for (let i = 0; i < shares.length; i++) {
        if (!inside) {
          const column = fx + columns[i], row = fy + rows[i];
          if (column < 0 || column >= width || row < 0 || row >= height) continue;
        }
        const index = centre + steps[i], share = shares[i], before = mask[index];
        if (share <= before) continue;
        if (before === 0) touched[count++] = index;
        mask[index] = share;
      }
    }
  };
  const blend = (color: string, opacity: number, from: number, to: number) => {
    const [red, green, blue] = rgb(color);
    for (let i = from; i < to; i++) {
      const index = touched[i], alpha = (mask[index] / 255) * opacity;
      mask[index] = 0;
      const at = index * 4, below = pixels[at + 3] / 255;
      const out = alpha + below * (1 - alpha);
      if (out <= 0) continue;
      const keep = (below * (1 - alpha)) / out, take = alpha / out;
      pixels[at] = red * take + pixels[at] * keep;
      pixels[at + 1] = green * take + pixels[at + 1] * keep;
      pixels[at + 2] = blue * take + pixels[at + 2] * keep;
      pixels[at + 3] = out * 255;
    }
  };
  for (const { color, centres } of layers) {
    count = 0;
    const end = centres.length - (centres.length % 2);
    for (let from = 0; from < end; from += 2 * SLICE_DOTS) { lay(centres, from, Math.min(end, from + 2 * SLICE_DOTS)); yield; }
    for (let from = 0; from < count; from += 8 * SLICE_DOTS) { blend(color, opacity, from, Math.min(count, from + 8 * SLICE_DOTS)); yield; }
  }
  return pixels;
}

/** Whether so many dots lie on a plane of so many pixels that most are hidden under others: twice as many as have room beside each other. */
export const isCrowded = (dots: number, width: number, height: number, radius: number): boolean => dots * Math.PI * radius * radius > 2 * width * height;

/** What a spot with several dots is filled with, where one alone has the dots' opacity. */
const FULL = 0.94;

/**
 * Round SO: of 1.3 million steps of a hospital, 24 to a pixel, the colour laid down last hid all others: the chart was one violet band, the
 * colour of "Discharged", a step in twenty-four. Here each pixel has the colour of one of the dots that cover it, drawn by lot, the same one each
 * time: what is common at a place shows most there, and how the steps follow each other can be seen again. Layers as for `rasterDotSlices`.
 */
export function* rasterMixedSlices(width: number, height: number, layers: readonly DotLayer[], radius: number, opacity: number): Slices<Uint8ClampedArray<ArrayBuffer>> {
  const pixels = new Uint8ClampedArray(width * height * 4);
  if (width <= 0 || height <= 0) return pixels;
  const { reach, parts } = stampParts(radius, width);
  /** Of each pixel: the highest lot so far, 0 for none; the layer it is of; how much of the pixel is covered, and whether by several dots. */
  const lots = new Uint32Array(width * height), of = new Uint16Array(width * height), covered = new Uint8Array(width * height), several = new Uint8Array(width * height);
  let dot = 0;
  for (const [layer, { centres }] of layers.entries()) {
    const end = centres.length - (centres.length % 2);
    for (let from = 0; from < end; from += 2 * SLICE_DOTS) {
      for (let at = from, to = Math.min(end, from + 2 * SLICE_DOTS); at < to; at += 2) {
        const x = centres[at], y = centres[at + 1], lot = lotOf(dot++);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        const fx = Math.floor(x), fy = Math.floor(y), inside = fx >= reach && fy >= reach && fx + reach < width && fy + reach < height, centre = fy * width + fx;
        const { columns, rows, steps, shares } = parts[Math.min(SUBPIXEL - 1, Math.floor((y - fy) * SUBPIXEL)) * SUBPIXEL + Math.min(SUBPIXEL - 1, Math.floor((x - fx) * SUBPIXEL))];
        for (let i = 0; i < shares.length; i++) {
          if (!inside) { const column = fx + columns[i], row = fy + rows[i]; if (column < 0 || column >= width || row < 0 || row >= height) continue; }
          const index = centre + steps[i], share = shares[i];
          if (share > covered[index]) covered[index] = share;
          // The soft edge of a dot takes no pixel from a dot that covers it.
          if (share < 128 && lots[index]) continue;
          if (lots[index]) several[index] = 1;
          if (lot > lots[index]) { lots[index] = lot; of[index] = layer; }
        }
      }
      yield;
    }
  }
  const colors = layers.map(({ color }) => rgb(color));
  yield* inChunks(lots.length, (from, to) => { for (let index = from; index < to; index++) if (lots[index]) {
    const [red, green, blue] = colors[of[index]], at = index * 4;
    pixels[at] = red; pixels[at + 1] = green; pixels[at + 2] = blue;
    pixels[at + 3] = covered[index] * (several[index] ? FULL : opacity);
  } });
  return pixels;
}
/** A number from 1 up, without an order, the same for a dot each time. */
const lotOf = (dot: number): number => { let x = Math.imul(dot + 1, 0x9e3779b1); x = Math.imul(x ^ x >>> 15, 0x2c1b3c6d); x = Math.imul(x ^ x >>> 12, 0x297a2d39); return (x ^ x >>> 15) >>> 0 || 1; };
