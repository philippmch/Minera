// Round LM-C62: a start and an end column read as one step.
//
// Many tables of one row per case keep two dates for each step: "Picking
// Start, Picking End, Packing Start, Packing End" of a warehouse sheet,
// "Beginn Drehen, Ende Drehen" of a workshop, HubSpot's 'Date entered
// "Contract Sent"' and 'Date exited "Contract Sent"'. Read a column at a
// time they were two steps each, so the map had twice the steps and the
// time spent picking read as a wait between "Picking Start" and "Picking
// End". The two are now one step, "Picking", at its end, with its start
// beside it as an event log with start and end times has them, so Timing
// tells how long each step took from the waits between the steps.

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Round LM-C133: "Start Date & Time" (Calendly) is one word for when, not a step called "&". */
export const oneDateWord = (name: string) => name.replace(/\b(date|datum|fecha|data)\s*(?:&|\+|\/|and|und|y|e)\s*(?:time|uhrzeit|zeit|hora|ora)\b/i, "$1");
const camelApart = (name: string) => oneDateWord(name).replace(/([a-z\u00e0-\u00ff])([A-Z])/g, "$1 $2");

/** The words of a column's name: "sys_created_on" -> sys, created, on; "CreatedDate" -> created, date; "Ship Date" -> ship, date. */
export const nameWords = (name: string): string[] => camelApart(name).split(/[\s_\-.]+/).map(plain).filter(Boolean);
/** The words that only say the column holds a date or a time ("_at", "Date", "am", "Datum"), and system prefixes. Round OU: and New York's cabs' ("tpep_pickup_datetime"). */
export const DATE_WORD = /^(at|on|date|dt|tm|dttm|time|ts|timestamp|datetime|datum|am|um|zeit|zeitpunkt|le|fecha|data)$/;
export const PREFIX_WORD = /^(sys|u|x|[tl]pep)$/;

/** The words that name a step's start, and those that name its end, in matching kinds ("Station 1 In" goes with "Station 1 Out"). */
const EDGES: ReadonlyArray<{ start: RegExp; end: RegExp }> = [
  { start: /^(start|started|begin|began|begun|beginn|beginning|begonnen|anfang|gestartet|gestart|startad|startet|inicio|iniciado|comeco|debut|inizio|iniziato|comienzo)$/,
    end: /^(end|ended|finish|finished|complete|completed|completion|stop|stopped|ende|beendet|fertig|abgeschlossen|afgerond|voltooid|beeindigd|avslutad|avsluttet|afsluttet|fin|fim|termino|terminado|finalizado|conclusao|fine|finito)$/ },
  { start: /^(von|from)$/, end: /^(bis|to|until|till)$/ },
  { start: /^(entered|entry|enter)$/, end: /^(exited|exit|left)$/ },
  { start: /^in$/, end: /^out$/ },
  { start: /^(arrival|arrived)$/, end: /^(departure|departed)$/ },
  { start: /^(assigned|invited|requested|sent|asked)$/, end: /^(returned|received|submitted)$/ },
];
/** Round LM-C325: only somebody asked for an answer has the last of them: "Reviewer 1 Assigned" and "Reviewer 1 Returned" are one review; "Invoice sent" and "Invoice received" are two steps. */
const ASKED = EDGES.length - 1, ANSWERS = /^(reviewer|referee|assessor|evaluator|examiner|approver|juror|panelist|expert|gutachter|gutachten|prufer)\s*\d+$/;
/** Words that join a start or end to its step ("Start of surgery"). */
const FILLER_WORD = /^(of|der|des|die|das|the)$/;
/** A name that says the whole case ("Order start"), or nothing but that it happened ("Actual start"): no step of its own. */
const NO_STEP = /^(case|order|ticket|issue|incident|request|project|process|job|vorgang|fall|auftrag|projekt|prozess|actual|real|ist|tatsachlich)$/;

/** "Check-in" and "Check-out", "Clock in" and "Clock out": two steps with a stay between them, not one step's start and end. Round LM-C290: and "Checked in" and "Checked out", which were one step "Checked" after the break in the middle of it. */
const IN_OUT_VERB = /^(?:check|clock|log(?:g(?=ed))?|sign|punch|mov|badg)(?:e|ed)?$/;

/** HubSpot's stage dates: 'Date entered "Contract Sent (Sales Pipeline)"'. Round LM-C100: and Pipefy's: "First time enter phase Review". */
const STAGE_DATES = [/^(?:(?:date|time)\s+)?(entered|exited)\s+["\u201c'](.+)["\u201d']$/i, /^(?:first|last)\s+time\s+(enter|left)(?:ed)?\s+phase\s+(.+)$/i];
/** Round LM-C133: when a run came to each status, as a service's answer lists them ("status-timestamps.planned-at"): "Planned" is no plan there. */
const STATUS_DATE = /^(?:\S+\.)?(?:status|state|stage)[-_]?(?:timestamps?|times|dates)\.([a-z][a-z_-]*?)(?:[-_]?at)?$/i;
/** The stage a column's name dates, and whether it was left then; null for another column. */
function stageOf(name: string): { label: string; end: boolean } | null {
  const status = STATUS_DATE.exec(name.trim());
  if (status) return { label: status[1].replace(/[-_]+/g, " ").replace(/^./, (first) => first.toUpperCase()), end: false };
  for (const form of STAGE_DATES) { const found = form.exec(name.trim()); if (found) return { label: found[2].trim(), end: /^(exited|left)$/i.test(found[1]) }; }
  return null;
}
const SHARED_SUFFIX = /\s*(\([^()]*\))$/;

/** Whether the column is a stage's date by its form, so words inside the stage's own name ("Appointment Scheduled") say nothing of the date. */
export const isStageDate = (name: string): boolean => stageOf(name) !== null;

interface Edge { kind: number; end: boolean; stem: string; label: string }

const DONE_TO_DATA = /^(?:entry|collection|cleaning|cleansing|validation|analysis|review|load|loading|extraction|import|export|transfer|migration|processing|lock|capture|archiving|preparation|gathering|retrieval|subject|quality|centre|center|room)$/;
/** The step a column's name gives a start or an end of, or null. */
function edgeOf(name: string): Edge | null {
  const stage = stageOf(name);
  if (stage) return { kind: 2, end: stage.end, stem: plain(stage.label), label: stage.label };
  const parts = camelApart(name.trim()).split(/([\s_\-.]+)/);
  const words = parts.filter((_, index) => index % 2 === 0);
  // Round LM-C334: "Data Collection Started" is no Italian date: what is done to data stays in the step's name.
  const ofData = words.length > 2 && plain(words[0]) === "data" && DONE_TO_DATA.test(plain(words[1]));
  const keep = words.map((word, index) => { const text = plain(word); return text !== "" && (!DATE_WORD.test(text) || ofData && index === 0) && !(index === 0 && words.length > 1 && /^(sys|u)$/.test(text)); });
  const left = words.flatMap((_, index) => keep[index] ? [index] : []);
  // The word is the first or the last of the name: "Picking Start", "Start Date Picking", "Beginn Drehen".
  for (const at of [left[left.length - 1], left[0]]) {
    if (at === undefined) return null;
    const word = plain(words[at]);
    const kind = EDGES.findIndex((edge) => edge.start.test(word) || edge.end.test(word));
    if (kind < 0) continue;
    keep[at] = false;
    let rest = words.flatMap((_, index) => keep[index] ? [index] : []);
    while (rest.length && FILLER_WORD.test(plain(words[rest[0]]))) rest = rest.slice(1);
    while (rest.length && NO_STEP.test(plain(words[rest[rest.length - 1]])) && rest.length > 1) rest = rest.slice(0, -1);
    if (!rest.length || rest.length === 1 && NO_STEP.test(plain(words[rest[0]]))) return null;
    if (EDGES[kind].start.test("in") && IN_OUT_VERB.test(plain(words[rest[rest.length - 1]]))) return null;
    if (kind === ASKED && !ANSWERS.test(rest.map((index) => plain(words[index])).join(" "))) return null;
    // Words next to each other keep what was written between them ("X-Ray"), an underscore read as a space.
    const written = rest.map((index, order) => order === 0 ? words[index] : `${rest[order - 1] === index - 1 ? parts[index * 2 - 1].replace(/_+/g, " ") : " "}${words[index]}`).join("");
    const program = !/\s/.test(name.trim()) && (name.includes("_") || /[a-z][A-Z]/.test(name) || name === name.toLowerCase());
    const label = program ? written.toLowerCase().replace(/^./, (first) => first.toUpperCase()) : written;
    return { kind, end: EDGES[kind].end.test(word), stem: rest.map((index) => plain(words[index])).join(" "), label };
  }
  return null;
}

/** Two of the step columns read as one step: its name, and the columns of its start and its end. */
export interface StepPair { name: string; start: string; end: string }

/** The labels of HubSpot's stages without the pipeline they all name: "Contract Sent" of "Contract Sent (Sales Pipeline)". */
function stageSuffix(steps: readonly string[]): string | null {
  const labels = steps.flatMap((step) => { const stage = stageOf(step); return stage ? [stage.label] : []; });
  const suffix = labels.length > 1 ? SHARED_SUFFIX.exec(labels[0])?.[1] : undefined;
  return suffix && labels.every((label) => label.endsWith(suffix) && label.length > suffix.length) ? suffix : null;
}
const without = (label: string, suffix: string | null) => suffix && label.endsWith(suffix) ? label.slice(0, -suffix.length).trim() : label;

/** A stage's name for a stage date read alone ("Closed Won" of 'Date entered "Closed Won (Sales Pipeline)"'); null for another column. */
export function stageStepName(name: string, steps: readonly string[]): string | null {
  const stage = stageOf(name);
  if (!stage) return null;
  const label = without(stage.label, stageSuffix(steps));
  return stage.end ? `${label} exited` : label;
}

/** Steps between a start and an end from which on the two are steps of their own. */
const HELD = 2;

/**
 * The step columns that are the start and the end of one step, by their names: each start with the one end of the
 * same step. None where the two would leave a single step (a table of one start and one end is a process of two).
 */
export function stepPairs(steps: readonly string[]): StepPair[] {
  const edges = steps.map(edgeOf), suffix = stageSuffix(steps);
  const pairs: StepPair[] = [];
  edges.forEach((edge, index) => {
    if (!edge || edge.end) return;
    const same = (end: boolean) => edges.flatMap((other, at) => other && other.end === end && other.kind === edge.kind && other.stem === edge.stem ? [at] : []);
    const ends = same(true);
    // Round LM-C98: a time clock's "In 1" and "Out 1" say no more than which of the day's shifts it is.
    const label = /^\d+$/.test(edge.label) && ends.length === 1 ? `${steps[index].trim()} to ${steps[ends[0]].trim()}` : without(edge.label, suffix);
    if (ends.length === 1 && same(false).length === 1) pairs.push({ name: label, start: steps[index], end: steps[ends[0]] });
  });
  // Round LM-C71: a start and an end with other steps between them ("Patient in", "Anaesthesia start", "Knife to skin",
  // "Patient out") hold a stay, not a step: read as one, the map began with the anaesthesia and "Patient" came last.
  const within = (pair: StepPair) => {
    const from = steps.indexOf(pair.start), to = steps.indexOf(pair.end), inside = (step: string) => { const at = steps.indexOf(step); return at > from && at < to; };
    return steps.filter((step) => inside(step) && !pairs.some((other) => other.start === step || other.end === step && !inside(other.start))).length;
  };
  for (const pair of pairs.filter((item) => !isStageDate(item.start) && within(item) >= HELD)) pairs.splice(pairs.indexOf(pair), 1);
  const taken = new Set(pairs.flatMap((pair) => [pair.start, pair.end]));
  const others = new Set(steps.filter((step) => !taken.has(step)).map((step) => plain(step.trim())));
  const kept = pairs.filter((pair, index) => !others.has(plain(pair.name)) && !pairs.some((other, at) => at !== index && plain(other.name) === plain(pair.name)));
  return steps.length - kept.length < 2 ? [] : kept;
}
