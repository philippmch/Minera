// Round LM-C112: how much of the work systems do, and how much is left to people. "How many invoices go through without
// anyone touching them", "which step keeps the others from it", "did the new bot change anything" are what a process is
// automated by, and the log holds the answer: who did each step. Which of them are systems is told by their names
// ("WF-BATCH", "RPA_Bot1", "svc_etl"); what a name does not say ("User_1") is marked by hand, once for a log.
//
// A case still running may yet need someone, so only finished ones are counted; a step that names nobody is neither a
// system's nor a person's until it is marked, and a case with one and no person's step is not told of.
//
// Round LM-C113: what a customer, an applicant or a supplier does is no work of the house. A return the customer announces
// and a robot refunds needed nobody, and counted as a person's all the same. Their names ("Kunde", "Customer portal") or a
// mark tell them, people are "staff" beside them, and how long cases wait for each is told.

import { useSyncExternalStore } from "react";
import { compareMedians, type SpanMeasure } from "./attribute-breakdown";
import { HANDS, type CaseGroup, type Grouping } from "./case-groups";
import { errorsAmong } from "./chance";
import type { ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { changePoint } from "./group-overview";
import type { LogClock } from "./log-clock";
import { casePeriodSlices, FEWEST, sinceWords, UNFINISHED } from "./log-parts";
import type { LogCases } from "./over-time";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { readStored, writeStored } from "./storage";
import { middleOf } from "./timing-overview";

/** A part of a name that only a system's has, in lower case and without accents. */
const SYSTEM_WORDS = new Set(["system", "sys", "automatic", "automated", "automation", "autopilot", "automatik", "automatisch", "automatique", "automatico", "automatisk", "batch", "bot", "bots", "chatbot", "robot", "robots", "rpa", "ocr", "ddic", "sapsys", "wfbatch", "scheduler", "cron", "daemon", "workflow", "wfrt", "job", "svc", "api", "webhook", "engine", "interface", "schnittstelle", "edi", "etl", "unattended", "noreply", "uipath", "blueprism", "systeem", "sistema", "systeme", "stapelverarbeitung", "dunkelverarbeitung"]);
/** And those of people and teams named for a system ("System Administrator", "Service Desk", "Workflow team"). */
const PEOPLE_WORDS = new Set(["admin", "admins", "administrator", "administration", "analyst", "engineer", "engineering", "manager", "management", "desk", "team", "teams", "group", "gruppe", "department", "dept", "abteilung", "agent", "agents", "support", "customer", "center", "centre", "owner", "operator", "lead", "staff", "clerk", "advisor", "technician", "specialist"]);

/** Whether a name is a system's: one of its words is ("SAP_WF-BATCH", "InvoiceBot2", "batch_01") and none is a person's or a team's. */
export function systemNamed(name: string): boolean {
  const words = name.replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2").replace(/([\p{Lu}]+)(\p{Lu}\p{Ll})/gu, "$1 $2").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  // "Auto-approval" and "AUTO", but not an insurer's "Auto Claims".
  return (words.some((word) => SYSTEM_WORDS.has(word)) || /no-?reply|roboter|automat(?:ik|ion)|^auto(?:$|[-_])|^service[-_ ](?:account|user)/i.test(name.trim())) && !words.some((word) => PEOPLE_WORDS.has(word));
}

/** Round LM-C113: words for those a process is done for or with, and what their names say beside ("Customer portal", "Online-Kunde", "Applicant 1042"). */
const OUTSIDE_WORDS = new Set(["customer", "customers", "client", "clients", "consumer", "applicant", "applicants", "claimant", "policyholder", "borrower", "patient", "citizen", "tenant", "shopper", "guest", "candidate", "supplier", "suppliers", "vendor", "vendors", "subscriber", "kunde", "kunden", "kundin", "kundinnen", "endkunde", "antragsteller", "antragstellerin", "bewerber", "bewerberin", "lieferant", "lieferanten", "mieter", "mieterin", "burger", "versicherter", "versicherungsnehmer", "klant", "klanten", "aanvrager", "leverancier", "huurder", "cliente", "clientes", "proveedor", "solicitante", "fournisseur", "demandeur", "locataire", "fornitore", "richiedente", "fornecedor", "requerente", "klient", "klientka", "wnioskodawca", "dostawca", "kund", "kunder", "leverantor", "leverandor", "asiakas", "zakaznik", "ugyfel", "musteri"]);
const BESIDE_OUTSIDE = new Set(["portal", "web", "website", "online", "app", "mobile", "email", "mail", "phone", "external", "extern", "externe", "externer", "user", "self", "the", "end", "new", "der", "die", "le", "la", "el", "via", "by", "in", "and", "und"]);

/** Whether a name stands for a customer, an applicant, a supplier: nothing else is in it ("Customer Service" and "Client Manager" are staff). */
export function outsideNamed(name: string): boolean {
  const words = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  const outside = (word: string) => OUTSIDE_WORDS.has(word.replace(/(?<=.)portal$/, ""));
  return words.some(outside) && words.every((word) => outside(word) || BESIDE_OUTSIDE.has(word));
}

/** What a resource is: a system, someone the process is done for or with, or a person of the house. */
export const OUTSIDE = "outside";
export type Doer = "system" | "person" | typeof OUTSIDE;
const doerNamed = (name: string): Doer => systemNamed(name) ? "system" : outsideNamed(name) ? OUTSIDE : "person";

/** What was marked by hand: a name as `FlatCases.people` writes it (small letters) and whether it is a system (true), a person of the house (false) or someone outside; "" stands for steps that name nobody. */
export type SystemMarks = Readonly<Record<string, boolean | typeof OUTSIDE>>;
export const plainName = (name: string): string => name.trim().toLowerCase();

const KEY = "minera.systemMarks", OTHER_LOGS = 20, NONE: SystemMarks = {};
interface Stored { log: string; marks: SystemMarks; }
let current: readonly Stored[] | undefined;
const listeners = new Set<() => void>();

/** Stored marks, without what cannot be read. */
export const readSystemMarks = (value: unknown): SystemMarks => typeof value !== "object" || value === null || Array.isArray(value) ? NONE : Object.fromEntries(Object.entries(value).filter(([, mark]) => typeof mark === "boolean" || mark === OUTSIDE)) as SystemMarks;

function snapshot(): readonly Stored[] {
  if (current) return current;
  try {
    const value = JSON.parse(readStored(KEY) ?? "[]") as unknown;
    current = (Array.isArray(value) ? value as Partial<Stored>[] : []).flatMap((item) => { const marks = readSystemMarks(item?.marks); return typeof item?.log === "string" && Object.keys(marks).length ? [{ log: item.log, marks }] : []; });
  } catch { current = []; }
  return current;
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function setSystemMarks(log: string, marks: SystemMarks): void {
  current = [...(Object.keys(marks).length ? [{ log, marks }] : []), ...snapshot().filter((other) => other.log !== log)].slice(0, OTHER_LOGS);
  writeStored(KEY, JSON.stringify(current));
  for (const listener of listeners) listener();
}
/** Forgets the marks read so far (tests start each case from storage). */
export function resetSystemMarks(): void { current = undefined; }
export const systemMarksOf = (log: string): SystemMarks => snapshot().find((other) => other.log === log)?.marks ?? NONE;
export function useSystemMarks(log: string): [SystemMarks, (next: SystemMarks) => void] {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot);
  return [all.find((other) => other.log === log)?.marks ?? NONE, (next) => setSystemMarks(log, next)];
}
/** The next export of a process, or a log set beside this one, has the same systems. */
export function carrySystemMarks(from: string, to: string): void { if (systemMarksOf(from) !== NONE && systemMarksOf(to) === NONE) setSystemMarks(to, systemMarksOf(from)); }

/** The marks with `name` as what it is said to be; what its name says anyway needs no mark. */
export function withMark(marks: SystemMarks, name: string, as: Doer): SystemMarks {
  const { [plainName(name)]: _, ...rest } = marks;
  return doerNamed(name) === as ? rest : { ...rest, [plainName(name)]: as === OUTSIDE ? OUTSIDE : as === "system" };
}

/** What a resource is, by mark or by name. */
export function doerOf(name: string, marks: SystemMarks): Doer {
  const mark = marks[plainName(name)];
  return mark === undefined ? doerNamed(name) : mark === OUTSIDE ? OUTSIDE : mark ? "system" : "person";
}
/** The resources that are systems. */
export const systemsAmong = (names: readonly string[], marks: SystemMarks): string[] => names.filter((name) => doerOf(name, marks) === "system");
/** Round LM-C113: and those outside. */
export const outsideAmong = (names: readonly string[], marks: SystemMarks): string[] => names.filter((name) => doerOf(name, marks) === OUTSIDE);

/** Of one step: how often a system, a person, someone outside and nobody named did it, and the finished cases in which people did no other. */
export interface StepHands { step: number; system: number; people: number; outside: number; nobody: number; only: number; }
export interface HandPeriod { name: string; cases: number; held: number; usable: boolean; }

export type Waited = "system" | "people" | "outside" | "nobody";

export interface SystemWork {
  /** Steps done by each. */
  system: number; people: number; outside: number; nobody: number;
  /** Round LM-C113: the time of the finished cases by who does the step it ends with (seconds): what they wait for. */
  waits: Readonly<Record<Waited, number>>;
  /** The steps, those people do most often first. */
  steps: readonly StepHands[];
  /** For each case the steps (by name) people did in it; -1 where it still runs or a step that names nobody leaves it open. */
  touched: Int32Array;
  /** And the only one they did, -1 where they did none or several. */
  onlyStep: Int32Array;
  /** The cases told of, those no person worked on and those in which people did one step only. */
  cases: number; without: number; one: number;
  /** The steps Compare lists, those most cases need people for alone. */
  compared: readonly number[];
  /** Left out: still running, or not known for a step that names nobody. */
  running: number; unclear: number;
  /** The typical time of the cases without a person and of the others (seconds), where notably apart. */
  times: readonly [number, number] | null;
  /** The cases without a person by when they started, and since when there are more or fewer (`at`, null: no change). */
  periods: readonly HandPeriod[] | null;
  change: { at: number; since: string; from: string; shares: readonly [number, number] } | null;
  /** The steps systems do more or less often since some period: the share they do before and from then on, the clearest first. */
  stepChanges: readonly { step: number; since: string; shares: readonly [number, number] }[];
}

/** How `systemWorkSlices` marks the resources that are no staff. */
const SYSTEM = 1, AWAY = 2;
/** Standard errors a change must have at least, and changes of steps told. */
const ERRORS = 4, TOLD = 2;
/** Steps listed to pick from on Compare. */
const LISTED = 8;
const wide = (before: number, after: number) => Math.abs(after - before) >= 0.05;

/** How much systems do of a log's work; null where none of `systems` and `outsiders` (resource names) did a step, or the log names nobody. */
export function* systemWorkSlices({ table, running }: Pick<LogCases, "table" | "running">, systems: readonly string[], nobodyIs: boolean, clock: LogClock, measure: SpanMeasure, outsiders: readonly string[] = []): Slices<SystemWork | null> {
  const { people, offsets, steps, ids, names } = table;
  if (!people) return null;
  const known = new Set(systems.map(plainName)), beyond = new Set(outsiders.map(plainName)), mask = Uint8Array.from(people.names, (name) => known.has(name) ? SYSTEM : beyond.has(name) ? AWAY : 0);
  const size = ids.length, own = names.map((_, step): StepHands => ({ step, system: 0, people: 0, outside: 0, nobody: 0, only: 0 }));
  const touched = new Int32Array(size), onlyStep = new Int32Array(size).fill(-1), seen = new Int32Array(names.length).fill(-1), blank = new Uint8Array(size);
  let system = 0, person = 0, outside = 0, nobody = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let last = -1;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const who = people.of[at], step = steps[at];
      if (who < 0 ? nobodyIs : mask[who] === SYSTEM) { system++; own[step].system++; continue; }
      if (who >= 0 && mask[who]) { outside++; own[step].outside++; continue; }
      if (who < 0) { nobody++; own[step].nobody++; blank[index] = 1; continue; }
      person++; own[step].people++;
      if (seen[step] !== index) { seen[step] = index; touched[index]++; last = step; }
    }
    if (touched[index] === 1) onlyStep[index] = last;
  } });
  if (!system && !outside) return null;
  let cases = 0, without = 0, one = 0, open = 0, unclear = 0;
  for (let index = 0; index < size; index++) {
    // A case with a person's step had one, whatever else it lacks; how many is not known beside a step that names nobody.
    if (running[index]) { open++; touched[index] = -1; onlyStep[index] = -1; continue; }
    if (blank[index] && !touched[index]) { unclear++; touched[index] = -1; continue; }
    if (blank[index]) onlyStep[index] = -1;
    cases++;
    if (!touched[index]) without++;
    if (onlyStep[index] >= 0) { one++; own[onlyStep[index]].only++; }
  }
  yield;
  const when = yield* casePeriodSlices(table, clock, measure);
  const work: SystemWork = { system, people: person, outside, nobody, waits: yield* waitedFor(table, running, (who) => who < 0 ? nobodyIs ? "system" : "nobody" : mask[who] === SYSTEM ? "system" : mask[who] ? "outside" : "people", measure), touched, onlyStep, cases, without, one, running: open, unclear, times: yield* timesApart(table, touched, measure), periods: null, change: null, stepChanges: [],
    compared: own.filter(({ only }) => only > 0).sort((a, b) => b.only - a.only).slice(0, LISTED).map(({ step }) => step),
    steps: own.filter((item) => item.system + item.people + item.outside + item.nobody > 0).sort((a, b) => b.people - a.people || b.system - a.system || b.outside - a.outside || a.step - b.step) };
  if (!when) return work;
  const { periods, of } = when, count = periods.length;
  const all = new Float64Array(count), told = new Float64Array(count), held = new Float64Array(count), still = new Float64Array(count), done = new Float64Array(count * names.length), bySystem = new Float64Array(count * names.length);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    const at = of[index];
    if (at < 0) continue;
    all[at]++;
    if (running[index]) still[at]++; else if (touched[index] >= 0) { told[at]++; if (!touched[index]) held[at]++; }
    for (let event = offsets[index]; event < offsets[index + 1]; event++) {
      const who = people.of[event], place = steps[event] * count + at;
      if (who < 0 && !nobodyIs) continue;
      done[place]++;
      if (who < 0 || mask[who] === SYSTEM) bySystem[place]++;
    }
  } });
  // The finished cases of a period most of which still run are its quick ones, which need nobody more often.
  const usable = periods.map((_, at) => at).filter((at) => told[at] > 0 && still[at] < UNFINISHED * all[at]);
  const sinceOf = (at: number) => ({ since: sinceWords(periods[usable[at]].name), from: periods[usable[at]].from ?? "" });
  const pick = (values: Float64Array, step = 0) => usable.map((at) => values[step * count + at]);
  const found = usable.length < 4 ? null : changePoint(pick(told), pick(held), pick(held), ERRORS, wide);
  const errors = Math.max(ERRORS, errorsAmong(3 * work.steps.length));
  const stepChanges = usable.length < 4 ? [] : work.steps.flatMap(({ step }) => {
    const change = changePoint(pick(done, step), pick(bySystem, step), pick(bySystem, step), errors, wide);
    return change && Math.min(...change.cases) >= FEWEST ? [{ step, since: sinceOf(change.at).since, shares: change.mean, weight: Math.abs(change.mean[1] - change.mean[0]) * Math.sqrt(change.cases[0] + change.cases[1]) }] : [];
  }).sort((a, b) => b.weight - a.weight).slice(0, TOLD).map(({ step, since, shares }) => ({ step, since, shares }));
  return { ...work, stepChanges,
    periods: periods.map((period, at) => ({ name: period.name.short, cases: told[at], held: held[at], usable: usable.includes(at) })),
    change: found && Math.min(...found.cases) >= FEWEST ? { at: usable[found.at], ...sinceOf(found.at), shares: found.mean } : null };
}

/** The finished cases' time by who does the step each part of it ends with. */
function* waitedFor({ people, offsets, ends, starts, ids }: FlatCases, running: Uint8Array, by: (who: number) => Waited, measure: SpanMeasure): Slices<SystemWork["waits"]> {
  const waits = { system: 0, people: 0, outside: 0, nobody: 0 };
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index]) continue;
    let until = NaN;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const end = ends[at];
      if (Number.isNaN(end)) continue;
      if (Number.isNaN(until)) until = starts && starts[at] < end ? starts[at] : end;
      if (end > until) { waits[by(people!.of[at])] += measure(until, end); until = end; }
    }
  } });
  return waits;
}

function* timesApart({ offsets, ends, starts, ids }: FlatCases, touched: Int32Array, measure: SpanMeasure): Slices<SystemWork["times"]> {
  const without: number[] = [], others: number[] = [];
  yield* inChunks(ids.length, (from, to) => { for (let index = from; index < to; index++) {
    if (touched[index] < 0) continue;
    let low = Infinity, high = -Infinity;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) {
      const end = ends[at];
      if (Number.isNaN(end)) continue;
      low = Math.min(low, starts && starts[at] <= end ? starts[at] : end); high = Math.max(high, end);
    }
    if (low <= high) (touched[index] ? others : without).push(measure(low, high));
  } });
  yield;
  const own = Float64Array.from(without).sort(), rest = Float64Array.from(others).sort();
  if (!own.length || !rest.length) return null;
  return compareMedians(Float64Array.from([...own, ...rest]).sort(), own) ? [middleOf(own), middleOf(rest)] : null;
}

const count = (value: number) => value.toLocaleString("en-US");
const list = (names: readonly string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
const shareWords = (share: number) => share <= 0 ? "none" : shareText(share, 1);
/** Systems named in a sentence at most. */
const NAMED = 3;

/** Round LM-C113: people are "staff" beside a customer's own steps. */
export const handWords = ({ outside }: Pick<SystemWork, "outside">) => outside ? { people: "staff", without: "without staff", with: "with staff", none: "cases no staff worked on", some: "cases staff worked on", only: (step: string) => `cases staff did only “${step}” of` }
  : { people: "people", without: "without a person", with: "with a person", none: "cases no person worked on", some: "cases a person worked on", only: (step: string) => `cases people did only “${step}” of` };

/** Those outside as a column or a sentence names them: by their name where there is one. */
export const outsideWords = (outsiders: readonly string[]): string => outsiders.length === 1 ? `“${outsiders[0]}”` : "people outside";

/** How many cases go through without a person, in a sentence. */
export function withoutPersonSentence(work: SystemWork, duration: (seconds: number) => string): ComparisonText[] | null {
  const { cases, without, times } = work, said = handWords(work);
  if (!cases) return null;
  if (!without) return ["No case goes through ", { b: said.without }, "."];
  return [{ b: `${shareText(without, cases)} of the cases` }, ` (${count(without)} of ${count(cases)}) go through ${said.without}${times ? `, typically in ${duration(times[0])}; the others take ${duration(times[1])}` : ""}.`];
}

/** Below this share of the cases' time a wait goes unnamed, unless it is all there is to say. */
const LEAST_WAIT = 0.01;
/** Round LM-C113: what the cases wait for, where a system or someone outside is part of it: "Of the time cases take, 52% goes by waiting for “Kunde”, 40% for staff and 8% for systems." */
export function waitSentence(work: SystemWork, outsiders: readonly string[]): ComparisonText[] | null {
  const all = work.waits.system + work.waits.people + work.waits.outside + work.waits.nobody;
  const label: Record<Waited, string> = { system: "systems", people: handWords(work).people, outside: outsideWords(outsiders), nobody: "steps that name nobody" };
  const parts = (Object.keys(label) as Waited[]).map((who) => ({ who, share: work.waits[who] / all })).filter(({ share }) => share >= LEAST_WAIT).sort((a, b) => b.share - a.share);
  if (!(all > 0) || parts.length < 2) return null;
  const [first, ...rest] = parts.map(({ who, share }) => ({ share: shareText(share, 1), who: label[who] }));
  return ["Of the time cases take, ", { b: `${first.share} goes by waiting for ${first.who}` }, `, ${list(rest.map(({ share, who }) => `${share} for ${who}`))}.`];
}

/** What there is to say of the systems' share of the work, a sentence each. */
export function systemSentences(work: SystemWork, systems: readonly string[], names: readonly string[], duration: (seconds: number) => string, outsiders: readonly string[] = []): ComparisonText[][] {
  const done = work.system + work.people + work.outside + work.nobody, out: ComparisonText[][] = [], short = (all: readonly string[]) => list(all.length > NAMED ? [...all.slice(0, NAMED - 1), `${all.length - NAMED + 1} more`] : all), said = handWords(work);
  if (work.system) out.push([{ b: `${shareText(work.system, done)} of the steps` }, ` are done by ${systems.length ? `${systems.length === 1 ? "a system" : "systems"}: ${short(systems)}` : "systems, all of them steps that name nobody"}.`]);
  if (work.outside) out.push([{ b: `${shareText(work.outside, done)} of the steps` }, ` are done by people outside: ${short(outsiders)}.`]);
  const line = withoutPersonSentence(work, duration);
  if (line) out.push(line);
  if (work.change) out.push([`${work.change.since} `, { b: shareWords(work.change.shares[1]) }, ` of the cases do, ${shareWords(work.change.shares[0])} before.`]);
  const [first] = [...work.steps].sort((a, b) => b.only - a.only);
  if (work.one && first?.only) out.push([work.without ? "In another " : "In ", { b: `${count(work.one)} cases` }, ` ${said.people} do only one step, `, ...(first.only === work.one ? [] : ["most often "]), { b: `“${names[first.step]}”` }, first.only === work.one ? "." : ` (${count(first.only)}).`]);
  const waits = waitSentence(work, outsiders);
  if (waits) out.push(waits);
  for (const { step, since, shares } of work.stepChanges) out.push([`${since} systems do `, { b: shareWords(shares[1]) }, ` of “${names[step]}”, ${shareWords(shares[0])} before.`]);
  return out;
}

/** The steps by who does them, as a sheet. */
export function systemWorkTable(work: SystemWork, names: readonly string[]): SheetTable {
  const said = handWords(work);
  return { name: "People and systems", columns: [{ header: "Step" }, { header: `Done by ${said.people}`, kind: "count" }, { header: "Done by systems", kind: "count" }, ...(work.outside ? [{ header: "Done by people outside", kind: "count" as const }] : []), { header: "Names nobody", kind: "count" }, { header: "Share done by systems (%)", kind: "number" }, { header: `Cases where ${said.people} do only this step`, kind: "count" }],
    rows: work.steps.map(({ step, people, system, outside, nobody, only }) => [names[step], people, system, ...(work.outside ? [outside] : []), nobody, Math.round(1000 * system / (people + system + outside + nobody)) / 10, only]) };
}

/** On Compare: the cases no person worked on, those that needed one for a single step, and the others. */
export const NO_PERSON = "none";
export const onlyGroup = (step: string): string => `only:${step}`;
export function handsGrouping(work: SystemWork, names: readonly string[]): Grouping | null {
  const { touched, onlyStep, steps, compared, cases, without } = work, said = handWords(work), upper = (text: string) => text[0].toUpperCase() + text.slice(1);
  if (!without || without === cases) return null;
  const groups: CaseGroup[] = [
    { id: NO_PERSON, cases: without, holds: (index) => touched[index] === 0, name: { short: upper(said.without), words: said.none } },
    { id: "people", cases: cases - without, holds: (index) => touched[index] > 0, name: { short: upper(said.with), words: said.some } },
    ...compared.map((step) => steps.find((item) => item.step === step)!).map(({ step, only }): CaseGroup => ({ id: onlyGroup(names[step]), cases: only, given: step, holds: (index) => onlyStep[index] === step,
      name: { short: `${upper(said.people)} only for “${names[step]}”`, words: said.only(names[step]) } })),
  ];
  return { id: HANDS, label: `Whether ${said.people} worked on them`, column: false, groups };
}
