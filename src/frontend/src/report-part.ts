// Round SN: "Show in the report" led to the report's first page, and the comparison stood three screens further down.
import type { ReportSection, ReportSectionId } from "./report";

/** The part of the report it was opened for: the first of those asked for that this log's report has. */
export const partAsked = <T extends Pick<ReportSection, "id">>(asked: readonly ReportSectionId[] | null, sections: readonly T[] | null): T | null =>
  asked?.map((id) => sections?.find((section) => section.id === id)).find((section) => section !== undefined) ?? null;
