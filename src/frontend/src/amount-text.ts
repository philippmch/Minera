// Round LM-C94: an amount as a page and as a sheet show it (case-amounts.ts adds them up).

/** "4,812,330", "261.33": cents only where they can be read. */
export const amountText = (value: number): string => Number.isNaN(value) ? "–"
  : value.toLocaleString("en-US", Number.isInteger(value) || Math.abs(value) >= 1000 ? { maximumFractionDigits: 0 } : Math.abs(value) >= 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumSignificantDigits: 2 });
/** Short, for the labels of a map: "9,340", "48.2K", "1.27M". */
export const amountShort = (value: number): string => Math.abs(value) < 10_000 ? amountText(value) : value.toLocaleString("en-US", { notation: "compact", maximumSignificantDigits: 3 });
/** Rounded for a sheet: adding up leaves 0.30000000000000004. */
export const amountCell = (value: number): number | null => Number.isNaN(value) ? null : Number(value.toPrecision(12));
