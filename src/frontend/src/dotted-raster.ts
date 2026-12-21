// The dots of a large dotted chart written straight into pixels (round MG).
// One canvas path of hundreds of thousands of circles took the browser 2.3 s
// to draw on BPIC 2017's applications (771,148 events), and stamping a drawn
// dot as an image was slower still. Here each colour's dots are laid into a
// coverage mask (overlapping dots of a colour count once, as one path filled
// them), and each colour's mask is laid over the pixels below it at the dots'
// opacity, in the order given.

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

function rgb(color: string): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1] ?? "9a9a9a";
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

/**
 * RGBA pixels (width x height, not premultiplied, transparent where no dot
 * lies) of the layers drawn in order, each dot a disc of `radius` pixels at
 * `opacity`.
 */
export function rasterDots(width: number, height: number, layers: readonly DotLayer[], radius: number, opacity: number): Uint8ClampedArray<ArrayBuffer> {
  const pixels = new Uint8ClampedArray(width * height * 4);
  if (width <= 0 || height <= 0) return pixels;
  const { size, reach, cover } = stamps(radius);
  const mask = new Uint8Array(width * height);
  let touched = new Int32Array(1024);
  for (const layer of layers) {
    let count = 0;
    const centres = layer.centres;
    for (let at = 0; at + 1 < centres.length; at += 2) {
      const x = centres[at], y = centres[at + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const fx = Math.floor(x), fy = Math.floor(y);
      const sx = Math.min(SUBPIXEL - 1, Math.floor((x - fx) * SUBPIXEL)), sy = Math.min(SUBPIXEL - 1, Math.floor((y - fy) * SUBPIXEL));
      const stamp = cover[sy * SUBPIXEL + sx];
      for (let py = 0; py < size; py++) {
        const row = fy - reach + py;
        if (row < 0 || row >= height) continue;
        for (let px = 0; px < size; px++) {
          const column = fx - reach + px;
          if (column < 0 || column >= width) continue;
          const share = stamp[py * size + px];
          if (!share) continue;
          const index = row * width + column, before = mask[index];
          if (share <= before) continue;
          if (before === 0) {
            if (count === touched.length) { const grown = new Int32Array(touched.length * 2); grown.set(touched); touched = grown; }
            touched[count++] = index;
          }
          mask[index] = share;
        }
      }
    }
    const [red, green, blue] = rgb(layer.color);
    for (let i = 0; i < count; i++) {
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
  }
  return pixels;
}
