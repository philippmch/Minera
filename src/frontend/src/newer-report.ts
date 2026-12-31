// Round QV: "Newer events against this log" in sentences, for the page and for a Word document of it.
//
// What the page finds is meant for others: whoever holds a week's export against the log before tells a team which cases to look
// at. It could be taken along as an Excel file of cases only. And of the three to five parts of the page most say on most files
// that nothing is unusual, so whoever opened it had to read all of them to know what there was: that stands first now.
import { oddityWords, type NewerFound, type NewerTimes } from "./newer-events";
import type { KeptNow, NewerKept } from "./newer-kept";
import { beforeWords, shareRest, type NewerShare } from "./newer-shared";
import { newerReasonWords, oftenerFar, slowCaseWords, type NewerSlow } from "./newer-slow";
import type { Report, ReportBlock, ReportSection, ReportText } from "./report";
import { shareText } from "./share-words";

export type Said = ReportText[];
/** What the cases of each list share, each list's in the order of its lines; the last of `slow` is that of all slow ones. */
export type NewerShares = Record<"odd" | "oddAll" | "slow" | "there" | "kept", (NewerShare | null)[]>;
export interface NewerAll {
  /** The newer file, and the open log. */ file: string; own: string;
  found: NewerFound; /** Null where nothing is set. */ kept: NewerKept | null; /** Null where the open log cannot say what is long. */ slow: NewerSlow | null; times: NewerTimes; shares: NewerShares;
  words: (seconds: number) => string;
}

/** Lines a list has at most, kinds of new things, rows of a table in the document. */
export const LINES = 6, KINDS = 8, ROWS = 25;
const number = (value: number) => value.toLocaleString("en-US"), bold = (value: number | string) => ({ b: typeof value === "number" ? number(value) : value });
const start = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const plainText = (said: Said): string => said.map((run) => typeof run === "string" ? run : run.b).join("");

/** The headings of the page and of the document. */
export const partsOf = (own: string) => ({ odd: `What ${own} never does`, kept: `The rules and targets of ${own}`, longer: `What takes longer than in ${own}`, slow: "Whole cases", times: "From step to step" });

/** What many of the cases a line speaks of have in common, and whether they had before, behind that line. */
export function sharedSaid(share: NewerShare | null | undefined, own: string, step?: string, beside?: string, these?: string): Said {
  if (!share) return [];
  const before = beforeWords(share, own);
  return [" ", bold(start(share.words)), `${shareRest(share, step, beside, these)}.${before && ` ${before}.`}`];
}

export const oddHead = ({ odd, cases, known }: NewerFound, own: string): Said => [
  ...odd.length ? [bold(odd.length), ` of ${number(cases)} cases ${odd.length === 1 ? "does" : "do"} something no case of ${own} does.`] : [`All ${number(cases)} cases keep to what the cases of ${own} do.`], known > 0 ? ` ${number(known)} of them had begun there.` : ""];
export const kindSaid = ({ oddity, cases }: NewerFound["kinds"][number], share: NewerShare | null | undefined, own: string): Said =>
  [`${oddityWords(oddity)}: ${number(cases)} ${cases === 1 ? "case" : "cases"}${share ? "." : ""}`, ...sharedSaid(share, own, oddity.step)];

/** "break a rule or miss a target". */
const against = (each: readonly KeptNow[], one: boolean) => [...each.some(({ rule }) => rule) ? [one ? "breaks a rule" : "break a rule"] : [], ...each.some(({ rule }) => !rule) ? [one ? "misses a target" : "miss a target"] : []].join(" or ");
export const keptHead = ({ broken, each, already }: NewerKept, cases: number, own: string): Said => [
  ...broken.length ? [bold(broken.length), ` of ${number(cases)} cases ${against(each, broken.length === 1)} now and did not in ${own}.`] : [`None of ${number(cases)} cases ${against(each, true)} that did not in ${own} already.`], already > 0 ? ` ${number(already)} did so there already.` : ""];
/** Round QR: how the newer cases do by one rule or target, and how the open log's did. */
export function keptSaid({ words, rule, toStep, waiting, now, before, missing, deed }: KeptNow, own: string, share?: NewerShare | null): Said {
  const told = now.met + now.missed, there = before.met + before.missed, which = rule ? "it is about" : toStep ? "that got there" : "that are done", one = now.missed === 1;
  const beside = there > 0 && (before.missed ? `in ${own} ${shareText(before.missed, there)}` : `none in ${own}`);
  if (missing !== null) return [`${words}: neither ${own} nor the newer file has ${missing}.`];
  const kept: Said = !told ? [waiting ? "" : `no newer case ${rule ? "it is about" : toStep ? "got there" : "is done"} yet.`]
    : now.missed ? [...now.met ? [bold(now.missed), ` of the ${number(told)} cases`] : one ? ["the one case"] : ["all ", bold(told), " cases"], ` ${now.met || !one ? which : which.replace("that are", "that is")} ${rule ? one ? "breaks it" : "break it" : one ? "was late" : "were late"} (${shareText(now.missed, told)}${beside ? `, ${beside}` : ""})${waiting ? ", and " : "."}`]
      : [`${told === 1 ? `the one case ${which.replace("that are", "that is")} ${rule ? "keeps it" : "was in time"}` : `all ${number(told)} cases ${which} ${rule ? "keep it" : "were in time"}`}${before.missed > 0 ? ` (${beside} ${rule ? "broke it" : "were late"})` : ""}${waiting ? ", but " : "."}`];
  const still: Said = waiting ? [bold(waiting), ` ${told > 0 && now.missed ? "more " : waiting === 1 ? "case " : "cases "}${waiting === 1 ? "is" : "are"} not there yet and over the time.`] : [];
  return [`${words}: `, ...kept, ...still, ...sharedSaid(share, own, deed?.step, rule ? "those that keep it" : "those in time",
    // Round QY: whoever is not there yet has not had it done by anybody.
    share?.by && waiting ? "those that got there late" : undefined)];
}

export function slowHead(found: NewerSlow, own: string, words: NewerAll["words"]): Said {
  const { cases, open, already, limit, median, now, before } = found, one = cases.length === 1, many = cases.length;
  return [
    ...many ? [bold(many), ` ${one ? "case takes" : "cases take"} far longer than nearly all of ${own} did: over ${words(limit)}, where half were over within ${words(median)}.`] : [`No case takes far longer than those of ${own} did (over ${words(limit)}).`],
    open > 0 ? ` ${open === many ? one ? "It is" : "None of them is" : `${number(open)} of them ${open === 1 ? "is" : "are"}`} ${open === many && !one ? "over yet" : "not over yet"}.` : "",
    oftenerFar(found) ? ` Of the cases that are over now, ${shareText(now.far, now.over)} took that long, in ${own} ${before.far ? shareText(before.far, before.over) : "none"}.` : "",
    already > 0 ? ` ${number(already)} ${many ? "more " : ""}had taken that long there already.` : ""];
}
/** What made them slow, a line each, where there are several. */
export const slowReasons = ({ slow, own, words, shares }: Pick<NewerAll, "slow" | "own" | "words" | "shares">): Said[] => !slow || slow.cases.length < 2 ? [] : slow.reasons.slice(0, LINES).map((reason, at) => [bold(reason.cases.length), ` ${newerReasonWords(reason, slow.names, own, words)}.`, ...sharedSaid(shares.slow[at], own)]);
/** What all of them share, where no line on a reason says what its own do. */
export const slowShared = ({ slow, own, shares }: Pick<NewerAll, "slow" | "own" | "shares">): Said => slow && !shares.slow.slice(0, Math.min(LINES, slow.reasons.length)).some(Boolean) ? sharedSaid(shares.slow[slow.reasons.length], own) : [];

export const longerSaid = ({ from, step, times, now, before }: NewerTimes["longer"][number], own: string, words: NewerAll["words"]): Said =>
  [`${from === step ? `“${step}” is done again` : `“${step}” comes`} typically `, bold(words(now)), ` after ${from === step ? "the time before" : `“${from}”`}, in ${own} ${words(before)} (${number(times)} times).`];
export const thereSaid = ({ there }: Pick<NewerTimes, "there">, own: string): Said => [bold(there.length), ` ${there.length === 1 ? "case has" : "cases have"} been at a step for longer than 95% of the cases of ${own} ever were before they went on, when the file ends:`];

/** The value most of these have, and in how many of them. */
function most<T>(all: readonly T[], of: (one: T) => string): { value: string; cases: number } {
  const counts = new Map<string, number>();
  for (const one of all) counts.set(of(one), (counts.get(of(one)) ?? 0) + 1);
  return [...counts].map(([value, cases]) => ({ value, cases })).reduce((best, one) => one.cases > best.cases ? one : best, { value: "", cases: 0 });
}

export interface Unusual {
  /** So many of the newer cases have something unusual about them, and which these are. */ cases: number; ids: readonly string[];
  /** What that is, a line each; `part`: the heading of the page that has more on it. */ lines: { part: string; said: Said }[];
}
/** What whoever opens the page has to know first. */
export function unusualIn(all: NewerAll): Unusual {
  const { own, found, kept, slow, times, shares, words } = all, parts = partsOf(own), lines: Unusual["lines"] = [];
  const ids = new Set([...found.odd, ...kept?.broken ?? [], ...slow?.cases ?? [], ...times.there].map(({ id }) => id));
  /** What they share in a few words, without the figures; the part has those. */
  const mostly = (share: NewerShare | null | undefined): string => !share ? "" : `, ${share.by ? `${shareText(share.share, 1)} of them by ${share.words}` : `${shareText(share.share, 1)} of them with ${share.words}`}${share.before?.how === "same" ? ", as before" : share.before?.how === "new" ? ", which is new" : share.before?.how === "none" ? `, which no case of ${own} has` : ""}`;
  if (found.odd.length) {
    const [first] = found.kinds, share = shares.odd[0];
    lines.push({ part: parts.odd, said: [bold(found.odd.length), ` ${found.odd.length === 1 ? "does" : "do"} something no case of ${own} does${found.kinds.length > 1 ? `, ${first.cases === found.odd.length ? "all of them" : `${number(first.cases)} of them`}` : ""}: ${oddityWords(first.oddity).replace(", a step this log does not have", `, a step ${own} does not have`)}${mostly(share)}.`] });
  }
  if (kept?.broken.length) {
    const at = kept.each.reduce((best, { broke }, index) => broke.length > kept.each[best].broke.length ? index : best, 0), worst = kept.each[at], several = kept.each.filter(({ broke }) => broke.length).length > 1;
    lines.push({ part: parts.kept, said: [bold(kept.broken.length), ` ${against(kept.each.filter(({ broke }) => broke.length), kept.broken.length === 1)}${several ? `, ${worst.broke.length === kept.broken.length ? "all of them" : `${number(worst.broke.length)} of them`}` : ""}: ${worst.words}${mostly(shares.kept[at])}.`] });
  }
  if (slow?.cases.length) {
    const all = shares.slow[slow.reasons.length], many = slow.cases.length, reasons = slow.reasons.map((reason, at) => ({ reason, at })).filter(({ reason: { kind } }) => kind !== "steps" && kind !== "rest").sort((a, b) => b.reason.cases.length - a.reason.cases.length).slice(0, 2);
    // The two that hold up most of them, each with what those share.
    const why = reasons.map(({ reason, at }) => {
      const step = "step" in reason ? `“${slow.names[reason.step]}”` : "", own = reason.cases.length, does = reason.kind === "still" ? `${own === 1 ? "is" : "are"} still at ${step}` : reason.kind === "wait" ? reason.work ? `took long at ${step} itself` : `waited long for ${step}` : reason.kind === "again" ? `did ${step} more than once` : `went through ${step}`;
      return `${own === many ? many === 1 ? "It" : "All of them" : number(own)} ${does}${mostly(shares.slow[at])}`;
    }).join("; ");
    lines.push({ part: parts.slow, said: [bold(slow.cases.length), ` ${slow.cases.length === 1 ? "takes" : "take"} far longer than nearly all of ${own} did (over ${words(slow.limit)})${why ? `. ${why}` : mostly(all)}.`] });
  }
  if (times.there.length) {
    const { value, cases } = most(times.there, ({ step }) => step), one = times.there.length === 1;
    lines.push({ part: parts.times, said: [bold(times.there.length), ` ${one ? "has" : "have"} been at a step for longer than nearly all of ${own} ever were, ${one || cases === times.there.length ? "at" : `${number(cases)} of them at`} “${value}”${mostly(shares.there[0])}.`] });
  }
  if (times.longer.length) {
    const [{ from, step, now, before }] = times.longer, more = times.longer.length - 1;
    lines.push({ part: parts.times, said: [from === step ? `“${step}” is done again typically ` : `“${step}” typically comes `, bold(words(now)), ` after ${from === step ? "the time before" : `“${from}”`}, in ${own} ${words(before)}${more ? `; ${more === 1 ? "one more step takes" : `${number(more)} more steps take`} longer too` : ""}.`] });
  }
  return { cases: ids.size, ids: [...ids], lines };
}
export function unusualHead({ cases, lines }: Omit<Unusual, "ids">, of: number, own: string): Said {
  if (!lines.length) return [`Nothing is unusual about ${of === 1 ? "this case" : `these ${number(of)} cases`}, held against those of ${own}.`];
  return cases ? [bold(cases), ` of ${number(of)} ${cases === 1 ? "cases has" : "cases have"} something unusual about ${cases === 1 ? "it" : "them"}:`] : [`No one of these ${number(of)} cases is unusual, but some steps take longer:`];
}

/** The parts of the page that have something to say, in short first, each with its cases in a table of so many rows. */
export function newerSections(all: NewerAll, nameOf: (id: string) => string = String, { rows: most, more }: { rows: number; more: (left: string) => string } = { rows: ROWS, more: (left) => `${left} more are in the Excel file of this page.` }): ReportSection[] {
  const { own, found, kept, slow, times, shares, words } = all, parts = partsOf(own), unusual = unusualIn(all), sections: ReportSection[] = [];
  const said = (text: Said): ReportBlock => ({ kind: "text", text }), list = (items: Said[]): ReportBlock[] => items.length ? [{ kind: "list", items }] : [];
  const table = <T>(headers: readonly string[], rows: readonly T[], row: (one: T) => string[]): ReportBlock[] => !rows.length ? [] : [{ kind: "table", columns: headers.map((header) => ({ header })), rows: rows.slice(0, most).map(row) },
    ...rows.length > most ? [{ kind: "text" as const, small: true, text: [more(number(rows.length - most))] }] : []];
  sections.push({ id: "summary", title: "In short", blocks: [said(unusualHead(unusual, found.cases, own)), ...list(unusual.lines.map((line) => line.said))] });
  if (kept) sections.push({ id: "rules", title: parts.kept, blocks: [said(keptHead(kept, found.cases, own)), ...list(kept.each.map((each, at) => keptSaid(each, own, shares.kept[at]))),
    ...table(["Case", "What it does not keep", "Last step"], kept.broken, ({ id, what, last }) => [nameOf(id), what.map((one) => `${one.words}: ${one.how}`).join("; "), last])] });
  if (found.odd.length) sections.push({ id: "variants", title: parts.odd, blocks: [said(oddHead(found, own)), ...found.odd.length > 1 ? list(found.kinds.slice(0, KINDS).map((kind, at) => kindSaid(kind, shares.odd[at], own))) : [],
    ...table(["Case", "What is new about it", "Last step"], found.odd, ({ id, oddities, last }) => [nameOf(id), start(oddities.slice(0, 3).map(oddityWords).join("; ")), last])] });
  const shared = slowShared(all);
  if (slow?.cases.length) sections.push({ id: "durations", title: "Cases that take far longer", blocks: [said(slowHead(slow, own, words)), ...list(slowReasons(all)), ...shared.length ? [said(shared)] : [],
    ...table(["Case", "Duration", "What made it slow", "Last step"], slow.cases, (one) => [nameOf(one.id), `${words(one.seconds)}${one.open ? " so far" : ""}`, start(slowCaseWords(one, slow, words)), one.last])] });
  if (times.longer.length || times.there.length) sections.push({ id: "waits", title: parts.times, blocks: [...list(times.longer.map((one) => longerSaid(one, own, words))), ...times.there.length ? [said(thereSaid(times, own))] : [], ...shares.there[0] ? [said(sharedSaid(shares.there[0], own))] : [],
    ...table(["Case", "Last step", "There for", "95% went on within"], times.there, ({ id, step, seconds, usual }) => [nameOf(id), step, words(seconds), words(usual)])] });
  return sections;
}
/** The page as a document; `written`: the line under the title. */
export function newerReport(all: NewerAll, written: string, nameOf: (id: string) => string = String): Report {
  const { file, own, found } = all, sections = newerSections(all, nameOf);
  return { title: `What is unusual in ${file}`, about: [[bold(file), ` · ${number(found.cases)} cases · ${number(found.events)} events${written && ` · ${written}`}`], [`Held against what the cases of ${own} did.`]], notes: "", sections };
}
