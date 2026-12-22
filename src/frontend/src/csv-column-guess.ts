import { stepMark } from "./csv-step-marks";
import {looksLikeLooseTime} from "./loose-times";
import {suggestCsvColumns, unresolvedCsvRoles, type CsvRoleColumns} from "./app-logic";
import {excelSerialColumn, looksLikeTimeOfDay, splitDateTimeColumns, unixTimeUnit, writtenTimeColumn} from "./csv-date-time";
import {zonedTimeText} from "./zoned-times";
import {changeLogColumns, oldValueColumn} from "./csv-activity-join";
import {milestoneColumns} from "./csv-milestones";
import {statusTimes} from "./csv-status-times";
import {stepDurationColumns} from "./csv-step-duration";

const MONTH_NAME = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const CLOCK = "(?:[ T,]+\\d{1,2}:\\d{2}(?::\\d{2}(?:[.,]\\d+)?)?(?:\\s*[ap]\\.?m\\.?)?)?";
const DATE_LIKE = [
  // 2024-03-01, 2024/03/01 13:45, 2024-03-01T13:45:10.123+01:00
  /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?\s*(?:Z|[+-]\d{2}:?\d{2}|UTC)?)?$/i,
  // 01.03.2024 13:45, 3/1/2024 1:45 PM, 01-03-24
  /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}(?:[ T,]+\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:\s*[AaPp]\.?[Mm]\.?)?)?$/,
  // Round LM-C58: a month by name, as Jira writes its times ("22/Apr/25 1:43 PM"), and "18-Feb-2025 10:00",
  // "18 Feb 2025", "Feb 18, 2025 10:09 AM" (the importer reads them all; the picker left the timestamp unpicked).
  new RegExp(`^\\d{1,2}[-/ ]${MONTH_NAME}[-/ ]\\d{2,4}${CLOCK}$`, "i"),
  new RegExp(`^${MONTH_NAME} \\d{1,2},? \\d{4}${CLOCK}$`, "i"),
];

// Round LM-C68: and one written as people and browsers write it ("Mo, 03.02.2025 um 08:05 Uhr").
// Round LM-C5: a time that names its zone ("2024-01-15 10:00:00 CET", Java's "Mon Jan 15 10:00:00 CET 2024") is a date too.
export const looksLikeDate = (value: string): boolean => DATE_LIKE.some(pattern => pattern.test(value.trim())) || zonedTimeText(value) !== null || looksLikeLooseTime(value);

const NUMBER = /^[+-]?(?:\d+[.,]?\d*|\d*[.,]\d+)(?:[eE][+-]?\d+)?$/;

type ColumnProfile = {name: string; index: number; filled: number; dates: number; numbers: number; distinct: number; meanLength: number; runs: number; together: boolean; nested: number; clock: number; coded: number};

// A list or map written as text ("[a, b]", "{k: v}", as Parquet and JSON columns open): never a case or an activity.
const NESTED = /^(\[.*\]|\{.*\})$/s;
// Round LM-C83: nor is an address, a hash or a signature ("https://api.github.com/repos/…", "ca5dc899265275…"), of which
// the answers of web services are full. Their long texts, another one on every row, were taken for the activity.
// The same goes for texts of three lines or more.
const ADDRESS_OR_HASH = /^(?:https?:\/\/\S+|(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{32,}|-----BEGIN [^]*)$/i;

function profile(names: readonly string[], rows: readonly string[][]): ColumnProfile[] {
  return names.map((name, index) => {
    const values = rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "");
    let runs = 0;
    for (let i = 1; i < rows.length; i += 1) if ((rows[i][index] ?? "") !== "" && rows[i][index] === rows[i - 1][index]) runs += 1;
    const counts = new Map<string, number>();
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    // Round LM-C86: two rows in a row hold the same one of a few values by chance ("Low, Medium, High" in a table sorted
    // by time: one in three), so a column's rows stand together only where they do well beyond that.
    const chance = values.length ? [...counts.values()].reduce((sum, count) => sum + (count / values.length) ** 2, 0) : 0;
    return {
      name, index, filled: values.length,
      dates: values.filter(looksLikeDate).length,
      numbers: values.filter(value => NUMBER.test(value)).length,
      distinct: counts.size,
      meanLength: values.length ? values.reduce((sum, value) => sum + value.length, 0) / values.length : 0,
      runs,
      together: runs >= values.length * Math.max(0.3, chance + (1 - chance) * 0.15),
      nested: values.filter(value => NESTED.test(value)).length,
      clock: values.filter(looksLikeTimeOfDay).length,
      coded: values.filter(value => ADDRESS_OR_HASH.test(value) || /\n[^]*\n/.test(value)).length,
    };
  });
}

const folded = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().normalize("NFC");
/** Round LM-C80: words written together ("listAfter") are looked at apart as well. */
const hinted = (name: string, pattern: RegExp) => pattern.test(folded(name)) || /[a-z\d][A-Z]/.test(name) && pattern.test(folded(name.replace(/([a-z\d])([A-Z])/g, "$1 $2")));
/** Whether a column is named for a person ("Clerk", "opened_by"). */
export const personNamed = (name: string) => hinted(name, RESOURCE_HINT) || hinted(name, PERSON_WORD);
export const stepNamed = (name: string) => hinted(name, ACTIVITY_HINT) || hinted(name, STEP_WORD);
const CASE_HINT = /case|fall|vorgang|akte|order|auftrag|ticket|instance|trace|dossier|zaak|caso|(^|[^a-z])(id|nr|no|key|ref|reference|referenz|referencia|referentie)([^a-z]|$)|number|nummer/;
/** Round LM-C79: "transactionId" as well as "transaction_id". */
export const caseNamed = (name: string) => {
  // Round LM-C83: "case:name" is the record's own "name" beside its events' (see json-table.ts), not a case by that word.
  const own = name.replace(/^case:/i, "");
  return hinted(own, CASE_HINT) || /[a-z\d](Id|ID|Nr|No|Key)$/.test(own);
};
const UUID = /^\{?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\}?$/i;
// Round LM-C67: "State" (Azure DevOps' revisions, beside a "Reason" for each) and "Stage" as well as "Status".
const ACTIVITY_HINT = /(^|[^a-z])(state|stage|phase)([^a-z]|$)|activ|aktiv|task|event|step|schritt|action|operation|status|tatig|ereignis|name/;
/**
 * Round LM-C69: what a step is called in more languages ("Činnost", "İşlem", "Tevékenység", "作業", "活动"). In those the
 * column of who did it was taken for the step, as neither was known and names are the longer texts.
 */
const STEP_WORD = /(^|[^a-z])(cinnost|ukon|krok|udalost|czynnosc|zdarzenie|islem|adim|asama|faaliyet|tevekenyseg|muvelet|lepes|esemeny|vaihe|tapahtuma|toimenpide|handelse|aktivitet|haendelse|attivita|evento|atividade|etapa|fase|etape|evenement|statut|statuto|estado|situacao|stato)([^a-z]|$)|действие|операция|этап|событие|作業|工程|処理(?!者)|活动|活動|操作(?!人|员|員|者)|步骤|步驟|环节|事件|활동|작업(?!자)|단계|ενεργεια|δραστηριοτητα|βημα|σταδιο|κατασταση|إجراء|نشاط|خطوة|مرحلة|حالة|פעולה|שלב|סטטוס|אירוע/;
/** Round LM-C69: and who did it. Round LM-C70: "Gewijzigd door", "Geändert von", "Modifié par", Maximo's "CHANGEBY". */
const PERSON_WORD = /(^|[^a-z])(zpracoval[a]?|zpracovatel|resitel|provedl[a]?|kullan[iı]c[iı]|sorumlu|personel|ugyintezo|felhasznalo|felelos|kasittelija|kayttaja|vastuuhenkilo|tech|technician|technologist|technicien|technicus|techniker|tecnico|monteur|werker|sachbearbeitung)([^a-z]|$)|(^|[^a-z])(door|durch|par)$|(geandert|erstellt|bearbeitet|erfasst|angelegt|genehmigt|gebucht|erledigt) von$|(chang|updat|creat|modifi|enter|approv|mod|upd|chg|crt)(e|ed|y)?by$|исполнитель|пользователь|сотрудник|работник|оператор|менеджер|специалист|ответственныи|担当|操作人|操作员|操作員|操作者|作業者|处理人|處理人|负责人|負責人|经办人|經辦人|담당자|사용자|작업자|χρηστη|υπαλληλο|χειριστη|υπευθυνο|موظف|مستخدم|منفذ|مسؤول|עובד|משתמש|מבצע/;
/** Round LM-C69: SAP's columns that say in a code what was done (a movement type, a transaction), read where no text does. */
const SAP_STEP = /^(bwart|vgabe|bewtp|tcode)$/;
const TIME_HINT = /time|zeit|date|datum|stamp|when|fecha|tijd|heure|epoch|created|updated|(^|[^a-z])(at|ts)$/;
// Round LM-C67: "Time Out", "outtime", "Departure", "Date exited" beside when it was entered.
// Round LM-C39: "Bis" ("Von;Bis" of a timesheet), "until", "erledigt": the earlier "Von" had become the timestamp.
const END_HINT = /end|complete|finish|stop|ende|abschluss|erledigt|until|(^|[^a-z])bis([^a-z]|$)|(^|[^a-z])out([^a-z]|$)|outtime|depart|discharg|(^|[^a-z])exit|abmeld|(^|[^a-z])(fin|fine|einde|slut|koniec|zakonczeni[ea]|termino|log[ -]?out|check[ -]?out)([^a-z]|$)/;
// Round LM-C7: a plan beside the facts ("Planned End" before "Actual End", "Due date", "Soll-Ende"): the log is what
// happened, so a planned, scheduled or due time is taken only when no other column reads as dates.
const PLANNED_HINT = /plan|schedul|target|(^|[^a-z])due([^a-z]|$)|expected|estimat|forecast|deadline|soll|geplant|frist|gepland|previst|prevu/;
// Round LM-C68: names of a kind of happening ("history_type", "Segment Type", "ACTION_CODE"): surer than "name" alone.
// Round LM-C71: a warehouse's "TRAN_TYPE" and "TRAN_DESC", a conversation's "part_type".
const EVENT_KIND = /(^|[^a-z])(history|event|action|activity|segment|part|tran|trans|transaction|txn|movement)[ _-]?(type|kind|name|code|desc|description)$/;
/** A column of what a value became ("List After" beside "List Before", "New status" beside "Old status"). */
const AFTER_NAME = /(^|[^a-z])(after|new|neu)([^a-z]|$)|^to[ _-](state|status|stage|list|phase)$/;
/** A number that stands for a person ("Personalnr.", "Employee ID", "Operator No"). */
const PERSON_NUMBER = /personal[ _-]?(nr|nummer|no)|(^|[^a-z])(user|employee|staff|operator|agent|worker)[ _-]?(id|no|nr|num|number)([^a-z]|$)/;
/** Who did a step, rather than who a case belongs to ("create_by" beside "owner"). */
const DOER_HINT = /(^|[^a-z])by$|edby(id)?$|perform|actor|author|updater/;
/** Whether a column name says it holds a plan ("Planned Start", "Due date", "Soll-Beginn"), not what happened. */
export const plannedColumnName = (name: string): boolean => hinted(name, PLANNED_HINT);
// Round LM-C67: names written together ("CreatedById", "actor_login"), and a hospital's staff.
// Round LM-C68: a recruiter, a person, a list's member, and the words of more languages.
const RESOURCE_HINT = /(^|[^a-z])(who|person|member|recruiter|clerk|cashier|accountant|buyer|planner|updater|reviewer|approver|responsible|gestionnaire|responsable|agente|operatore|incaricato|responsabile|responsavel|funcionario|atendente|pracownik|uzytkownik|osoba|handlaggare|ansvarig|anvandare|medarbejder|sagsbehandler|saksbehandler)([^a-z]|$)|behandelaar|[a-z]edby(id)?$|(^|[^a-z])by[ _-]?id$|(^|[^a-z])(actor|author|physician|doctor|nurse|clinician|attending)([^a-z]|$)|user|resource|ressource|performer|(^|[^a-z])by$|owner|agent|employee|staff|worker|operator|assignee|assigned|handler|bearbeiter|bediener|mitarbeiter|benutzer|sachbearbeiter|medewerker|uitvoerder|usuario|empleado|utilisateur|employe/;

/**
 * Case, activity, timestamp and resource columns for a header the usual names do not cover: the name-based suggestion
 * where it has one, else what the sampled values look like. The timestamp is the column whose values read as dates
 * (an end or completion column first, a planned or due one last); the case a column whose values repeat in runs, with the most different values;
 * the activity the text column with few different values and the longest labels. A guess may be wrong; the person
 * confirms it.
 */
export function guessCsvRoles(names: readonly string[], rows: readonly string[][]): CsvRoleColumns {
  const suggested = suggestCsvColumns(names);
  const guess: CsvRoleColumns = {...suggested};
  const native = (candidates: string[]) => candidates.find(name => names.includes(name));
  guess.caseColumn ??= native(["case_id"]);
  guess.activityColumn ??= native(["activity", "concept:name"]);
  guess.timestampColumn ??= native(["timestamp", "time:timestamp"]);
  guess.resourceColumn ??= native(["resource", "org:resource"]);
  const columns = profile(names, rows);
  const taken = () => new Set(Object.values(guess).filter((value): value is string => !!value));
  const free = () => columns.filter(column => !taken().has(column.name) && column.filled > 0);
  let dated: ColumnProfile[] = [];
  if (!guess.timestampColumn) {
    const dates = dated = free().filter(column => column.dates >= column.filled * 0.8);
    // Round LM-C83: a date few rows have (the end of the epic an issue may belong to) is not when the rows happened.
    const often = Math.max(0, ...dates.map(column => column.filled)) * 0.2;
    const ordered = [...dates].sort((a, b) => Number(a.filled < often) - Number(b.filled < often) || Number(hinted(a.name, PLANNED_HINT)) - Number(hinted(b.name, PLANNED_HINT)) ||
      Number(hinted(b.name, END_HINT)) - Number(hinted(a.name, END_HINT)) ||
      Number(hinted(b.name, TIME_HINT)) - Number(hinted(a.name, TIME_HINT)) || a.index - b.index);
    // Round LM-C67: a day beside the moment itself ("event_date" and "event_timestamp" in microseconds, Google
    // Analytics' export): the moment.
    const moment = free().find(column => hinted(column.name, TIME_HINT) && !hinted(column.name, PLANNED_HINT) && unixTimeUnit(rows, column.index) !== null && writtenTimeColumn(rows, column.index) === false);
    const day = ordered[0] && rows.every(row => !/\d:\d\d/.test(row[ordered[0].index] ?? ""));
    guess.timestampColumn = moment && (!ordered[0] || day) ? moment.name : ordered[0]?.name;
    dated = ordered;
    // Round LM-C5: Unix times ("1293715920") under a time-like name ("created_at", "event_time"); a number column
    // named otherwise (an order number of ten digits) is not taken for one.
    // Round LM-C11: Excel date serials ("45400.344444"), Oracle-style and compact-digit times likewise, under a time-like name only.
    guess.timestampColumn ??= free().find(column => hinted(column.name, TIME_HINT) && (unixTimeUnit(rows, column.index) !== null || excelSerialColumn(rows, column.index) || writtenTimeColumn(rows, column.index)))?.name;
    // Round LM-C28: columns without names (JSON rows of values, numbered "Column 1", "Column 2"…) take Unix times unhinted.
    guess.timestampColumn ??= free().find(column => /^Column \d+$/.test(column.name) && unixTimeUnit(rows, column.index) !== null)?.name;
  }
  // Round LM-C4: a Parquet map column ("{prio: high}") has long, varied labels and was taken for the activity.
  // Round LM-C37: nor is a time of day ("04:05", the "Uhrzeit" beside an ERP export's "Datum") a case or an activity.
  const texts = () => free().filter(column => column.dates < column.filled * 0.5 && column.nested < column.filled * 0.5 && column.clock < column.filled * 0.5);
  const notDates = () => { const all = texts(), told = all.filter(column => column.coded < column.filled * 0.9); return told.length ? told : all; };
  // Round LM-C58: a change history's field column is the activity's first part, taken before the case is guessed: on
  // rows not sorted by case its few field names ("status", "assignee") were guessed as the case.
  // Round LM-C69: also under a step column that says the same in every row (monday.com's "Event": "update_column_value").
  const known = columns.find(column => column.name === guess.activityColumn);
  const history = known && neverMoves(rows, known.index) || !guess.activityColumn ? changeLogColumns(names, rows) : null;
  if (history) guess.activityColumn = history.field;
  // Round LM-C68: a step column by its name that says the same in every row ("Action": "updateCard", beside "List
  // After") is no step where another column could be.
  // Round LM-C69: nor one that names the case ("Task Name" beside "Task ID" and "Status" in a time-in-status export).
  // The case is the ID of the same name where no column is known as the case yet and its rows stand together.
  const idOf = (name: string) => columns.find(column => column.together && column.name !== name && /(^|[^a-z])(id|key|no|nr|number)$/i.test(column.name) && column.name.replace(/[^a-z]*(id|key|no|nr|number)$/i, "").toLowerCase() === name.replace(/[^a-z]*name$/i, "").toLowerCase());
  const same = !history && known && neverMoves(rows, known.index, guess.caseColumn ? names.indexOf(guess.caseColumn) : idOf(known.name)?.index ?? -1) ? known : undefined;
  if (same) delete guess.activityColumn;
  // Nor is a date or time-of-day column the picker joins into the timestamp (SAP's six-digit UTIME) the case.
  const split = splitDateTimeColumns(names, rows);
  const historyValues = new Set([...(history ? [history.value, history.old ?? ""] : []), ...(split ? [split.date, split.time, split.start?.date ?? "", split.start?.time ?? ""] : [])]);
  if (!guess.caseColumn) {
    // Repeats in runs (a case's events together) or at least repeats; the most different values among those.
    const repeating = notDates().filter(column => column.distinct < column.filled && column.distinct > 1 && !historyValues.has(column.name));
    // Round LM-C84: a row without a case is no event, so a column most rows leave empty is none unless it is named so.
    const most = Math.max(...repeating.map(column => column.filled));
    const score = (column: ColumnProfile) => (caseNamed(column.name) ? 2 : column.filled < most * 0.4 ? -3 : 0) + (column.together ? 2 : 0);
    const ordered = [...repeating].sort((a, b) => score(b) - score(a) || b.distinct - a.distinct || a.index - b.index);
    guess.caseColumn = ordered[0]?.name ?? notDates()[0]?.name;
  }
  // Round LM-C12: a date that stays the same through each case ("Created" beside "Changed" in a ticket export, an
  // order date beside the step times) is the case's, not the events': taken first by its name, it opened every case
  // with a duration of 0 s and its steps in file order. Another date column that changes within the cases wins.
  if (guess.caseColumn && dated.length > 1 && dated[0].name === guess.timestampColumn) {
    const caseIndex = names.indexOf(guess.caseColumn);
    const perCase = (column: ColumnProfile) => caseLevelDate(rows, caseIndex, column.index);
    if (perCase(dated[0])) {
      const moving = dated.slice(1).find(column => !perCase(column) && column.name !== guess.caseColumn);
      if (moving) guess.timestampColumn = moving.name;
    }
  }
  // Round LM-C57: a change history's field column is the activity's first part (the picker joins its new values).
  guess.activityColumn ??= changeLogColumns(names, rows)?.field;
  if (!guess.activityColumn) {
    // Round LM-C57: a change history's old values ("From", "Old value") are never the activity.
    const labels = notDates().filter(column => (column.numbers < column.filled * 0.5 || hinted(column.name, SAP_STEP)) && column.distinct > 1 && !oldValueColumn(column.name) && !rows.every(row => UUID.test((row[column.index] ?? "").trim() || "-") || !(row[column.index] ?? "").trim()));
    // Round LM-C67: people ("Attending" beside "Ward") are who did it, not what, unless nothing else is left.
    // Round LM-C68: nor are people called by name ("performer_name", "EMPLOYEE_NAME").
    const person = (column: ColumnProfile) => personNamed(column.name) && !stepNamed(column.name.replace(/name/i, ""));
    // Round LM-C80: a text that is another one on every row (a Kubernetes event's "metadata.name") names the row, not a step.
    const eachItsOwn = (column: ColumnProfile) => column.filled >= 20 && column.distinct > column.filled * 0.9;
    // Round LM-C84: a text most rows go without (the "source" of a few entries of a timeline) is no step of theirs.
    const most = Math.max(...labels.map(column => column.filled));
    const became = (column: ColumnProfile) => hinted(column.name, AFTER_NAME) && names.some(name => name !== column.name && oldValueColumn(name));
    const score = (column: ColumnProfile) => (column !== same && (hinted(column.name, EVENT_KIND) || became(column)) ? 3 : person(column) ? -2 : stepNamed(column.name) ? 2 : hinted(column.name, SAP_STEP) ? 1 : 0) + (column.distinct <= Math.max(2, column.filled * 0.5) ? 1 : 0) - (eachItsOwn(column) ? 4 : 0) - (column.filled < most * 0.4 ? 4 : 0) - (column.meanLength > 100 ? 1 : 0);
    // Round LM-C66: a text that stays the same through each case (a purchase order's "Short Text" beside the "E" and "Q"
    // of its history) describes the case; one that changes within the cases goes first.
    const caseIndex = guess.caseColumn ? names.indexOf(guess.caseColumn) : -1;
    // Round LM-C72: without names to go by, the steps are the texts cases tend to begin alike with; people's names differ there.
    const begins = (column: ColumnProfile) => {
      if (caseIndex < 0 || !/^Column \d+$/.test(column.name)) return 0;
      const seen = new Set<string>(), first = new Map<string, number>();
      for (const row of rows) { const id = row[caseIndex] ?? "", value = row[column.index] ?? ""; if (!seen.has(id)) { seen.add(id); first.set(value, (first.get(value) ?? 0) + 1); } }
      return seen.size < 3 ? 0 : Math.round(4 * Math.max(...first.values()) / seen.size);
    };
    // Round LM-C86: with no text for the step, a number named like one that comes back ("status_id"), before the row's own number.
    const codes = () => { const back = notDates().filter(column => column.distinct > 1 && column.distinct <= column.filled * 0.5); return back.find(column => stepNamed(column.name)) ?? back.find(column => !(caseIndex >= 0 && caseLevelDate(rows, caseIndex, column.index))); };
    const perCase = new Set(caseIndex < 0 ? [] : labels.filter(column => caseLevelDate(rows, caseIndex, column.index)));
    const ordered = [...labels].sort((a, b) => Number(perCase.has(a)) - Number(perCase.has(b)) || score(b) - score(a) || begins(b) - begins(a) || b.meanLength - a.meanLength || a.index - b.index);
    // Nothing but people or free text beside a step column that never changes: that column after all.
    guess.activityColumn = same && (!ordered[0] || score(ordered[0]) < 2) ? same.name : ordered[0]?.name ?? codes()?.name ?? notDates()[0]?.name;
  }
  if (!guess.resourceColumn) {
    // Only a column named like a person or role: a department or a product column looks the same by its values.
    const people = notDates().filter(column => column.numbers < column.filled * 0.5 && column.distinct > 1 && personNamed(column.name));
    // Round LM-C68: who did each step before who the case belongs to; else a number that stands for a person.
    const caseIndex = guess.caseColumn ? names.indexOf(guess.caseColumn) : -1;
    const doer = (column: ColumnProfile) => Number(hinted(column.name, DOER_HINT) && !(caseIndex >= 0 && caseLevelDate(rows, caseIndex, column.index)));
    guess.resourceColumn = people.sort((a, b) => doer(b) - doer(a) || a.index - b.index)[0]?.name
      ?? notDates().find(column => column.distinct > 1 && column.distinct < column.filled && hinted(column.name, PERSON_NUMBER))?.name;
    // Round LM-C73: in a table without column names, the texts that read as people ("Anna Schulz", "a.schulz@…").
    guess.resourceColumn ??= notDates().find(column => /^Column \d+$/.test(column.name) && column.distinct > 1 && column.distinct < column.filled &&
      !(caseIndex >= 0 && caseLevelDate(rows, caseIndex, column.index)) && peopleValues(rows.map(row => (row[column.index] ?? "").trim()).filter(Boolean)))?.name;
    if (!guess.resourceColumn) delete guess.resourceColumn;
  }
  guess.lifecycleColumn ??= guessLifecycleColumn(names, rows, taken());
  if (!guess.lifecycleColumn) delete guess.lifecycleColumn;
  return guess;
}

/** A step written as a code: a number, up to three capitals, or capitals with digits ("10", "E", "A04", "ME-21"). */
const STEP_CODE = /^(?:\d+|[A-Z]{1,3}|(?=.*\d)[A-Z0-9._-]{1,10})$/;
const CODE_TEXT_HINT = /name|text|txt|desc|label|title|bezeichnung|beschreibung|benennung|omschrijving|naam|libelle|(^|[^a-z])nom([^a-z]|$)|nombre|meaning/;

/**
 * Round LM-C66: the column that says in words what the activity column's codes stand for ("Step" 10, 20, 30 beside "Step
 * description"; "Activity" A04 beside "Activity Name"): one text a code and one code a text, named as a text or after
 * the codes' column. Undefined when the activities are words themselves or no column names them.
 */
export function codeNameColumn(names: readonly string[], rows: readonly string[][], activity: string | undefined, skip: readonly (string | undefined)[] = []): string | undefined {
  const at = activity === undefined ? -1 : names.indexOf(activity);
  if (at < 0) return undefined;
  const codes = rows.map(row => (row[at] ?? "").trim());
  const filled = codes.filter(code => code !== "");
  if (new Set(filled).size < 2 || !filled.every(code => STEP_CODE.test(code))) return undefined;
  const stem = activity!.trim().toLowerCase();
  return names.find((name, index) => {
    if (index === at || skip.includes(name) || !(hinted(name, CODE_TEXT_HINT) || name.trim().toLowerCase().startsWith(`${stem} `))) return false;
    if (personNamed(name) && !name.trim().toLowerCase().startsWith(stem)) return false;
    const textOf = new Map<string, string>(), codeOf = new Map<string, string>();
    for (let row = 0; row < rows.length; row += 1) {
      const code = codes[row], text = (rows[row][index] ?? "").trim();
      if (code === "" && text === "") continue;
      if (code === "" || text === "" || looksLikeDate(text) || NUMBER.test(text)) return false;
      if ((textOf.get(code) ?? text) !== text || (codeOf.get(text) ?? code) !== code) return false;
      textOf.set(code, text); codeOf.set(text, code);
    }
    return [...codeOf.keys()].some(text => !STEP_CODE.test(text));
  });
}

/** A person's name in two to four capitalised words, the last name first or last, an initial among them. */
const FULL_NAME = /^\p{Lu}[\p{L}'’-]+(?:,? (?:(?:van|von|de|der|den|del|di|da|la|le|ten|ter|al) )*\p{Lu}(?:[\p{L}'’-]+|\.)){1,3}$/u;
/** An address or a login made of a name ("anna.schulz@firma.de", "a.schulz"). */
const LOGIN = /^[\p{L}][\p{L}'-]*[._]\p{L}[\p{L}'-]+(?:@\S+)?$|^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
/** Whether texts read as people: nearly all of them, by at least two different first words ("Check Invoice", "Check Order" are steps). */
export function peopleValues(values: readonly string[]): boolean {
  if (!values.length || values.filter(value => FULL_NAME.test(value) || LOGIN.test(value)).length < values.length * 0.9) return false;
  const all = [...new Set(values)], firsts = new Set(all.map(value => value.split(/[\s,._@]+/)[0])), lasts = new Set(all.map(value => value.split("@")[0].split(/[\s,._]+/).pop()));
  return firsts.size >= all.length * 0.6 && lasts.size >= all.length * 0.6;
}

/** Round LM-C62: the first column of people ("Deal owner", "Operator") in a table read as steps, whose resource the guesses above left out or took for the case. */
export function peopleColumn(names: readonly string[], rows: readonly string[][], skip: readonly (string | undefined)[]): string | undefined {
  return profile(names, rows).find(column => !skip.includes(column.name) && column.filled > 0 && column.distinct > 1 && column.numbers < column.filled * 0.5 && column.dates < column.filled * 0.5 &&
    personNamed(column.name) && !/(^|[^a-z])by$/i.test(column.name))?.name;
}

/**
 * Whether a column says no step though its name does: the same in each of ten rows or more or, given the case column,
 * the same all through every case (Round LM-C69).
 */
export function neverMoves(rows: readonly string[][], index: number, caseIndex = -1): boolean {
  const first = (rows[0]?.[index] ?? "").trim();
  return rows.length >= 10 && (first !== "" && rows.every(row => (row[index] ?? "").trim() === first) || caseIndex >= 0 && caseIndex !== index && caseLevelDate(rows, caseIndex, index));
}

/**
 * Whether a date column holds one value per case in the sampled rows: every
 * case with two events or more (at least two such cases) keeps its first value.
 */
export function caseLevelDate(rows: readonly string[][], caseIndex: number, index: number): boolean {
  const first = new Map<string, string>(), seen = new Map<string, number>();
  for (const row of rows) {
    const key = (row[caseIndex] ?? "").trim(), value = (row[index] ?? "").trim();
    if (!key || !value) continue;
    const known = first.get(key);
    if (known === undefined) { first.set(key, value); seen.set(key, 1); continue; }
    if (known !== value) return false;
    seen.set(key, seen.get(key)! + 1);
  }
  return [...seen.values()].filter(count => count >= 2).length >= 2;
}

// The XES lifecycle transitions, and the plain words exports use for the start and end of a step.
const LIFECYCLE_VALUE = /^(schedule[d]?|assign(ed)?|reassign(ed)?|start(ed)?|begin|resume[d]?|suspend(ed)?|complete[d]?|end(ed)?|finish(ed)?|withdraw[n]?|ate_abort|pi_abort|autoskip|manualskip|unknown)$/i;
const LIFECYCLE_NAME = /lifecycle|lebenszyklus|levenscyclus|ciclo ?de ?vida|cycle ?de ?vie|transition/;

/**
 * The column that says whether an event starts, completes (or schedules, suspends…) its step, read from its values:
 * nearly all of them lifecycle words, with at least two different ones or a lifecycle-like name. Exports name it
 * "Lifecycle", "Lebenszyklus", "Event type" or "Status"; without it a step recorded as start and complete counts twice
 * on the map and its duration is lost. Undefined when no column reads that way.
 */
export function guessLifecycleColumn(names: readonly string[], rows: readonly string[][], taken: ReadonlySet<string> = new Set()): string | undefined {
  if (names.some(name => name === "lifecycle" || name === "lifecycle:transition")) return undefined;
  let best: {name: string; score: number} | undefined;
  names.forEach((name, index) => {
    if (taken.has(name)) return;
    const values = rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "");
    if (values.length < Math.max(1, rows.length * 0.5)) return;
    // Round LM-C78: or the start and end words of other languages and tools ("Beginn", "Ende"; "done"), both of them.
    const marks = values.map(stepMark), marked = marks.includes("start") && marks.includes("complete");
    const words = values.filter((value, at) => LIFECYCLE_VALUE.test(value) || (marked && marks[at] !== null));
    if (words.length < values.length * 0.95) return;
    const distinct = new Set(words.map(value => value.toLowerCase())).size;
    if (distinct < 2 && !hinted(name, LIFECYCLE_NAME)) return;
    const score = distinct + (hinted(name, LIFECYCLE_NAME) ? 100 : 0);
    if (!best || score > best.score) best = {name, score};
  });
  return best?.name;
}

/**
 * Whether a CSV header leaves the case, activity or timestamp column unnamed (neither the importer's names nor other
 * tools' cover it), or, given sampled rows, keeps its dates and times of day in two columns (one of them alone would
 * be read as the timestamp).
 */
export function csvNeedsColumnChoice(names: readonly string[], rows: readonly string[][] = []): boolean {
  if (names.length < 2) return false;
  if (unresolvedCsvRoles(names).length > 0) return true;
  // Round LM-C59: one row per case with a date for each milestone opens with each date read as a step.
  if (milestoneColumns(names, rows)) return true;
  // Round LM-C64: so does one with the time spent in each status, and a log with how long each step took beside its time.
  if (statusTimes(names, rows)) return true;
  const suggested = suggestCsvColumns(names), timestamp = suggested.timestampColumn;
  const native = (candidates: readonly string[]) => candidates.find(name => names.includes(name));
  if (stepDurationColumns(names, rows, timestamp ?? native(["timestamp", "time:timestamp"]), suggested.caseColumn ?? native(["case_id"])).some(column => column.picked)) return true;
  // Round LM-C66: and one whose steps are codes with their names in another column.
  if (codeNameColumn(names, rows, suggested.activityColumn ?? native(["activity", "concept:name"]))) return true;
  const split = splitDateTimeColumns(names, rows);
  return split !== null && timestamp !== undefined && [split.date, split.time, split.start?.date, split.start?.time].includes(timestamp);
}
