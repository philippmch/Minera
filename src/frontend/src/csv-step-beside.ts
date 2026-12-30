// Round LM-C98: the step beside a column that is named for one and says something else.
//
// Recruiting, approval and workflow tools write what was decided ("Action": "Move Forward", "Decline") beside the step
// it was decided at ("Recruiting Step": "Phone Screen"), and time trackers leave "Task" empty on every row and tell the
// work in "Description". The column with the usual name was taken for the step all the same: a process of two steps,
// or of none.

import { looksLikeDate, personNamed, tellsResults } from "./csv-column-guess";

const folded = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** What was done or decided at a step, where another column says which step it was. */
const DECIDED = /^(?:\W|user|workflow|approval)*(?:actions?|outcome|decision|result|response|disposition|aktion|entscheidung|ergebnis|decision|resultat|accion|resultado)(?:\W|taken|type|code)*$/;
const STEP = /(^|[^a-z])(step|stage|phase|activity|task|milestone|schritt|prozessschritt|phase|stufe|etape|paso|etapa|fase|stap)([^a-z]|$)/;
/** How a step went, when or in which order it came, or a number of it: beside a step, not the step. */
const OF_THE_STEP = /(^|[^a-z])(id|no|nr|num|number|nummer|seq|sequence|order|index|count|status|state|type|owner|by|user|assignee|date|time|duration|due|start|end|started|completed|result|outcome|previous|prior|from|old|next)([^a-z]|$)/;

/** How often a column's value changes from one row of a case to its next. */
function changes(rows: readonly string[][], index: number, caseIndex: number): number {
  const held = new Map<string, string>();
  let changed = 0;
  for (const row of rows) {
    const id = row[caseIndex] ?? "", value = (row[index] ?? "").trim(), before = held.get(id);
    if (before !== undefined && before !== value) changed++;
    held.set(id, value);
  }
  return changed;
}

/** Round LM-C99: what an approver made of it. A log of a document's states has others beside these ("Submitted", "Paid"). */
const VERDICT = /^(?:(?:pre-?|auto-?|not )?(?:approved?|accepted|confirmed|denied|rejected|declined|refused|returned|sent back|escalated|delegated|skipped|withdrawn|expired|pending|open)|genehmigt|freigegeben|abgelehnt|zurückgewiesen|offen|ausstehend|approuvé|refusé|aprobado|rechazado|)$/i;
/** Round LM-C291: a verdict, or that all was well. */
const WENT_SO = new RegExp(`${VERDICT.source}|^(?:ok|done|completed?|yes|no|agreed|passed|failed|not required|n/a)$`, "i");
const NO_STEP = /(^|[^a-z])(currency|country|region|site|plant|company|customer|vendor|supplier|priority|title|subject|description|comments?|remarks?|notes?|product|item|amount|cost|price|total|channel|source|system)([^a-z]|$)/;

/** The column that says which approval a verdict was given at ("Cost Center Owner", "Finance"), where each row of a case names another. */
function decidedAt(names: readonly string[], rows: readonly string[][], at: number, caseIndex: number): string | undefined {
  if (new Set(rows.map((row) => (row[at] ?? "").trim())).size < 2) return undefined;
  const own = changes(rows, at, caseIndex), found = names.map((name, index) => {
    const values = rows.map((row) => (row[index] ?? "").trim()), told = new Set(values);
    const moved = changes(rows, index, caseIndex), fits = index !== at && index !== caseIndex && !personNamed(name) && !NO_STEP.test(folded(name)) && values.every((value) => /\p{L}{2}/u.test(value) && !looksLikeDate(value) && !VERDICT.test(value)) &&
      told.size > 2 && told.size <= Math.min(40, rows.length * 0.3) && moved > own && moved >= rows.length * 0.4;
    return { name, moved: fits ? moved : 0 };
  }).sort((a, b) => b.moved - a.moved)[0];
  return found?.moved ? found.name : undefined;
}

/** Round LM-C130: what a database did to a row: an audit trigger's "I", "U" and "D". The row's own status, which it led to, is the step. */
const DONE_TO_ROW = /^(?:[IUDT]|INSERT|UPDATE|DELETE|TRUNCATE)$/i, STATE = /^(?:[\w.]*[._ ])?(?:status|state|stage|phase|zustand)$/;
/** What it was before ("Old Status", "From State"). */
const BEFORE_IT = /(^|[^a-z])(?:old|previous|prior|from|before|alt|ancien|anterior|precedente|oud)([^a-z]|$)/;
function stateOf(names: readonly string[], rows: readonly string[][], caseIndex: number): string | undefined {
  return names.find((name, index) => {
    if (index === caseIndex || !STATE.test(folded(name).trim()) || BEFORE_IT.test(folded(name))) return false;
    const states = new Set(rows.map((row) => (row[index] ?? "").trim()).filter(Boolean));
    return states.size > 2 && states.size <= Math.min(40, rows.length * 0.5) && changes(rows, index, caseIndex) > 0;
  });
}

/**
 * Round OW: a standard's codes for the message sent ("B1" a claim, "B2" its reversal, of a pharmacy's claims) beside what became of it
 * ("PAID", "REJECTED", "REVERSED"): the status says all the code does and more.
 */
function cameOf(names: readonly string[], rows: readonly string[][], at: number, caseIndex: number): string | undefined {
  const codes = new Set(rows.map((row) => (row[at] ?? "").trim()));
  if (codes.size > 4 || ![...codes].every((code) => /^[A-Z]{1,2}\d{1,3}$/.test(code))) return undefined;
  return names.find((name, index) => {
    if (index === at || index === caseIndex || !STATE.test(folded(name).trim())) return false;
    const states = new Set(rows.map((row) => (row[index] ?? "").trim()));
    return !states.has("") && states.size > codes.size && states.size <= 40 && [...states].every((state) => /^\p{L}{2}/u.test(state)) &&
      changes(rows, index, caseIndex) > changes(rows, at, caseIndex) &&
      new Set(rows.map((row) => `${(row[index] ?? "").trim()}\n${(row[at] ?? "").trim()}`)).size === states.size;
  });
}

/** Round LM-C133: "Moved to step", "Stage changed" on every row but a case's first: where to stands beside it ("Step": "1st Interview"). */
const MOVED = /^(?:(?:moved|advanced|changed|transitioned|sent|set)(?: to| into)?(?: (?:the|a|an|new|next))* (?:step|stage|status|state|phase)|(?:step|stage|status|state|phase) (?:changed|change|moved|updated|set))$/i, MADE = /^(?:\S+ )?(?:created|submitted|opened|added|received)$/i;
const WHERE_TO = /^(?:(?:new|to|current|recruiting|workflow|hiring)[ _-]?)?(?:step|stage|status|state|phase)(?:[ _-]?(?:name|to))?$/;
function movedTo(names: readonly string[], rows: readonly string[][], at: number, caseIndex: number): string | undefined {
  const values = rows.map((row) => (row[at] ?? "").trim()), moved = values.filter((value) => MOVED.test(value)).length;
  if (moved < rows.length * 0.4 || !values.every((value) => MOVED.test(value) || MADE.test(value))) return undefined;
  return names.map((name, index) => {
    const steps = new Set(rows.map((row) => (row[index] ?? "").trim())), fits = index !== at && index !== caseIndex && WHERE_TO.test(folded(name).trim()) && !steps.has("") && steps.size > 2 && steps.size <= Math.min(40, rows.length * 0.5);
    return { name, changed: fits ? changes(rows, index, caseIndex) : 0 };
  }).sort((a, b) => b.changed - a.changed).find(({ changed }) => changed > 0)?.name;
}

/**
 * Round LM-C240: a service desk's actions ("Outcome": "Private Note", "Email User", "Resolve") beside the status each left the ticket in
 * ("New Status"; HaloITSM's "Status After"), which stays "In Progress" through several of them.
 */
const LEFT_IN = /^(?:(?:new|to|resulting|current)[ _-](?:status|state)|(?:status|state)[ _-]after)$/, ACTED = /^(?:action[ _-]?)?(?:outcome|action|activity)(?:[ _-]?name)?$/;
function outcomeBeside(names: readonly string[], rows: readonly string[][], at: number, caseIndex: number): string | undefined {
  if (!LEFT_IN.test(folded(names[at]).trim())) return undefined;
  const states = new Set(rows.map((row) => row[at] ?? "")).size, own = changes(rows, at, caseIndex);
  return names.find((name, index) => {
    if (index === at || index === caseIndex || !ACTED.test(folded(name).trim())) return false;
    const acts = new Set(rows.map((row) => (row[index] ?? "").trim()));
    return !acts.has("") && acts.size > states && acts.size <= Math.min(40, rows.length * 0.3) && changes(rows, index, caseIndex) >= own;
  });
}

/**
 * Round LM-C241: where a batch is on its way through a line of work ("Module": "Scan", "Validation", "Export" of Kofax) beside a status
 * that says the same nearly always ("Ready").
 */
const STANDS = /(^|[^a-z])(?:status|state)$/, PASSED = /^(?:(?:workflow|process|current|processing)[ _-]?)?(?:module|step|stage|phase|queue|work[ _-]?station)(?:[ _-]?name)?$/;
function passedThrough(names: readonly string[], rows: readonly string[][], at: number, caseIndex: number): string | undefined {
  if (!STANDS.test(folded(names[at]).trim())) return undefined;
  const often = new Map<string, number>(), own = changes(rows, at, caseIndex);
  for (const row of rows) { const state = (row[at] ?? "").trim(); often.set(state, (often.get(state) ?? 0) + 1); }
  if (often.size > 3 || Math.max(...often.values()) < rows.length * 0.7) return undefined;
  return names.find((name, index) => {
    if (index === at || index === caseIndex || !PASSED.test(folded(name).trim())) return false;
    const places = new Set(rows.map((row) => (row[index] ?? "").trim()));
    return !places.has("") && places.size > often.size && places.size <= Math.min(40, rows.length * 0.3) && ![...places].every((place) => /^[\d.,\s-]+$/.test(place)) && changes(rows, index, caseIndex) > 2 * own;
  });
}

/** Round LM-C242: what was run on a computer (Jamf's "Policy Name") beside whether that went well ("Completed", "Failed"): each case was "Completed" five times. */
const RAN = /^(?:policy|script|playbook|runbook|patch|package|command|software|configuration|job|automation)[ _-]name$/;
const WENT = /^(?:completed?|succeeded|success(?:ful)?|done|ok|failed|failure|error|pending|running|retrying|cancell?ed|skipped)$/i;
function whatRan(names: readonly string[], rows: readonly string[][], at: number, caseIndex: number): string | undefined {
  if (!STANDS.test(folded(names[at]).trim()) || !rows.every((row) => WENT.test((row[at] ?? "").trim()))) return undefined;
  return names.find((name, index) => {
    if (index === at || index === caseIndex || !RAN.test(folded(name).trim())) return false;
    const ran = new Set(rows.map((row) => (row[index] ?? "").trim()));
    return !ran.has("") && ran.size > 1 && ran.size <= Math.max(3, rows.length * 0.3) && changes(rows, index, caseIndex) >= changes(rows, at, caseIndex);
  });
}

/**
 * Round OX: whether something was entered, changed or taken back ("New", "Change", "D/C" of a hospital's orders) beside what it was
 * ("order_type": "Medications", "Lab", "Radiology"): 26,000 stays went from "New" to "New" thirty times.
 */
const ENTERED = /^(?:new|add(?:ed)?|created?|insert(?:ed)?|changed?|modif(?:y|ied)|updated?|renew(?:ed|al)?|d\/?c|disc?ontinued?|cancel(?:l?ed)?|deleted?|void(?:ed)?|co|h|neu|geändert|storniert)$/i, KIND_OF = /^(.*[^a-z])?(?:type|category|class|kind|art|typ|kategorie)$/;
function whatWasEntered(names: readonly string[], rows: readonly string[][], at: number, caseIndex: number): string | undefined {
  const acts = rows.map((row) => (row[at] ?? "").trim()), first = acts.filter((act) => /^(?:new|add(?:ed)?|created?|insert(?:ed)?|neu)$/i.test(act)).length;
  if (!acts.every((act) => ENTERED.test(act)) || first < rows.length * 0.5) return undefined;
  const own = changes(rows, at, caseIndex);
  return names.map((name, index) => {
    const kinds = new Set(rows.map((row) => (row[index] ?? "").trim())), fits = index !== at && index !== caseIndex && KIND_OF.test(folded(name).trim()) && !kinds.has("") && kinds.size > 2 && kinds.size <= Math.min(40, rows.length * 0.3) && [...kinds].every((kind) => /\p{L}{2}/u.test(kind));
    return { name, changed: fits ? changes(rows, index, caseIndex) : 0 };
  }).sort((a, b) => b.changed - a.changed).find(({ changed }) => changed > 2 * own)?.name;
}

/**
 * Round LM-C291: what a tool did to its own record ("Event Type": "Create", "Update", "Update", "Close"; "Mise à jour") beside the status or
 * the label that says what that was about ("In progress", "Pièces reçues"): every case went from "Update" to "Update".
 */
const RECORDED = /^(?:(?:record|ticket|case|issue|item|entry)[ _-]?)?(?:creat(?:e|ed|ion)|insert(?:ed)?|add(?:ed)?|new|open(?:ed)?|re-?open(?:ed)?|clos(?:e|ed|ure)|delet(?:e|ed|ion)|remov(?:e|ed)|sav(?:e|ed)|restor(?:e|ed))$|^(?:creation|ouverture|cloture|suppression|anlage|angelegt|neuanlage|loschung|geloscht|geschlossen|alta|baja|creacion|cierre|apertura|criacao|abertura|encerramento|creazione|chiusura|aangemaakt|gesloten)$/;
const UPDATED = /^(?:(?:record|ticket|case|issue|item|entry)[ _-]?)?(?:updat(?:e|ed)|modif(?:y|ied|ication)|chang(?:e|ed)|edit(?:ed)?)$|^(?:mise a jour|modification|anderung|geandert|aktualisiert|aktualisierung|actualizacion|modificacion|atualizacao|alteracao|aggiornamento|modifica|gewijzigd|wijziging)$/;
const SAYS_MORE = /(^|[^a-z])(?:status|state|stage|phase|step|activity|action|label|libelle|description|bezeichnung|zustand|statut|estado|etat|etape|etapa|fase|stato|situacao|descripcion|descricao|descrizione|omschrijving)$/;
function recordedOf(names: readonly string[], rows: readonly string[][], at: number, caseIndex: number): string | undefined {
  const acts = rows.map((row) => folded((row[at] ?? "").trim())), updates = acts.filter((act) => UPDATED.test(act)).length;
  if (updates < rows.length * 0.25 || !acts.every((act) => UPDATED.test(act) || RECORDED.test(act))) return undefined;
  const own = new Set(acts).size;
  return names.map((name, index) => {
    const said = new Set(rows.map((row) => (row[index] ?? "").trim()));
    const fits = index !== at && index !== caseIndex && !BEFORE_IT.test(folded(name)) && SAYS_MORE.test(folded(name).trim()) && !said.has("") && said.size > own && said.size <= Math.min(40, rows.length * 0.3) && [...said].every((value) => /\p{L}{2}/u.test(value));
    return { name, changed: fits ? changes(rows, index, caseIndex) : 0 };
  }).sort((a, b) => b.changed - a.changed).find(({ changed }) => changed > 0)?.name;
}

/** Round LM-C247: what kind of task each was ("TASK_TYPE_NAME": "Session", "Command" of Informatica's runs) beside its name ("INSTANCE_NAME": "s_m_load_orders"). */
const KIND_OF_TASK = /^(?:(?:task|step|activity|component|node|element|instance|operator|job)[ _-]?(?:type|kind)|(?:type|kind)[ _-]of[ _-](?:task|step|activity))(?:[ _-]?name)?$/, TASK_CALLED = /^(?:(?:task|step|activity|component|node|element|operator|job)(?:[ _-]?instance)?|instance)[ _-]?(?:name|label)$/;
function calledBeside(names: readonly string[], rows: readonly string[][], at: number, caseIndex: number): string | undefined {
  if (!KIND_OF_TASK.test(folded(names[at]).trim())) return undefined;
  const kinds = new Set(rows.map((row) => (row[at] ?? "").trim())).size;
  return names.find((name, index) => {
    if (index === at || index === caseIndex || !TASK_CALLED.test(folded(name).trim())) return false;
    const called = rows.map((row) => (row[index] ?? "").trim()), own = new Set(called);
    return !own.has("") && own.size > kinds && own.size <= Math.max(3, rows.length * 0.3) && ![...own].every((value) => /^[\d.,\s-]+$/.test(value)) &&
      new Set(rows.map((row, i) => `${called[i]}\n${(row[at] ?? "").trim()}`)).size === own.size && changes(rows, index, caseIndex) >= changes(rows, at, caseIndex);
  });
}

/** Round LM-C316: "Approved" at the manager's, the budget's and the CFO's step: as many different steps as decisions ("Submitted", "Resubmitted", "Created"), and every case went from "Approved" to "Approved". */
function sameAtSeveral(rows: readonly string[][], at: number, stepAt: number): boolean {
  const steps = new Map<string, Set<string>>();
  for (const row of rows) { const said = (row[at] ?? "").trim(); if (said && WENT_SO.test(said)) (steps.get(said) ?? steps.set(said, new Set()).get(said)!).add((row[stepAt] ?? "").trim()); }
  return [...steps.values()].some(({ size }) => size > 1);
}

/** The column that tells the steps better than `activity`, which is empty or says what was decided at them; undefined where `activity` will do. */
export function stepBeside(names: readonly string[], rows: readonly string[][], activity: string | undefined, caseColumn: string | undefined): string | undefined {
  const at = activity === undefined ? -1 : names.indexOf(activity), caseIndex = caseColumn === undefined ? -1 : names.indexOf(caseColumn);
  if (at >= 0 && caseIndex >= 0 && rows.length >= 10 && !DECIDED.test(folded(activity!)) && rows.every((row) => VERDICT.test((row[at] ?? "").trim()))) return decidedAt(names, rows, at, caseIndex);
  const outcome = at >= 0 && caseIndex >= 0 && rows.length >= 10 ? outcomeBeside(names, rows, at, caseIndex) : undefined;
  if (outcome) return outcome;
  const called = at >= 0 && caseIndex >= 0 && rows.length >= 10 ? calledBeside(names, rows, at, caseIndex) : undefined;
  if (called) return called;
  const passed = at >= 0 && caseIndex >= 0 && rows.length >= 10 ? passedThrough(names, rows, at, caseIndex) : undefined;
  if (passed) return passed;
  const ran = at >= 0 && caseIndex >= 0 && rows.length >= 10 ? whatRan(names, rows, at, caseIndex) : undefined;
  if (ran) return ran;
  const state = at >= 0 && caseIndex >= 0 && rows.length >= 10 && rows.every((row) => DONE_TO_ROW.test((row[at] ?? "").trim())) ? stateOf(names, rows, caseIndex) : undefined;
  if (state) return state;
  const came = at >= 0 && caseIndex >= 0 && rows.length >= 10 ? cameOf(names, rows, at, caseIndex) : undefined;
  if (came) return came;
  const entered = at >= 0 && caseIndex >= 0 && rows.length >= 10 ? whatWasEntered(names, rows, at, caseIndex) : undefined;
  if (entered) return entered;
  const recorded = at >= 0 && caseIndex >= 0 && rows.length >= 10 ? recordedOf(names, rows, at, caseIndex) : undefined;
  if (recorded) return recorded;
  const step = at >= 0 && caseIndex >= 0 && rows.length >= 10 ? movedTo(names, rows, at, caseIndex) : undefined;
  if (step) return step;
  // Round LM-C106: nor is "PASS" of a product's tests or "success" of a job's models a step, beside the station or the model.
  const tested = at >= 0 && caseIndex >= 0 && tellsResults(rows, at) ? decidedAt(names, rows, at, caseIndex) : undefined;
  if (tested) return tested;
  if (at < 0 || caseIndex < 0 || rows.length < 10 || !DECIDED.test(folded(activity!))) return undefined;
  const told = (index: number) => new Set(rows.map((row) => (row[index] ?? "").trim()).filter(Boolean));
  const decisions = told(at).size, own = changes(rows, at, caseIndex);
  const beside = names.find((name, index) => {
    if (index === at || index === caseIndex || !STEP.test(folded(name)) || OF_THE_STEP.test(folded(name))) return false;
    const steps = told(index), filled = rows.filter((row) => (row[index] ?? "").trim() !== "").length;
    // Texts of their own that come back from case to case, more of them than decisions, and moving on where those stay the same.
    return filled >= rows.length * 0.9 && (steps.size > decisions || steps.size > 2 && sameAtSeveral(rows, at, index)) && steps.size <= Math.max(3, rows.length * 0.3) && ![...steps].every((step) => /^[\d.,\s-]+$/.test(step)) && changes(rows, index, caseIndex) > own;
  });
  // Round LM-C291: "Decision" ("Approved" four times over) beside the "Role" that gave it, "Result" beside the workflow's "Node".
  return beside ?? (rows.every((row) => WENT_SO.test((row[at] ?? "").trim())) ? decidedAt(names, rows, at, caseIndex) : undefined);
}
