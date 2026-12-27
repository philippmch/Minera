import {hasExactFilters} from "./exact-filter-controls";
import { type FilterOptions, type MinerOptions } from "./api";
import { type MineraExport, type Trace } from "./types";
import { findCases, parseCaseQuery } from "./case-search";
import { LeanTrace, stepsIn, type LeanCases } from "./lean-cases";
import { traceFacts } from "./mine-traces";
import { inChunks, type Slices } from "./slices";
import {
  DECLARE_TEMPLATES,
  FOOTPRINTS_DEFAULT_DISCOVERY_VARIANTS,
} from "./types";

export type Tab = "log" | "dotted" | "report" | "timing" | "behavior" | "dfg" | "model" | "conformance" | "rules" | "resources" | "compare" | "tables" | "embeddings" | "llm" | "query" | "anonymization" | "clustering" | "transformation";

/**
 * Opening tab for a freshly loaded analysis: inspect the raw event log first
 * when it is present, otherwise fall back to the directly-follows graph. Exports
 * from older tool versions carry no traces, so they must not land on a log tab
 * that is never rendered.
 */
export function initialTab(data: MineraExport): Tab {
  return traceFacts(data).hasCases ? "log" : "dfg";
}

/**
 * The view to render for the selected tab. A re-mine keeps the selected tab,
 * but the new analysis may no longer offer it (no traces, no timestamps, no
 * conformance); the first available view is shown instead, falling back to
 * the directly-follows graph.
 */
export function displayedTab(tab: Tab, available: readonly Tab[]): Tab {
  return available.includes(tab) ? tab : available[0] ?? "dfg";
}

/**
 * Whether any miner setting deviates from the backend defaults; drives the
 * same "active" badge as the filters. Zero is a meaningful threshold for the
 * heuristic settings, so for those only absence means default.
 */
export function hasActiveMinerOptions(options: MinerOptions): boolean {
  if (hasExactFilters(options)) return true;
  const allLogSkeletonConstraints = [
    "equivalence",
    "always_after",
    "always_before",
    "never_together",
    "directly_follows",
    "activ_freq",
  ];
  const logSkeletonConstraintsActive =
    options.logSkeletonConstraints !== undefined &&
    (options.logSkeletonConstraints.length === 0 ||
      options.logSkeletonConstraints.length !== allLogSkeletonConstraints.length ||
      allLogSkeletonConstraints.some(
        (name) => !options.logSkeletonConstraints?.includes(name),
      ));
  const declareAllowedTemplatesActive =
    options.declareAllowedTemplates !== undefined &&
    (options.declareAllowedTemplates.length === 0 ||
      options.declareAllowedTemplates.length !== DECLARE_TEMPLATES.length ||
      DECLARE_TEMPLATES.some(
        (name) => !options.declareAllowedTemplates?.includes(name),
      ));
  const footprintsDiscoveryActive =
    options.footprintsDiscoveryVariants !== undefined &&
    (options.footprintsDiscoveryVariants.length !== FOOTPRINTS_DEFAULT_DISCOVERY_VARIANTS.length ||
      FOOTPRINTS_DEFAULT_DISCOVERY_VARIANTS.some(
        (name) => !options.footprintsDiscoveryVariants?.includes(name),
      ));
  const footprintsConformanceActive =
    options.footprintsConformanceVariants !== undefined &&
    (options.footprintsConformanceVariants.length !== 1 ||
      !options.footprintsConformanceVariants.includes("log_model"));
  const dfgStatisticalActive = options.dfgStatisticalVariants?.some((name) =>
    ["native", "frequency", "frequency_greedy", "frequency_triples", "performance",
      "performance_greedy", "case_attributes", "clean", "clean_polars", "clean_time"].includes(name),
  );
  const dfgCausalActive = options.dfgCausalVariants?.some((name) =>
    ["alpha", "heuristic"].includes(name),
  );
  const correlationActive = Boolean(options.correlationVariants?.some((name) =>
    ["classic", "classic_split", "trace_based"].includes(name),
  ));
  const spectrumActive = (options.spectrumActivities ?? []).filter((name) => name.trim()).length >= 2;
  return Boolean(
    options.noiseThreshold ||
      (options.inductiveVariant && options.inductiveVariant !== "log") ||
      options.inductiveDisableStrictSequenceCut === true ||
      options.inductiveDisableFallthroughs === true ||
      options.inductiveMultiprocessing === true ||
      options.inductiveSortEventsByTimestamp === true ||
      Boolean(options.inductiveActivityKey?.trim() &&
        options.inductiveActivityKey.trim() !== "concept:name") ||
      Boolean(options.inductiveTimestampKey?.trim() &&
        options.inductiveTimestampKey.trim() !== "time:timestamp") ||
      Boolean(options.inductiveCaseIdKey?.trim() &&
        options.inductiveCaseIdKey.trim() !== "case:concept:name") ||
      (options.alphaVariant && options.alphaVariant !== "classic") ||
      Boolean(options.alphaActivityAttribute?.trim() &&
        options.alphaActivityAttribute.trim() !== "concept:name") ||
      options.alphaRemoveUnconnected === true ||
      options.alphaMaxRowsToMaterialize !== undefined ||
      (options.heuristicVariant && options.heuristicVariant !== "classic") ||
      (options.heuristicActivityAttribute &&
        options.heuristicActivityAttribute.trim() !== "concept:name") ||
      (options.heuristicTimestampAttribute &&
        options.heuristicTimestampAttribute.trim() !== "time:timestamp") ||
      options.dependencyThreshold !== undefined ||
      options.andThreshold !== undefined ||
      options.minEdgeFrequency !== undefined ||
      options.heuristicMinActivityCount !== undefined ||
      (options.heuristicDecoration &&
        options.heuristicDecoration !== "frequency") ||
      (options.heuristicPerformanceAggregation &&
        options.heuristicPerformanceAggregation !== "mean") ||
      options.heuristicBusinessHours === true ||
      (options.heuristicDfgPreCleaningNoiseThreshold !== undefined &&
        options.heuristicDfgPreCleaningNoiseThreshold !== 0.05) ||
      (options.heuristicLoopLengthTwoThreshold !== undefined &&
        options.heuristicLoopLengthTwoThreshold !== 0.5) ||
      options.heuristicKeepOncePerCase === true ||
      Boolean(options.heuristicMostCommonPaths?.trim()) ||
      Boolean(options.heuristicStartTimestampAttribute?.trim()) ||
      (options.heuristicLifecycleInstanceAttribute &&
        options.heuristicLifecycleInstanceAttribute !== "concept:instance") ||
      (options.transitionView && options.transitionView !== "sequence") ||
      options.transitionDirection && options.transitionDirection !== "forward" ||
      options.transitionWindow !== undefined && options.transitionWindow !== 2 ||
      options.transitionIncludeData === true ||
      Boolean(options.transitionActivityKey?.trim() &&
        options.transitionActivityKey.trim() !== "concept:name") ||
      Boolean(options.transitionCaseIdKey?.trim() &&
        options.transitionCaseIdKey.trim() !== "case:concept:name") ||
      (options.powlVariant && options.powlVariant !== "maximal") ||
        (options.powlFilteringType && options.powlFilteringType !== "decreasing_factor") ||
      (options.powlFilteringThreshold !== undefined && options.powlFilteringThreshold !== 0) ||
        (options.powlOrderFrequencyRatio !== undefined && options.powlOrderFrequencyRatio !== 1) ||
        (options.powlBruteForceActivityLimit !== undefined && options.powlBruteForceActivityLimit !== 0) ||
        Boolean(options.powlActivityKey?.trim() &&
          options.powlActivityKey.trim() !== "concept:name") ||
        Boolean(options.powlTimestampKey?.trim() &&
          options.powlTimestampKey.trim() !== "time:timestamp") ||
        Boolean(options.powlCaseIdKey?.trim() &&
          options.powlCaseIdKey.trim() !== "case:concept:name") ||
      (options.tokenReplayVariant && options.tokenReplayVariant !== "forward") ||
      options.tokenReplayStopImmediatelyUnfit === true ||
      options.tokenReplayConsiderRemainingInFitness === false ||
      options.tokenReplayTryToReachFinalMarkingThroughHidden === false ||
      options.tokenReplayConsiderActivitiesNotInModelInFitness === true ||
      options.tokenReplayMaxRowsToMaterialize !== undefined ||
      Boolean(options.tokenReplayCaseIdAttribute?.trim() &&
        options.tokenReplayCaseIdAttribute.trim() !== "case:concept:name") ||
      options.tokenReplayCleaningTokenFlood === true ||
      options.tokenReplayExhaustiveInvisibleExploration === true ||
      options.tokenReplayWalkThroughHiddenTransitions === false ||
      options.tokenReplayIncludeTraceDiagnostics === true ||
      options.tokenReplayIncludeDurationDiagnostics === true ||
      options.tokenReplayIncludeRootCauseDiagnostics === true ||
      Boolean(options.tokenReplayRootCauseStringAttributes?.length) ||
      Boolean(options.tokenReplayRootCauseNumericAttributes?.length) ||
      options.tokenReplayRootCauseEnableMultiplier === true ||
      Boolean(options.tokenReplayTimestampAttribute?.trim() &&
        options.tokenReplayTimestampAttribute.trim() !== "time:timestamp") ||
      Boolean(options.tokenReplayActivityAttribute?.trim() &&
        options.tokenReplayActivityAttribute.trim() !== "concept:name") ||
      options.logSkeletonNoiseThreshold !== undefined &&
        options.logSkeletonNoiseThreshold !== 0 ||
      logSkeletonConstraintsActive ||
      options.declareConsideredActivities?.length ||
      options.declareConsideredActivitiesExact !== undefined ||
      options.dfgCaseAttributesExact !== undefined ||
      declareAllowedTemplatesActive ||
      options.declareMinSupportRatio !== undefined ||
      options.declareMinConfidenceRatio !== undefined ||
        (options.declareAutoSelectionMultiplier !== undefined &&
          options.declareAutoSelectionMultiplier !== 0.8) ||
      footprintsDiscoveryActive ||
      options.footprintsModel && options.footprintsModel !== "process_tree" ||
      footprintsConformanceActive ||
      options.footprintsStrict === true ||
      options.footprintsEnableActAlwaysExecuted === false ||
      Boolean(options.footprintsActivityAttribute?.trim() &&
        options.footprintsActivityAttribute.trim() !== "concept:name") ||
      Boolean(options.footprintsCaseIdAttribute?.trim() &&
        options.footprintsCaseIdAttribute.trim() !== "case:concept:name") ||
      Boolean(options.footprintsTimestampAttribute?.trim() &&
        options.footprintsTimestampAttribute.trim() !== "time:timestamp") ||
      Boolean(options.footprintsIndexAttribute?.trim() &&
        options.footprintsIndexAttribute.trim() !== "@@index") ||
      Boolean(options.footprintsStartTimestampAttribute?.trim()) ||
      options.footprintsSortRequired === false ||
      Boolean(options.footprintsInitialMarking?.trim()) ||
      dfgStatisticalActive || dfgCausalActive || correlationActive
      || Boolean(correlationActive && options.correlationActivityAttribute?.trim() &&
        options.correlationActivityAttribute.trim() !== "concept:name")
      || Boolean(correlationActive && options.correlationTimestampAttribute?.trim() &&
        options.correlationTimestampAttribute.trim() !== "time:timestamp")
      || Boolean(correlationActive && options.correlationStartTimestampAttribute?.trim())
      || Boolean(correlationActive && options.correlationCaseIdAttribute?.trim() &&
        options.correlationCaseIdAttribute.trim() !== "case:concept:name")
      || Boolean(options.temporalActivityAttribute?.trim() &&
        options.temporalActivityAttribute.trim() !== "concept:name")
      || Boolean(options.temporalCaseIdAttribute?.trim() &&
        options.temporalCaseIdAttribute.trim() !== "case:concept:name")
      || Boolean(options.temporalSourceTimestampAttribute?.trim())
      || Boolean(options.temporalTargetTimestampAttribute?.trim())
      || options.temporalBusinessHours === true
      || Boolean(options.temporalBusinessHourSlots?.trim())
      || options.temporalStrictAttributes === true
      || spectrumActive
      || (options.batches === true)
      || (options.minimumSelfDistanceVariant && options.minimumSelfDistanceVariant !== "log")
      || Boolean(options.minimumSelfDistanceActivityKey?.trim())
      || Boolean(options.minimumSelfDistanceCaseIdKey?.trim())
      || (options.overlap === true)
  );
}

/**
 * Round OC: whether the filters leave anything of the log out. Steps, people or values named anew and miner settings do
 * not: after a merge the notes read "among these cases" of all there are, Compare asked to clear the filters, and what is
 * only told of a whole log (queues, the first lines of "In short") was gone.
 */
export const leavesOut = (filters: FilterOptions): boolean =>
  hasActiveFilters({ ...filters, renameActivities: undefined, renameResources: undefined, renameValues: undefined, addedColumns: undefined });

/** Whether any filter constraint is set; drives the "filtered" badge. */
export function hasActiveFilters(filters: FilterOptions): boolean {
  if (hasExactFilters(filters)) return true;
  return Boolean(
    filters.topVariants ||
      filters.minVariantFrequency ||
      filters.variantCoverage ||
      filters.variantMinCoverage !== undefined ||
      filters.variantMaxCoverage !== undefined ||
      filters.variantPercentage !== undefined ||
      filters.keepDirectlyFollows?.length ||
      filters.removeDirectlyFollows?.length ||
      filters.keepEventuallyFollows?.length ||
      filters.removeEventuallyFollows?.length ||
      filters.keepHandovers?.length ||
      filters.removeHandovers?.length ||
      filters.attributeConditions?.length ||
      filters.stepSpan ||
      filters.caseConditions?.length ||
      filters.tracePatterns?.length ||
      filters.admittedVariants?.length ||
      filters.admittedVariantLists?.length ||
      filters.prefixActivity ||
      filters.suffixActivity ||
      (filters.prefixActivity &&
        (filters.prefixStrict === false || filters.prefixOccurrence === "last")) ||
      (filters.suffixActivity &&
        (filters.suffixStrict === false || filters.suffixOccurrence === "last")) ||
      filters.segmentPrefixActivity ||
      filters.segmentSuffixActivity ||
      (filters.segmentPrefixActivity &&
        (filters.segmentPrefixStrict === false ||
          filters.segmentPrefixOccurrence === "last")) ||
      (filters.segmentSuffixActivity &&
        (filters.segmentSuffixStrict === false ||
          filters.segmentSuffixOccurrence === "last")) ||
      filters.segmentBetweenStarts?.length && filters.segmentBetweenEnds?.length ||
      (filters.pathPredecessor && filters.pathSuccessor) ||
      filters.maxCases !== undefined ||
      filters.removeActivities?.length ||
      filters.keepActivities?.length ||
      filters.removeResources?.length ||
      filters.keepResources?.length ||
      filters.removeLifecycles?.length ||
      filters.keepLifecycles?.length ||
      filters.activityWithLifecycle ||
      filters.renameActivities?.length ||
      filters.renameResources?.length ||
      filters.renameValues?.length ||
      filters.addedColumns?.length ||
      filters.startActivities?.length ||
      filters.endActivities?.length ||
      (filters.startActivities?.length && filters.startActivitiesPositive === false) ||
      (filters.endActivities?.length && filters.endActivitiesPositive === false) ||
      filters.minLength ||
      filters.maxLength ||
      filters.timeFrom ||
      filters.timeTo ||
      filters.caseDurationMin !== undefined ||
      filters.caseDurationMax !== undefined ||
      filters.maxActivities !== undefined ||
      filters.relativeAttributeKey !== undefined ||
      filters.relativeAttributeStake !== undefined ||
      filters.relativeAttributeKeepOncePerCase === false ||
      filters.attributeOccurrenceMin !== undefined ||
      (filters.numericAttributeKey &&
        (filters.numericAttributeMin !== undefined ||
          filters.numericAttributeMax !== undefined)) ||
      filters.reworkActivity ||
      filters.attributeKey ||
      filters.caseAttributeKey ||
      filters.keepCaseIds?.length ||
      filters.removeCaseIds?.length ||
      filters.ltlVariant && filters.ltlAttributeValues?.length ||
      (filters.betweenStart && filters.betweenEnd) ||
      filters.activitySplit?.length ||
      filters.repetitionValue !== undefined ||
      filters.consecutiveGrouping ||
      filters.timestampGrouping,
  );
}

/**
 * Distinct lifecycle transitions the log's events carry, in first-seen order.
 * Empty for a log of atomic events; feeds the lifecycle filter chips.
 */
export function logLifecycles(data: MineraExport): string[] {
  // From the traces when the analysis carries them, else from its trace summary.
  return [...traceFacts(data).lifecycles];
}

/**
 * Largest edge frequency in the log, floored at 1 so edge-weight scaling never
 * divides by zero on a log with no edges (e.g. a single-activity log).
 */
export function maxEdgeCount(data: MineraExport): number {
  // A loop, not Math.max(...counts): spreading a very large edge list overflows the call stack.
  let max = 1;
  for (const edge of data.edges) if (edge.count > max) max = edge.count;
  return max;
}

/** Whether an opened file is JSON (a pre-mined export, OCEL or EventTable) rather than a raw CSV log. */
export function isJsonExport(name: string): boolean {
  return /\.(json|jsonocel)$/i.test(name);
}

/** Whether a JSON document carries either supported object-centric envelope. */
export function isOcelJsonDocument(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const hasPair = (events: string, objects: string) =>
    record[events] !== null && typeof record[events] === "object" &&
    record[objects] !== null && typeof record[objects] === "object";
  return hasPair("ocel:events", "ocel:objects") ||
    hasPair("events", "objects");
}

/**
 * Field delimiter implied by a file's name: a tab for ".tsv" uploads, otherwise
 * undefined so the backend applies its default (comma).
 */
export function delimiterForFile(name: string): string | undefined {
  return /\.tsv$/i.test(name) ? "\t" : undefined;
}

/** Delimiters a CSV header line is checked for, in tie-break order. */
export const CSV_HEADER_DELIMITERS = [",", ";", "\t", "|"] as const;

/** Whether an uploaded file is mined through the CSV/TSV reader. */
export const isDelimitedTextName = (name: string): boolean => /\.(?:csv|tsv|txt)$/i.test(name);

/**
 * The records of a CSV text, as pandas' C parser splits them: line breaks end a record outside double quotes, a quote
 * opens a quoted field only at the start of a field (the record start or after a candidate delimiter; `12" screen`
 * keeps its quote), `""` inside quotes is a literal quote, a BOM is dropped and blank lines (only spaces or tabs) are
 * skipped. At most `limit` records; when the text is the start of a longer file (`truncated`), a last record the text
 * may have cut short is left out.
 */
export function csvRecords(text: string, truncated: boolean, limit: number): string[] {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text, records: string[] = [];
  const add = (from: number, to: number) => { const record = body.slice(from, to); if (!/^[ \t]*$/.test(record)) records.push(record); };
  const ends = new RecordEnds(body);
  let start = 0;
  while (records.length < limit) {
    const end = ends.next(start);
    if (end < 0) { if (!truncated) add(start, body.length); break; }
    add(start, end);
    start = end + (body[end] === "\r" && body[end + 1] === "\n" ? 2 : 1);
  }
  return records;
}

/**
 * Round LM-C92: where the records of a CSV text end, looked for by the next quote and line break instead of a
 * character at a time (a table of 500,000 rows is split so once for each thing that is read from it).
 */
export class RecordEnds {
  private line = -1;
  private feed = -1;
  private quote = -1;
  constructor(private readonly body: string) {}

  /** The line break that ends the record beginning at `start`; -1 where the text ends first. */
  next(start: number): number {
    const { body } = this;
    for (let from = start;;) {
      if (this.line < from) this.line = this.after("\n", from);
      if (this.feed < from) this.feed = this.after("\r", from);
      if (this.quote < from) this.quote = this.after('"', from);
      const end = Math.min(this.line, this.feed), quote = this.quote;
      if (quote >= end) return end < body.length ? end : -1;
      from = quote + 1;
      // A quote opens a field only at its start.
      if (quote !== start && !(CSV_HEADER_DELIMITERS as readonly string[]).includes(body[quote - 1])) continue;
      const close = closingQuote(body, from);
      if (close < 0) return -1;
      from = close + 1;
    }
  }

  private after(char: string, from: number): number { const at = this.body.indexOf(char, from); return at < 0 ? this.body.length : at; }
}

/** The quote that closes a field whose text begins at `from`, past doubled ones; -1 where there is none. */
export function closingQuote(text: string, from: number): number {
  for (let at = text.indexOf('"', from); at >= 0; at = text.indexOf('"', at + 2)) if (text.charCodeAt(at + 1) !== 34) return at;
  return -1;
}

/** The end of the last complete record of a CSV text (after its line break); 0 when no record is complete. */
export function lastRecordEnd(text: string): number {
  // Round ND: without a quote the last line break ends it.
  if (!text.includes('"')) return Math.max(text.lastIndexOf("\n"), text.lastIndexOf("\r")) + 1;
  // Round NE: only the quotes are gone through, not each of the records: between two quoted fields the last line break
  // is a record's end. `spans` holds where the text outside of quotes begins and ends.
  const spans: number[] = [];
  let outside = 0, from = 0;
  for (;;) {
    const quote = text.indexOf('"', from);
    if (quote < 0) { spans.push(outside, text.length); break; }
    from = quote + 1;
    // A quote opens a field only at its start.
    if (quote > 0 && !OPENS_FIELD.has(text.charCodeAt(quote - 1))) continue;
    if (quote > outside) spans.push(outside, quote);
    const close = closingQuote(text, from);
    if (close < 0) break;
    outside = from = close + 1;
  }
  for (let at = spans.length - 2; at >= 0; at -= 2) for (let end = spans[at + 1] - 1; end >= spans[at]; end--) if (text.charCodeAt(end) === 10 || text.charCodeAt(end) === 13) return end + 1;
  return 0;
}
/** What stands before a quote that opens a field: the delimiters a table may have, or the line break before a record. */
const OPENS_FIELD: ReadonlySet<number> = new Set([...CSV_HEADER_DELIMITERS, "\n", "\r"].map((mark) => mark.charCodeAt(0)));

/** The header line of a CSV text: its first record, after any blank lines (pandas skips them), without a BOM. */
export function csvHeaderLine(text: string): string {
  return csvRecords(text, false, 1)[0] ?? "";
}

/** Splits a header line on `delimiter`, honoring double quotes that open a field ("" is a literal quote). */
export function csvHeaderNames(line: string, delimiter: string): string[] {
  if (!line.includes('"')) return line.split(delimiter);
  const names: string[] = [];
  for (let from = 0;;) {
    let current = "", rest = from;
    if (line[from] === '"') {
      const close = closingQuote(line, from + 1), held = line.slice(from + 1, close < 0 ? line.length : close);
      current = held.includes('""') ? held.replaceAll('""', '"') : held;
      rest = close < 0 ? line.length : close + 1;
    }
    const end = line.indexOf(delimiter, rest);
    if (end !== rest) current += line.slice(rest, end < 0 ? line.length : end);
    names.push(current);
    if (end < 0) return names;
    from = end + 1;
  }
}

/**
 * The data records of a CSV sample after its header line (split as csvRecords does: blank lines skipped, quotes only
 * at field starts), at most `limit` of them. When the sample is the start of a longer file (`truncated`), its last
 * record may be cut short and is left out.
 */
export function csvDataRows(text: string, truncated: boolean, limit = 20): string[] {
  return csvRecords(text, truncated, limit + 1).slice(1);
}

/**
 * Field delimiter of a CSV or TSV upload. The name gives the default (tab for ".tsv", otherwise comma, which maps to
 * undefined so the backend applies its own default), and a ".tsv" header holding a tab always keeps the tab. Another
 * candidate (comma, semicolon, tab, pipe) replaces the default only when the default leaves the header a single column,
 * or when every sampled data row has the candidate's header field count and the rows either do not all have the
 * default's or the candidate splits the header into more fields. Among replacements the most fields win, ties going to
 * the earlier candidate; a header whose names hold a stray comma or semicolon keeps the file's delimiter.
 */
export function delimiterForHeader(name: string, header: string, rows: readonly string[] = []): string | undefined {
  const fallback = delimiterForFile(name) ?? ",";
  const fields = (line: string, delimiter: string) => csvHeaderNames(line, delimiter).length;
  const result = (delimiter: string) => delimiter === "," ? undefined : delimiter;
  const own = fields(header, fallback);
  if (fallback === "\t" && own > 1) return "\t";
  const consistent = (delimiter: string) => rows.every(row => fields(row, delimiter) === fields(header, delimiter));
  const ownConsistent = consistent(fallback);
  let best: string | undefined, bestCount = 1;
  for (const delimiter of CSV_HEADER_DELIMITERS) {
    if (delimiter === fallback) continue;
    const count = fields(header, delimiter);
    if (count <= bestCount) continue;
    if (own === 1 || (rows.length > 0 && consistent(delimiter) && (!ownConsistent || count > own))) { best = delimiter; bestCount = count; }
  }
  return result(best ?? fallback);
}

export type CsvRoleColumns = {caseColumn?: string; activityColumn?: string; timestampColumn?: string; resourceColumn?: string; lifecycleColumn?: string};

// Header names the importer reads without being told (exact spelling), and the
// names other tools export for each role (compared without case, accents,
// spaces or punctuation), English first, then German, Dutch, Spanish and
// French spellings, most specific first. Round LM-C36: a case's number or id
// before a bare noun, and "Vorgang" last: an ERP export's "Auftragsnummer"
// beside "Vorgang" holds the orders, "Vorgang" their steps (it was taken
// for the case, and the plant column for the activity).
// Round LM-C37: any other number or id of a thing a case follows ("Vorgang Nr.", "Belegnummer", "Auftrags-Nr.",
// "Order ID", "Bestellnr"), by noun in this order, comes before the bare nouns: "Vorgang Nr." beside "Vorgang" was
// left for the bare "Vorgang", which became the case, and a time of day the activity.
const CASE_ID_NAMES = "<case number or id>";
const CASE_ID_NOUNS = ["vorgang", "auftrag", "bestellung", "bestell", "purchaseorder", "salesorder", "order", "ticket", "fall", "case", "antrag", "application",
  "schaden", "claim", "meldung", "notification", "incident", "request", "anfrage", "dossier", "akte", "zaak", "caso", "instance", "trace", "beleg",
  "document", "rechnung", "invoice", "lieferung", "delivery"];
const CASE_ID_SUFFIX = "s?(?:nr|no|num|nummer|number|id|ident|key|ref|referenz|reference)";
// Round LM-C65: SAP's documents by their field ("VBELN", "EBELN") or its text ("Einkaufsbeleg", "Sales Document"); a
// table export with "VBELN;VORGANG;ERDAT;ERZET;ERNAM" took its steps ("VORGANG") for the case and the user for the step.
const SAP_CASE_NAMES = ["vbeln", "ebeln", "aufnr", "qmnum", "banfn", "belnr", "verkaufsbeleg", "vertriebsbeleg", "einkaufsbeleg", "salesdocument", "purchasingdocument"];
// Round LM-C132: "Workflow No." of a review beside the "Document No" it is about (Aconex): a drawing goes through several. A "Workflow ID" is often the kind of workflow.
const CASE_ID_PATTERNS = CASE_ID_NOUNS.flatMap(noun => [...noun === "document" ? [/^workflow(?:s?(?:nr|no|num|nummer|number)|(?:instance|run)s?(?:id|no|number)?)$/] : [], new RegExp(`^${noun}${CASE_ID_SUFFIX}$`)]);

export const CSV_ROLE_NAMES: ReadonlyArray<{role: keyof CsvRoleColumns; native: readonly string[]; common: readonly string[]}> = [
  {role: "caseColumn", native: ["case_id"], common: ["caseid", "caseconceptname", "case", "casenumber", "caseidentifier", "caseno", "casename", "traceid", "trace", "processinstanceid", "processinstancekey", "procinstid", "processinstance", "instanceid", "fallid", "fallnummer", "vorgangsid", "vorgangsnummer", "aktenzeichen", "auftragsnummer", "ticketid", "ticketnummer", "zaakid", "idcaso", "idcas", CASE_ID_NAMES, ...SAP_CASE_NAMES, "fall", "akte", "auftrag", "ticket", "zaak", "caso", "cas", "dossier", "vorgang"]},
  {role: "activityColumn", native: ["activity", "concept:name"], common: ["activity", "conceptname", "activityname", "activitylabel", "eventname", "event", "task", "taskname", "action", "step", "operation", "aktivitat", "tatigkeit", "ereignis", "schritt", "vorgangsschritt", "activiteit", "actividad", "activite", "etape", "tramite", "actuacion", "vorgang"]},
  {role: "timestampColumn", native: ["timestamp", "time:timestamp"], common: ["timestamp", "timetimestamp", "completetimestamp", "endtimestamp", "completiontime", "completetime", "completedtime", "endtime", "finishtime", "finishedtime", "eventtime", "datetime", "time", "date", "starttimestamp", "starttime", "zeitstempel", "zeitpunkt", "datumuhrzeit", "erfasstam", "erstelltam", "datum", "tijdstempel", "tijdstip", "fechahora", "fecha", "horodatage", "dateheure"]},
  {role: "resourceColumn", native: ["resource", "org:resource"], common: ["resource", "orgresource", "user", "username", "userid", "performer", "performedby", "executedby", "handledby", "doneby", "changedby", "editedby", "assignee", "assignedto", "owner", "operator", "worker", "originator", "employee", "agent", "actor", "ressource", "bearbeiter", "sachbearbeiter", "mitarbeiter", "benutzer", "medewerker", "recurso", "tramitador", "gestor", "utilisateur", "ernam", "aenam", "usnam"]},
  {role: "lifecycleColumn", native: ["lifecycle", "lifecycle:transition"], common: ["lifecycle", "lifecycletransition", "lifecyclestate", "lifecyclestatus", "transition", "lebenszyklus", "levenscyclus", "ciclodevida", "cycledevie"]},
];

/**
 * Case, activity, timestamp, resource and lifecycle columns for a CSV header whose names the importer does not read on
 * its own, such as pm4py's "case:concept:name" or "Case ID", "Activity" and "Complete Timestamp" from other tools.
 * A role whose native name is in the header gets nothing (the importer finds it), and no column serves two roles.
 */
/** The case, activity and timestamp roles that neither a native header name nor suggestCsvColumns covers. */
export function unresolvedCsvRoles(names: readonly string[], suggested: CsvRoleColumns = suggestCsvColumns(names)): Array<"caseColumn" | "activityColumn" | "timestampColumn"> {
  return CSV_ROLE_NAMES.filter(({role, native}) => role !== "resourceColumn" && role !== "lifecycleColumn" && !suggested[role] && !native.some(name => names.includes(name)))
    .map(({role}) => role as "caseColumn" | "activityColumn" | "timestampColumn");
}

export function suggestCsvColumns(names: readonly string[]): CsvRoleColumns {
  const normalize = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const taken = new Set<string>();
  const result: CsvRoleColumns = {};
  for (const {native} of CSV_ROLE_NAMES) for (const name of native) if (names.includes(name)) taken.add(name);
  for (const {role, native, common} of CSV_ROLE_NAMES) {
    if (native.some(name => names.includes(name))) continue;
    for (const wanted of common) {
      const match = wanted === CASE_ID_NAMES
        ? CASE_ID_PATTERNS.map(pattern => names.find(name => !taken.has(name) && pattern.test(normalize(name)))).find(name => name !== undefined)
        // Round LM-C236: and "Employee?" asks whether somebody is one (Harvest), not who did it.
        // Round LM-C111: "case:name" beside "name" is what the record is called ("prod-release", all of Spinnaker's runs), not which one it is.
        : names.find(name => !taken.has(name) && normalize(name) === wanted && !(role === "resourceColumn" && /\?\s*$/.test(name)) && !(wanted === "cas" && /^c\u030c/i.test(name.trim().normalize("NFD"))) && !(wanted === "casename" && name === "case:name" && names.includes("name")));
      if (match !== undefined) { result[role] = match; taken.add(match); break; }
    }
  }
  return result;
}

/** A column-not-found message with the header names that were read, so a mismatch is visible. */
export function columnNotFoundMessage(message: string, header: string | null, delimiter: string | undefined): string {
  // Round LM-C131: a file of a kind nobody knows (.yaml, .edi) was read for the columns of a table it does not hold.
  if (header === null && message === "CSV column not found: case_id") return "Minera cannot read this kind of file. Export the log as CSV, Excel, JSON or XES and open that.";
  if (header === null || !/^CSV column not found:/.test(message)) return message;
  const names = csvHeaderNames(header, delimiter ?? ",").map(name => JSON.stringify(name)).join(", ");
  return `${message} (the header has ${names}). Choose the columns in Source inspector.`;
}

/** Every Petri model that the quality evaluators can address in this view. */
export function evaluationModelIds(data: MineraExport, importedAvailable = false): string[] {
  const ids = new Set<string>([
    ...Object.keys(data.conformance ?? {}),
    ...Object.keys(data.evaluation ?? {}),
  ]);
  if (data.inductive_petri_net) ids.add("inductive");
  if (data.petri_net) ids.add("alpha");
  if (data.heuristic_petri_net) ids.add("heuristic");
  if (data.powl_petri_net) ids.add("powl");
  if (importedAvailable) ids.add("imported");
  return [...ids].sort();
}

/** How a rollback (cancel-mine) settled; undefined when nothing was posted, so the backend never left the previous source. */
export type LiveSourceRollback = {confirmed: boolean; canceled?: boolean; activeSourceId?: string | null} | undefined | void;

/**
 * Hands the previous live backend source back after a load that failed or was
 * cancelled. The backend keeps (or, after cancel-mine, restores) its previous
 * session in that case, so the still-displayed analysis is live again once the
 * rollback request has finished, but only when the backend confirmed the
 * cancel and, if it reported the source it now holds, that source is the
 * previous one: a cancel that failed, or one overtaken by another load, leaves
 * the analysis offline instead of claiming a source the backend no longer
 * holds. A newer load, or going home, supersedes a pending handback.
 */
export class LiveSourceHandback {
  private epoch = 0;
  /** A new load or going home: any pending handback must not apply. */
  supersede(): void { this.epoch += 1; }
  /** `gone` runs when the backend confirms it holds no log at all, so the previous one cannot come back (round LN: it lets the previous log go when the new one would not fit in memory beside it). */
  async handback(previous: string | null | undefined, rollback: Promise<LiveSourceRollback>, restore: (sourceId: string) => void, gone?: () => void): Promise<boolean> {
    if (!previous) return false;
    const epoch = ++this.epoch;
    const outcome: LiveSourceRollback = await rollback.catch(() => ({confirmed: false}));
    if (epoch !== this.epoch) return false;
    if (outcome?.confirmed && outcome.activeSourceId === null) {gone?.(); return false;}
    // A cancel that changed nothing (the request had failed, or its result was applied for good) restores only when the
    // backend reports still holding the previous source.
    if (outcome && (!outcome.confirmed || (outcome.activeSourceId !== undefined && outcome.activeSourceId !== previous) ||
                    (outcome.canceled === false && outcome.activeSourceId === undefined))) return false;
    restore(previous);
    return true;
  }
}

/** A workspace run stays valid when another model is imported, unless it ran on the imported model itself. */
export function runSurvivesModelImport(runMiner: string | null | undefined): boolean {
  return runMiner !== "imported";
}

/** Whether a run started on `miner` at imported-model generation `started` is stale now (generation `current`): another model was imported while a run on the imported net was in flight. */
export function importedRunStale(miner: string | null | undefined, started: number, current: number): boolean {
  return started !== current && !runSurvivesModelImport(miner);
}

export const IMPORTED_MODEL_CHANGED = "The imported model changed while this run was pending; run it again.";

/** Case rows with stable React keys: logs may repeat a case id, so rows are keyed by trace position. */
const caseIdCollator = new Intl.Collator("en", { numeric: true });
const plainNumber = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const isDigit = (code: number) => code >= 48 && code <= 57;
/** The place of an ASCII letter in the alphabet, 0 for anything else. */
const letterOf = (code: number) => code >= 97 && code <= 122 ? code - 96 : code >= 65 && code <= 90 ? code - 64 : 0;
/**
 * Round OR: the order of two ids that differ first in a letter or in a number, without the collator, which took 1.5 s for
 * a million ids; null where it has to be asked: what may be a number with a sign or decimals, zeros in front, other scripts, letters that differ in case.
 */
function plainOrder(a: string, b: string): number | null {
  const length = Math.min(a.length, b.length);
  let at = 0, first = 0, sign = false;
  for (; at < length; at++) {
    const code = a.charCodeAt(at);
    if (code !== b.charCodeAt(at)) break;
    if (code < 32 || code > 126) return null;
    if (!isDigit(code)) { first = at + 1; if (code === 46 || code === 45 || code === 43) sign = true; }
  }
  const one = at < a.length ? a.charCodeAt(at) : -1, other = at < b.length ? b.charCodeAt(at) : -1;
  if (one < 0 || other < 0 || at + 1 < a.length && a.charCodeAt(at + 1) > 126 || at + 1 < b.length && b.charCodeAt(at + 1) > 126) return null;
  if (!isDigit(one) && !isDigit(other)) { const d = letterOf(one) - letterOf(other); return letterOf(one) && letterOf(other) && d ? d : null; }
  if (sign && !letterOf(a.charCodeAt(0)) || first === at && !(isDigit(one) && isDigit(other)) || (first < at ? a.charCodeAt(first) : Math.min(one, other)) === 48) return null;
  if (!isDigit(one)) return letterOf(one) ? -1 : null;
  if (!isDigit(other)) return letterOf(other) ? 1 : null;
  let end = at + 1;
  while (end < a.length && end < b.length && isDigit(a.charCodeAt(end)) && isDigit(b.charCodeAt(end))) end++;
  const longer = end < a.length && isDigit(a.charCodeAt(end)), others = end < b.length && isDigit(b.charCodeAt(end));
  return longer ? 1 : others ? -1 : one - other;
}
/** Natural case-id order: two plain numbers by value (-10 before -3), anything else by numeric-aware collation. */
export function compareCaseIds(a: string, b: string): number {
  const plain = plainOrder(a, b);
  if (plain !== null) return plain;
  if (plainNumber.test(a) && plainNumber.test(b)) { const d = Number(a) - Number(b); if (d !== 0) return d < 0 ? -1 : 1; }
  return caseIdCollator.compare(a, b);
}
/** The event-log case list in natural case-id order (C2 before C10); equal ids keep the log's order. Display only:
 * views that mirror a reference output keep the backend's order. */
/** A case of the Event log view with its search text: id, activities, case attribute values and (round LM-C53) its resources and event values, lower-cased. */
type IndexedCase = { case_id: string; events: ReadonlyArray<{ activity: number; resource?: string | null; attributes?: Record<string, string | null> | null }>; attributes?: Record<string, string | null> };
export type CaseSearchRow<T> = { key: number; trace: T; text: string };

/**
 * The cases sorted by id once, each with the text a search matches: its id, the names of its activities and its case
 * attribute values (round KT: sorting all cases on every keystroke took ~150 ms on 43k cases).
 */
export function caseSearchIndex<T extends IndexedCase>(traces: readonly T[], activityNames: readonly string[]): Array<CaseSearchRow<T>> {
  const known = knownIndex(traces, activityNames);
  if (known) return known;
  return keptIndex(traces, activityNames, caseRowEntries(traces, "").map(({ key }) => key));
}
function keptIndex<T extends IndexedCase>(traces: readonly T[], names: readonly string[], order: ArrayLike<number>): Array<CaseSearchRow<T>> {
  const lowered = names.map(name => name.toLowerCase()), rows = Array.from({ length: order.length }, (_, at): CaseSearchRow<T> => new IndexedRow(order[at], traces[order[at]], lowered));
  searchIndexes.set(traces, { names, rows });
  return rows;
}
/** Round OR: `caseSearchIndex` in turns: a million cases in no order kept the page for a second and a half. */
export function* caseOrderSlices<T extends IndexedCase>(traces: readonly T[], activityNames: readonly string[]): Slices<Array<CaseSearchRow<T>>> {
  return knownIndex(traces, activityNames) ?? keptIndex(traces, activityNames, yield* orderOfIds(traces));
}
/** Ids sorted, or put together, at a time. */
const SORTED_AT_ONCE = 4096;
/** The places of the cases in the order of their ids, those with the same id as they come. */
function* orderOfIds(traces: readonly { case_id: string }[]): Slices<Int32Array> {
  const size = traces.length, ids = traces.map(({ case_id }) => case_id);
  let order = new Int32Array(size), next = new Int32Array(size);
  for (let from = 0; from < size; from += SORTED_AT_ONCE) {
    const run = Array.from({ length: Math.min(SORTED_AT_ONCE, size - from) }, (_, at) => from + at);
    order.set(run.sort((a, b) => compareCaseIds(ids[a], ids[b]) || a - b), from);
    yield;
  }
  // Two runs beside each other become one, until there is one.
  for (let width = SORTED_AT_ONCE; width < size; width *= 2) {
    for (let from = 0; from < size; from += 2 * width) {
      const middle = Math.min(size, from + width), to = Math.min(size, middle + width);
      if (middle === to || compareCaseIds(ids[order[middle - 1]], ids[order[middle]]) <= 0) { next.set(order.subarray(from, to), from); continue; }
      for (let at = from, left = from, right = middle; at < to; at++) {
        next[at] = right === to || left < middle && compareCaseIds(ids[order[left]], ids[order[right]]) <= 0 ? order[left++] : order[right++];
        if (at % SORTED_AT_ONCE === 0) yield;
      }
    }
    [order, next] = [next, order];
    yield;
  }
  return order;
}

/** Round NG: a case's text is put together when it is first asked for: the list shows the cases without it. */
class IndexedRow<T extends IndexedCase> {
  private known: string | null = null;
  constructor(readonly key: number, readonly trace: T, private readonly lowered: readonly string[]) {}
  get text(): string { return this.known ??= caseSearchText(this.trace, this.lowered); }
}

const searchIndexes = new WeakMap<object, { names: readonly string[]; rows: unknown[] }>();

function knownIndex<T>(traces: readonly T[], names: readonly string[]): Array<CaseSearchRow<T>> | null {
  const known = searchIndexes.get(traces);
  return known && known.names.length === names.length && known.names.every((name, index) => name === names[index]) ? known.rows as Array<CaseSearchRow<T>> : null;
}

/** Round LM-C70: caseSearchIndex with every text, in slices; the index is kept with the cases, for these names of their steps. */
export function* caseSearchIndexSlices<T extends IndexedCase>(traces: readonly T[], activityNames: readonly string[]): Slices<Array<CaseSearchRow<T>>> {
  const rows = yield* caseOrderSlices(traces, activityNames);
  yield* inChunks(rows.length, (from, to) => { for (let index = from; index < to; index++) void rows[index].text; });
  return rows;
}

function caseSearchText(trace: IndexedCase, lowered: readonly string[]): string {
  const parts = [trace.case_id.toLowerCase()];
  const seen = new Set<number>();
  if (trace instanceof LeanTrace) for (const step of Array.from(stepsIn(trace))) { if (!seen.has(step)) { seen.add(step); parts.push(lowered[step] ?? ""); } }
  else for (const event of trace.events) if (!seen.has(event.activity)) { seen.add(event.activity); parts.push(lowered[event.activity] ?? ""); }
  for (const value of Object.values(trace.attributes ?? {})) if (value) parts.push(value.toLowerCase());
  // Round LM-C53: and who worked on it and the values of its events' columns (a CSV ticket's "VPN", written on
  // each row, is an event value: searching for it found nothing). Long texts (comments) and times are left out,
  // so the index stays small on a big log; each value once a case.
  const values = new Set<string>();
  if (trace instanceof LeanTrace) searchedValues(trace.log, trace.index, values);
  else for (const event of trace.events) {
    if (event.resource) values.add(event.resource);
    const attributes = event.attributes;
    if (attributes) for (const name in attributes) {
      const value = attributes[name];
      if (value && isSearched(value)) values.add(value);
    }
  }
  for (const value of values) parts.push(value.toLowerCase());
  return parts.join("\u0000");
}
const isSearched = (value: string): boolean => value.length <= SEARCH_VALUE_LENGTH && !SEARCH_TIME.test(value);
/** Round NT: the same of a big log's case, by the numbers of its values: which of a column's texts are looked through is asked once each (1: is, 2: is not). */
function searchedValues(log: LeanCases, index: number, values: Set<string>): void {
  let known = searched.get(log);
  if (!known) searched.set(log, known = new Map());
  const { starts } = log.reader;
  let reached = starts[index];
  const people = (until: number) => { for (; reached < until; reached++) { const who = log.whoAt(reached); if (who) values.add(who); } };
  log.eachOwn(index, (at, columns) => {
    people(at + 1);
    for (const { key, column } of columns) {
      const { coded } = column;
      if (!coded) { const value = column.at(at); if (value && isSearched(value)) values.add(value); continue; }
      const code = coded.codes[at];
      if (!code) continue;
      let are = known.get(key);
      if (!are) known.set(key, are = new Uint8Array(coded.texts.length + 1));
      if ((are[code] ||= isSearched(coded.texts[code - 1]) ? 1 : 2) === 1) values.add(coded.texts[code - 1]);
    }
  });
  people(starts[index + 1]);
}
const searched = new WeakMap<LeanCases, Map<string, Uint8Array>>();
/** Round LM-C53: event values longer than this (comments, descriptions) are not searched. */
const SEARCH_VALUE_LENGTH = 60;
/** Round LM-C53: an event value that is a date or a time ("2025-01-06 08:00", "03/21/2025 11:07 PM") is not searched. */
const SEARCH_TIME = /^\d{1,4}[-./]\d{1,2}[-./]\d{1,4}(?:[T ]\d|$)/;

/**
 * The indexed cases that have every word of `query` in their id, steps, case attributes, resources or values (round
 * LM-C54: several words, "a phrase", -word; see case-search.ts for column terms); ids first, then the rest.
 */
export function searchCases<T extends { case_id: string }>(index: ReadonlyArray<CaseSearchRow<T>>, query: string): Array<CaseSearchRow<T>> {
  const parsed = parseCaseQuery(query, []);
  return findCases(index as unknown as ReadonlyArray<CaseSearchRow<Trace>>, parsed, { activities: [] }) as unknown as Array<CaseSearchRow<T>>;
}

export function caseRowEntries<T extends { case_id: string }>(traces: readonly T[], query: string): Array<{ key: number; trace: T }> {
  const needle = query.trim().toLowerCase(), rows: Array<{ key: number; trace: T }> = [];
  traces.forEach((trace, key) => { if (!needle || trace.case_id.toLowerCase().includes(needle)) rows.push({ key, trace }); });
  return rows.sort((a, b) => compareCaseIds(a.trace.case_id, b.trace.case_id) || a.key - b.key);
}

const PYTHON_FLOAT_DECIMAL = /^[+-]?(?:(?:\d(?:_?\d)*)?\.\d(?:_?\d)*|\d(?:_?\d)*\.?)(?:[eE][+-]?\d(?:_?\d)*)?$/;
const PYTHON_FLOAT_SPECIAL = /^([+-]?)(?:(inf|infinity)|nan)$/i;
/** Python's (Unicode 14) whitespace beyond ASCII, which float() reads as a space. */
const PYTHON_UNICODE_SPACES = new Set([0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000]);
/** The zero of every non-ASCII run of decimal digits (Unicode 14, as Python and the backend parser classify them). */
const PYTHON_UNICODE_DIGIT_ZEROS = [0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xde6, 0xe50, 0xed0, 0xf20, 0x1040, 0x1090, 0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50, 0xa620, 0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0, 0xff10, 0x104a0, 0x10d30, 0x11066, 0x110f0, 0x11136, 0x111d0, 0x112f0, 0x11450, 0x114d0, 0x11650, 0x116c0, 0x11730, 0x118e0, 0x11950, 0x11c50, 0x11d50, 0x11da0, 0x16a60, 0x16ac0, 0x16b50, 0x1d7ce, 0x1d7d8, 0x1d7e2, 0x1d7ec, 0x1d7f6, 0x1e140, 0x1e2f0, 0x1e950, 0x1fbf0];
/**
 * Python's float(str) over a whole text, as the backend reads ratio controls: non-ASCII Unicode whitespace and decimal
 * digits read as a space and ASCII digits first; then surrounding ASCII whitespace (space, \t, \n, \v, \f, \r), an
 * optional sign, underscores only between digits, a decimal mantissa with an optional complete exponent, or
 * inf/infinity/nan in any case. Hexadecimal, a lone ".", an exponent without digits, other characters (U+FEFF and the
 * ASCII separators U+001C–U+001F included) and trailing text are refused (null).
 */
export function parsePythonFloat(text: string): number | null {
  let ascii = "";
  for (const character of text) {
    const code = character.codePointAt(0)!;
    if (code < 0x80) { ascii += character; continue; }
    if (PYTHON_UNICODE_SPACES.has(code)) { ascii += " "; continue; }
    const zero = PYTHON_UNICODE_DIGIT_ZEROS.find(start => code >= start && code < start + 10);
    if (zero === undefined) return null;
    ascii += String(code - zero);
  }
  const trimmed = ascii.replace(/^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/g, "");
  if (PYTHON_FLOAT_DECIMAL.test(trimmed)) return Number(trimmed.replace(/_/g, ""));
  const special = PYTHON_FLOAT_SPECIAL.exec(trimmed);
  if (!special) return null;
  return special[2] ? (special[1] === "-" ? -Infinity : Infinity) : NaN;
}

/** A numeric input's value: an emptied field means "not set" rather than 0. */
export function optionalNumber(text: string): number | undefined {
  return text.trim() === "" ? undefined : Number(text);
}

const identityKeys = new WeakMap<object, number>();
let nextIdentityKey = 0;
/** A React key for an object's identity, e.g. a File: two uploads with the same name stay distinct. */
export function identityKey(value: object | null | undefined): string {
  if (!value) return "none";
  let key = identityKeys.get(value);
  if (key === undefined) { key = ++nextIdentityKey; identityKeys.set(value, key); }
  return `object-${key}`;
}

/** "1 case", "2 cases", "1,234 events": a formatted count with the noun in the right number. */
export function countLabel(count: number, singular: string, plural = `${singular}s`): string {
  return `${new Intl.NumberFormat("en-US").format(count)} ${count === 1 ? singular : plural}`;
}

/** Whether an object-centric discovery result was computed from a log with no objects (nothing to show). */
export function ocelResultHasNoObjects(result: Record<string, unknown> | null | undefined): boolean {
  if (!result) return false;
  const types = result.object_types;
  return Array.isArray(types) && types.length === 0;
}
