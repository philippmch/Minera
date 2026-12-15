/**
 * Colours for object types in object-centric graphs: a fixed colour-blind-safe
 * set (Okabe-Ito order, then two darker tones), assigned by sorted type name so
 * a type keeps its colour across views of the same log.
 */
export const OBJECT_TYPE_COLORS = ["#0072B2", "#D55E00", "#009E73", "#CC79A7", "#E69F00", "#56B4E9", "#8C6D1F", "#6A3D9A"] as const;

export function objectTypeColors(types: Iterable<string>): Map<string, string> {
  const sorted = [...new Set(types)].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  return new Map(sorted.map((type, index) => [type, OBJECT_TYPE_COLORS[index % OBJECT_TYPE_COLORS.length]]));
}
