// A short, plain-words account of the filters behind the open view, shown
// under the Filters bar once a filter is applied ("Showing 546 of 1,434 cases
// · duration at least 1 day"), so a smaller log never looks like the whole one.

import { renamesPhrase, valueRenamesPhrase } from "./step-names";
import { wallInputText } from "./log-clock";
import { onceOf } from "./once-steps";
import { MADE_UP_DAY } from "./made-up-day";
import { besideMoment, besideNumber, type CaseCondition, type CaseMoment } from "./case-conditions";
import { type AttributeCondition, type FilterOptions, type StepSpan } from "./api";

const count = (value: number) => value.toLocaleString("en-US");

/** A case-duration bound in the largest whole-ish unit: 86400 -> "1 day", 5400 -> "1.5 hours". Round LM-C85: no weeks, as the bands on Timing it comes from. */
export function plainDuration(seconds: number): string {
  const units: [number, string][] = [[86400, "day"], [3600, "hour"], [60, "minute"], [1, "second"]];
  for (const [size, name] of units) {
    if (seconds < size && size !== 1) continue;
    const value = Math.round((seconds / size) * 100) / 100;
    // 30 days reads as typed, not as 4.29 weeks: a value needing two decimals
    // gives way to a whole number of a smaller unit.
    if (Math.round(value * 10) !== value * 10) {
      const whole = units.find(([smaller]) => smaller < size && seconds % smaller === 0);
      if (whole) return `${count(seconds / whole[0])} ${whole[1]}s`;
    }
    return `${count(value)} ${name}${value === 1 ? "" : "s"}`;
  }
  return `${seconds} seconds`;
}

/** A working-time bound: 86400 at 8 h a day -> "3 working days", 9000 -> "2.5 working hours". */
export function workingDuration(seconds: number, dayHours: number): string {
  const days = seconds / (dayHours * 3600), hours = seconds / 3600;
  const round = (value: number) => Math.round(value * 100) / 100;
  if (days >= 1 && Math.abs(days * 10 - Math.round(days * 10)) < 1e-6) return `${count(round(days))} working day${round(days) === 1 ? "" : "s"}`;
  return `${count(round(hours))} working hour${round(hours) === 1 ? "" : "s"}`;
}

const names = (values: readonly string[], noun: string) =>
  values.length <= 2 ? values.map((value) => `“${value}”`).join(" and ") : `${count(values.length)} ${noun}`;

// A time sent with the log's offset reads as typed ("2011-03-15 10:04").
const date = (value: string) => wallInputText(value).replace("T", " ");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * Round LM-C56: a time frame of whole days, months or years in words, from its bounds as sent (the log's own clock):
 * "in February 2025", "in 2025", "in January to March 2025", "on 2025-02-18", "2025-02-18 to 2025-02-21",
 * "from 2025-02-01", "until 2025-02-28"; null when a bound falls inside a day.
 */
export function timeFrameWords(from?: string, to?: string): string | null {
  const read = (value: string | undefined, end: boolean): Date | null | undefined => {
    if (!value) return undefined;
    const match = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d)(\.\d+)?)?$/.exec(wallInputText(value));
    if (!match) return null;
    const [hour, minute, second] = [Number(match[4]), Number(match[5]), Number(match[6] ?? 0)];
    const startOfDay = hour === 0 && minute === 0 && second === 0 && !Number(match[7] ?? 0);
    const endOfDay = hour === 23 && minute === 59 && (match[6] === undefined || second === 59);
    if (end ? !endOfDay : !startOfDay) return null;
    return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  };
  const low = read(from, false), high = read(to, true);
  if (low === null || high === null || (!low && !high)) return null;
  const day = (d: Date) => d.toISOString().slice(0, 10);
  if (low && !high) return `from ${day(low)}`;
  if (!low && high) return `until ${day(high)}`;
  const a = low!, b = high!;
  if (b < a) return null;
  const monthStart = a.getUTCDate() === 1;
  const monthEnd = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate() + 1)).getUTCDate() === 1;
  if (monthStart && monthEnd) {
    const [ya, ma, yb, mb] = [a.getUTCFullYear(), a.getUTCMonth(), b.getUTCFullYear(), b.getUTCMonth()];
    if (ma === 0 && mb === 11) return ya === yb ? `in ${ya}` : `in ${ya} to ${yb}`;
    if (ya === yb && ma === mb) return `in ${MONTHS[ma]} ${ya}`;
    return ya === yb ? `in ${MONTHS[ma]} to ${MONTHS[mb]} ${ya}` : `in ${MONTHS[ma]} ${ya} to ${MONTHS[mb]} ${yb}`;
  }
  return day(a) === day(b) ? `on ${day(a)}` : `${day(a)} to ${day(b)}`;
}

/**
 * Round LM-C100: a time frame of hours or minutes, as Work over time picks them: "on 2025-03-04, 08:00 to 11:00",
 * "2025-03-04, 22:00 to 2025-03-05, 02:00"; null for bounds that are no such periods. Its last minute reads up to the next one.
 */
function hoursWords(from?: string, to?: string): string | null {
  const low = wallInputText(from ?? ""), high = wallInputText(to ?? "");
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(low) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:59\.999$/.test(high)) return null;
  const [day, start] = low.split("T"), end = new Date(Date.parse(`${high}Z`) + 1).toISOString(), endDay = end.slice(0, 10), clock = end.slice(11, 16);
  if (day === high.slice(0, 10)) return `${day === MADE_UP_DAY ? "from " : `on ${day}, `}${start} to ${clock === "00:00" ? "24:00" : clock}`;
  return `${day}, ${start} to ${endDay}, ${clock}`;
}

/**
 * Phrases for the applied log filters, most common first; filters without a
 * phrase of their own are counted in a last "and N more" phrase.
 */
export function describeFilters(filters: FilterOptions): string[] {
  const phrases: string[] = [];
  let other = 0;
  const f = filters;
  if (f.topVariants) phrases.push(`the ${count(f.topVariants)} most common variant${f.topVariants === 1 ? "" : "s"}`);
  if (f.minVariantFrequency) phrases.push(`variants with at least ${count(f.minVariantFrequency)} cases`);
  if (f.variantCoverage) phrases.push(`variants covering ${Math.round(f.variantCoverage * 1000) / 10}% of cases`);
  if (f.timeFrom || f.timeTo) {
    // Round LM-C56: whole days, months and years read as such ("in February 2025").
    const words = timeFrameWords(f.timeFrom, f.timeTo) ?? hoursWords(f.timeFrom, f.timeTo);
    const span = words ?? (f.timeFrom && f.timeTo ? `${date(f.timeFrom)} to ${date(f.timeTo)}`
      : f.timeFrom ? `from ${date(f.timeFrom)}` : `until ${date(f.timeTo!)}`);
    const mode = f.timeMode === "traces_contained" ? "cases fully inside " : f.timeMode === "traces_intersecting" ? "cases touching "
      : f.timeMode === "traces_starting" ? "cases started " : f.timeMode === "traces_completing" ? "cases ended " : "events ";
    phrases.push(mode + (words && /^(?:cases fully inside|cases touching) $/.test(mode) ? words.replace(/^(?:in |on |from (?=\d\d:))/, "") : span));
  }
  // Round LM-C10: bounds in working time read in working days or hours.
  const span = (seconds: number) => f.caseDurationWorkingSlots ? workingDuration(seconds, f.caseDurationWorkingDayHours ?? 8) : plainDuration(seconds);
  // Round LM-C41: on a log with a step-start column the duration runs from the first step's start.
  const from = f.caseDurationStartColumn ? " from the first step's start" : "";
  const atLeast = f.caseDurationMin !== undefined && f.caseDurationMin > 0;
  // Round LM-C42: a band read as one ("duration 18 hours to 1 day", as Timing's Keep sets it), not two phrases.
  if (atLeast && f.caseDurationMax !== undefined) phrases.push(`duration ${span(f.caseDurationMin!)} to ${span(f.caseDurationMax)}${from}`);
  else if (atLeast) phrases.push(`duration at least ${span(f.caseDurationMin!)}${from}`);
  else if (f.caseDurationMax !== undefined) phrases.push(`duration at most ${span(f.caseDurationMax)}${from}`);
  if (f.minLength) phrases.push(`at least ${count(f.minLength)} events per case`);
  if (f.maxLength) phrases.push(`at most ${count(f.maxLength)} events per case`);
  if (f.startActivities?.length)
    phrases.push(`${f.startActivitiesPositive === false ? "not starting" : "starting"} with ${names(f.startActivities, "activities")}`);
  if (f.endActivities?.length)
    phrases.push(`${f.endActivitiesPositive === false ? "not ending" : "ending"} with ${names(f.endActivities, "activities")}`);
  if (f.attributeKey === "concept:name" && f.attributeMode === "traces" && (f.keepAttributeValues?.length || f.removeAttributeValues?.length)) {
    if (f.keepAttributeValues?.length) phrases.push(`cases with ${f.keepAttributeValues.length === 1 ? names(f.keepAttributeValues, "") : `any of ${names(f.keepAttributeValues, "activities")}`}`);
    if (f.removeAttributeValues?.length) phrases.push(`cases without ${names(f.removeAttributeValues, "activities")}`);
  } else if (f.attributeKey === "org:resource" && f.attributeMode === "traces" && !f.attributeActivity && !f.attributeValuesText
    && (f.keepAttributeValues?.length || f.removeAttributeValues?.length)) {
    // Round LM-C45: a resource's cases kept or left out from its row on the Resources view.
    const who = (values: readonly string[]) => values.length <= 2 ? values.map((value) => `“${value}”`).join(" or ") : `any of ${names(values, "resources")}`;
    if (f.keepAttributeValues?.length) phrases.push(`only cases ${who(f.keepAttributeValues)} worked on`);
    if (f.removeAttributeValues?.length) phrases.push(`cases ${who(f.removeAttributeValues)} worked on left out`);
  } else if (f.attributeKey) {
    const dropped = f.removeAttributeValues?.length ?? 0, kept = f.keepAttributeValues?.length ?? 0;
    // Round LM-C15: values kept from the Attributes breakdown read as what is kept.
    // Round LM-C16: the dates of a period read as the period ("only cases with deadline in March 2024").
    const unit = f.attributeMode === "traces" ? "cases" : "events";
    // Round LM-C17: a value read on one step says the step ("only cases with Team “North” on “Approve”").
    const on = f.attributeActivity && f.attributeMode === "traces" ? ` on “${f.attributeActivity}”` : "";
    if (kept) phrases.push(f.attributeValuesText ? `only ${unit} with ${f.attributeKey} ${inText(f.attributeValuesText)}${on}`
      : `only ${unit} with ${f.attributeKey} ${kept === 1 ? names(f.keepAttributeValues!, "") : `any of ${names(f.keepAttributeValues!, "values")}`}${on}`);
    if (dropped) phrases.push(f.attributeValuesText && !kept ? `${unit} with ${f.attributeKey} ${inText(f.attributeValuesText)}${on} left out`
      // Round LM-C55: whole cases left out read so ("cases with Category “VPN” left out").
      : on || f.attributeMode === "traces" ? `cases with ${f.attributeKey} ${dropped === 1 ? names(f.removeAttributeValues!, "") : `any of ${names(f.removeAttributeValues!, "values")}`}${on} left out`
      : `${f.attributeKey}: ${names(f.removeAttributeValues!, "values")} ${unit} removed`);
    if (!kept && !dropped) phrases.push(`${f.attributeKey} filtered`);
  }
  // Round LM-C55: more columns' values on whole cases, as the attribute filter on whole cases reads.
  for (const condition of f.attributeConditions ?? []) phrases.push(...conditionPhrases(condition));
  for (const line of f.caseConditions ?? []) if (line.length) phrases.push(`cases where ${line.map(caseConditionWords).join(" or ")}`);
  // Round LM-C240: the steps that count.
  for (const line of f.stepConditions ?? []) {
    if (!onceOf(line) && line.length) phrases.push(`only steps where ${line.map((condition) => stepConditionWords(condition).replace(/^the step is (?=done )/, "it is ")).join(" or ")}`);
  }
  if (f.stepSpan) phrases.push(stepSpanPhrase(f.stepSpan));
  if (f.admittedVariantLists?.length) {
    const keep = f.admittedVariantsPositive !== false;
    phrases.push(f.admittedVariantLists.length === 1
      ? `${keep ? "only the variant" : "without the variant"} ${f.admittedVariantLists[0].join(" → ") || "(no events)"}`
      : `${keep ? "only" : "without"} ${count(f.admittedVariantLists.length)} variants`);
  }
  // Round ON: offered where a log has too many different steps for a model.
  if (f.maxActivities !== undefined && f.topActivitiesAttributeKey === undefined) phrases.push(`only the ${count(f.maxActivities)} most common steps`);
  if (f.removeActivities?.length) phrases.push(`${names(f.removeActivities, "activities")} dropped`);
  if (f.removeResources?.length) phrases.push(`${names(f.removeResources, "resources")} dropped`);
  if (f.removeLifecycles?.length) phrases.push(`${names(f.removeLifecycles, "transitions")} events dropped`);
  if (f.activityWithLifecycle) phrases.push("steps named by status");
  // Round LM-C43: steps given another name ("“Reminder 1”, “Reminder 2” merged as “Reminder”").
  const renamed = renamesPhrase(f.renameActivities);
  if (renamed) phrases.push(renamed);
  // Round LM-C44: resources the same way ("“huber”, “Huber ” merged as “Huber”").
  const people = renamesPhrase(f.renameResources, "resources");
  if (people) phrases.push(people);
  // Round LM-C45: other columns' values ("“nord”, “Nord ” merged as “Nord” in Region").
  const values = valueRenamesPhrase(f.renameValues);
  if (values) phrases.push(values);
  // Round RW: steps of a batch counted once, said after what they were read as.
  for (const once of (f.stepConditions ?? []).map(onceOf)) if (once) phrases.push(`${names(once.steps, "steps")} counted once where ${once.steps.length === 1 ? "it comes" : "they come"} again within ${plainDuration(once.within)}`);
  if (f.addedColumns?.length) phrases.push(`column${f.addedColumns.length === 1 ? "" : "s"} ${names(f.addedColumns.map(({ name }) => name), "columns")} added`);
  if (f.caseAttributeKey && f.keepCaseAttributeValues?.length)
    phrases.push(f.caseAttributeValuesText ? `only cases with ${f.caseAttributeKey} ${inText(f.caseAttributeValuesText)}`
      : `only cases with ${f.caseAttributeKey} ${f.keepCaseAttributeValues.length === 1 ? names(f.keepCaseAttributeValues, "") : `any of ${names(f.keepCaseAttributeValues, "values")}`}`);
  if (f.caseAttributeKey && f.removeCaseAttributeValues?.length)
    phrases.push(f.caseAttributeValuesText && !f.keepCaseAttributeValues?.length ? `cases with ${f.caseAttributeKey} ${inText(f.caseAttributeValuesText)} left out`
      : `${f.caseAttributeKey}: ${names(f.removeCaseAttributeValues, "values")} removed`);
  // Round LM-C17: cases picked by id read as what they are ("only cases that ended after their Due date").
  if (f.keepCaseIds?.length) phrases.push(f.keepCaseIdsText ? `only ${f.keepCaseIdsText} (${count(f.keepCaseIds.length)})` : `only ${count(f.keepCaseIds.length)} picked case${f.keepCaseIds.length === 1 ? "" : "s"}`);
  if (f.removeCaseIds?.length) phrases.push(f.removeCaseIdsText ? `${f.removeCaseIdsText} left out (${count(f.removeCaseIds.length)})` : `${count(f.removeCaseIds.length)} picked case${f.removeCaseIds.length === 1 ? "" : "s"} left out`);
  if (f.numericAttributeKey && (f.numericAttributeMin !== undefined || f.numericAttributeMax !== undefined)) {
    // Round LM-C126: as the ranges they are kept from write them ("at least 4,000"), but a year as a year.
    const number = (value: number) => /year|jahr|ann[ée]e|a[ñn]o|jaar/i.test(f.numericAttributeKey!) ? String(value) : value.toLocaleString("en-US", { maximumFractionDigits: 6 });
    const range = f.numericAttributeMin !== undefined && f.numericAttributeMax !== undefined
      ? `between ${number(f.numericAttributeMin)} and ${number(f.numericAttributeMax)}`
      : f.numericAttributeMin !== undefined ? `at least ${number(f.numericAttributeMin)}` : `at most ${number(f.numericAttributeMax!)}`;
    phrases.push(`${f.numericAttributeKey} ${f.numericAttributePositive === false ? "not " : ""}${range}`);
  }
  // Round LM-C11: cases by the wait on one path ("waiting at least 1 working day from A to B").
  if (f.pathPredecessor && f.pathSuccessor) {
    const wait = (seconds: number) => f.pathWorkingSlots ? workingDuration(seconds, f.pathWorkingDayHours ?? 8) : plainDuration(seconds);
    const low = f.pathMinPerformance !== undefined && f.pathMinPerformance > 0 ? f.pathMinPerformance : undefined;
    const high = f.pathMaxPerformance;
    const bound = low !== undefined && high !== undefined ? ` ${wait(low)} to ${wait(high)}`
      : low !== undefined ? ` at least ${wait(low)}` : high !== undefined ? ` at most ${wait(high)}` : "";
    const step = `${names([f.pathPredecessor], "")} then directly ${names([f.pathSuccessor], "")}`;
    // Round LM-C42: on a log with a step-start column the wait runs from the end of one step to the start of the next.
    const ends = f.pathStartColumn ? ["the end of ", "the start of "] : ["", ""];
    phrases.push(bound
      ? `cases ${f.pathPositive === false ? "without" : "with"} a wait of${bound} from ${ends[0]}${names([f.pathPredecessor], "")} to ${ends[1]}${names([f.pathSuccessor], "")}`
      : `cases ${f.pathPositive === false ? "without" : "with"} ${step}`);
  }
  // A path picked on the Process map: "A -> B" pairs.
  const pair = (text: string) => text.split(" -> ").join(" then directly ");
  for (const text of f.keepDirectlyFollows ?? []) phrases.push(`cases with ${pair(text)}`);
  for (const text of f.removeDirectlyFollows ?? []) phrases.push(`cases without ${pair(text)}`);
  const later = (text: string) => text.split(" -> ").join(" then later ");
  for (const text of f.keepEventuallyFollows ?? []) phrases.push(`cases with ${later(text)}`);
  for (const text of f.removeEventuallyFollows ?? []) phrases.push(`cases without ${later(text)}`);
  // Round LM-C46: a handover picked on the Resources view ("only cases where work went from “Huber” to “Kaya”").
  const handovers = handoversPhrase(f.keepHandovers);
  if (handovers) phrases.push(`only cases where ${handovers}`);
  const leftHandovers = handoversPhrase(f.removeHandovers);
  if (leftHandovers) phrases.push(`cases where ${leftHandovers} left out`);
  for (const text of f.tracePatterns ?? []) phrases.push(`cases ${f.tracePatternPositive === false ? "not " : ""}matching “${text}”`);
  if (f.reworkActivity) phrases.push(`cases with ${names([f.reworkActivity], "")} at least ${count(f.reworkMin ?? 2)} times`);
  if (f.betweenStart && f.betweenEnd) phrases.push(`the steps from ${names([f.betweenStart], "")} to ${names([f.betweenEnd], "")}`);
  // Round LM-C213: "Count it once" beside the variants.
  if (f.consecutiveGrouping && !f.consecutiveGroupingActivityKey) phrases.push(`steps repeated in a row counted once${f.consecutiveGrouping === "last" ? ", by their last event" : ""}`);
  if (f.maxCases) phrases.push(`the first ${count(f.maxCases)} cases`);
  // Everything else the bar can set counts once each.
  const rest: unknown[] = [
    f.variantMinCoverage, f.variantMaxCoverage, f.variantPercentage, f.topActivitiesAttributeKey === undefined ? undefined : f.maxActivities,
    f.relativeAttributeStake, f.attributeOccurrenceMin,
    f.admittedVariants?.length, f.prefixActivity, f.suffixActivity, f.activitySplit?.length,
    f.repetitionValue, f.consecutiveGroupingActivityKey && f.consecutiveGrouping, f.timestampGrouping, f.segmentPrefixActivity, f.segmentSuffixActivity,
    f.segmentBetweenStarts?.length, f.ltlVariant,
    f.keepActivities?.length, f.keepResources?.length, f.keepLifecycles?.length,
  ];
  for (const value of rest) if (value !== undefined && value !== "" && value !== 0) other += 1;
  if (other) phrases.push(phrases.length ? `${other} more filter${other === 1 ? "" : "s"}` : `${other} filter${other === 1 ? "" : "s"}`);
  return phrases;
}

/** "Showing 546 of 1,434 cases (38%)", or "Showing all 1,434 cases" when nothing was left out. */
export function shownCasesText(shown: number, total: number): string {
  if (shown >= total) return `Showing all ${count(total)} cases`;
  const share = total > 0 ? shown / total * 100 : 0;
  const percent = share >= 10 ? Math.round(share) : share >= 1 ? Math.round(share * 10) / 10 : Math.round(share * 100) / 100;
  return `Showing ${count(shown)} of ${count(total)} cases (${percent}%)`;
}

/** Round LM-C46: handovers in words: "work went from “Huber” to “Kaya” or from “Huber” to “Anna Schulz”"; work a
 * resource passes to itself reads "“Huber” did two steps in a row". */
export function handoversPhrase(pairs: readonly (readonly [string, string])[] | undefined): string | null {
  if (!pairs?.length) return null;
  const shown = pairs.slice(0, 3).map(([from, to], at) => from === to ? `“${from}” did two steps in a row` : `${at === 0 || pairs[at - 1][0] === pairs[at - 1][1] ? "work went " : ""}from “${from}” to “${to}”`);
  const more = pairs.length - shown.length;
  return `${shown.join(" or ")}${more > 0 ? ` or ${more} more handover${more === 1 ? "" : "s"}` : ""}`;
}

/** Round LM-C55: a further column's values on whole cases in words, as the attribute filter on whole cases says them. */
/**
 * Round LM-C56: the time from one step to another in words: "cases where “Triage” to “Resolved” takes at least 2 days",
 * "… takes 1 hour to 1 day", "cases reaching “Resolved” after “Triage”"; "… left out" when the cases are left out.
 */
export function stepSpanPhrase(span: StepSpan): string {
  const size = (seconds: number) => span.workingSlots ? workingDuration(seconds, span.workingDayHours ?? 8) : plainDuration(seconds);
  const atLeast = span.min !== undefined && span.min > 0;
  const bound = atLeast && span.max !== undefined ? `${size(span.min!)} to ${size(span.max)}`
    : atLeast ? `at least ${size(span.min!)}` : span.max !== undefined ? `at most ${size(span.max)}` : null;
  const phrase = bound ? `cases where “${span.from}” to “${span.to}” takes ${bound}` : `cases reaching “${span.to}” after “${span.from}”`;
  return span.remove ? `${phrase} left out` : phrase;
}

/** Round LM-C61: the words of values kept from Cases by attribute: a period ("in March 2025"), an item of lists ("holding “urgent”"). */
const inText = (text: string) => text.startsWith("holding ") ? text : `in ${text}`;

/** A column as a condition names it, in quotes where its name would run into the words around it ("Decide before"). */
const conditionColumn = (key: string | undefined) => {
  const name = (key ?? "").replace(/^case:(?=.)/, "");
  return /(?:^|\W)(?:by|before|after|on|until|till|is|bis|le|del?)$/i.test(name) ? `“${name}”` : name;
};

/** Round LM-C234: "“Deliver” is done after Promised date", "the case ends at least 2 days before 2025-03-31". */
function gapWords({ moment, against, min, max, not }: CaseCondition): string {
  const size = (seconds: number) => plainDuration(Math.abs(seconds)), near = (value: number | undefined) => value !== undefined && Math.abs(value) <= 0.001;
  const named = (of: CaseMoment | undefined, first: boolean) => of?.kind === "step" ? first ? `“${of.name ?? ""}” is ${not ? "not " : ""}done` : `“${of.name ?? ""}”` : of?.kind === "column" ? `${conditionColumn(of.name)}${first ? not ? " is not" : " is" : ""}`
    : of?.kind === "start" || of?.kind === "end" ? first ? `the case ${not ? `does not ${of.kind}` : `${of.kind}s`}` : `its ${of.kind}` : besideMoment(of?.kind) ?? of?.name ?? "";
  const apart = min !== undefined && max !== undefined ? near(min) && near(max) ? "at the same time as" : `${min < 0 ? `${size(min)} before` : size(min)} to ${size(max)} ${max < 0 ? "before" : "after"}`
    : min !== undefined ? min === 0 ? "on or after" : near(min) ? "after" : min > 0 ? `at least ${size(min)} after` : `at most ${size(min)} before` : (max ?? 0) === 0 ? "on or before" : near(max) ? "before" : max! < 0 ? `at least ${size(max!)} before` : `at most ${size(max!)} after`;
  return `${named(moment, true)} ${apart} ${named(against, false)}`;
}

/** Round LM-C241: "neither “A” nor “B”", where "“A” or “B” did not do it" could be read as one of them having done it. */
const noneOf = (people: readonly string[]) => people.length === 2 ? `neither “${people[0]}” nor “${people[1]}”`
  : people.length === 3 ? `none of ${people.slice(0, 2).map((name) => `“${name}”`).join(", ")} and “${people[2]}”` : `none of ${count(people.length)} people`;

/** Round LM-C233: one of the combined conditions in words: "“Approve” is done at least 2 times", "Amount is at least 10,000". */
export function caseConditionWords(condition: CaseCondition): string {
  const { kind, not, min, max } = condition, quoted = (values: readonly string[]) => values.length <= 3 ? values.map((value) => `“${value}”`).join(" or ") : `one of ${count(values.length)} values`;
  const span = (size: (value: number) => string, exactly = "") => min !== undefined && max !== undefined ? min === max ? exactly + size(min) : `${size(min)} to ${size(max)}`
    : min !== undefined ? `at least ${size(min)}` : `at most ${size(max ?? 0)}`;
  const bounded = min !== undefined || max !== undefined;
  const number = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 6 });
  const over = max === undefined ? besideNumber(min) : null, under = min === undefined ? besideNumber(max, true) : null;
  const time = (seconds: number) => condition.workingSlots ? workingDuration(seconds, condition.workingDayHours ?? 8) : plainDuration(seconds);
  const step = `“${condition.step ?? ""}”`, values = condition.values ?? [];
  if (kind === "step") {
    if (!bounded) return `${step} is ${not ? "not " : ""}done`;
    return `${step} is ${not ? "not " : ""}done ${span(number, "exactly ")} time${(max ?? min) === 1 ? "" : "s"}`;
  }
  if (kind === "first" || kind === "last") return `the ${kind} step is ${not ? "not " : ""}${values.length <= 3 ? quoted(values) : `one of ${count(values.length)} steps`}`;
  if (kind === "follows") return `${step} is ${not ? condition.directly ? "not directly" : "never" : condition.directly ? "directly" : "later"} followed by “${condition.other ?? ""}”`;
  if (kind === "duration") return `the case ${not ? min !== undefined && max !== undefined ? `does not take ${span(time)}` : min !== undefined ? `takes less than ${time(min)}` : `takes more than ${time(max ?? 0)}` : `takes ${span(time)}`}${condition.startColumn ? " from the first step's start" : ""}`;
  if (kind === "phase") {
    const phase = `the phase “${condition.phase ?? ""}”`;
    if (condition.measure === "last") return `${phase} is ${not ? "not " : ""}the last one`;
    if (condition.measure === "time") return `${phase} ${not ? "does not take" : "takes"} ${span(time)}`;
    if (min === 2 && max === undefined) return `the case ${not ? "never comes" : "comes"} back to ${phase}`;
    return bounded ? `the case ${not ? "does not come" : "comes"} to ${phase} ${span(number, "exactly ")} time${(max ?? min) === 1 ? "" : "s"}` : `${phase} is ${not ? "never " : ""}reached`;
  }
  if (kind === "span") return bounded ? `${step} to “${condition.other ?? ""}” ${not ? "does not take" : "takes"} ${span(time)}` : `“${condition.other ?? ""}” ${not ? "never comes" : "comes"} after ${step}`;
  if (kind === "gap") return gapWords(condition);
  if ((kind === "same" || kind === "differ") && condition.key === "org:resource") return `${step} and “${condition.other ?? ""}” are ${not ? "not " : ""}done by ${kind === "same" ? "the same person" : "different people"}`;
  const column = conditionColumn(condition.key), on = condition.step ? ` on ${step}` : "", than = `${conditionColumn(condition.otherKey)}${condition.other ? ` on “${condition.other}”` : ""}`;
  if (kind === "same" || kind === "differ") return `${column}${on} is ${Boolean(not) !== (kind === "differ") ? "not " : ""}the same as ${than}`;
  if (kind === "difference") return `${column}${on} is ${not ? "not " : ""}${min !== undefined && max !== undefined ? `${span(number)} more than` : min !== undefined ? Math.abs(min) <= 1e-6 ? min === 0 ? "at least" : "more than" : `at least ${number(min)} more than` : Math.abs(max ?? 0) <= 1e-6 ? max === 0 ? "at most" : "less than" : `at least ${number(Math.abs(max!))} less than`} ${than}`;
  if (kind === "distinct") {
    const many = span(count, "exactly "), one = (max ?? min) === 1;
    return condition.key === "org:resource" ? `${not ? "not " : ""}${many} ${one ? "person works" : "people work"} on ${condition.step ? step : "it"}` : `${column} has ${not ? "not " : ""}${many} different value${one ? "" : "s"}${on}`;
  }
  if (kind === "blank") return `${column} is ${not ? "filled in" : "empty"}${on}`;
  if (kind === "text") return `${column} ${not ? "does not contain" : "contains"} ${quoted(values)}${on}`;
  if (kind === "number" && condition.added) return `${column}${on} ${not ? "does not add" : "adds"} up to ${span(number)}`;
  if (kind === "number") return `${column} is ${not ? "not " : ""}${over !== null ? `more than ${number(over)}` : under !== null ? `less than ${number(under)}` : span(number)}${on}`;
  if (condition.key === "org:resource" && not && values.length > 1) return `${noneOf(values)} ${condition.step ? `did ${step}` : "worked on it"}`;
  if (condition.key === "org:resource") return condition.step ? `${quoted(values)} ${not ? "did not do" : "did"} ${step}` : `${quoted(values)} ${not ? "did not work" : "worked"} on it`;
  return `${column} is ${not ? "not " : ""}${quoted(values)}${on}`;
}

/** Round LM-C238: the same of one step alone, for a column every step has a value of its own in (added-columns.ts). */
export function stepConditionWords(condition: CaseCondition): string {
  const { kind, not, key, values = [], moment, after } = condition, quoted = values.length <= 3 ? values.map((value) => `“${value}”`).join(" or ") : "";
  if (kind === "first" || kind === "last") return `the step is ${not ? "not " : ""}${quoted || `one of ${count(values.length)} steps`}`;
  // Round LM-C239: what is said of the steps beside it.
  const beside = `the step ${after ? "after" : "before"}`;
  if (kind === "beside") return values.length ? `${beside} it is ${not ? "not " : ""}${quoted || `one of ${count(values.length)} steps`}` : `the step is ${not ? "" : "not "}the ${after ? "last" : "first"} of the case`;
  if (kind === "alike" || kind === "unlike") {
    const other = Boolean(not) !== (kind === "unlike");
    return key === "org:resource" ? `${other ? "someone else" : "the same person"} did ${beside}` : `${conditionColumn(key)} is ${other ? "not " : ""}the same as at ${beside}`;
  }
  if (kind === "repeated") return not ? "the step is done for the first time" : "the step was done before in the case";
  if (kind === "value" && key === "org:resource") return not && values.length > 1 ? `${noneOf(values)} did it` : `${quoted || `one of ${count(values.length)} people`} ${not ? "did not do" : "did"} it`;
  if (kind === "gap" && moment?.kind === "start") return gapWords(condition).replace(/^the case (?:does not start|starts)/, `the step is ${not ? "not " : ""}done`);
  return caseConditionWords(condition);
}

export function conditionPhrases(condition: AttributeCondition): string[] {
  const out: string[] = [];
  const keep = condition.keep ?? [], remove = condition.remove ?? [];
  const on = condition.activity ? ` on “${condition.activity}”` : "";
  const any = (values: readonly string[], unit: string) => values.length === 1 ? names(values, "") : `any of ${names(values, unit)}`;
  // Round LM-C85: a case's own attribute under the name the views and the filter panel give it ("channel", not "case:channel").
  const column = condition.key.replace(/^case:(?=.)/, "");
  if (condition.key === "concept:name" && !on) {
    if (keep.length) out.push(`cases with ${any(keep, "activities")}`);
    if (remove.length) out.push(`cases without ${names(remove, "activities")}`);
  } else if (condition.key === "org:resource" && !on) {
    const who = (values: readonly string[]) => values.length <= 2 ? values.map((value) => `“${value}”`).join(" or ") : `any of ${names(values, "resources")}`;
    if (keep.length) out.push(`only cases ${who(keep)} worked on`);
    if (remove.length) out.push(`cases ${who(remove)} worked on left out`);
  } else {
    if (keep.length) out.push(`only cases with ${column} ${any(keep, "values")}${on}`);
    if (remove.length) out.push(`cases with ${column} ${any(remove, "values")}${on} left out`);
  }
  return out;
}
