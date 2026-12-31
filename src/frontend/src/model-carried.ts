// Round RR: what was said of a model goes along in its file.
//
// Which step of the drawing is which of the log's, what does not count, what is fine and for whom took half an hour to find out,
// and stood in one browser. Whoever got the BPMN file began anew and had other figures. It is written into the file as the text of
// a list is (written-process.ts), where other modelers keep it as a remark of their own and never show it.
import { decodedMarkup } from "./markup-sheets";
import { xmlEscape } from "./sheet-export";
import type { RememberedModel } from "./own-model";

/** All that is remembered of a model besides its file. */
export type Carried = Omit<RememberedModel, "name" | "text">;
const FORMAT = "text/x-minera-check", HELD = /<((?:[\w.-]+:)?)documentation\b[^>]*\btextFormat=(["'])text\/x-minera-check\2[^>]*>([\s\S]*?)<\/\1documentation>/;

/** The drawing with what was said of it. */
export function withCarried(bpmn: string, carried: Carried): string {
  const tags = [...bpmn.matchAll(/<((?:[\w.-]+:)?)process\b[^>]*?(\/?)>/g)].filter(([, , closed]) => !closed), id = `"${xmlEscape(carried.process)}"`, at = tags.find(([tag]) => tag.includes(`id=${id}`)) ?? tags[0];
  if (!at) return bpmn;
  const end = at.index + at[0].length;
  return `${bpmn.slice(0, end)}<${at[1]}documentation textFormat="${FORMAT}">${xmlEscape(JSON.stringify(carried))}</${at[1]}documentation>${bpmn.slice(end)}`;
}

const texts = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === "string");
const pairs = <T>(value: unknown, is: (to: unknown) => to is T): value is [string, T][] => Array.isArray(value) && value.every((one) => Array.isArray(one) && one.length === 2 && typeof one[0] === "string" && is(one[1]));
/** A file as it was drawn, and what it brings; null where it brings nothing that can be read. */
export function carriedIn(text: string): { text: string; carried: Carried | null } {
  const held = HELD.exec(text);
  if (!held) return { text, carried: null };
  const drawn = text.slice(0, held.index) + text.slice(held.index + held[0].length);
  try {
    const { process, steps, chosen, uncounted, columns, fine, fineFor } = JSON.parse(decodedMarkup(held[3])) as Record<string, unknown>;
    if (typeof process !== "string" || !texts(steps) || !pairs(chosen, texts) || !texts(uncounted)) return { text: drawn, carried: null };
    // What is fine for some cases is looked at where it is read (readFineFor).
    return { text: drawn, carried: { process, steps, chosen, uncounted, ...(pairs(columns, (to): to is string => typeof to === "string") ? { columns } : {}), ...(texts(fine) ? { fine } : {}), ...(Array.isArray(fineFor) ? { fineFor: fineFor as Carried["fineFor"] } : {}) } };
  } catch { return { text: drawn, carried: null }; }
}
