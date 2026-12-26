// Round LM-C94: an amount as a page and as a sheet show it (case-amounts.ts adds them up).

/** "4,812,330", "261.33": cents only where they can be read. */
export const amountText = (value: number): string => Number.isNaN(value) ? "–"
  : value.toLocaleString("en-US", Number.isInteger(value) || Math.abs(value) >= 1000 ? { maximumFractionDigits: 0 } : Math.abs(value) >= 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumSignificantDigits: 2 });
/** Short, for the labels of a map: "9,340", "48.2K", "1.27M". */
export const amountShort = (value: number): string => Math.abs(value) < 10_000 ? amountText(value) : value.toLocaleString("en-US", { notation: "compact", maximumSignificantDigits: 3 });
/** Round LM-C97: a part's share of a total, for a sheet; null where parts below nothing make it no share ("-12%", "340%"). */
export const amountShare = (part: number, total: number): number | null => total > 0 && part >= 0 && part <= total * (1 + 1e-9) ? part / total : null;
/** Rounded for a sheet: adding up leaves 0.30000000000000004. */
export const amountCell = (value: number): number | null => Number.isNaN(value) ? null : Number(value.toPrecision(12));
/** Round LM-C190: an average of whole numbers has cents nobody asked for: "187", not "187.49", of the windows on order on an average day. */
export const roughly = (value: number): number => Math.abs(value) >= 100 ? Math.round(value) : value;
/** Round LM-C198: two amounts beside each other are written alike: "828" beside "1,044", not "828.08". */
export const besideEachOther = (values: readonly number[]): number[] => values.some((value) => Math.abs(value) >= 1000) ? values.map(roughly) : [...values];
