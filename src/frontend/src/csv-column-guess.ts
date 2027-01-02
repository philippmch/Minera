import { stepMark } from "./csv-step-marks";
import {looksLikeLooseTime} from "./loose-times";
import { sageColumns } from "./csv-sage";
import {suggestCsvColumns, unresolvedCsvRoles, type CsvRoleColumns} from "./app-logic";
import {isGroupColumn} from "./code-groups";
import {isPathColumn} from "./path-parts";
import {isDomainColumn} from "./mail-domains";
import {conversationRoles} from "./reply-threads";
import {tripRoles} from "./trips";
import {signerRoles} from "./csv-signers";
import {BOOKING_DAY, BOOKING_STEP} from "./bookings";
import {DID_COLUMN, purchaseColumns, SALE_COLUMN, salesColumns} from "./sales-lines";
import { closesDeal, isStageOfDeal } from "./csv-deals";
import {EXPIRY_NAME,excelSerialColumn, looksLikeTimeOfDay, splitDateTimeColumns, unixTimeUnit, writtenTimeColumn, writtenTimeText} from "./csv-date-time";
import {zonedTimeText} from "./zoned-times";
import {changeLogColumns, oldValueColumn} from "./csv-activity-join";
import {wentOnTo} from "./csv-first-stages";
import {mailColumns} from "./csv-mailings";
import {milestoneColumns} from "./csv-milestones";
import {statusTimes} from "./csv-status-times";
import {stepDurationColumns} from "./csv-step-duration";
import {shortBeside} from "./csv-said-in-short";
import {DO_BY} from "./do-by";
import {withoutDonePlans} from "./plan-words";
import {lentOut} from "./csv-lent-out";
import {stepBeside} from "./csv-step-beside";
import {prospectBeside, shiftColumns} from "./csv-shifts-and-prospects";
import {sampleEndColumn} from "./step-durations";
import {BED_STEP} from "./bed-moves";
import {inOwnLanguage} from "./own-language";
import {ranBeside} from "./csv-run-states";
import {operationRoles} from "./operation-numbers";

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
  // Round LM-C109: eBay's "Sep-02-25", and digits run together with their zone (TeamCity's "20250901T123007+0200").
  new RegExp(`^${MONTH_NAME}-\\d{1,2}-\\d{2,4}${CLOCK}$`, "i"),
  /^(?:19|20)\d{6}T\d{4}(?:\d{2}(?:\.\d+)?)?\s*(?:Z|GMT|UTC|[+-]\d{2}:?\d{2})?$/,
  // Round LM-C141: "20250203 08:12:00", whatever the column is called.
  // Round OT: "20250203-08:12:00.123" of FIX messages.
  /^(?:19|20)\d{6}[ -]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/,
  // Round LM-C139: "03MAR25" and "03MAR25 0812Z", as airlines and forwarders write a day.
  /^\d{1,2}(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(?:\d{2}|\d{4})(?:[ /]?\d{2}:?\d{2}Z?)?$/i,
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
const ADDRESS_OR_HASH = /^(?:https?:\/\/\S+|\/api\/\S+|(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{32,}|-----BEGIN [^]*)$/i;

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
      // Round LM-C88: in the few rows looked at a "Web, Branch" column did so by luck: beyond three standard deviations too.
      together: runs >= values.length * Math.max(0.3, chance + (1 - chance) * 0.15) && runs - values.length * chance >= 3 * Math.sqrt(values.length * chance * (1 - chance)),
      nested: values.filter(value => NESTED.test(value) && !UUID.test(value)).length,
      clock: values.filter(looksLikeTimeOfDay).length,
      coded: values.filter(value => ADDRESS_OR_HASH.test(value) || /\n[^]*\n/.test(value)).length,
    };
  });
}

const folded = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().normalize("NFC").replace(/ł/g, "l");
/** Round LM-C80: words written together ("listAfter") are looked at apart as well. */
export const hinted = (name: string, pattern: RegExp) => pattern.test(folded(name)) || /[a-z\d][A-Z]/.test(name) && pattern.test(folded(name.replace(/([a-z\d])([A-Z])/g, "$1 $2")));
/** Round LM-C134: people called for their profession ("Mechaniker", "Underwriter", "Perito"), as offices head the column. */
const PROFESSION = /(^|[^a-z])(?:editor|manager|keeper|producer|(?:copy)?writer|journalist|designer|illustrator|photographer|cook|chef|curator|restorer|redakteur|redakteurin|grafiker|grafikerin|fotograf|fotografin|koch|kochin|restaurator|restauratorin|mechaniker|mechanic|apotheker|pharmacist|anwalt|(?:ae|a)nwaltin|rechtsanwalt|lawyer|attorney|solicitor|paralegal|notar|berater|beraterin|consultant|advisor|adviser|underwriter|coordinator|koordinator|analyst|analista|analyste|inspecteur|inspectrice|ingenieur|engineer|perito|operario|relator|liquidator[ei]?|liquidatrice|impiegat[oa]|vet|veterinarian|veterinari[oa]|tier(?:ae|a)rzt|tier(?:ae|a)rztin|fee[ _-]?earner|linguist|translator|(?:u|ue)bersetzer|traducteur|traductrice|(?:cellar|dock|stage|farm|deck|stable)[ _-]?hand|laborant|laborantin|prufer|pruferin|gutachter|bibliothekar|librarian|teacher|lehrer|tutor|trainer|instructor|kassierer|verkaufer|installateur|elektriker|electrician|plumber|fitter|picker|packer|packerin|kommissionierer|disponent|vyridil[a]?|abogado|avocat|avvocato|advocaat|notaire|notario|conseiller|adviseur|consulente|tecnicien|mecanicien|meccanico|mecanico|caseworker|case[ _-]?worker|processor|usr)([^a-z]|$)/;
/**
 * Round LM-C207: and for the trades of more languages. As the name's last word only: a "Perito richiesto" is yes or no. Not
 * a courier, who is as often a company ("DHL").
 */
const TRADE = new RegExp(`(?:^|[^a-z])(?:${[
  "istruttor[ei]|istruttrice|geometra|commess[oa]|autista|magazzinier[ea]|venditor[ei]|venditrice|infermier[ea]|funzionari[oa]|esecutore|compilatore|redattore|verificatore|approvatore|revisore",
  "motorista|comprador[a]?|conferente|digitador[a]?|auditor[a]?|enfermeir[oa]|advogad[oa]|consultor[a]?|gerente|aprovador[a]?|verificador[a]?|conductor[a]?|repartidor[a]?|cajer[oa]|almacener[oa]|asesor[a]?|revisor[a]?|instrutor[a]?|instructor[a]?|supervisor[a]?|operari[oa]|recepcionista",
  "chauffeur|livreur|livreuse|caissier|caissiere|magasinier|magasiniere|verificateur|valideur|approbateur|assistante?|soudeur|receptionniste",
  "freigeber|genehmiger|lagerist|lageristin|schwei(?:ss|ß)er|steuerberater|betreuer|betreuerin|kundenberater|kundenberaterin|(?:projekt|team|schicht|bau|gruppen|einsatz)leiter(?:in)?|vorarbeiter|kunden(?:dienst)?techniker|disponentin",
  "kierowca|magazynier|sprzedawca|doradca|specjalista|lekarz|kasjer|kontroler|handlowiec|konsultant|brygadzista|instruktor",
  "verkoper|inkoper|begeleider|saljare|chauffor|forare|tekniker|lakare|konsulent|sælger|chauffør|selger|sjafør|myyja|kuljettaja|asentaja|ridic|skladnik|prodejce|lekar|sofor|teknisyen|dan[iı][sş]man|doktor",
  "welder|rider|surveyor|auditor|broker|trader|developer|tester|coach|radiographer|midwife|dentist|therapist|porter|barista|waiter|waitress|baker|proofreader|estimator|foreman|crew|(?:shift|team|crew|squad) lead(?:er)?|operative|associate|(?:sales |service )?representative|receptionist|stylist|locksmith|carpenter|painter|roofer|gardener|cleaner|installer|paramedic|phlebotomist|physiotherapist|counsell?or",
  "timekeeper|investigator|detective|moderator|chemist|scientist|appraiser|actuary|merchandiser|notary",
].join("|")})(?:[ _-](?:name|id|nome|nombre|nom|navn|namn))?\\s*$`);
/** Round LM-C207: an office, and what only has to do with a person: "Studio tecnico", "Driver type", "Manager approval required". */
const NOT_THEM = /(^|[^a-z])(?:unidad|unidade|unita|oficina|organo|orgao|entidad|entidade|ente|sociedad|area|departamento|centro)[ _-](?:gestor[a]?|tramitador[a]?|responsa[bv][ei]le?|encargad[oa]|instructor[a]?|operador[a]?)([^a-z]|$)|(^|[^a-z])(?:studio|servizio|ufficio|assistenza|area|reparto|settore|servicio|servico|departamento|service|bureau|supporto|soporte)[ _-](?:tecnic[oa]|technique)([^a-z]|$)|[a-z][ _-](?:types?|typ|tipo|version|visits?|required|richiest[oa]|requis[eo]?|led|ratings?|language|locale|time ?zone)\s*$/;
/** Round LM-C141: who bought ("Buyer User ID" of Etsy's orders) did none of the steps; a "Buyer" alone is the purchaser. */
const BOUGHT = /^buyer[ _-]+(?:user|name|id|username|login|e-?mail|country|note)/;
const SAID_YES = /^(?:yes|no|true|false|y|n|ja|nein|j|nee|oui|non|s[iíì]|sim|n[ãa]o|tak|nie|ano|ne|0|1|x)$/i;
/** Round LM-C222: a firm that runs a network, a line or a tour ("DONOR_OPERATOR": where a telephone number comes from) is nobody who did a step. */
const FIRM_OPERATOR = /(^|[^a-z])(?:donor|recipient|losing|gaining|network|mobile|telecom|roaming|tour|ferry|airline|charge[ _-]?point|charging)[ _-]?operator([^a-z]|$)/;
/** Round LM-C291: the other gender's ending behind a person's name: "Revisor/a", "Freigeber/in", "Prüfer:in", "Verificador(a)". */
const OR_ENDING = /(\p{L}{4,})(?:[/:*]-?(?:in|[aeo]|trice|euse|rice)|\((?:in|[aeo])\))(?!\p{L})/iu;
/** Whether a column is named for a person ("Clerk", "opened_by"). */
export const personNamed = (name: string): boolean => OR_ENDING.test(name) && namesPerson(name.replace(OR_ENDING, "$1")) || namesPerson(name);
/** Round LM-C325: a door in English is one of a place's ("Dock Door" of a yard), where in Dutch it says by whom ("Gewijzigd door"). */
const A_DOOR = /^(?:.*[^a-z])?(?:dock|bay|loading|warehouse|garage|front|back|rear|side|main|entry|entrance|exit|fire|car|access|store|room|cold|gate|receiving|shipping|assigned|which|the|van|truck|trailer|inbound|outbound|staging)[ _-]?door$/;
const namesPerson = (name: string) => !/(^|[^a-z])domain$/.test(folded(name).trim()) && !A_DOOR.test(folded(name.replace(/([a-z\d])([A-Z])/g, "$1 $2")).trim()) && !hinted(name, FIRM_OPERATOR) && !BOUGHT.test(folded(name).trim()) && !hinted(name, NOT_THEM) && (hinted(name, TRADE) || hinted(name, PROFESSION) || hinted(name, RESOURCE_HINT) || hinted(name, PERSON_WORD) || hinted(name, PERSON_ABROAD) || hinted(name, PERSON_CALLED) || hinted(name, CARE_PERSON) || ADMIN.test(folded(name).trim()) || ASKS_WHO.test(folded(name).trim()) || CUT_SHORT.test(folded(name).trim()));
/** What a customer is to a company. */
const CUSTOMER_KIND = /^(?:(?:new|returning|existing|registered|annual|day|monthly|casual|single|free|paid|premium|business|private) )?(?:member|non[- ]?member|casual|customer|subscriber|guest|visitor|registered|unregistered|anonymous|rider|pass ?holder|tourist)s?$/;
/** Round LM-C262: by which way a case came in: an ambulance service's "Called by" is "Phone", "Alarm button" or "Police", and was taken for who did every step. */
const CAME_BY = /^(?:(?:tele)?phone|telefon|telefono|call|e-?mail|mail|post|letter|brief|fax|web(?:site| ?form| ?portal)?|internet|online|portal|app|mobile app|chat|sms|text(?: message)?|whatsapp|(?:alarm|panic|emergency) ?button|alarm|sensor|walk[- ]?in|in person|counter|branch|store|kiosk|api|edi)$/;
/** Round OR: "member_casual" (member, casual) or "usertype" (Subscriber, Customer) of a bike hire says what kind of customer rode, not who did it: "Case owner casual" was told to take longer than the others who do it. */
function kindsOfCustomers(name: string, cells: readonly string[]): boolean {
  const kinds = new Set(cells.map(cell => folded(cell).trim()).filter(Boolean)), words = new Set(folded(name.replace(/([a-z\d])([A-Z])/g, "$1 $2")).split(/[^a-z]+/));
  return kinds.size > 1 && kinds.size <= 6 && ([...kinds].every(kind => words.has(kind)) || [...kinds].every(kind => CUSTOMER_KIND.test(kind)) || 2 * [...kinds].filter(kind => CAME_BY.test(kind)).length >= kinds.size);
}
/** Round LM-C89: whether a column is named for steps by more than "name" ("Operation", not "Hostname" or "runner_name"). */
export const surelyStep = (name: string) => stepNamed(name.replace(/name/i, ""));
/**
 * Round LM-C341: whether a "code" is written in words, several each ("GATE_IN", "VESSEL_DEPARTED", "CUSTOMS_RELEASED" of a shipment's milestones): that is what
 * happened. The name of the port beside it was taken for the step.
 */
const eventCodes = (rows: readonly string[][], {name, index}: ColumnProfile): boolean => {
  if (!/(?:^|[ ._])code$/.test(folded(name).trim())) return false;
  const kinds = [...new Set(rows.map(row => (row[index] ?? "").trim()).filter(Boolean))];
  return kinds.length >= 3 && kinds.length <= 60 && kinds.filter(kind => /^\p{L}{2,}(?:[ _-]\p{L}{2,})+$/u.test(kind)).length >= kinds.length * 0.6;
};
/** Round LM-C92: a place passed by, the step of a door's or a gate's records. Not "door" alone in Dutch, where it is "by": only beside results. */
const PLACE_WORD = /(^|[^a-z])(door|gate|reader|turnstile|checkpoint|zone|area|room|station|scanner|location)([^a-z]|$)/;
/**
 * Round LM-C139: whether a column holds a code of its own on nearly every row: a health register's "event" ("ev70421") names
 * the row, not what happened, where another column says that ("programStageName").
 */
export const rowCodes = (rows: readonly string[][], index: number) => {
  const values = rows.map(row => (row[index] ?? "").trim()).filter(Boolean);
  return values.length >= 20 && new Set(values).size > values.length * 0.9 && values.every(value => /^[\w-]+$/.test(value) && /\d|[a-z][A-Z]/.test(value));
};
/**
 * Round LM-C210: whether a column holds another text on nearly every row (remarks, document numbers, times): as the step it
 * would make nearly each row one of its own, and no two cases would go the same way.
 */
export const anotherEachRow = (rows: readonly string[][], index: number) => {
  const values = rows.map(row => (row[index] ?? "").trim()).filter(Boolean);
  return values.length >= 20 && new Set(values).size > values.length * 0.9;
};
/** What came of a step, not which it was ("Access Granted", "FAILED"). */
const RESULT = /^(?:(?:access|entry|login|request)[ _-]?)?(?:granted|denied|allowed|refused|rejected|declined|success(?:ful)?|succeeded|failed|failure|fail|ok|nok|error|passed|pass|valid|invalid)$/i;
/** Whether a column says of ten rows or more how each went, and nothing else. */
export const tellsResults = (rows: readonly string[][], index: number) => rows.length >= 10 && rows.every(row => RESULT.test((row[index] ?? "").trim()));
/** Round PA: what schedulers and pipelines write besides, and the columns that name what was run. */
const RUN_STATE = /^(?:upstream[ _-]?failed|skipped|cancell?ed|timed?[ _-]?out|aborted|killed|removed|up[ _-]for[ _-](?:retry|reschedule)|restarting|deferred|running|queued|scheduled|unstable|not[ _-]built)?$/i, TASK_ITSELF = /^(?:task|job|step|check|operation)(?:[ _-]?(?:id|name|key|label))?$/;
const tellsRuns = (rows: readonly string[][], index: number) => { const texts = rows.map(row => (row[index] ?? "").trim()); return rows.length >= 10 && texts.some(text => RESULT.test(text)) && texts.every(text => RESULT.test(text) || RUN_STATE.test(text)); };
/** And Airflow's kinds of tasks, under "operator": nobody is called "PythonOperator". */
const TASK_CLASS = /^(?:[A-Z]\w*(?:Operator|Sensor)|_\w+)?$/;
const kindsOfTasks = (rows: readonly string[][], index: number) => { const texts = rows.map(row => (row[index] ?? "").trim()); return texts.some(Boolean) && texts.every(text => TASK_CLASS.test(text)); };
/** Computers and programs a step ran on ("Hostname", "runner_name"), never the step where another column could be. */
/** The number of a step on a route ("OPER_NO", "OPN_SEQ"); an "Operation No" may be a hospital's. */
const OPERATION_NO = /^(?:oper|opn)[ _-]?(?:no|nr|num|number|seq|id)$/;
/** Round LM-C329: "EQP_ID", "EQPT", as chip factories write equipment. */
const MACHINE_WORD = /(^|[^a-z])(host|hostname|server|servername|node|machine|eqpt?|computer|workstation|runner|pod|container|cluster|robot|browser|user[ _-]?agent|primary[ _-]referenced[ _-]element)([^a-z]|$)/;
/** Round LM-C337: where something is made or kept, by its id. */
const MADE_ON = /^(?:(?:production|assembly|prod|mfg|manufacturing)[ _-]?)?(?:line|linie|plant|werk|site|factory|area|cell|station|work[ _-]?(?:cent(?:er|re)|cell|station))[ _-]?(?:id|code|no|nr|name)$/;
/** Round LM-C93: whether a column is named for one. */
export const machineNamed = (name: string) => hinted(name, MACHINE_WORD);
/** Round LM-C93: what a visitor looks at, the step of their way where nothing says what they did ("page" beside "device"). */
const PAGE_WORD = /(^|[^a-z])(page|screen|view|seite|pagina)([^a-z]|$)/;
/** Round LM-C216: how urgent a case is ("Original Priority" of a call, 2 or 3) is not what was done. */
const URGENCY = /(^|[^a-z])(?:priority|prioritat|priorite|prioridad|severity|urgency|dringlichkeit)$/;
/** What a log's line says ("message" beside "service.name"). */
const SAID_WORD = /(^|[^a-z])(message|msg|display[ _-]?message|meldung|nachricht|mensaje)([^a-z]|$)/;
/** Round LM-C343: who a message goes to, and by what. */
const SENT_TO_WHOM = /^(?:(?:target|notified|message)[ _-]?)?(?:recipient|notified (?:user|person))(?:[ _-]?name)?$/, SENT_TO_WHAT = /^(?:(?:target|recipient|contact)[ _-]?)?(?:device|contact[ _-]?method|notification[ _-]?channel)(?:[ _-]?(?:name|type))?$/;
/** Round LM-C134: "Task Owner", "step_user": who did it. */
const STEP_PERSON = /(?:task|step|event|action|aktion|activity|status|stage)[ _-]?(?:owner|assignee|user|agent|handler|operator|performer|by|von|durch)$/;
export const stepNamed = (name: string) => !hinted(name, STEP_PERSON) && (hinted(name, ACTIVITY_HINT) || hinted(name, STEP_WORD) || hinted(name, CARE_STEP) || hinted(name, MILESTONE_WORD));
const MILESTONE_WORD = /(^|[^a-z])(?:milestone|meilenstein|jalon|hito|mijlpaal)([^a-z]|$)/;
/** Round LM-C139: "Retourennr.", "Sendungsnr" as well as "Retourennummer": beside a "Vorgang", which says the step there, it was no id. */
/** Round LM-C183: "Arbejdsordre", "Kundeordre" of Danish and Norwegian files, not the French "Ordre" of a list. */
/** Round LM-C145: "linkedid" of Asterisk's call events, which all legs of a call share. */
/** Round LM-C143: "URN", the unique reference number of British offices. */
/** Round LM-C195: not "Redakteurin". */
/** Round OZ: a bag's "bag_tag" and a consignment's "AWB". Round LM-C118: "N° retour", "Nº pedido", "№ заказа", "Numéro de colis". Round LM-C110: "Submittal #" is an id's name too. Round LM-C108: also "WONUM" of Maximo's work orders (the "ASSETNUM" worked on, which comes back in others, was the case). */
const CASE_HINT = /case|bag(?:gage)?[ _-]?tag|way ?bill|(?:^|[^a-z])awb(?:[^a-z]|$)|(?:^|_)(?:lod|ord|shp|wko|trl)num$|^pidm$|[a-z]{4}s?ordre(?:nr|nummer)?$|(?:execution|correlation|linked)id$|fall|vorgang|(?<!red|char)akte|order|auftrag|ticket|instance|trace|session|dossier|zaak|caso|(^|[^a-z])(id|identifier|urn|nr|no|cislo|numer|broj|key|ref|reference|referenz|referencia|referentie|csn|(?:wo|po|so|pr|sr|rma|claim|req)[ _-]?num)([^a-z]|$)|number|nummer|numero|[a-z]{4}nr\.?$|(^|[^a-z])n[°º]|№|\w ?#\s*$|(?:^|[^a-z])num\.?[ _-]+(?:d[eo]?[ _-]+)?(?:pedido|processo|proceso|expediente|solicitud|solicitacao|chamado|protocolo|factura|fatura|contrato|nota|ordem|orden|dossier|commande|facture)$/;
/** Round LM-C109: an id of what documents belong to ("Auftragskennung", "Order Ref"). */
const WHOLE_CASE = /(case|fall|vorgangs?|akten?|orders?|auftrags?|ticket|zaak|caso|dossier|projekt|project|deal|subscription|abonnement|contract|vertrags?)[ _-]?(id|nr|no|key|ref|number|nummer|code|kennung|zeichen)([^a-z]|$)/;
/** Round LM-C216: "Benefit per order", "Umsatz pro Auftrag": an amount, for each of what it names. */
export const perOne = (name: string) => hinted(name, /[^a-z](?:per|pro|par|por)[ _-]+[a-z][a-z _-]*$/);
/** Round LM-C363: "Order value", "Ticket price", "Auftragswert": how much, whatever it is of; not "Order value ID". */
const HOW_MUCH = /(?:(?:^|[^a-z])(?:amount|price|costs?|value|total|sum|quantity|qty|weight|duration|age|volume|betrag|preis|kosten|montant|prix|importe|precio|valor|importo|prezzo|bedrag|prijs)|(?:auftrags|bestell|order|rechnungs|fall|ticket|vorgangs)[ _-]?(?:wert|summe|betrag|preis|menge|kosten|volumen))[ _-]*(?:(?:net|gross|netto|brutto|ht|ttc|incl?\.? (?:vat|tax)|excl?\.? (?:vat|tax)|eur|usd|gbp|chf|[€$£]|\([^)]*\)|\[[^\]]*\])[ _-]*)*$/;
/** What is looked after or repaired again and again. */
const LOOKED_AFTER = /^(?:asset|equipment|machine|vehicle|anlage|gerat|maschine|fahrzeug|equipement|equipo|impianto)(?:[ ._-]*(?:id|no|nr|name|tag|number|nummer))?$/;
/** Whom a company buys from, by number. */
const VENDOR_NO = /(?:^|[^a-z])(?:vendor|supplier|lieferanten?|kreditor(?:en)?|creditor|fournisseur|proveedor|fornitore|leverancier)[ ._-]*(?:id|no|nr|number|nummer|code|account)\.?$/;
/** Round LM-C79: "transactionId" as well as "transaction_id". */
export const caseNamed = (name: string) => {
  // Round LM-C83: "case:name" is the record's own "name" beside its events' (see json-table.ts), not a case by that word.
  const own = name.replace(/^case:/i, "");
  if (hinted(own, HOW_MUCH)) return false;
  // Round LM-C141: "TRANSACTIONID" of a database's tables, not "UNPAID".
  return !perOne(own) && !/^no[ _-]?show/i.test(own.trim()) && hinted(own, CASE_HINT) || /[a-z\d](Id|ID|Nr|No|Key)$/.test(own) || /^[A-Z_]{5,}ID$/.test(own) && !/(?:VAL|PA|VO|COV|AVO)ID$/.test(own);
};
/** Round LM-C112: what kind of case it is ("Order type", "Auftragsart", "Case Status"), not which one: a log of invoices opened with its two order types for cases. */
const KIND_OF_CASE = /(?:type|typ|kind|status|state|category|kategorie|class|klasse|priority|prioritat|channel|kanal|reason|grund|diagnos(?:is|es?|en|i|tic|tico)|(?:^|[^a-z]|[gs])art)$/;
/** Round LM-C134: "line_no", "Position Nr", "Attempt number": where, or the how manieth, not which case. Round LM-C141: "SiteNumber" of a clinical trial. */
const PLACE_NUMBER = /(^|[^a-z])(?:line|linie|row|zeile|pos|position|step|schritt|seq|sequence|attempt|version|rev|revision|page|seite|site|station|machine|maschine|room|raum|bed|gate|phone|telefon|tel|fax|zip|postal)[ _-]?(?:no|nr|num|number|nummer)$/;
/** Round LM-C118: "Chargé de dossier", "Gestionnaire du dossier" are people. */
const IN_CHARGE = /^(?:charge[e]? d|gestionnaire d|responsable d|gestor[a]? d|responsabile d)/;
/** Round OS: who or what serves many, one after the other (a shop, a charging station, a cash machine), and the id of one dealing with it. */
const WHERE_DONE = /(^|[^a-z])(?:merchant|shop|store|branch|outlet|restaurant|kiosk|terminal|atm|pos|station|dock|charge[ _-]?(?:point|box|r)|charging[ _-]?(?:point|station)|evse|locker|machine|device|scanner|reader|vehicle|scooter|bike|car|haendler|handler|filiale|ladepunkt|ladesaule|automat|gerat|fahrzeug)(?:[ ._-]?(?:id|no|nr|number|nummer|key|code|ref))?$/;
const DEALING_ID = /(^|[^a-z])(?:transaction|transaktions?|payment|session|charging|rental|ride|trip|checkout|sale|visit|ladevorgangs?|zahlungs?|fahrt|miet)[ ._-]?(?:id|no|nr|number|nummer|key|ref|reference|referenz)$/;
/** Round LM-C216: a patient's stay in a hospital. */
const STAY_ID = /^(?:hadm|hospital[ _-]?admission|admission|encounter|stay|hospitalization|aufnahme|aufenthalts?|episode)[ _-]?(?:id|no|nr|number|nummer|key)$/;
/** Round LM-C350: what somebody comes for, orders or asks for, one after another. */
const COMES_FOR = /^(?:appointment|appt|termin|rendez[ _-]?vous|rdv|cita|booking|buchung|reservation|reservierung|visit|besuch|order|wo|auftrag|bestellung|commande|pedido|ordine|ticket|request|anfrage|antrag|claim|application|invoice|rechnung|rental|loan|repair|reparatur|work[ _-]?order|job|delivery|lieferung|shipment|parcel|return|complaint)[ _-]?(?:id|no|nr|num|number|nummer|key|ref|#)?\.?$/;
/** And by whom, where the number stands in front ("N° client", "ID paciente"). */
const WHOSE_NUMBER = /^(?:n[°ºo.]*|nr|num(?:ero)?|id|codigo|code|codice)[ ._-]*(?:de[l]?[ _]|du[ _])?(?:client|cliente|patient|paciente|paziente|customer|kunde|user|usuario|utente)$/;
/** Whose case it is: a patient has an appointment, not the other way round. */
const SUBJECT_ID = /^(?:patient|customer|client|subject|person|user|member|kunden?|patienten?)[ _-]?(?:id|no|nr|number|nummer|key)$/;
export const whoseCase = (name: string) => SUBJECT_ID.test(folded(name.replace(/([a-z\d])([A-Z])/g, "$1_$2")).trim());
const whichCase = (name: string) => caseNamed(name) && !KIND_OF_CASE.test(folded(name).trim()) && !(hinted(name, EVENT_KIND) && hinted(name, KIND_CODE)) && !hinted(name, PERSON_NUMBER) && !hinted(name, PLACE_NUMBER) && !IN_CHARGE.test(folded(name).trim());
/** Round LM-C112: where an event lies (Front's "inbox" beside its "type") is no step where another text could be. */
const LIES_IN = /^(?:inbox|mailbox|posteingang|channel|kanal|queue|warteschlange|location|bin|lagerplatz|lagerort)$/;
/** Round LM-C88: what a process is about, by its plain name ("patient", "Which request is this about?"): the case where no column is named as an id. */
const SUBJECT_HINT = /(^|[^a-z])(flight|deal|opportunity|permit|parcel|patient|applicant|candidate|bewerber|claim|loan|application|request|antrag|anfrage|batch|charge|invoice|rechnung|shipment|sendung|container|incident|complaint|contract|vertrag|lot|booking|visit|admission|vehicle|fahrzeug|kennzeichen|truck|vin|vessel|aircraft|matter|tail[ _-]?num|serial|sn|(?:bag|baggage|luggage|asset)[ _-]?tag|pnr|record[ _-]?locator|[mh]?awb|(?:air[ _-]?)?waybill|consignment)([^a-z]|$)/;
/** Round LM-C118: and in other languages, where it is the whole name ("Commande", not "Date de commande" or "Motif du retour"). */
const SUBJECT_ABROAD = /^(?:commande|demande|reclamation|colis|retour|facture|sinistre|contrat|pedido|solicitud|expediente|reclamacion|siniestro|factura|contrato|solicitacao|processo|pratica|ordine|richiesta|reclamo|fattura|contratto|bestellung|reklamation|retoure|schaden|schadensfall|storung|lieferung|probe|meldung|einsatz|projekt|police|darlehen|kredit|buchung|reparatur|project|policy|quote|referral|return|repair|sample|specimen|enquiry|inquiry|proposal|bestelling|aanvraag|melding|klacht|factuur|zlecenie|zamowienie|zgloszenie|wniosek|reklamacja|objednavka|zakazka|arende|bestallning|sag|sak|ordre|bestilling|tilaus|hakemus|siparis|basvuru|sikayet|rendeles|megrendeles|comanda|cerere)$/;
/**
 * Round LM-C177: how many of something a case is about ("tickets": 4 beside "refund_id", "Number of guests", "order_count"), for
 * all that a ticket or a number names cases: small whole numbers. A log of refunds opened as four cases, of one ticket to four.
 */
const HOW_MANY = /(^|[^a-z])(?:tickets|orders|cases|sessions|instances|auftrage|falle|akten|vorgange)$|^(?:number|no|nr|num|anzahl|numero|nombre|count)[ _.-]*(?:of|de|der|d)[ _'-]|[a-z][ _-]?count$/;
const howMany = (rows: readonly string[][], column: ColumnProfile) => HOW_MANY.test(folded(column.name).trim()) && column.distinct <= Math.min(40, column.filled * 0.3) && rows.every(row => /^\d{0,3}(?:\.0+)?$/.test((row[column.index] ?? "").trim()));
/** Round LM-C238: what a payment was for ("Verwendungszweck" of a bank statement) comes back when the next month's rent does, and tells no case. */
const WHAT_FOR = /^(?:verwendungszweck|payment (?:details|purpose|reference)|purpose(?: of payment)?|remittance (?:information|info)|motif(?: du paiement)?|causale|concepto|omschrijving)(?:[ _-]?\d)?$/;
/** The day a payment counts from for the interest ("Valutadatum" beside "Buchungstag"): not when it was booked. */
const VALUE_DATE = /valuta|wertstellung|value[ _-]?date|date de valeur|fecha valor|data valuta/;
/** Who a payment came from or went to. */
const PAID_WITH = /^(?:(?:beguenstigter|begunstigter|auftraggeber|empfanger|empfaenger|zahlungspflichtiger|zahlungsempfanger|zahlungsempfaenger)(?:[ ]?\/[ ]?\S+)?|name zahlungsbeteiligter|counterparty(?: name)?|payee(?: name)?|beneficiary(?: name)?|payer ?\/ ?payee)$/;
/** An amount, a price or a count tells no case, however many different ones there are. */
const AMOUNT_NAME = /(^|[^a-z])(amount|price|cost|value|total|sum|quantity|qty|weight|score|rating|duration|age|percent|betrag|preis|kosten|summe|menge|wert|gewicht|dauer|alter|montant|prix|importe|precio|eur|usd|gbp|chf)([^a-z]|$)/;
/** Whether a column is named for an amount, a price or a count ("Total cost"). */
export const amountNamed = (name: string) => hinted(name, AMOUNT_NAME);
/** Round LM-C102: nor does a part of a time ("hour" of a table of flights, of which many follow each other), how far or how fast; the day alone is what a timeline goes by. */
const PART_OF_TIME = /(^|[^a-z])(year|month|week|weekday|day|hour|minute|second|jahr|monat|woche|tag|stunde|distance|speed|temperature|delay)$/;
/** Round LM-C196: "Year", "Month", "Quarter", "Period": what a table sorted by time goes through. */
export const partOfTimeNamed = (name: string): boolean => hinted(name, PART_OF_TIME) || hinted(name, /(^|[^a-z])(?:quarter|quartal|trimestre|period|periode|fiscal|kw|calendar)([^a-z]|$)/);
/**
 * Round LM-C102: whether a column holds what was measured ("258", "22.59"): numbers, most of them broken or many different
 * ones. As the step it would make each of them one of its own, thousands in a sensor's table. The number of an order is no
 * measurement.
 */
export function measures(rows: readonly string[][], index: number, name: string): boolean {
  if (caseNamed(name) || subjectNamed(name)) return false;
  const values = rows.map(row => (row[index] ?? "").trim()).filter(Boolean), numbers = values.filter(value => /^[-+]?\d+(?:[.,]\d+)?(?:e[-+]?\d+)?$/i.test(value));
  if (values.length < 20 || numbers.length < values.length * 0.9 || stepNamed(name) && !numbers.some(value => /[.,]/.test(value))) return false;
  return numbers.filter(value => /[.,]/.test(value)).length >= values.length * 0.5 || new Set(numbers).size > 60;
}
/** Round LM-C91: what is bought, looked at or stored ("product_id" of a shop's clicks beside "user_session"): it comes back, too, but other steps' cases are told by their own id. */
const THING_NAME = /(^|[^a-z])(product|produkt|category|kategorie|article|artikel|sku|material|store|filiale|warehouse|lager)([^a-z]|$)/;
/** Round LM-C196: a "Warehouse task" or a "Material request" is no warehouse and no material: the terminals it was done at were the cases. */
const TASK_NAME = /(?:task|order|transfer|movement|request|requisition|ticket|job|claim|return|auftrag|umlagerung|anforderung|bestellung|reklamation)$/;
/** Round LM-C339: the number of what is sold or declared, of which many cases have the same ("Warennummer" of three goods beside the "MRN" of 70 customs declarations). */
const GOODS_NUMBER = /^(?:waren|artikel|material|produkt|sach|teile|zolltarif|item|article|product|material|part|commodity|tariff|hs)[ _-]?(?:tarif)?(?:nr|no|num|number|nummer|code)\.?$/;
const thingNamed = (name: string) => hinted(name, THING_NAME) && !TASK_NAME.test(folded(name).trim());
const taskNamed = (name: string) => hinted(name, THING_NAME) && TASK_NAME.test(folded(name).trim());
/**
 * Round LM-C212: a parcel tracker's "tag" is its step ("InTransit", "Delivered") and its "message" the sentence to it, one a town
 * ("Departed facility in Lyon"). Elsewhere a tag is the program that wrote a line.
 */
const TAG_NAME = /^(?:checkpoint|tracking|shipment)?[ _-]?tag$/, TRACKED = /track|checkpoint|shipment|parcel|courier|carrier/;
/** Round LM-C113: who speaks in a chat's messages ("sender_type": visitor, bot, agent), the step where nothing else tells one. */
const SPEAKER = /^(?:sender|author|speaker|participant|message|actor|from|user)[ _-]?(?:type|role|kind)$|^role$/, SPOKEN = /^(?:(?:message|chat)[ _-]?)?(?:message|text|body|content|utterance|transcript|nachricht)$/;
/** Values that read as numbers of something ("REQ-001", "PO 4711"). */
const NUMBERED = /^\p{L}{1,8}[-_ /]?\d{2,}$/u;
/** Round LM-C332: a parcel's number as every post office writes it ("QB123456789BR"): under "Objeto", a word nobody knew, the parcels were no cases and the sorting offices were. */
const PARCEL_NUMBER = /^[A-Z]{2} ?\d{3} ?\d{3} ?\d{3} ?[A-Z]{2}$/;
/** Round LM-C134: "DECISION_CODE" says which kind of row it is, and "Description" what was done ("Draft complaint"): rows sorted by time hold the same one for a while, and were its cases. */
const SAYS_WHAT = /(^|[^a-z])(?:(?:decision|status|event|action|step|reason|result|activity|scan|movement|transaction)[ _-]?(?:code|cd)|description|beschreibung|descripcion|descrizione|descricao)$/;
/** Round LM-C134: half of a person's name ("Last Name" beside "Username"). */
const NAME_PART = /^(?:last|first|middle|family|given|sur|fore)[ _-]?name$|^(?:nachname|vorname|prenom|apellidos?|cognome|achternaam|voornaam)$/;
/** Round LM-C141: the "Subject" of a clinical trial is a person by their number ("101-014"), that of a mail its title. */
const trialSubject = (rows: readonly string[][], column: ColumnProfile) => /^subject$/i.test(column.name.trim()) && rows.every(row => /^[\w-]*\d[\w-]*$|^$/.test((row[column.index] ?? "").trim()));
/** Round LM-C93: whether a column is named for what a process is about, and whether nearly all its values are numbered. */
const aboutSubject = (name: string) => hinted(name, SUBJECT_HINT) || SUBJECT_ABROAD.test(folded(name).trim());
export const subjectNamed = (name: string) => aboutSubject(name);
export const numberedValues = (rows: readonly string[][], index: number) => { const values = rows.map(row => (row[index] ?? "").trim()).filter(Boolean); return values.length > 0 && values.filter(value => NUMBERED.test(value)).length >= values.length * 0.9; };
/** Round LM-C96: "ch_3PqLk2eZvKYlo2C0", "txn_1NZq…": the ids a web service gives its records, whatever the column is called. */
const SERVICE_ID = /^[a-z]{2,8}_(?=[a-z\d]*\d)[a-z\d]{8,}$/i;
export const servedIds = (rows: readonly string[][], index: number) => { const values = rows.map(row => (row[index] ?? "").trim()).filter(Boolean); return values.length > 0 && values.filter(value => SERVICE_ID.test(value) || UUID.test(value)).length >= values.length * 0.9; };
/** Round LM-C246: times as long as something took ("0.08:30:00", "1:05", "2d 03:10:00"): each would be a step of its own (the "Duration" of AVEVA PI's event frames, beside their "Template"). */
const LONG = /^(?:\d+(?:\.|d(?:ays?)?,? ?| days? ))?\d{1,4}:\d{2}(?::\d{2}(?:[.,]\d+)?)?$/i;
const howLong = (rows: readonly string[][], index: number) => { const values = rows.map(row => (row[index] ?? "").trim()).filter(Boolean); return values.length > 0 && values.every(value => LONG.test(value)); };
const UUID = /^\{?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\}?$/i;
/** Round LM-C322: the address of a wallet or the hash of a transaction, as block explorers export them: "To" was the step of a token's way, and 120 wallets its steps, beside the "Method" ("Mint", "Match Orders"). */
const HEX_ADDRESS = /^(?:0x[0-9a-f]{16,}|(?=.*\d)(?=.*[a-f])[0-9a-f]{32,})$/i;
// Round LM-C216: not the "Fire Prevention District" of a fire department's calls.
// Round LM-C67: "State" (Azure DevOps' revisions, beside a "Reason" for each) and "Stage" as well as "Status".
// Round LM-C234: "actcod", "lodnum" and "usr_id", as the warehouses of Blue Yonder (RedPrairie) shorten them.
const ACTIVITY_HINT = /(^|[^a-z])(state|stage|phase)([^a-z]|$)|(?:^|_)act_?cod(?:e)?$|activ|aktiv|task|(?<!pr)event|step|schritt|action|operation|status|tatig|ereignis|name/;
/**
 * Round LM-C69: what a step is called in more languages ("Činnost", "İşlem", "Tevékenység", "作業", "活动"). In those the
 * column of who did it was taken for the step, as neither was known and names are the longer texts.
 */
const STEP_WORD = /(^|[^a-z])(arbeitsgang|aktion|andamento|movimentacao|tramitacao|(?:proces|werk)?stap|processtap|proces?steg|procestrin|cinnost|ukon|krok|udalost|czynnosc|zdarzenie|islem|adim|asama|faaliyet|tevekenyseg|muvelet|lepes|esemeny|vaihe|tapahtuma|toimenpide|handelse|aktivitet|haendelse|attivita|evento|atividade|etapa|fase|etape|evenement|statut|statuto|estado|situacao|stato)([^a-z]|$)|действие|операция|этап|событие|作業(?!者|員|班)|工程(?!师|師|員)|処理(?!者)|活动|活動|操作(?!人|员|員|者)|步骤|步驟|环节|事件|활동|작업(?!자)|단계|ενεργεια|δραστηριοτητα|βημα|σταδιο|κατασταση|إجراء|نشاط|خطوة|مرحلة|حالة|פעולה|שלב|סטטוס|אירוע/;
/** Round LM-C137: how far the work is, or whether it is done, where a column called "Bearbeitung" says that. */
const WORK_STATE = /^\W*(ja|nein|offen|neu|laufend|lauft|aktiv|begonnen|gestartet|beendet|abgeschlossen|erledigt|fertig|wartet|wartend|zuruckgestellt|storniert|abgebrochen|manuell|automatisch|in (bearbeitung|arbeit|prufung)|nicht .*)\W*$/;
/** Round LM-C69: and who did it. Round LM-C114: "Quittiert von", "Ändrad av", a "Rep Name". Round LM-C70: "Gewijzigd door", "Geändert von", "Modifié par", Maximo's "CHANGEBY". Round LM-C113: "Ausgeführt von", "Freigegeben von". Round LM-C115: "Referent", vTiger's "Whodid", "Кем изменено". Round LM-C245: Nuxeo's "principalName". */
const PERSON_WORD = /^principal[ _-]?name$|(^|[^a-z])(zpracoval[a]?|zpracovatel|resitel|provedl[a]?|kullan[iı]c[iı]|sorumlu|personel|ugyintezo|felhasznalo|felelos|kasittelija|kayttaja|vastuuhenkilo|tech|technician|technologist|technicien|technicus|techniker|tecnico|monteur|werker|sachbearbeitung|officer|dispatcher|supervisor|driver|fahrer|referent|whodid|creator|usr?nam|uname|erlnam|qname)([^a-z]|$)|кем (?:изменен|создан|выполнен|обработан)|(^|[^a-z])(door|durch|par|av|af)$|(^|[^a-z])(?:sales[ _-]?)?rep(?:[ _-]?name)?$|(^|[^a-z])(?!kopiert|importiert|exportiert)[a-z]+iert von$|(^|[^a-z])(?!verschoben|umgezogen)(ge|be|er|ver|ent|an|auf|aus|ab|durch|ein|frei|fertig|uber|unter|vor|zu)[a-z]+(t|en) von$|(chang|updat|creat|modifi|enter|approv|mod|upd|chg|crt)(e|ed|y)?by$|исполнитель|виконавець|користувач|відповідальн|пользователь|сотрудник|работник|оператор|менеджер|специалист|ответственныи|担当|کارشناس|کاربر|مسئول|操作人|操作员|操作員|操作者|作業者|更新者|処理者|登録者|承認者|修改人|更新人|审批人|处理人|處理人|负责人|負責人|经办人|經辦人|담당자|사용자|작업자|χρηστη|υπαλληλο|χειριστη|υπευθυνο|موظف|مستخدم|منفذ|مسؤول|ผู้ดำเนินการ|ผู้รับผิดชอบ|ผู้ใช้|ผู้อนุมัติ|พนักงาน|เจ้าหน้าที่|עובד|משתמש|מבצע/;
/** Round LM-C220: the third of "Was", "Wann", "Wer" over a list kept by hand, and "Wer hat es gemacht", "Qui", "Quién", "Quem", "Chi", "Kto", "Kdo", "Vem", "Hvem", "Kuka", "Кто"; not "Wer zahlt" or "Qui paie", who is a customer. */
const ASKS_WHO = /^(?:wer|qui|quien|quem|chi|kto|kdo|vem|hvem|kuka|kim|ki|кто|хто)(?: (?:hat|macht|machte|war|ist dran|bearbeitet|erledigt|a|fait|lo|la|fez|fatto|ha|zrobil|udelal|har|gjorde|yapti|csinalta|сделал)(?: .*)?)?\??$/;
/** Round LM-C337: who did it in the activity report of an equipment register (Snipe-IT) and the like, beside the "Target" a laptop went to. */
const ADMIN = /^(?:admin(?:istrator)?|administrateur|administrador[a]?)(?:[ _-]?(?:name|user))?$/;
/** Round LM-C220: "MA" (Mitarbeiter), "Sachb.", "verantw.", "Bearb.", "zust.". */
const CUT_SHORT = /^(?:ma|mitarb|sachb|sachbearb|bearb|verantw|zust)(?:\.|\.?[ _-]?(?:kurzel|name))?$/;
/** "Wie" is who in Dutch and how in German: the headings beside it tell. */
const dutchWho = (names: readonly string[], name: string) => /^wie\??$/i.test(name.trim()) && names.some((other) => /^(?:wat|wanneer)\??$/i.test(other.trim()));
/** Round LM-C118: "Opérateur", "Saisi par", "Chargé de clientèle", "Atendido por", "Addetto", "Erfasser", "Disponent". */
const PERSON_CALLED = /(^|[^a-z])(?:operateur|operatrice|operador[a]?|intervenant[e]?|conseiller|conseillere|vendeur|vendeuse|preparateur|preparatrice|collaborateur|collaboratrice|acteur|redacteur|redactrice|controleur|charge[e]? (?:de|d'|du)|vendedor[a]?|encargad[oa]|tramitador[a]?|colaborador[a]?|addett[oa]|utente|bearbetare|utforare|medarbeider|betjent|erfasser|ersteller|disponent|verkaufer|prufer|referente|gestor[a]?)([^a-z]|$)|(^|[^a-z])[a-z]+(?:ad|id)[oa] por$|(^|[^a-z])[a-z]+(?:at|it|ut)[oa] da$/;
/** Round LM-C117: in more languages ("Wykonał", "Spracoval", "Izvršio", "Realizado por", "Eseguito da", "Yapan", "Végezte"). */
const PERSON_ABROAD = /(^|[^a-z])(?:wykonal[a]?|wykonawca|(?:z)?realizowal[a]?|zatwierdzil[a]?|zarejestrowal[a]?|wprowadzil[a]?|prowadzacy|opiekun|serwisant|technik|odpowiedzialn[ya]|vykonal[a]?|spracoval[a]?|schvalil[a]?|izvrsi(?:o|la)|obradi(?:o|la)|odobri(?:o|la)|serviser|yapan|onaylayan|islemi yapan|tekija|hyvaksyja|vegezte|jovahagyta|rogzitette)([^a-z]|$)|(^|[^a-z])(?:realizad|ejecutad|executad|hech|feit|alterad|modificad|cread|criad|registrad|aprobad|aprovad|atendid|procesad|processad|revisad|autorizad)[oa] por$|(^|[^a-z])(?:eseguit|modificat|creat|inserit|approvat|gestit|lavorat|registrat|autorizzat|redatt|svolt|fatt|chius|apert|verificat|pres[oa] in caric)[oa] da$|(^|[^a-z])(?:efectuat|operat|executat|aprobat|modificat|procesat|creat|inregistrat)a? de$|(^|[^a-z])(?:wykonan|utworzon|zatwierdzon|zmienion)[eay] przez$/;
/**
 * Round LM-C117: Cerner's "ACTION_PERSONNEL_ID", an Italian tender's "RUP".
 * Round LM-C107: "CareProvider" of an emergency department, the "Kürzel" of who worked on a sample, a permit's "Instructeur".
 * Round LM-C88: a hospital's and an office's columns ("Maßnahme" beside "Arzt"): the doctors were taken for the steps, as
 * neither name was known.
 */
const CARE_STEP = /(^|[^a-z])(ma(ß|ss)nahme|behandlung|leistung|prozedur|untersuchung|therapie|procedure|treatment|intervention|examination|soin|acte|tratamiento|procedimiento|trattamento|behandeling|verrichting|handling|what happened)([^a-z]|$)/;
const CARE_PERSON = /(^|[^a-z])(care[ _-]?provider|(?:order|ordering|admit|admitting|attending|referring|rendering|prescribing|treating)[ _-]provider|personnel|prsnl|rup|kurzel|instructeur|interviewer|arzt|(ae|a)rztin|behandler|pfleger|pflegekraft|therapeut|zustandig(er)?|verantwortlich(er)?|medecin|infirmier|infirmiere|medico|enfermera|enfermero|arts|verpleegkundige|dokter)([^a-z]|$)/;
/** Round LM-C69: SAP's columns that say in a code what was done (a movement type, a transaction), read where no text does.
 * Round OV: the movement type before the transaction it was booked in ("MIGO" for every receipt and its return alike). */
const SAP_STEP = /^(bwart|vgabe|bewtp|tcode)$/;
/** Round LM-C164: the transactions a user of SAP called up, by their codes ("ME21N", "/SCWM/MON"): a few, each on many rows. */
const SAP_CALL = /^(?:sap[ _-]?)?(?:t[ _-]?code|(?:transaction|transaktions?|transaccion|transacao|transazione)(?:[ _-]?code)?)$/, SAP_CODE = /^(?:\/[A-Z\d]+\/)?[A-Z][A-Z\d_]{1,19}$/;
/** Round LM-C165: where a user sat, not what the transaction was for. */
const SAP_PLACE = /^(?:terminal|terminalname|term|host|server|client|instance|instanz|ip|ip[ _-]?(?:address|adresse)|computer|report|program|programm|session|mandant|mandt)$/;
const sapTransactions = (columns: readonly ColumnProfile[], rows: readonly string[][]) => columns.find(({ name, index, distinct, filled }) => {
  if (!SAP_CALL.test(folded(name).trim()) || distinct < 2 || distinct * 5 > filled || filled < rows.length * 0.8) return false;
  const codes = new Set(rows.map(row => (row[index] ?? "").trim()).filter(Boolean));
  return [...codes].every(code => SAP_CODE.test(code)) && [...codes].filter(code => /\d/.test(code)).length * 2 >= codes.size && !numberedValues(rows, index);
});
/** Round LM-C108: the status a change document or JCDS sets ("I0002"), rather than the transaction it was set in. */
const SAP_STATUS = /^(stat|statu|jstat|estat)$/;
/** Round LM-C108: what a workflow engine calls its steps (jBPM's "nodeName" beside "nodeType", round LM-C114: Camunda 8's "flowNodeName" beside "flowNodeId"), no computer. */
const FLOW_NODE = /^(?:flow[ _]?)?node[ _]?(name|label)$/i, FLOW_NODE_BESIDE = /^(?:flow[ _]?)?node[ _]?(type|(?:instance[ _]?)?id|instance[ _]?key)$/i;
const flowNode = (name: string, names: readonly string[]) => FLOW_NODE.test(name.trim()) && names.some(other => FLOW_NODE_BESIDE.test(other.trim()));
/** Round OQ: an address of the internet, in either form. */
const IP_ADDRESS = /^(?:\d{1,3}(?:\.\d{1,3}){3}|(?=.*::|(?:.*:){7})[0-9a-f:.]+)$/i;
// Round LM-C105: "STC_EFF_DT" of a claims file, "ts_ms" and "event_ts_utc" of a log's messages.
const TIME_HINT = /^clock$|time|zeit|date|datum|stamp|when|fecha|tijd|heure|epoch|created|updated|(^|[^a-z])at$|(^|[^a-z])(ts|dt|dttm|dts)([^a-z](ms|us|ns|s|sec|secs|millis|utc|gmt|local))?$/;
// Round LM-C67: "Time Out", "outtime", "Departure", "Date exited" beside when it was entered.
// Round LM-C39: "Bis" ("Von;Bis" of a timesheet), "until", "erledigt": the earlier "Von" had become the timestamp.
// Round LM-C95: when a row was last changed ("Last Modified" of Salesforce's opportunity history, beside "Close Date").
const CHANGED_HINT = /(^|[^a-z])(modified|changed|edited|geandert|modifie|modificado|modificato|gewijzigd)([^a-z]|$)/;
// Round LM-C101: a ship's "ATA" and "ATD", when it did arrive and depart, beside "ETA" and "ETD", when it was to.
// Round LM-C145: "处理时间", when an office's step was dealt with, beside "接收时间", when it came in.
// Round LM-C111: "Closed date" of a task beside "Received date".
// Round LM-C268: "Fertig" beside "Begonnen": the starts were taken for the times of the steps, and how long each took was not known.
const END_HINT = /(^|[^a-z])closed([^a-z]|$)|(^|[^a-z])atd$|(^|[^a-z])(afgerond|voltooid|beeindigd|avslutad|avsluttet|afsluttet)([^a-z]|$)|end|complete|finish|stop|ende|abschluss|erledigt|until|(^|[^a-z])bis([^a-z]|$)|(^|[^a-z])out([^a-z]|$)|outtime|depart|abfahrt|discharg|(^|[^a-z])exit|abmeld|(^|[^a-z])(fin|fine|einde|slut|koniec|zakonczeni[ea]|termino|log[ -]?out|check[ -]?out)([^a-z]|$)|(^|[^a-z])(fertig(?:gestellt)?|abgeschlossen|done(?![ _-]?by)|termine|finalizad[oa]|terminad[oa]|concluid[oa]|completat[oa]|terminat[oa]|finit[oa]|gereed|klaar|zakonczono|ukonczono|dokonceno)([^a-z]|$)|(?:处理|办理|審批|审批|完成|结束|結束)(?:时间|時間|日期)|(?:完了|終了|処理)(?:日時|時刻|日)/;
// Round LM-C7: a plan beside the facts ("Planned End" before "Actual End", "Due date", "Soll-Ende"): the log is what
// happened, so a planned, scheduled or due time is taken only when no other column reads as dates.
// Round LM-C101: "CRS_DEP_TIME", the timetable's of US flights. Round LM-C235: "Basic fin. date" and "Eckendtermin" of an SAP order.
// Round LM-C239: when an invoice is to be paid or an order is wanted, as other languages say it ("Fälligkeitsdatum", "Gewenste leverdatum", "Förfallodatum", "Échéance").
// Round LM-C241: the "Streefdatum" of a Dutch ticket, and the dates of the sprint a story is in ("Iteration Start"), which are nothing done to it.
// Round LM-C277: "Promised for", when an optician said the glasses would be ready, was a step most orders "went through" and many ended with.
// Round LM-C242: "completeAfterTime" and "completeBeforeTime", the window a delivery is promised in (Onfleet).
// Round LM-C278: "Klart senast" of a Swedish landlord's repairs, "Svar senest", "Määräaika"; "Senast ändrad" is when something last happened.
// Round LM-C298: "Agreed arrival" of a callout is what was agreed, "Price agreed" and "Agreed on" that it was.
// Round LM-C330: a port call's "ETB" (when the ship was to berth), "ETC" (to be done loading) and "ETS" (to sail), and "ETA Pilot Station": every ship "went through ETB". "ETA updated" is something done.
// Round LM-C379: "EDD" of a ward book, when a patient is expected to go home, and "Date Required" of a site's questions: each was a step every case went through.
const PLANNED_HINT = /[a-z][ _-](?:senast|senest)$|^(?:agreed|vereinbart(?:e[rs]?)?)[ _-](?!on$|at$|by$|am$|price|terms|amount|preis)[a-z]|maaraaika|maarapaiva|viimeistaan|streefdatum|liefertermin|forvent(?:et|ede)|forvantad|(?:^|[^a-z])estimad[oa](?:[^a-z]|$)|(?:^|[^a-z])best[ _-]before|mindesthaltbar|(?:^|[^a-z])promised?(?:[^a-z]|$)|(?:^|[^a-z])(?:need(?:ed)?|want(?:ed)?)[ _-](?:by|on|for|until|date)|zugesagt|versprochen|toegezegd|beloofd|(?:^|[^a-z])prometid|(?:^|[^a-z])(?:complete|deliver|arrive|pick ?up|ship)[ _-]?(?:after|before)(?:[^a-z]|$)|(?:^|[^a-z])(?:iteration|sprint)[ _-](?:start|end|begin|finish)|(^|[^a-z])crs[ _]|(^|[^a-z])et(?:[a-d]|s)$|(?:^|[^a-z])et[abd][ _-](?!updat|chang|confirm|sen[dt]|given|revis|receiv)[a-z]|plan|schedul|(?:^|[^a-z])sched(?:[^a-z]|$)|target|(^|[^a-z])(due|limit)([^a-z]|$)|(?:date|fecha|data)[ _-](?:limite?|tope|butoir)|(?:^|[^a-z])(?:delai|plazo)(?:[^a-z]|$)|expected|(?:^|[^a-z])(?:anticipated|projected|voraussichtlich\w*)(?:[^a-z]|$)|(?:^|[^a-z])proposed[ _-](?:start|begin|end|finish|completion|close|closing|delivery|arrival|departure|opening)(?:[^a-z]|$)|required?[ _-]?(?:date|by|on|delivery|ship)|[a-z][ _-]by[ _-]?date$|estimat|forecast|deadline|soll|geplant|frist|gepland|previst|prevu|^sched[ .]|^bas(?:ic|\.)?[ _]?(?:start|fin)|(?:^|[^a-z])date[ _-](?:required|needed|wanted)$|^e[cd]d$|^eck(?:start|end)|^g[ls]trp$|^req(?:uired|\.)?[ _](?:start|end)|fallig|faellig|gewunscht|wunsch(?:datum|termin|liefer)|gewenste?[ _]|vervaldat|forfall|echeance|scadenza|vencim|(?:^|[^a-z])requested[ _-](?:start|begin|end|finish|completion|delivery|arrival|departure|pick[ _-]?up|ship(?:ping|ment)?|dispatch|collection)(?:[^a-z]|$)/;
// Round LM-C68: names of a kind of happening ("history_type", "Segment Type", "ACTION_CODE"): surer than "name" alone.
// Round LM-C145: a warehouse's "Work type" beside the "Location" it was done at (Dynamics 365).
// Round LM-C132: "Encounter Type" beside the "Form" filled in (OpenMRS).
// Round LM-C71: a warehouse's "TRAN_TYPE" and "TRAN_DESC", a conversation's "part_type".
// Round LM-C134: "Vorgangscode", "Bewegungsschlüssel": an office's or a laboratory's steps in numbers.
// Round LM-C238: "Buchungsart" of a time clock ("Kommen", "Pause Beginn"), "Buchungstext" of a bank ("KARTENZAHLUNG").
const EVENT_KIND = /buchungs(?:art|typ|text)$|(^|[^a-z])(?:milestone|op|opn|oper|operation|stage|phase|step)[ _-]?(?:code|cd|desc|descr|description|name|nm|txt)$|(?:vorgangs?|schritt|ereignis|aktivitats|aktions|bewegungs|prozess|arbeitsgang|meldungs|tatigkeits)[ _-]?(?:code|schlussel|kz)$|(^|[^a-z])(history|event|action|activity|segment|part|tran|trans|transaction|txn|movement|encounter|outcome|intake|disposition)[ _-]?(type|kind|name|code|desc|description)$|^work[ _-]?type$/;
/** A number that says of which kind a row is ("PostHistoryTypeId", "status_id"). */
const KIND_CODE = /(^|[^a-z])milestone[ _-]?(?:code|cd)$|(?:vorgangs?|schritt|status|ereignis|aktivitats|aktions|bewegungs|prozess|arbeitsgang|meldungs|tatigkeits)[ _-]?(?:code|schlussel|kz)$|(^|[^a-z])(type|kind|status|state|stage|step|event|action|activity|operation)([ _-]?(id|code|no|nr))?$/;
/** A column of what a value became ("List After" beside "List Before", "New status" beside "Old status"). */
const AFTER_NAME = /(^|[^a-z])(after|new|neu)([^a-z]|$)|^to[ _-](state|status|stage|list|phase)$|^(transitioned|moved|changed)[ _-]to$/;
/** Round LM-C106: who did a step where no person is named: a crew, a team, a department. "Material Group" is none. */
const TEAM_WORD = /(^|[^a-z])(teams?|crew|gang|squad|department|dept|division|abteilung|arbeitsgruppe|kolonne|schicht|afdeling|ploeg|equipe|service(?![ _-]?(?:desc|name|type|plan|id|area|level))|departamento|setor|reparto|ufficio|avdelning|afdeling|avdeling|dzial|отдел)([^a-z]|$)|^(assignment|assigned|support|work|working|user|resolver)?[ _-]?(group|queue)$|^gruppe$|отдел/;
/** Round LM-C184: the companies that each do some of a case's steps ("provider" of an aircraft's turnaround). One that stays through each case is whose case it is. */
const COMPANY_WORD = /(^|[^a-z])(?:service[ _-]?)?(?:provider|contractor|subcontractor|carrier|dienstleister|spediteur|prestataire|transporteur|proveedor|transportista|fornitore|leverancier|leverandor|firma|unternehmen|company|empresa|entreprise|societe|azienda|impresa|ditta|bedrijf|foretag|virksomhed|yritys|sirket|spolecnost|ceg)$/;
/** Whether a column is named for the company that carries things, which does one part of the way. A contractor does the work that is asked for. */
export const carrierNamed = (name: string): boolean => hinted(name, /(^|[^a-z])(?:carrier|courier|haulier|spediteur|spedition|transporteur|transportista|vervoerder|corriere)$/);
/** Round LM-C239: the id of what an entry of an audit log is about. */
const AUDITED = /^(?:resource|object|target|entity|record|document)[ _-]?(?:id|uuid|guid|key)$/;
/** Round LM-C165: the hours a shift has ("Früh", "Nachtschicht", "Late shift"), rather than its people ("Schicht A"); and cases that are people themselves. */
const SHIFT_TIME = /^(?:fruh|spat|nacht|tag|mittel|morning|early|day|late|evening|afternoon|night|matin|apres-midi|soir|nuit|manana|tarde|noche|mattina|pomeriggio|notte|vroeg|laat|dag|avond)(?:[ -]?(?:schicht|dienst|shift|turno|poste|equipe))?$/;
const PERSON_CASE = /patient|applicant|candidate|bewerber|visitor|besucher|guest|(?:^|[^a-z])gast|customer|kunde|student|passenger|caller/;
/** Round LM-C144: where work is done, for want of who did it; and what a pipeline runs in its stages. */
const STATION = /^(?:work[ _-]?|arbeits)?(?:stations?|cent(?:er|re)|cell|bench|platz)(?:[ _-]?name)?$|^units?$/, UNIT_OF_AMOUNT = /^(?:pcs?|pieces?|ea|each|k?g|mg|lbs?|oz|t|m?l|c?m|mm|m[23²³]|st(?:k|ck|ück)?|h|hrs?|hours?|min|days?|%|eur|usd|gbp|box|boxes|pallets?)\.?$/, JOB_NAME = /^(?:job|task|build)(?:[ _-]?name)?$/;
/** Teams at most, and rows of ten that must name one. */
const TEAMS = 40, TEAM_ROWS = 0.7;
const MAKER = /^(?:maker|inputter|preparer)(?:[ _-]?(?:id|name|user))?$/, CHECKER = /^(?:checker|authori[sz]er|approver|reviewer)(?:[ _-]?(?:id|name|user))?$/;
/** A number that stands for a person ("Personalnr.", "Employee ID", "Operator No"). Round LM-C143: a "Caseworker ID" is no case, for all its name. */
const PERSON_NUMBER = /personal[ _-]?(nr|nummer|no)|(^|[^a-z])(user|employee|staff|operator|agent|(?:case|social)?[ _-]?worker|case[ _-]?(?:manager|handler|officer|owner)|personnel|clinician|nurse|performer)[ _-]?(id|no|nr|num|number)([^a-z]|$)/;
/** Round LM-C328: and by what they do, where no column names them: an interviewer, inspector or technician that is only "1417". The number may stand under the bare word. */
const STAFF_NUMBER = /^(?:interviewer|inspector|examiner|assessor|technician|engineer|mechanic|analyst|reviewer|approver|cashier|clerk|picker|packer|tester|adjuster|dispatcher|therapist|surveyor|techniker|prufer|sachbearbeiter|mitarbeiter|technicien|enqueteur|enquetrice|inspecteur|tecnico|entrevistador|inspetor|ispettore)[ _-]?(?:id|no|nr|num|number|code|#)?$/;
/** Round LM-C135: SAP's personnel number and the badge scanned at a machine, where no other column says who it was. */
const BADGE = /^pernr$|(^|[^a-z])badge([ _-]?(id|no|nr|num|number))?$/;
/** Round LM-C210: a public servant in Portuguese, and a computer in it and in Spanish: by its values. Round LM-C211: who waits on a table, and a computer everywhere else. */
const SERVANT = /^servidor[a]?(?: responsavel)?$|^server(?: name)?$/;
/** Round LM-C135: who did a step beside whom it was given to ("Completed By" beside "Assigned To"). */
/** Round LM-C238: "User name" beside a "Hostname": who sat at the computer an alert came from, not who looked into it. */
const AT_COMPUTER = /^(?:(?:logged[ _-]?(?:in|on)|local|affected|target)[ _-]?)?user(?:[ _-]?name)?$/;
/** Names that end in who did it: "Brought by", "Apporté par", "Gemeldet von". */
const BY_WHOM = /[a-z]{3}[ _-](?:by|par|por|von|durch|da|door|av|af|przez)$/;
const GIVEN_TO = /^assign(?:ed(?:[ _-]?to)?|ee)$/, DONE_BY = /^(?:completed|done|performed|finished|executed|signed[ _-]?off|erledigt|ausgefuhrt)[ _-]?(?:by|von|durch)$/;
const TOOK_ON = /^(?:(?:task|work[ _-]?item|activity|step|actual)[ _-]?owner|(?:claimed|accepted|taken)[ _-]?by)$/;
/** Who did a step, rather than who a case belongs to ("create_by" beside "owner"). Round LM-C210: and "Ausgeführt von" beside the "Mitarbeiter" whose leave it is. */
const DOER_HINT = /(^|[^a-z])by$|(^|[^a-z])(?:approver|reviewer|processor|examiner)([^a-z]|$)|edby(id)?$|perform|actor|author|updater|[a-z]{3}(?:t|en|e|d|[oa]|[ny]) (?:von|durch|par|door|por|da|przez|av|af)$/;
/** Round LM-C139: "aktion" of "Aktion am" and of "Aktion von", what stands beside a step for when it was done and by whom. */
const WHEN_OF = /[ _-](?:am|at|on|date|datum|time|zeit|zeitpunkt|timestamp|le|el|il|em|op)$/, WHO_OF = /[ _-](?:von|durch|by|door|par|por|da|av|af|user|benutzer)$/;
const beside = (name: string, ending: RegExp): string => { const own = folded(name).trim(); return ending.test(own) ? own.replace(ending, "") : ""; };
const looksDated = (name: string) => WHEN_OF.test(folded(name).trim());
/** "transaction" of "TransactionType" and of "Transaction Date". */
const stem = (name: string): string => folded(name).replace(/[ _-]?(?:type|kind|name|code|desc|description|date|time|timestamp|datetime|at|on)$/, "");
/** Whether a column name says it holds a plan ("Planned Start", "Due date", "Soll-Beginn"), not what happened. Round LM-C324: "proposed_end_date" of a permit for street works. */
export const plannedColumnName = (name: string): boolean => {
  if (!hinted(name, PLANNED_HINT)) return hinted(name, DO_BY);
  // Round LM-C290: "Estimate approved" and "Care plan signed" were done; also where the words are written together ("EstimateApprovedAt").
  const apart = folded(name.replace(/([a-z\d])([A-Z])/g, "$1 $2")), rest = withoutDonePlans(apart);
  return rest === apart || PLANNED_HINT.test(rest) || hinted(name, DO_BY);
};
/** Round LM-C117: what did happen beside its plan ("Ist-Lieferung" beside "Lieferdatum", "Actual Delivery" beside "Delivery Date"). */
const ACTUAL_HINT = /^(?!.*(?:start|begin|departure|inizio|debut|anfang)).*(^|[^a-z])(actual|ist|tatsachlich\w*|effective|effettiv[ao]|reell?e?|real)([^a-z]|$)/;
// Round LM-C67: names written together ("CreatedById", "actor_login"), and a hospital's staff.
// Round LM-C340: a bank's "MAKER_ID" and "CHECKER_ID", Temenos' "INPUTTER" and "AUTHORISER": who entered a step, and who let it pass.
// Round LM-C68: a recruiter, a person, a list's member, and the words of more languages.
const RESOURCE_HINT = /(^|[^a-z])(maker[ _-]?(?:id|name|user|by)|inputter|checker|authori[sz]er|volunteer|benevole|ehrenamtliche[rn]?|vrijwilliger|voluntari[oa]|volontari[oa]|sender|usr|absender|speaker|who|person|initials|member|recruiter|adjuster|assessor|inspector|examiner|grader|clerk|cashier|accountant|buyer|planner|updater|deployer|committer|reviewer|approver|responsible|gestionnaire|responsable|agente|operatore|incaricato|responsabile|responsavel|responsabil|attendant|housekeeper|cleaner|waiter|funcionario|atendente|pracownik|pracovnik|uzytkownik|osoba|handlaggare|ansvarig|anvandare|medarbejder|sagsbehandler|saksbehandler)([^a-z]|$)|behandelaar|[a-z]edby(id)?$|(^|[^a-z])by[ _-]?id$|(^|[^a-z])(actor|author|physician|doctor|nurse|clinician|attending)([^a-z]|$)|user|resource(?![ _]?(?:sub)?type)|ressource|performer|(^|[^a-z])by[._](?:display[ _]?)?(?:name|login|email)$|(^|[^a-z])by$|owner|agent|employee|staff|worker|operator(?!y)|assignee|assigned|handler|bearbeiter|bediener|mitarbeiter|benutzer|sachbearbeiter|medewerker|uitvoerder|usuario|utilizador|empleado|utilisateur|employe/;

/**
 * Round LM-C98: roles without the columns that are empty on nearly every row, whatever their names say (Toggl's "Task",
 * which few use, beside the "Description" of the work).
 * Round LM-C305: and without those of money ("Ticket": "€ 36,15").
 */
export function withoutHollow<Roles extends Partial<Record<string, string>>>(roles: Roles, names: readonly string[], rows: readonly string[][]): Roles {
  if (rows.length < 10) return roles;
  const hollow = (name: string) => { const index = names.indexOf(name); return index >= 0 && (rows.filter(row => (row[index] ?? "").trim() !== "").length < rows.length * 0.1 || inMoney(name, rows, index)); };
  return Object.fromEntries(Object.entries(roles).filter(([, name]) => name === undefined || !hollow(name))) as Roles;
}

/**
 * Round LM-C114: the "resource" of a cloud's audit log is the machine or bucket something was done to, and who did it
 * stands beside it: Google's methodName, resourceName and principalEmail, Azure's "Operation name", "Resource" and
 * "Event initiated by". Null for other tables.
 */
function cloudRoles(names: readonly string[]): CsvRoleColumns | null {
  const find = (pattern: RegExp) => names.find(name => pattern.test(name.trim()));
  const who = find(/(^|\.)principal[ _]?email$|^event initiated by$|^caller$/i), method = find(/(^|\.)method[ _]?name$/i), thing = find(/(^|\.)resource[ _]?name$/i);
  if (who && method && thing) return {caseColumn: thing, activityColumn: method, resourceColumn: who};
  const operation = find(/^operation ?name$/i);
  return who && operation && find(/^resource$/i) ? {activityColumn: operation, resourceColumn: who} : null;
}

/**
 * Round LM-C133: the tables of two workflow engines whose columns are called for what the engine calls them: Oracle's
 * item key (each activity's NOTIFICATION_ID was the case), and Pega's history of a work object, told in pyMessageKey.
 */
function engineRoles(names: readonly string[], rows: readonly string[][]): CsvRoleColumns | null {
  const find = (pattern: RegExp) => names.find(name => pattern.test(name.trim())), filled = (name: string) => rows.every(row => (row[names.indexOf(name)] ?? "").trim() !== "");
  const key = find(/^item[_ ]key$/i), step = find(/^(?:activity[_ ](?:label|name|display[_ ]name)|process[_ ]activity)$/i);
  if (key && find(/^item[_ ]type$/i) && step && filled(key)) return {caseColumn: key, activityColumn: names.find(name => /^activity[_ ](?:label|name|display[_ ]name)$/i.test(name.trim())) ?? step};
  // Round LM-C243: ProcessMaker's list of what was handed to whom, beside each thread's status, and ELO's workflows, whose steps are nodes.
  const task = find(/^tas_title$/i), run = find(/^app_number$/i) ?? find(/^app_uid$/i);
  if (task && run && filled(run)) return {caseColumn: run, activityColumn: task};
  const node = find(/^knoten[ _-]?(?:name|bezeichnung)?$/i), flow = node && names.find(name => /^workflow[ _-]?(?:id|nr|nummer|no)$/i.test(name.trim()));
  if (node && flow && filled(flow) && filled(node)) return {caseColumn: flow, activityColumn: node};
  const of = find(/^pxHistoryForReference$/i), told = find(/^pyMessageKey$/i);
  return of && told && filled(of) && filled(told) ? {caseColumn: of, activityColumn: told} : null;
}

/**
 * Round LM-C306: a clinical study's tables have the same names everywhere (CDISC SDTM): USUBJID is the patient, and each
 * other name begins with the two letters of its table: DSDECOD and DSSTDTC of the disposition, AEDECOD of the adverse
 * events, LBTEST and LBDTC of the lab. It opened by DSCAT, two kinds of rows, instead of by what happened. A table of
 * one row per patient (DM) holds no such step. Null for other tables.
 */
function clinicalRoles(names: readonly string[], rows: readonly string[][]): CsvRoleColumns | null {
  const find = (name: string) => names.find((other) => other.trim().toLowerCase() === name), patient = find("usubjid");
  if (!patient) return null;
  const several = (name: string | undefined) => name !== undefined && new Set(rows.map((row) => (row[names.indexOf(name)] ?? "").trim()).filter(Boolean)).size > 1 ? name : undefined;
  for (const name of names) {
    const table = /^([a-z]{2})(?:st)?dtc$/i.exec(name.trim())?.[1].toLowerCase();
    if (!table) continue;
    const step = several(find(`${table}decod`)) ?? several(find(`${table}test`)) ?? several(find(`${table}trt`)) ?? several(find(`${table}term`)) ?? (table === "sv" ? several(find("visit")) : undefined);
    if (step) return {caseColumn: patient, activityColumn: step, timestampColumn: find(`${table}stdtc`) ?? name};
  }
  return null;
}

/** Whose a case is, many of which one has. */
const OWNER_ID = /customer|client|account|vendor|supplier|partner|company|kunde|lieferant|firma/;

/** Round LM-C336: whether a "Group" is of the blood ("O NEG", "AB+"), not who did a step. */
const bloodGroups = (rows: readonly string[][], index: number): boolean => { const values = rows.map(row => (row[index] ?? "").trim()).filter(Boolean); return values.length > 0 && values.every(value => /^(?:AB|A|B|O|0)[ _-]*(?:Rh[ _-]*)?(?:D[ _-]*)?(?:\+|-|−|pos(?:iti[vf]e?)?|neg(?:ati[vf]e?)?)\.?$/iu.test(value)); };
/** Round LM-C336: what a history's changes were made to, where it says no more of it than that. */
const CHANGED_THING = /^(?:link(?:ed)?(?: (?:to|record|item|entity|object))?|entity|record|item|object|asset|element|target|document|parent)$/;
/** Round LM-C133: "resource" of a payment service's answer says what each record is ("payment" on every row), not who did it. */
const RECORD_KIND = /^(?:payment|order|refund|invoice|customer|subscription|charge|capture|mandate|settlement|shipment|event|ticket|issue|contact|deal|record|item)s?$/i;
function calledForItsKind(names: readonly string[], rows: readonly string[][], column: string): boolean {
  const at = names.indexOf(column), first = (rows[0]?.[at] ?? "").trim();
  return /^(?:resource|object)$/i.test(column.trim()) && RECORD_KIND.test(first) && rows.every(row => (row[at] ?? "").trim() === first);
}

/** Round LM-C243: the column of ids that number the legs of a call or the parts of a case ("Session ID - Sequence No."), and what the whole is called. */
export function sessionOfLegs(names: readonly string[]): {legs: string; session: string} | null {
  for (const legs of names) { const session = /^(.*\S)\s*[-–/]\s*(?:sequence|seq|leg|segment|part|teil|abschnitt)(?:[ _.]*(?:no|nr|num|number|nummer|id|#))?\.?$/i.exec(legs.trim())?.[1]; if (session) return {legs, session}; }
  return null;
}

/**
 * Round LM-C112: "TRANSITION" of an on-call report ("TRIGGERED", "PAGED", "ACKED") is what happened, not whether a step
 * began or ended; and in SAP's document flow every row leads from a document (VBELV) to the one that followed it (VBELN),
 * another one on each row: the case is the one they all follow.
 */
export function withoutOther(roles: CsvRoleColumns, names: readonly string[], rows: readonly string[][]): CsvRoleColumns {
  const cloud = cloudRoles(names);
  if (cloud) return {...roles, ...cloud};
  // Round LM-C113: the column of a job's runs that csv-run-numbers.ts adds last; beside a folder's day the steps are its jobs.
  const runs = names.at(-1) ?? "", [job, run] = runs.split(" + ");
  if (run && names.includes(job) && (run === "run" || names.includes(run)) && new Set(rows.map(row => row[names.length - 1])).size < rows.length) {
    const step = /^(?:folder|\w*[_ ]?table)/i.test(job) ? names.find(name => /^job[_ ]?name$/i.test(name.trim())) : undefined, rest = Object.fromEntries(Object.entries(roles).filter(([, name]) => name !== step)) as CsvRoleColumns;
    return {...rest, caseColumn: runs, ...(step ? {activityColumn: step} : {})};
  }
  const session = sessionOfLegs(names)?.session;
  if (session && session === runs) return {...roles, caseColumn: runs};
  // Round LM-C308: messages that answer each other, by their conversations (reply-threads.ts).
  const talked = conversationRoles(names, rows);
  if (talked) return talked;
  // Round LM-C309: trips, by the places they lead to (trips.ts).
  const trips = tripRoles(names, rows);
  if (trips) return trips;
  // Round LM-C311: a hotel's bookings, by what became of each (bookings.ts).
  if (names.at(-2) === BOOKING_STEP && names.at(-1) === BOOKING_DAY) return {caseColumn: names[0], activityColumn: BOOKING_STEP, timestampColumn: BOOKING_DAY};
  // Round OW: a shop's sales, by whose they are (sales-lines.ts).
  const sales = names.at(-1) === SALE_COLUMN ? salesColumns(names.slice(0, -1), rows.map(row => row.slice(0, -1))) : null;
  if (sales) return {caseColumn: sales.customer, activityColumn: SALE_COLUMN, timestampColumn: sales.date};
  // Round LM-C308: and customers with the days they bought on.
  const bought = names.at(-1) === SALE_COLUMN || names.at(-1) === DID_COLUMN ? purchaseColumns(names.slice(0, -1), rows.map(row => row.slice(0, -1))) : null;
  if (bought) return {caseColumn: bought.customer, activityColumn: names.at(-1)!, timestampColumn: bought.date};
  // Round LM-C325: who signs a document, a row each, by the part each has in it (csv-signers.ts).
  const signers = signerRoles(names, rows);
  if (signers) return {...signers};
  const engine = engineRoles(names, rows) ?? clinicalRoles(names, rows);
  if (engine) return {...roles, ...engine};
  // Round LM-C339: the operations of a plant's orders, by the order (operation-numbers.ts).
  const operations = operationRoles(names, rows);
  if (operations) { const {activityColumn: _, ...rest} = roles; return {...rest, ...operations}; }
  if (roles.resourceColumn && (calledForItsKind(names, rows, roles.resourceColumn) || names.includes(roles.resourceColumn) && kindsOfTasks(rows, names.indexOf(roles.resourceColumn)))) { const {resourceColumn: _, ...rest} = roles; roles = rest; }
  const {lifecycleColumn: lifecycle, ...others} = roles, at = lifecycle === undefined ? -1 : names.indexOf(lifecycle);
  const own = at >= 0 && rows.length >= 3 && /^transition$/i.test(lifecycle!.trim()) && !rows.some(row => LIFECYCLE_VALUE.test((row[at] ?? "").trim()) || stepMark(row[at] ?? "") !== null);
  const flow = names.find(name => /^vbelv$/i.test(name.trim()));
  // Round LM-C113: "task" of ServiceNow's list of SLAs holds the ticket ("INC0010200"), not what was done.
  const task = roles.caseColumn || !roles.activityColumn || !/^(?:task|parent)$/i.test(roles.activityColumn.trim()) ? -1 : names.indexOf(roles.activityColumn!);
  if (task >= 0 && rows.length >= 20 && numberedValues(rows, task)) {
    const distinct = new Set(rows.map(row => (row[task] ?? "").trim())).size;
    if (distinct >= Math.max(10, rows.length * 0.1) && distinct < rows.length) { const {activityColumn: ticket, ...rest} = roles; const sla = names.find(name => /^sla(?:[ _-]?(?:definition|name))?$/i.test(name.trim())); return {...rest, caseColumn: ticket, ...(sla ? {activityColumn: sla} : {})}; }
  }
  // Round LM-C142: nor does a hospital's "Operation" ("OP002427") beside its "Phase", which opened with thousands of steps and the staff for the case.
  const act = roles.caseColumn || !roles.activityColumn ? -1 : names.indexOf(roles.activityColumn);
  if (act >= 0 && rows.length >= 20 && numberedValues(rows, act)) {
    const kinds = (index: number) => new Set(rows.map(row => (row[index] ?? "").trim()).filter(Boolean)).size, ids = kinds(act);
    const step = names.find((name, index) => index !== act && surelyStep(name) && !oldValueColumn(name) && kinds(index) > 1 && kinds(index) * 2 <= ids && !numberedValues(rows, index) && !rows.some(row => looksLikeDate(row[index] ?? "")) && !caseLevelDate(rows, act, index));
    if (step && ids >= 10 && ids <= rows.length * 0.6) { const {activityColumn: number, ...rest} = roles; return {...rest, caseColumn: number, activityColumn: step}; }
  }
  // Round LM-C236: "Action" ("Signed") rather than the sentences under "Activity" that say the same with the names in it.
  const said = roles.activityColumn ? names.indexOf(roles.activityColumn) : -1, short = said < 0 ? null : shortBeside(names, rows, said);
  if (short && !Object.values(roles).includes(short)) return {...roles, activityColumn: short};
  const kept = own ? {...others, activityColumn: roles.activityColumn ?? lifecycle} : roles;
  // "Vorgang" holds what was done ("Ware eingegangen") where its few texts have no number and another column's all do
  // ("Retourennummer"), be it that few of those came back yet.
  if (kept.caseColumn && !kept.activityColumn && rows.length >= 20 && /^(?:vorgang|prozess|process|operation)$/i.test(kept.caseColumn.trim())) {
    const cells = (name: string) => { const index = names.indexOf(name); return rows.map(row => (row[index] ?? "").trim()).filter(Boolean); };
    const done = cells(kept.caseColumn), kinds = new Set(done).size, numbered = (cell: string) => /\d/.test(cell.replace(/^\d\.\s+(?=\p{L})/u, "")); // Round LM-C349: "2. Mahnung" is a step too: a list of invoices opened with the "Vorgang" for the case and as many steps as invoices.
    const number = names.find(name => name !== kept.caseColumn && caseNamed(name) && !personNamed(name) && !hinted(name, KIND_CODE) && (found => found.length >= rows.length * 0.9 && found.every(cell => /\d/.test(cell) && !looksLikeDate(cell)) && new Set(found).size >= 3 * kinds && new Set(found).size < found.length)(cells(name)));
    if (number && kinds > 1 && !done.some(numbered)) return {...kept, caseColumn: number, activityColumn: kept.caseColumn};
    // Round LM-C149: or a few words again and again ("Beladen", "Aufheizen") beside the furnace ("Anlage"), which was taken for the step.
    const machine = names.find(name => name !== kept.caseColumn && machineNamed(name));
    if (kinds > 1 && kinds <= 20 && kinds <= done.length * 0.2 && !done.some(numbered)) { const {caseColumn: step, ...rest} = kept; return {...rest, activityColumn: step, ...(machine ? {caseColumn: machine} : {})}; }
  }
  return flow && kept.caseColumn && /^vbeln$/i.test(kept.caseColumn.trim()) ? {...kept, caseColumn: flow} : kept;
}

/**
 * Round LM-C114: which of a table's ids its rows are about, where a column says so on every row: "payments" in
 * "resource_type" beside "links.payment" and "links.mandate" (GoCardless' events, which opened with the mandate, a
 * customer's many payments, for the case).
 */
function toldSubject(names: readonly string[], rows: readonly string[][]): string | undefined {
  const at = names.findIndex(name => /^(?:resource|object|entity|record|aggregate)[ _]?(?:type|name)$/i.test(name.trim())), kind = at < 0 ? "" : (rows[0]?.[at] ?? "").trim().toLowerCase();
  if (rows.length < 3 || !/^[a-z_]{3,}$/.test(kind) || !rows.every(row => (row[at] ?? "").trim().toLowerCase() === kind)) return undefined;
  const one = kind.replace(/ies$/, "y").replace(/s$/, "");
  return names.find((name, index) => index !== at && name.toLowerCase().replace(/[._ ]?id$/, "").split(/[.]/).pop() === one && new Set(rows.map(row => row[index] ?? "")).size > 1 && rows.every(row => (row[index] ?? "").trim() !== ""));
}

/**
 * Round LM-C226: a call centre's log, one row a call ("CALL ID", "ANI", "DISPOSITION"; Five9, Genesys): who calls again is the
 * case, and how each call ended its step. It opened with the ends of the calls for cases.
 */
function callsOf(names: readonly string[], rows: readonly string[][]): { caller: string; outcome: string } | null {
  const kinds = (name: string) => new Set(rows.map(row => (row[names.indexOf(name)] ?? "").trim()).filter(Boolean)).size;
  const caller = names.find(name => /^(?:ani|(?:caller|calling)[ _-]?(?:id|number|phone|party)?|customer[ _-]?ani)$/i.test(name.trim())), outcome = names.find(name => /^(?:call[ _-]?)?(?:disposition|outcome|result)$/i.test(name.trim()));
  if (!caller || !outcome || rows.length < 10 || kinds(outcome) < 2 || kinds(outcome) > Math.min(40, rows.length * 0.3)) return null;
  const known = kinds(caller), call = names.find(name => /^(?:call|contact|interaction|session)[ _-]?(?:id|key|guid)$/i.test(name.trim()));
  return call && kinds(call) >= rows.length * 0.95 && known > 1 && known <= rows.length * 0.9 ? { caller, outcome } : null;
}

/**
 * Round LM-C109: a number of its own on every row ("Belegnummer" of each quote, delivery note and invoice) is no case
 * where the order they belong to ("Auftragskennung") stands beside it and comes back: that column, else nothing. A
 * table of one row for each case has more than one date and stays as it is, unless a column says what each row did (Round
 * LM-C110: Zuora's "Order Action Type" beside the day an order is effective and the day it was made). Round LM-C141: where
 * a column says what each row did, any other id that comes back will do ("TRANSACTIONID" beside PeopleSoft's "INSTANCEID",
 * one for each entry of a worklist), but not whose case it is.
 */
export function wholeCase(names: readonly string[], rows: readonly string[][], named: string | undefined): string | undefined {
  const at = named === undefined ? -1 : names.indexOf(named);
  if (at < 0 || rows.length < 20) return undefined;
  const values = (index: number) => rows.map(row => (row[index] ?? "").trim()).filter(Boolean), own = values(at);
  if (own.length < 20 || new Set(own).size <= own.length * 0.9) return undefined;
  const wholes = names.filter((name, index) => index !== at && hinted(name, WHOLE_CASE) && !personNamed(name) && !hinted(name, KIND_CODE));
  const acts = names.some((name, index) => hinted(name, EVENT_KIND) && new Set(values(index)).size > 1 && new Set(values(index)).size <= rows.length * 0.3);
  if (!wholes.length && acts) wholes.push(...names.filter((name, index) => index !== at && whichCase(name) && !personNamed(name) && !OWNER_ID.test(folded(name)) && !thingNamed(name) && new Set(values(index)).size >= rows.length * 0.1));
  if (!wholes.length || !acts && names.filter((_, index) => { const cells = values(index); return cells.length > 0 && cells.filter(looksLikeDate).length >= cells.length * 0.8; }).length !== 1) return undefined;
  return wholes.find(name => { const cells = values(names.indexOf(name)), distinct = new Set(cells).size; return cells.length >= rows.length * 0.9 && distinct > 1 && distinct <= cells.length * 0.6; });
}

/** Round OU: the states of the United States, Canada's provinces and Australia's states. */
const STATES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR GU VI AS MP AB BC MB NB NL NS NT NU ON PE QC SK YT NSW QLD SA TAS VIC ACT".split(" "));
/** A "state" in which somebody lives or something stands ("CA", "TX"), not what became of it. */
const stateOfCountry = (name: string, rows: readonly string[][], index: number) => {
  if (!/(^|[^a-z])state([ _-]?(?:code|cd|abbr))?$/.test(folded(name).trim())) return false;
  const values = rows.map(row => (row[index] ?? "").trim()).filter(Boolean);
  return values.length >= 3 && values.filter(value => STATES.has(value)).length >= values.length * 0.95;
};

/**
 * Round LM-C305: a column of money ("€ 36,15", "25.00 USD") is neither the case nor a step, whatever it is called: an Italian
 * "Ticket" is what a patient pays towards an examination, and its export opened as cases of one row each.
 */
const MONEY_SIGN = "(?:[$€£₹₩¥₽₺₴₫฿₪]|(?:EURO?|USD|GBP|CHF|SEK|NOK|DKK|PLN|CZK|HUF|TRY|BRL|INR|JPY|CNY|CAD|AUD)\\b)", IN_MONEY = new RegExp(`^-?\\s*(?:(?:R|US|A|C)?${MONEY_SIGN}\\s*-?\\d[\\d.,'’\\s]*|-?\\d[\\d.,'’\\s]*${MONEY_SIGN})\\s*$`, "i");
/** Once such amounts are read as numbers their currency is in the name (csv-amounts.ts): "Ticket (€)". */
const NAMED_IN_MONEY = /\((?:\p{Sc}|[A-Z]{3}|US\$)\)\s*$/u, PLAIN_AMOUNT = /^-?\d+(?:[.,]\d+)?$/;
const inMoney = (name: string, rows: readonly string[][], index: number) => {
  const values = rows.map(row => (row[index] ?? "").trim()).filter(Boolean), amount = NAMED_IN_MONEY.test(name) ? PLAIN_AMOUNT : IN_MONEY;
  return values.length >= 3 && values.filter(value => amount.test(value)).length >= values.length * 0.95;
};

/**
 * Case, activity, timestamp and resource columns for a header the usual names do not cover: the name-based suggestion
 * where it has one, else what the sampled values look like. The timestamp is the column whose values read as dates
 * (an end or completion column first, a planned or due one last); the case a column whose values repeat in runs, with the most different values;
 * the activity the text column with few different values and the longest labels. A guess may be wrong; the person
 * confirms it. Round LM-C92: `sentences` is the column whose texts tell the steps (csv-step-texts.ts): never the case,
 * though a text with an id in it comes back now and then (Moodle's "The user with id '3' viewed the course …").
 */
export function guessCsvRoles(names: readonly string[], rows: readonly string[][], sentences?: string): CsvRoleColumns {
  // Round OU: a loan's "STATE" was its step: 60,000 loans that went from Texas to Texas. It is read as the region it is.
  // Nor does the domain of an address (mail-domains.ts) say which case or step a row is of.
  const domains = names.flatMap((name, index) => isDomainColumn(name, names) || isGroupColumn(name, names) || isPathColumn(name, names) ? [index] : []);
  if (domains.length) { const own = <T,>(row: readonly T[]) => row.filter((_, index) => !domains.includes(index)); return guessCsvRoles(own(names), rows.map(own), sentences); }
  const places = names.map((name, index) => stateOfCountry(name, rows, index) ? `region ${index}` : inMoney(name, rows, index) ? `amount ${index}` : name);
  if (places.every((name, index) => name === names[index]) || places.some((name, index) => name !== names[index] && names.includes(name))) return guessRoles(names, rows, sentences);
  return Object.fromEntries(Object.entries(guessRoles(places, rows, sentences)).map(([role, name]) => [role, name === undefined ? name : names[places.indexOf(name)] ?? name]));
}

function guessRoles(names: readonly string[], rows: readonly string[][], sentences?: string): CsvRoleColumns {
  const suggested = withoutOther(withoutHollow(suggestCsvColumns(names), names, rows), names, rows);
  const guess: CsvRoleColumns = {...suggested, ...sageColumns(names, rows)};
  const native = (candidates: string[]) => candidates.find(name => names.includes(name));
  guess.caseColumn ??= native(["case_id"]) ?? toldSubject(names, rows);
  guess.activityColumn ??= native(["activity", "concept:name"]);
  // Round LM-C319: the wards patients went to, put together from two columns (bed-moves.ts).
  if (names.includes(BED_STEP)) guess.activityColumn = BED_STEP;
  guess.timestampColumn ??= native(["timestamp", "time:timestamp"]);
  guess.resourceColumn ??= native(["resource", "org:resource"].filter(name => !names.includes(name) || !calledForItsKind(names, rows, name)));
  const columns = profile(names, rows);
  guess.caseColumn = wholeCase(names, rows, suggested.caseColumn) ?? guess.caseColumn;
  // Round LM-C277: a library's or a tool store's log goes by what is lent out and comes back.
  const lent = suggested.caseColumn ? null : lentOut(names, rows, index => columns[index].dates >= columns[index].filled * 0.5 || columns[index].clock >= columns[index].filled * 0.5);
  if (lent) { guess.caseColumn = lent.thing; if (!suggested.activityColumn || suggested.activityColumn === lent.thing) guess.activityColumn = lent.action; for (const role of ["resourceColumn", "lifecycleColumn"] as const) if (guess[role] === lent.thing || guess[role] === lent.action) delete guess[role]; }
  const calls = callsOf(names, rows);
  if (calls) { guess.caseColumn = calls.caller; guess.activityColumn = calls.outcome; }
  // Round LM-C184: "Lifecycle" of a bank's trades ("Booked", "Confirmed", "Settled") is what was done, not whether a step starts or ends.
  const phases = columns.find(column => column.name === guess.lifecycleColumn);
  if (phases && phases.distinct > 2 && rows.filter(row => { const value = (row[phases.index] ?? "").trim(); return LIFECYCLE_VALUE.test(value) || stepMark(value) !== null; }).length < phases.filled * 0.5) {
    delete guess.lifecycleColumn;
    guess.activityColumn ??= phases.name;
  }
  guess.caseColumn ??= linkedCase(columns, rows.length);
  // Round LM-C195: the "Event name" beside a "Task" is what the tasks are for (a concert, a fair), not what happened.
  const what = guess.caseColumn ? undefined : columns.find(column => column.name === suggested.activityColumn && /^(?:event|activity|project|process)[ _-]?(?:name|title)$/.test(folded(column.name).trim()));
  const doing = what && columns.find(column => column !== what && surelyStep(column.name) && column.distinct > 1 && column.distinct * 2 <= what.distinct && column.dates < column.filled * 0.5 && column.filled >= rows.length * 0.9 && !within(rows, what.index, column.index));
  if (what && doing && saysTheRest(what, columns, rows, doing.name)) { guess.caseColumn = what.name; guess.activityColumn = doing.name; }
  const taken = () => new Set(Object.values(guess).filter((value): value is string => !!value));
  const free = () => columns.filter(column => !taken().has(column.name) && column.filled > 0);
  // Round LM-C139: "Ende" is when the holiday ends that was asked for, where "Aktion am" stands beside "Aktion".
  const steps = names.filter(name => stepNamed(name) && !looksDated(name)).map(name => folded(name).trim()), ofStep = columns.find(column => column.dates >= Math.max(1, column.filled * 0.8) && steps.includes(beside(column.name, WHEN_OF)));
  if (ofStep && guess.timestampColumn && hinted(guess.timestampColumn, END_HINT)) guess.timestampColumn = ofStep.name;
  let dated: ColumnProfile[] = [];
  if (!guess.timestampColumn) {
    const dates = dated = free().filter(column => column.dates >= column.filled * 0.8);
    // Round LM-C83: a date few rows have (the end of the epic an issue may belong to) is not when the rows happened.
    const often = Math.max(0, ...dates.map(column => column.filled)) * 0.2;
    // Round LM-C138: "TransactionDate" goes with "TransactionType" ("EffectiveDate" beside it is from when the policy holds).
    // Round LM-C139: "Aktion am" goes with "Aktion" itself, more surely than with a kind of one.
    const kinds = names.filter(name => hinted(name, EVENT_KIND)).map(name => stem(name)), ofKind = ({name}: ColumnProfile) => steps.includes(beside(name, WHEN_OF)) ? 2 : Number(kinds.includes(stem(name)));
    // Round LM-C363: nor is the day a quote or a contract runs out ("Valid until" before "Quote date") when it was made.
    const ahead = (column: ColumnProfile) => Number(plannedColumnName(column.name) || hinted(column.name, EXPIRY_NAME) && !/expired/i.test(column.name) || closesDeal(column.name) && columns.some(({ name }) => isStageOfDeal(name) && !/stat/i.test(name)));
    const ordered = [...dates].sort((a, b) => Number(a.filled < often) - Number(b.filled < often) || ahead(a) - ahead(b) || Number(hinted(a.name, VALUE_DATE)) - Number(hinted(b.name, VALUE_DATE)) || ofKind(b) - ofKind(a) ||
      Number(hinted(b.name, ACTUAL_HINT)) - Number(hinted(a.name, ACTUAL_HINT)) ||
      Number(hinted(b.name, END_HINT)) - Number(hinted(a.name, END_HINT)) ||
      Number(hinted(b.name, CHANGED_HINT)) - Number(hinted(a.name, CHANGED_HINT)) ||
      Number(hinted(b.name, TIME_HINT)) - Number(hinted(a.name, TIME_HINT)) || a.index - b.index);
    // Round LM-C67: a day beside the moment itself ("event_date" and "event_timestamp" in microseconds, Google
    // Analytics' export): the moment.
    const moments = free().filter(column => hinted(column.name, TIME_HINT) && !plannedColumnName(column.name) && unixTimeUnit(rows, column.index) !== null && writtenTimeColumn(rows, column.index) === false);
    // Round LM-C138: "endTs" before "startTs", as of written times.
    const moment = moments.find(column => hinted(column.name, END_HINT)) ?? moments[0];
    const day = ordered[0] && rows.every(row => !/\d:\d\d/.test(row[ordered[0].index] ?? ""));
    guess.timestampColumn = moment && (!ordered[0] || day) ? moment.name : ordered[0]?.name;
    // Round LM-C101: "visit_end_datetime" beside "visit_end_date" (OMOP's tables of a hospital's data) says the hour as well.
    const chosen = guess.timestampColumn?.toLowerCase();
    if (chosen && day && guess.timestampColumn === ordered[0].name) guess.timestampColumn = ordered.find(column => column !== ordered[0] && column.name.toLowerCase().startsWith(chosen) && /^[ _-]?time$/i.test(column.name.slice(chosen.length)))?.name ?? guess.timestampColumn;
    // Round LM-C98: these, too, may be the case's own ("created_at" of a conversation beside that of its parts), see below.
    dated = moment && guess.timestampColumn === moment.name ? moments : ordered;
    // Round LM-C5: Unix times ("1293715920") under a time-like name ("created_at", "event_time"); a number column
    // named otherwise (an order number of ten digits) is not taken for one.
    // Round LM-C11: Excel date serials ("45400.344444"), Oracle-style and compact-digit times likewise, under a time-like name only.
    if (!guess.timestampColumn) {
      const counted = free().filter(column => hinted(column.name, TIME_HINT) && (unixTimeUnit(rows, column.index) !== null || excelSerialColumn(rows, column.index) || writtenTimeColumn(rows, column.index)));
      guess.timestampColumn = counted[0]?.name;
      if (counted[0]) dated = counted;
    }
    // Round LM-C28: columns without names (JSON rows of values, numbered "Column 1", "Column 2"…) take Unix times unhinted.
    guess.timestampColumn ??= free().find(column => /^Column \d+$/.test(column.name) && unixTimeUnit(rows, column.index) !== null)?.name;
    // Round LM-C143: fourteen digits that are a day and a time on every row are nothing else, whatever the column is called (HL7's "EVN-2").
    guess.timestampColumn ??= free().find(column => column.filled >= rows.length * 0.5 && column.filled >= 3 && rows.every(row => { const value = (row[column.index] ?? "").trim(); return !value || /^(?:19|20)\d{12}$/.test(value) && writtenTimeText(value) !== null; }))?.name;
  }
  // Round LM-C4: a Parquet map column ("{prio: high}") has long, varied labels and was taken for the activity.
  // Round LM-C37: nor is a time of day ("04:05", the "Uhrzeit" beside an ERP export's "Datum") a case or an activity.
  const texts = () => free().filter(column => column.dates < column.filled * 0.5 && column.nested < column.filled * 0.5 && column.clock < column.filled * 0.5);
  const notDates = () => { const all = texts(), told = all.filter(column => column.coded < column.filled * 0.9); return told.length ? told : all; };
  // Round LM-C58: a change history's field column is the activity's first part, taken before the case is guessed: on
  // rows not sorted by case its few field names ("status", "assignee") were guessed as the case.
  // Round LM-C69: also under a step column that says the same in every row (monday.com's "Event": "update_column_value").
  if (guess.activityColumn && rowCodes(rows, names.indexOf(guess.activityColumn)) &&
    texts().some(column => surelyStep(column.name) && column.distinct > 1 && column.distinct <= column.filled * 0.5 && column.numbers < column.filled * 0.5)) delete guess.activityColumn;
  const known = columns.find(column => column.name === guess.activityColumn);
  const changes = changeLogColumns(names, rows);
  let history = known && neverMoves(rows, known.index) || !guess.activityColumn ? changes : null;
  // Round LM-C145: where many rows name no field ("Create" and "Correspond" of Request Tracker's transactions) the kind of
  // each row says what was done.
  const kindsSay = !!changes && columns[names.indexOf(changes.field)].filled < rows.length * 0.8 && columns.some(({name, filled, distinct}) => name !== changes.field && filled === rows.length && distinct > 1 && distinct <= Math.min(40, rows.length * 0.3) && KIND_NAME.test(folded(name).trim()));
  if (kindsSay) history = null;
  if (history) guess.activityColumn = history.field;
  // Round LM-C68: a step column by its name that says the same in every row ("Action": "updateCard", beside "List
  // After") is no step where another column could be.
  // Round LM-C69: nor one that names the case ("Task Name" beside "Task ID" and "Status" in a time-in-status export).
  // The case is the ID of the same name where no column is known as the case yet and its rows stand together.
  const idOf = (name: string) => columns.find(column => column.together && column.name !== name && /(^|[^a-z])(id|key|no|nr|number)$/i.test(column.name) && column.name.replace(/[^a-z]*(id|key|no|nr|number)$/i, "").toLowerCase() === name.replace(/[^a-z]*name$/i, "").toLowerCase());
  let same = !history && known && neverMoves(rows, known.index, guess.caseColumn ? names.indexOf(guess.caseColumn) : idOf(known.name)?.index ?? -1) ? known : undefined;
  // Round LM-C92: nor one that tells only how it went, beside the place it happened at (a door's "Access Granted").
  // Round LM-C146: nor where every door let everybody in ("Operation": "Granted").
  const places = known && !history && tellsResults(rows, known.index) ? columns.filter(column => column !== known && column.distinct > 1 && column.distinct <= column.filled * 0.5 && hinted(column.name, PLACE_WORD)) : [];
  if (same || places.length) delete guess.activityColumn;
  // Nor is a date or time-of-day column the picker joins into the timestamp (SAP's six-digit UTIME) the case.
  const split = splitDateTimeColumns(names, rows);
  const historyValues = new Set([...(history ? [history.value, history.old ?? ""] : []), ...(split ? [split.date, split.time, split.start?.date ?? "", split.start?.time ?? ""] : [])]);
  // Round LM-C164: what SAP's users called up (SM20, STAD: "User", "Transaction Code", "Program", "Terminal"): each transaction is a
  // step, and nothing says which document it was for. Its cases were "ME21N" and "MIRO", or the terminals.
  const called = guess.caseColumn && guess.caseColumn !== "case_id" ? undefined : sapTransactions(columns, rows);
  if (called && guess.caseColumn) guess.activityColumn ??= called.name; // Read again with the cases made of a user's pauses.
  else if (called) {
    const user = guess.resourceColumn ?? columns.find(column => column !== called && personNamed(column.name) && column.distinct > 1)?.name;
    // An object or a document, by its name or as more different ones come back than users and transactions there are.
    const kinds = 1.5 * Math.max(called.distinct, columns.find(column => column.name === user)?.distinct ?? 0), when = (column: ColumnProfile) => column.dates >= column.filled * 0.5 || column.clock >= column.filled * 0.5 || hinted(column.name, TIME_HINT) || hinted(column.name, AMOUNT_NAME);
    const isCase = (column: ColumnProfile) => column !== called && column.name !== user && column.distinct < column.filled && !when(column) && (column.distinct > kinds || whichCase(column.name) || subjectNamed(column.name) || SAP_STATUS.test(folded(column.name).trim()));
    const cases = columns.filter(isCase);
    if (user && user !== called.name && !cases.length) { guess.activityColumn = called.name; guess.caseColumn = user; delete guess.resourceColumn; }
    // Round LM-C165: an object under a name nobody knows ("Objektschlüssel", "KEYVAL") is found by its many values that come back; the terminal was the case.
    else if (cases.length && !cases.some(({name}) => whichCase(name) || subjectNamed(name))) {
      const [object] = [...cases].filter(({name, distinct, filled}) => !hinted(name, MACHINE_WORD) && !SAP_PLACE.test(folded(name).trim()) && filled >= rows.length * 0.8 && distinct * 1.5 <= filled).sort((a, b) => b.distinct - a.distinct || a.index - b.index);
      if (object) { guess.caseColumn = object.name; if (!columns.some(({name}) => SAP_STATUS.test(folded(name).trim()))) guess.activityColumn ??= called.name; }
    }
  }
  // Round LM-C238: a bank statement is of those the account paid or was paid by, not of what the payments were for: "Gehalt 07/2025" was a case.
  if (!guess.caseColumn && columns.some(column => WHAT_FOR.test(folded(column.name).trim()))) {
    const paid = notDates().find(column => PAID_WITH.test(folded(column.name).trim()) && column.distinct > 1 && column.distinct * 1.5 <= column.filled && column.filled >= rows.length * 0.5);
    if (paid) guess.caseColumn = paid.name;
  }
  // Round LM-C238: what happened to a patient, by SAP's category of the movement (admission, transfer) rather than its type, which each hospital sets.
  if (names.some(name => /^falnr$/i.test(name.trim()))) guess.activityColumn ??= names.find(name => /^bewty$/i.test(name.trim()));
  const marks = stepMarksColumn(names, rows, guess.activityColumn);
  if (!guess.caseColumn) {
    // Repeats in runs (a case's events together) or at least repeats; the most different values among those.
    const comesBack = (column: ColumnProfile) => column.distinct < column.filled && column.distinct > 1 && !historyValues.has(column.name) && column.name !== sentences;
    // Round OX: nor is the row before this one ("parent_id" of a wiki's page history, 0 for the first of each page): the first rows were one case.
    const plainly = notDates().filter(column => comesBack(column) && !namesRowBefore(rows, column));
    // Round LM-C89: with nothing else to go by, an address under an id's name that comes back ("ObjectId" of an audit log: the document).
    // Round LM-C115: nor does a status or what it was before ("from_state" beside the "referenced_id" of Shopware's history, 32 hex digits).
    const likely = (column: ColumnProfile) => !personNamed(column.name) && !(KIND_OF_CASE.test(folded(column.name).trim()) && column.distinct <= 20) && !oldValueColumn(column.name);
    // Round LM-C239: and beside whoever did it, what an audit log's actions were done to ("resource_id" beside "actor_email" and "action_type" of Cloudflare's).
    const audited = names.some(surelyStep) ? texts().filter(column => comesBack(column) && !plainly.includes(column) && AUDITED.test(folded(column.name).trim()) && column.filled >= rows.length * 0.8 && column.distinct >= 5 && column.distinct * 1.5 <= column.filled) : [];
    // Round OZ: nor an id of 32 hex digits whose rows stand together (a payment's "uetr", a "trace_id"): beside a bank in every row it was not even
    // looked at, and 210,000 payments opened as seven cases, one for each bank.
    const keyed = texts().filter(column => column.together && comesBack(column) && !plainly.includes(column) && !audited.includes(column) && !namesRowBefore(rows, column) && !personNamed(column.name) && !oldValueColumn(column.name) && column.filled >= rows.length * 0.95 && column.distinct >= 5 && column.distinct * 2 <= column.filled);
    // Round LM-C336: nor what a change was made to, by the bare name such histories give it ("Link" beside "Attribute Name", "Old Value" and
    // "New Value" of a film studio's shots, "SQ040_4980"): the sentence that tells the change was the case, so each shot was as many as it had texts.
    const changed = changes ? texts().filter(column => CHANGED_THING.test(folded(column.name).trim()) && comesBack(column) && column.filled >= rows.length * 0.8 && column.distinct >= 5 && column.distinct * 1.5 <= column.filled) : [];
    const repeating = plainly.some(likely) || changed.length ? [...plainly, ...audited, ...keyed, ...changed.filter(column => !plainly.includes(column) && !audited.includes(column) && !keyed.includes(column))] : [...plainly, ...texts().filter(column => comesBack(column) && !plainly.includes(column) && caseNamed(column.name))];
    // Round LM-C84: a row without a case is no event, so a column most rows leave empty is none unless it is named so.
    const most = Math.max(...repeating.map(column => column.filled));
    // Round LM-C88: under a subject's name or with numbered values, ahead of columns that say nothing, never of an id's.
    const numbered = (column: ColumnProfile) => rows.filter(row => NUMBERED.test((row[column.index] ?? "").trim())).length >= column.filled * 0.9;
    const pieces = names.filter(name => hinted(name, PART_OF_TIME)).length > 1;
    // Round LM-C195: a magazine's "Article" or a new "Product" on its way to the shop is the case where all else the rows say (its section,
    // its length) stays the same for each and nothing else comes back: its five lengths were the cases. In a shop's clicks the visits differ.
    // Whoever does the steps may go by a name of their own ("Produktmanager", "Auditor"): then by theirs.
    const byName = new Set(repeating.filter(column => personNamed(column.name) || column.distinct <= column.filled * 0.5 && !hinted(column.name, NO_PERSON) && peopleValues(rows.map(row => (row[column.index] ?? "").trim()).filter(Boolean))));
    const toldBy = repeating.filter(column => column.filled >= most * 0.9 && !byName.has(column) && !surelyStep(column.name) && !hinted(column.name, AMOUNT_NAME) && !hinted(column.name, PART_OF_TIME) && saysTheRest(column, repeating.filter(other => !byName.has(other)), rows, guess.activityColumn));
    const things = toldBy.filter(column => thingNamed(column.name));
    const plain = (column: ColumnProfile) => hinted(column.name, PART_OF_TIME) && (pieces || !/(year|month|week|day|jahr|monat|woche|tag)$/.test(folded(column.name))) && column.numbers >= column.filled * 0.9 ? -3 : hinted(column.name, AMOUNT_NAME) || thingNamed(column.name) && !things.includes(column) ? -1 : (aboutSubject(column.name) && !KIND_OF_CASE.test(folded(column.name).trim()) || numbered(column) || taskNamed(column.name) && rows.filter(row => /\d/.test(row[column.index] ?? "")).length >= column.filled * 0.9) && !personNamed(column.name) ? 1 : 0;
    // Two or three values over a table ("Web", "Branch") are kinds of cases, not cases.
    const few = (column: ColumnProfile) => column.distinct <= 3 && column.filled >= 40 && !whichCase(column.name) ? 2 : 0;
    // Round LM-C101: a "state" that stays for a while in a machine's readings is what each machine goes through, not the case.
    const state = (column: ColumnProfile) => /(^|[^a-z])(state|status|stage|phase|mode|activity|zustand)$/.test(folded(column.name)) && column.distinct <= 20 && !caseNamed(column.name) ? 3 : 0;
    // Nor is what was measured then; the machine is.
    const states = repeating.some(column => state(column) > 0 && column.together);
    // Round LM-C311: nor a number that goes up and down ("wind", "pressure") within the rows of what stands in one piece each ("name" of a storm): the wind's 25, 30 and 35 knots were the cases.
    const blocks = (column: ColumnProfile) => rows.reduce((count, row, at) => count + (row[column.index]?.trim() && (at === 0 || row[column.index] !== rows[at - 1][column.index]) ? 1 : 0), 0);
    const inOnePiece = repeating.some(column => column.numbers < column.filled * 0.1 && column.distinct >= 3 && column.distinct * 3 <= column.filled && column.filled >= rows.length * 0.95 && !surelyStep(column.name) && !personNamed(column.name) && blocks(column) === column.distinct);
    const goesUpAndDown = (column: ColumnProfile) => inOnePiece && column.numbers >= column.filled * 0.9 && !caseNamed(column.name) && !whichCase(column.name) && !subjectNamed(column.name) && blocks(column) >= column.distinct * 2;
    const measured = (column: ColumnProfile) => howMany(rows, column) || goesUpAndDown(column) || !caseNamed(column.name) && column.numbers >= column.filled * 0.9 && rows.filter(row => /^-?\d+[.,]\d+$/.test((row[column.index] ?? "").trim())).length >= column.filled * 0.5 ? 3 : 0;
    // Round LM-C183: nor is one of a few kinds ("Fejltype", four of them over 1,150 work orders), though its rows stand together.
    const kind = (column: ColumnProfile) => KIND_OF_CASE.test(folded(column.name).trim()) && column.distinct <= 20 && column.filled >= 40 ? 2 : 0;
    // Round LM-C184: nor is what each of more others has one of ("aircraft" of a turnaround's "flight"): three types were the cases, and the
    // flights their steps. The others are the likelier cases for it, whatever they are called, where their rows differ in some text.
    const wholes = repeating.filter(column => column.distinct * 1.5 <= column.filled && column.filled >= most * 0.9 && !personNamed(column.name) && !surelyStep(column.name) && !measured(column) && ![AMOUNT_NAME, PART_OF_TIME, MACHINE_WORD, PLACE_WORD].some(words => hinted(column.name, words)) && (things.includes(column) || !thingNamed(column.name)) &&
      columns.some(step => step !== column && step.filled > 0 && step.numbers < step.filled * 0.5 && step.dates < step.filled * 0.5 && step.distinct <= step.filled * 0.5 && !within(rows, column.index, step.index)));
    // Nor whose case it is where nearly everybody has one ("Customer" or "E-mail" beside "Donation").
    const whose = (column: ColumnProfile) => PERSON_CASE.test(folded(column.name)) || rows.filter(row => /^\S+@\S+$/.test((row[column.index] ?? "").trim())).length >= column.filled * 0.9;
    const partOf = (column: ColumnProfile) => whose(column) ? wholes.filter(other => !whose(other) && other.distinct >= column.distinct && other.distinct <= 1.2 * column.distinct && within(rows, other.index, column.index)) : column.distinct <= 20 && column.filled >= 40 && (!whichCase(column.name) || GOODS_NUMBER.test(folded(column.name).trim())) ? wholes.filter(other => other.distinct >= 1.5 * column.distinct && within(rows, other.index, column.index)) : [];
    const parts = new Map(repeating.map(column => [column, partOf(column)])), described = new Set([...parts.values()].flat());
    // Round LM-C324: nor is a machine what the rows are of where each id that comes back in one piece has one of it: five parcel machines ("target_machine_id")
    // were the cases of 600 parcels ("tracking_number").
    const kept = (column: ColumnProfile) => repeating.some(other => other !== column && other.together && whichCase(other.name) && !personNamed(other.name) && !hinted(other.name, MACHINE_WORD) && other.filled >= most * 0.9 && other.distinct >= 3 * column.distinct && within(rows, other.index, column.index));
    const machine = (column: ColumnProfile) => states && hinted(column.name, MACHINE_WORD) && !kept(column) ? 4 : 0;
    // Round LM-C111: the number of a run under its plain name ("job" 22001 beside "host_name"), not where it ran.
    const parcel = (column: ColumnProfile) => rows.filter(row => PARCEL_NUMBER.test((row[column.index] ?? "").trim())).length >= column.filled * 0.9;
    const run = (column: ColumnProfile) => /^(?:job|run|build|execution|deployment)$/.test(folded(column.name).trim()) && rows.every(row => /^\d*$/.test((row[column.index] ?? "").trim()));
    // Round LM-C118: nor who did the steps, beside what they were done for: one person's rows stand together in a log sorted by time ("Opérateur" beside "N° retour").
    const about = repeating.some(column => !personNamed(column.name) && column.distinct >= 5 && column.filled >= most * 0.9 && (whichCase(column.name) || plain(column) > 0)) || toldBy.length > 0;
    const doer = (column: ColumnProfile) => about && (byName.has(column) || hinted(column.name, COMPANY_WORD)) && !whichCase(column.name) ? 3 : 0;
    // Round LM-C134: nor what a row says was done, and half a name only where nothing else is.
    const says = (column: ColumnProfile) => SAYS_WHAT.test(folded(column.name).trim()) && column.distinct <= Math.max(20, column.filled * 0.2) || NAME_PART.test(folded(column.name).trim())
      // Round LM-C139: nor one of a few named stages ("programStageName") beside what comes back far more often apart.
      || surelyStep(column.name) && !caseNamed(column.name) && !subjectNamed(column.name) && column.distinct <= 20 && repeating.some(other => other.distinct >= column.distinct * 3 && other.filled >= most * 0.9 && !personNamed(other.name) && !surelyStep(other.name) && !hinted(other.name, AMOUNT_NAME)) ? 3 : 0;
    // Round LM-C134: a table of careers goes by the staff's numbers, one of orders has them for who did it.
    const ownStaff = (column: ColumnProfile) => hinted(column.name, PERSON_NUMBER) && caseNamed(column.name) && !repeating.some(other => other !== column && (whichCase(other.name) || subjectNamed(other.name) || other.distinct > column.distinct && other.numbers >= other.filled * 0.9 && !hinted(other.name, AMOUNT_NAME) && !hinted(other.name, PART_OF_TIME)));
    // Round LM-C329: nor is a machine by its id beside the lots it works on: of the first 200 rows of a chip factory's history "EQP_ID" named 30
    // machines and "LOT_ID" 27 lots, so the machines were the cases and the lots their steps. Nor is an operation's number, of which 20 rows have few.
    const worksOn = (column: ColumnProfile) => !machine(column) && (hinted(column.name, MACHINE_WORD) || OPERATION_NO.test(folded(column.name).trim())) && repeating.some(other => other !== column && subjectNamed(other.name) && whichCase(other.name) && !hinted(other.name, MACHINE_WORD) && other.filled >= most * 0.9) ? 1 : 0;
    // Round LM-C337: nor is a production line by its id beside the pieces made on it ("line_id" beside "unit_sn" of a battery factory's stations): three
    // lines were the cases of 500 cells.
    const madeOn = (column: ColumnProfile) => MADE_ON.test(folded(column.name).trim()) && repeating.some(other => other !== column && (subjectNamed(other.name) || whichCase(other.name)) && !MADE_ON.test(folded(other.name).trim()) && !hinted(other.name, MACHINE_WORD) && !personNamed(other.name) && other.filled >= most * 0.9 && other.distinct >= 1.5 * column.distinct && within(rows, other.index, column.index)) ? 2 : 0;
    const score = (column: ColumnProfile) => (changed.includes(column) ? 3 : 0) - madeOn(column) + machine(column) - worksOn(column) - doer(column) - says(column) - measured(column) - state(column) + (whichCase(column.name) || run(column) || parcel(column) || ownStaff(column) || trialSubject(rows, column) ? thingNamed(column.name) ? 1 : 2 : column.filled < most * 0.4 ? -3 : plain(column)) + (column.together ? 2 : 0) - few(column) - kind(column) - (parts.get(column)!.length ? 3 : 0) + (described.has(column) ? 1 : 0);
    // An id that every step has of its own, shared by its start and its end alone (bupaR's "handling_id" beside "patient"), is no case.
    const single = marks ? repeating.filter(column => stepOfItsOwn(rows, column.index, marks.index) && repeating.some(other => other !== column && score(other) > 0 && !personNamed(other.name) && other.distinct < column.distinct && within(rows, column.index, other.index))) : [];
    // Round LM-C149: with nothing else to go by, a temperature is no case either: the log is one of a machine's or a person's, split at its pauses.
    const ordered = [...repeating].filter(column => !single.includes(column) && !measured(column)).sort((a, b) => score(b) - score(a) || b.distinct - a.distinct || a.index - b.index);
    guess.caseColumn = ordered[0]?.name ?? notDates().find(column => !measured(column))?.name;
    // Round LM-C216: a list with a number of its own on every row ("AppointmentID", "DR_NO") has no events to tell apart: "No-show" with its
    // yes and no, or how many backers there were, is no case, for all that they come back.
    // Round LM-C363: nor whom something was bought from ("Buy-from Vendor No." beside "No." of a list of orders), nor the machine each work order is for ("Asset" beside "WO #").
    // And a list of thirty open deals or orders, each with how it stands, is read as one of three hundred is.
    const shortList = !changes && columns.some(({ name }) => isStageOfDeal(name) || /(?:^|[^a-z])(?:status|state)$/.test(folded(name).trim()));
    const first = ordered[0], own = !first || score(first) <= 0 && (first.distinct <= 20 && (first.filled >= 40 || shortList) || first.numbers >= first.filled * 0.9) || (hinted(first.name, VENDOR_NO) || LOOKED_AFTER.test(folded(first.name).trim())) && !changes && columns.some(column => column.filled === rows.length && column.distinct === rows.length && (COMES_FOR.test(folded(column.name).trim()) || hinted(first.name, VENDOR_NO)))
      ? columns.find(column => column.filled >= 20 && column.filled >= rows.length * 0.95 && column.distinct === column.filled && (whichCase(column.name) || run(column) || numbered(column) && !thingNamed(column.name)) && !personNamed(column.name) && !whoseCase(column.name) && column.dates < column.filled * 0.5) : undefined;
    if (own) guess.caseColumn = own.name;
    // Round LM-C152: a file sorted by machine names one machine only in the rows looked at, and the "product" it was filling was the case.
    const chosen = ordered[0], alone = rows.length >= 40 && names.some(name => /^(state|status|event|step|operation|zustand|vorgang)$/.test(folded(name).trim())) ? columns.find(column => column.distinct === 1 && column.filled === rows.length && hinted(column.name, MACHINE_WORD)) : undefined;
    if (alone && chosen && chosen.distinct <= 20 && !caseNamed(chosen.name) && !whichCase(chosen.name) && plain(chosen) <= 0 && !run(chosen)) guess.caseColumn = alone.name;
    // Round LM-C134: "Last Name" beside "Username" in a list of what students did: one login each, and two may share a name.
    const login = columns.find(column => column.name === guess.resourceColumn), half = columns.find(column => column.name === guess.caseColumn);
    if (login && half && NAME_PART.test(folded(half.name).trim()) && login.distinct > 1 && login.filled === half.filled && within(rows, login.index, half.index)) { guess.caseColumn = login.name; delete guess.resourceColumn; }
    // Round LM-C163: what an app's users did ("user_id", "event", "ts", "plan", "country") opened as one case a country, of 1,500 events
    // each. Where one country, or one plan, is all each user ever has, the rows tell of the users.
    const kindOf = (column: ColumnProfile) => column !== login && column.distinct > 1 && column.distinct <= 20 && !caseNamed(column.name) && !whichCase(column.name) && plain(column) <= 0 && !run(column) && !machine(column);
    if (login && half && guess.caseColumn === half.name && kindOf(half) && login.distinct >= Math.max(5, 3 * half.distinct) && login.filled >= rows.length * 0.9 && login.distinct * 1.5 <= login.filled &&
      // Round LM-C175: nor are the milestones of a list of new employees its cases ("Employee", "Milestone", "Date"): five of 24 events each.
      (stepNamed(half.name) || repeating.some(column => kindOf(column) && column.filled >= rows.length * 0.9 && within(rows, login.index, column.index)))) { guess.caseColumn = login.name; delete guess.resourceColumn; }
    // Round LM-C241: PostHog and Mixpanel name whoever used the app "distinct_id"; with the fields of "properties" read as columns,
    // "$browser" was taken for the case: two cases of 600 events each.
    const visitor = columns.find(column => /^(?:\$?distinct[ _]?id)$/.test(folded(column.name).trim())), browser = columns.find(column => column.name === guess.caseColumn);
    if (visitor && browser && visitor !== browser && kindOf(browser) && visitor.filled >= rows.length * 0.9 && visitor.distinct >= Math.max(5, 3 * browser.distinct) && visitor.distinct * 1.5 <= visitor.filled) { guess.caseColumn = visitor.name; delete guess.resourceColumn; }
    // Round LM-C175: "Employee", "Step", "Date" and no more: where nobody has a step twice, the rows are each one's own list to get
    // through, not what a few people did all day.
    const steps = columns.find(column => column.name === guess.activityColumn);
    if (login && steps && !guess.caseColumn && login.distinct >= 5 && login.filled >= rows.length * 0.9 && login.distinct * 1.5 <= login.filled &&
      new Set(rows.map(row => JSON.stringify([row[login.index], row[steps.index]]))).size >= rows.length * 0.98) { guess.caseColumn = login.name; delete guess.resourceColumn; }
  }
  // Round OQ: a course's log (Moodle: "Time", "User full name", …, "IP address") tells of its students, not of the addresses they came from.
  const address = suggested.caseColumn ? undefined : columns.find(column => column.name === guess.caseColumn);
  if (address && rows.filter(row => IP_ADDRESS.test((row[address.index] ?? "").trim())).length >= address.filled * 0.9) {
    const [user] = columns.filter(column => column !== address && personNamed(column.name) && column.distinct >= 5 && column.filled >= rows.length * 0.9 && column.distinct * 1.5 <= column.filled).sort((a, b) => b.filled - a.filled || a.index - b.index);
    if (user) { guess.caseColumn = user.name; if (guess.resourceColumn === user.name) delete guess.resourceColumn; }
  }
  // Round LM-C216: a hospital's tables name the patient and the stay ("subject_id" beside "hadm_id" and "stay_id"): two stays, years apart,
  // are two ways through the house.
  if (guess.caseColumn && !suggested.caseColumn && whoseCase(guess.caseColumn)) {
    const of = names.indexOf(guess.caseColumn), stay = columns.find(column => STAY_ID.test(folded(column.name).trim()) && column.filled >= rows.length * 0.95 && column.distinct * 1.5 <= column.filled && column.distinct >= new Set(rows.map(row => row[of] ?? "")).size && within(rows, column.index, of));
    if (stay && !Object.values(guess).includes(stay.name)) guess.caseColumn = stay.name;
  }
  // Round LM-C350: nor is a patient's every appointment one way through the house ("Patient No" beside "Appointment"): 1,500 of them opened as 287 cases
  // that began again and again. Only where each has its own steps, hardly any of them twice.
  if (guess.caseColumn && !suggested.caseColumn && guess.activityColumn && (whoseCase(guess.caseColumn) || WHOSE_NUMBER.test(folded(guess.caseColumn).trim()))) {
    const of = names.indexOf(guess.caseColumn), step = names.indexOf(guess.activityColumn), whose = new Set(rows.map(row => row[of] ?? "")).size;
    const own = columns.find(column => COMES_FOR.test(folded(column.name).trim()) && !Object.values(guess).includes(column.name) && column.filled >= rows.length * 0.95 && column.distinct * 1.5 <= column.filled && column.distinct >= whose && within(rows, column.index, of)
      && new Set(rows.map(row => JSON.stringify([row[column.index], row[step]]))).size >= rows.length * 0.9);
    if (own) guess.caseColumn = own.name;
  }
  // Round OS: nor is the shop, the charging station or the cash machine a case beside the payments and charging sessions made there ("merchant_id"
  // and "transaction_id" of 1,800 shops and 200,000 payments): in the first rows of a big file nearly every one of either comes once.
  if (guess.caseColumn && !suggested.caseColumn && hinted(guess.caseColumn, WHERE_DONE)) {
    const of = names.indexOf(guess.caseColumn), places = new Set(rows.map(row => row[of] ?? "")).size;
    const done = columns.find(column => column.index !== of && column.together && hinted(column.name, DEALING_ID) && column.filled >= rows.length * 0.9 && column.distinct * 1.5 <= column.filled && column.distinct >= places && within(rows, column.index, of));
    if (done && !Object.values(guess).includes(done.name)) guess.caseColumn = done.name;
  }
  // Round OT: a newsletter's log goes by whom each mail went to (the picker reads the mailing with it), not by the newsletters.
  const mails = suggested.caseColumn ? null : mailColumns(names, rows);
  if (mails) {
    guess.caseColumn = mails.recipient; guess.activityColumn = mails.step;
    // Who the mail went to did not send it, whatever other column names them, too.
    if (guess.resourceColumn && (guess.resourceColumn === mails.recipient || within(rows, names.indexOf(mails.recipient), names.indexOf(guess.resourceColumn)))) delete guess.resourceColumn;
  }
  // Round LM-C240: nor the companies of the people sales wrote to, nor the shops of a timesheet.
  if (!suggested.caseColumn) guess.caseColumn = prospectBeside(names, rows, guess.caseColumn) ?? guess.caseColumn;
  const shifts = suggested.caseColumn ? null : shiftColumns(names, rows);
  if (shifts) { guess.caseColumn = shifts.employee; guess.activityColumn = shifts.worked; if (guess.resourceColumn === shifts.employee) delete guess.resourceColumn; }
  // Round OT: a learning record (xAPI) says "who", "verb", "object": the verb is what was done, and each question of a course was a step of its own.
  const told = names.some(name => /^object[._ ]?(?:id|definition)/i.test(name)) && names.some(name => /^actor[._ ]/i.test(name)) ? ["verb.display", "verb_display", "verb.id", "verb_id"].flatMap(name => columns.filter(column => column.name.toLowerCase() === name && column.filled >= rows.length * 0.9 && column.distinct > 1))[0] : undefined;
  if (told && !suggested.activityColumn) guess.activityColumn = told.name;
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
    // Round LM-C242: a table with a row each time an incident changed (Microsoft Sentinel) says "ClosedTime" on the last of them only. All others
    // were left out; the time each row was written at stands beside it.
    else if (dated[0].filled < rows.length * 0.5) {
      const always = dated.find(column => column.filled >= rows.length * 0.95 && column.name !== guess.caseColumn && !plannedColumnName(column.name) && movesWithin(rows, caseIndex, column.index));
      if (always) guess.timestampColumn = always.name;
    }
  }
  // Round LM-C140: the same where the case is only known by now, as in a log sorted by time.
  if (!same && !history && known && guess.activityColumn === known.name && guess.caseColumn && guess.caseColumn !== known.name && neverMoves(rows, known.index, names.indexOf(guess.caseColumn))) { same = known; delete guess.activityColumn; }
  if (places.length) guess.activityColumn = places.find(column => column.name !== guess.caseColumn)?.name ?? known!.name;
  // Round LM-C57: a change history's field column is the activity's first part (the picker joins its new values).
  if (!kindsSay) guess.activityColumn ??= changes?.field;
  if (!guess.activityColumn) {
    // Round LM-C57: a change history's old values ("From", "Old value") are never the activity.
    const labels = notDates().filter(column => column.name !== marks?.name && (column.numbers < column.filled * 0.5 || hinted(column.name, SAP_STEP)) && column.distinct > 1 && !oldValueColumn(column.name) && !howLong(rows, column.index) && !rows.every(row => { const value = (row[column.index] ?? "").trim(); return !value || UUID.test(value) || HEX_ADDRESS.test(value); }));
    // Round LM-C67: people ("Attending" beside "Ward") are who did it, not what, unless nothing else is left.
    // Round LM-C68: nor are people called by name ("performer_name", "EMPLOYEE_NAME").
    // Round LM-C88: nor are texts that can be nothing else ("Dr. Koch", "Koch, Anna", "a.koch@…").
    const people = peopleBeside(names, rows, guess.caseColumn);
    const person = (column: ColumnProfile) => people.has(column.name) || (personNamed(column.name) || addressed(rows, column.index)) && !stepNamed(column.name.replace(/name/i, ""));
    // Round LM-C80: a text that is another one on every row (a Kubernetes event's "metadata.name") names the row, not a step.
    const eachItsOwn = (column: ColumnProfile) => column.filled >= 20 && column.distinct > column.filled * 0.9;
    // Round LM-C84: a text most rows go without (the "source" of a few entries of a timeline) is no step of theirs.
    const most = Math.max(...labels.map(column => column.filled));
    // Round LM-C108: what an event came with is not called for it ("event_properties.Subject" beside "metric.name").
    const own = (name: string) => name.replace(/^event[_ ]?(?:properties|params|data|attributes|details)\./i, "");
    // Round LM-C249: a list of messages without their texts too (Re:amaze's "Message ID" beside "Conversation Slug").
    const chat = names.some(name => SPOKEN.test(folded(name).trim())) || names.some(name => /^message[ _-]?(?:id|number)$/.test(folded(name).trim())) && names.some(name => /^(?:conversation|chat|thread)(?:[^a-z]|$)/.test(folded(name).trim())), tracked = names.some(name => hinted(name, SAID_WORD)) && names.some(name => TRACKED.test(folded(name)));
    const became = (column: ColumnProfile) => !kindsSay && hinted(column.name, AFTER_NAME) && names.some(name => name !== column.name && oldValueColumn(name));
    const score = (column: ColumnProfile) => (column !== same && (hinted(column.name, EVENT_KIND) || became(column)) ? 3 : chat && SPEAKER.test(folded(column.name).trim()) && column.distinct <= 8 ? 1.4 : person(column) || hinted(column.name, COMPANY_WORD) ? -2 : surelyStep(own(column.name)) || eventCodes(rows, column) || hinted(column.name, SAP_STATUS) || flowNode(column.name, names) ? 2 : hinted(column.name, MACHINE_WORD) ? -1 : tracked && TAG_NAME.test(folded(column.name).trim()) ? 2 : stepNamed(column.name) ? /^\W*name\W*$/i.test(column.name) ? 2 : 1.25 : URGENCY.test(folded(column.name).trim()) ? -1 : hinted(column.name, SAID_WORD) ? 1.5 : hinted(column.name, PAGE_WORD) ? 1 : hinted(column.name, SAP_STEP) ? /^tcode$/i.test(column.name) ? 0.75 : 1 : LIES_IN.test(folded(column.name).trim()) ? -0.5 : 0) + (column.distinct <= Math.max(2, column.filled * 0.5) ? 1 : 0) - (eachItsOwn(column) ? 4 : 0) - (column.filled < most * 0.4 ? 4 : column.filled < most * 0.8 ? 2 : 0) - (column.meanLength > 100 ? 1 : 0);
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
    const codes = () => { const back = notDates().filter(column => !measures(rows, column.index, column.name) && column.distinct > 1 && column.distinct <= column.filled * 0.5); return back.find(column => stepNamed(column.name)) ?? back.find(column => !(caseIndex >= 0 && caseLevelDate(rows, caseIndex, column.index))); };
    // Round LM-C101: a free text, another one on every row, is less of a step than the number of its kind ("Text" beside "PostHistoryTypeId").
    // Round LM-C133: so is a text whose name says nothing of a step (a warehouse's "TO_LOCN" beside "TRAN_TYPE" 300).
    const kindCode = (best: ColumnProfile | undefined) => best && (eachItsOwn(best) && score(best) < 2 || score(best) <= 1 && notDates().some(column => column.numbers > column.filled * 0.5 && hinted(column.name, EVENT_KIND) && !(caseIndex >= 0 && caseLevelDate(rows, caseIndex, column.index)))) ? notDates().find(column => column.numbers > column.filled * 0.5 && column.distinct > 1 && column.distinct <= Math.min(60, column.filled * 0.2) && !URGENCY.test(folded(column.name).trim()) && hinted(column.name, KIND_CODE) && !(caseIndex >= 0 && caseLevelDate(rows, caseIndex, column.index))) : undefined;
    // Round LM-C146: so is one that never changes within its case ("Partner" beside the "Document Type" 850, 855, 856 of an exchange).
    // Round OU: whatever its name ends with ("SERVICER_NAME" beside the "CURRENT_LOAN_DELINQUENCY_STATUS" 0, 1, 2 of a loan's months).
    // Round LM-C148: and beside any text whose name says nothing of a step ("Plant" beside the "Status" 100, 200, 300 of an order).
    const kindWithin = (best: ColumnProfile | undefined) => best && (perCase.has(best) ? score(best) < 2 || !surelyStep(best.name) : score(best) <= 1 && !stepNamed(best.name)) ? notDates().find(column => column.numbers > column.filled * 0.5 && column.filled >= rows.length * 0.9 && column.distinct > 1 && column.distinct <= Math.min(40, column.filled * 0.3) && !URGENCY.test(folded(column.name).trim()) && (KIND_OF_CASE.test(folded(column.name).trim()) || hinted(column.name, KIND_CODE)) && !hinted(column.name, AMOUNT_NAME) && !caseLevelDate(rows, caseIndex, column.index)) : undefined;
    // Round LM-C296: where a case hardly ever comes back (a shelter's outcomes, one an animal but for the few brought back), that these few
    // have one and the same "Outcome Type" says nothing: "Sex upon Outcome" was taken for the step.
    const ids = caseIndex < 0 ? [] : rows.map(row => row[caseIndex] ?? ""), seldom = ids.length - new Set(ids).size < ids.length * 0.1;
    const perCase = new Set(caseIndex < 0 ? [] : labels.filter(column => !(seldom && hinted(column.name, EVENT_KIND)) && caseLevelDate(rows, caseIndex, column.index)));
    const ordered = [...labels].sort((a, b) => Number(perCase.has(a)) - Number(perCase.has(b)) || score(b) - score(a) || begins(b) - begins(a) || b.meanLength - a.meanLength || a.index - b.index);
    // Nothing but people or free text beside a step column that never changes: that column after all.
    // Round LM-C115: but few texts that change within the cases ("Status: Pending" beside the action "MODIFY") say more than one word for all rows.
    // Round LM-C140: and the entries of a log ("Log Entry") beside the name of the job they are about ("Task Name", one for each case).
    const named = (column: ColumnProfile) => [PLACE_WORD, MACHINE_WORD, AMOUNT_NAME, TEAM_WORD].some(words => hinted(column.name, words)) || thingNamed(column.name) || KIND_OF_CASE.test(folded(column.name).trim());
    const telling = (column: ColumnProfile) => !!same && (same.distinct === 1 || !named(column)) && caseIndex >= 0 && !person(column) && !perCase.has(column) && column.distinct <= Math.min(40, column.filled * 0.2);
    guess.activityColumn = same && (!ordered[0] || score(ordered[0]) < 2 && !telling(ordered[0])) ? same.name : kindCode(ordered[0])?.name ?? kindWithin(ordered[0])?.name ?? ordered[0]?.name ?? codes()?.name ?? notDates().find(column => !measures(rows, column.index, column.name))?.name;
  }
  // Round LM-C95: "Completed" on nearly every row says how it went, beside the kind of booking (PayPal's "Type").
  if (guess.activityColumn && guess.caseColumn) guess.activityColumn = kindBeside(names, rows, names.indexOf(guess.activityColumn), names.indexOf(guess.caseColumn)) ?? stepBeside(names, rows, guess.activityColumn, guess.caseColumn) ?? guess.activityColumn;
  // Round LM-C187: the stage a move went to, not the one it left.
  if (guess.activityColumn && guess.caseColumn) guess.activityColumn = wentOnTo(names, rows, guess.activityColumn, guess.caseColumn, guess.timestampColumn) ?? guess.activityColumn;
  // Round LM-C229: what was entered on "date_entered" is the "value" beside it (the stages of HubSpot's deals), not the "source_id".
  if (guess.activityColumn && guess.caseColumn && !surelyStep(guess.activityColumn) && /entered/i.test(guess.timestampColumn ?? "")) {
    const entered = notDates().find(column => /^value$/i.test(column.name.trim()) && column.distinct > 1 && column.distinct <= Math.min(40, column.filled * 0.5));
    if (entered) guess.activityColumn = entered.name;
  }
  // Round LM-C144: the jobs of a pipeline ("job_name": "unit-tests") rather than the stage they belong to ("test").
  if (guess.activityColumn && guess.caseColumn && /^(?:stage|phase)(?:[ _-]?name)?$/.test(folded(guess.activityColumn).trim())) {
    const stage = columns.find(column => column.name === guess.activityColumn)!, caseIndex = names.indexOf(guess.caseColumn);
    guess.activityColumn = notDates().find(column => JOB_NAME.test(folded(column.name).trim()) && column.filled >= stage.filled && column.distinct > stage.distinct && column.distinct <= column.filled * 0.5 && within(rows, column.index, stage.index) && !caseLevelDate(rows, caseIndex, column.index))?.name ?? guess.activityColumn;
  }
  if (guess.activityColumn) guess.activityColumn = inOwnLanguage(names, rows, guess.activityColumn) ?? guess.activityColumn;
  if (!guess.resourceColumn) {
    // Only a column named like a person or role: a department or a product column looks the same by its values.
    // Round LM-C197: "Con perito" with "sì" and "no" says whether there was one, not who.
    // Round LM-C239: nor is the address they came from ("actor_ip").
    const people = notDates().filter(column => column.numbers < column.filled * 0.5 && column.distinct > 1 && !kindsOfTasks(rows, column.index) && !rows.every(row => { const value = (row[column.index] ?? "").trim(); return !value || IP_ADDRESS.test(value); }) && (personNamed(column.name) || dutchWho(names, column.name) || SERVANT.test(folded(column.name).trim()) && peopleValues(rows.map(row => (row[column.index] ?? "").trim()).filter(Boolean))) && !rows.every(row => { const value = (row[column.index] ?? "").trim(); return !value || SAID_YES.test(value); }) && !kindsOfCustomers(column.name, rows.map(row => row[column.index] ?? "")));
    // Round LM-C68: who did each step before who the case belongs to; else a number that stands for a person.
    const caseIndex = guess.caseColumn ? names.indexOf(guess.caseColumn) : -1;
    const doer = (column: ColumnProfile) => Number(hinted(column.name, DOER_HINT) && !(caseIndex >= 0 && caseLevelDate(rows, caseIndex, column.index)));
    // Round LM-C90: the person before their role or team ("Approver" beside "Approver Role").
    const group = (column: ColumnProfile) => Number(/(^|[^a-z])(role|rolle|group|gruppe|team|type|typ|department|email|e-mail|mail)$/i.test(column.name.trim()));
    // Round LM-C140: and the analyst before the program on a computer that is called an agent ("Agent Name": "PC-12").
    const reads = (column: ColumnProfile) => people.length > 1 && !(caseIndex >= 0 && caseLevelDate(rows, caseIndex, column.index)) && peopleValues(rows.map(row => (row[column.index] ?? "").trim()).filter(Boolean)) ? 1 : 0, reading = new Map(people.map(column => [column, reads(column)]));
    // Round LM-C288: "Apporté par" of a scrapyard ("Assurance", "Particulier") is one word a car, and the "Opérateur" beside it did the steps.
    const ofTheCase = (column: ColumnProfile) => Number(people.length > 1 && BY_WHOM.test(folded(column.name).trim()) && caseIndex >= 0 && caseLevelDate(rows, caseIndex, column.index)), whose = new Map(people.map(column => [column, ofTheCase(column)]));
    guess.resourceColumn = people.sort((a, b) => doer(b) - doer(a) || group(a) - group(b) || reading.get(b)! - reading.get(a)! || whose.get(a)! - whose.get(b)! || a.index - b.index)[0]?.name
      ?? notDates().find(column => column.distinct > 1 && column.distinct < column.filled && (hinted(column.name, PERSON_NUMBER) || hinted(column.name, STAFF_NUMBER) || hinted(column.name, BADGE)))?.name;
    // Round LM-C73: in a table without column names, the texts that read as people ("Anna Schulz", "a.schulz@…").
    guess.resourceColumn ??= notDates().find(column => /^Column \d+$/.test(column.name) && column.distinct > 1 && column.distinct < column.filled &&
      !(caseIndex >= 0 && caseLevelDate(rows, caseIndex, column.index)) && peopleValues(rows.map(row => (row[column.index] ?? "").trim()).filter(Boolean)))?.name;
    // Round LM-C88: under any name the texts that can only be people, where they change within the cases (a customer's address does not).
    guess.resourceColumn ??= notDates().find(column => column.distinct > 1 && column.distinct < column.filled && addressed(rows, column.index) && caseIndex >= 0 && !caseLevelDate(rows, caseIndex, column.index))?.name;
    // Round LM-C134: and those that read as people's names, where cases go from one to another.
    if (!guess.resourceColumn) { const people = peopleBeside(names, rows, guess.caseColumn); guess.resourceColumn = notDates().find(column => people.has(column.name) && !SORT_OF.test(folded(column.name)))?.name; }
    // Round LM-C137: "Bearbeitung" of a German office's list, where cases go from one name to another ("Vogt", "Fachamt"): its states are no names.
    guess.resourceColumn ??= notDates().find(column => /^\W*bearbeitung\W*$/i.test(column.name) && column.numbers < column.filled * 0.5 && column.filled >= rows.length * TEAM_ROWS && column.distinct > 1 && column.distinct <= column.filled * 0.5 && caseIndex >= 0 && !caseLevelDate(rows, caseIndex, column.index) &&
      !rows.some(row => WORK_STATE.test(folded(row[column.index] ?? ""))))?.name;
    // Round LM-C200: "Personal" of a German clinic is who treated ("Dr. Yildiz", "Pfl. Engel"); an English one says whether something is private, once a case.
    guess.resourceColumn ??= notDates().find(column => /^(?:(?:behandelndes|medizinisches|ausfuhrendes|zustandiges|arztliches) )?personal$/.test(folded(column.name).trim()) && column.numbers < column.filled * 0.5 && column.distinct > 2 && column.distinct <= column.filled * 0.5 && caseIndex >= 0 && !caseLevelDate(rows, caseIndex, column.index))?.name;
    // Round LM-C106: with no person anywhere, the team, where the steps of a case are done by several; one that stays through each case is whose case it is.
    // Round LM-C165: "Schicht" with "Früh" and "Spät" is when a patient came, not who saw them; nor is the queue a person waits in.
    const ofPeople = guess.caseColumn !== undefined && PERSON_CASE.test(folded(guess.caseColumn));
    guess.resourceColumn ??= notDates().find(column => hinted(column.name, TEAM_WORD) && !bloodGroups(rows, column.index) && !(ofPeople && /^(?:queue|warteschlange)$/.test(folded(column.name).trim())) && !rows.every(row => { const value = folded(row[column.index] ?? "").trim(); return !value || SHIFT_TIME.test(value); }) && column.numbers < column.filled * 0.5 && column.filled >= rows.length * TEAM_ROWS && column.distinct > 1 && column.distinct <= Math.min(TEAMS, column.filled * 0.5) && caseIndex >= 0 && !caseLevelDate(rows, caseIndex, column.index))?.name;
    // Round LM-C144: or the station of a workshop, a laboratory or a kitchen, where a case goes from one to the next and a step is done at several.
    guess.resourceColumn ??= notDates().find(column => STATION.test(folded(column.name).trim()) && column.numbers < column.filled * 0.5 && column.filled >= rows.length * TEAM_ROWS && column.distinct > 1 && column.distinct <= Math.min(TEAMS, column.filled * 0.5) && caseIndex >= 0 && !caseLevelDate(rows, caseIndex, column.index)
      && guess.activityColumn !== undefined && !within(rows, names.indexOf(guess.activityColumn), column.index)
      && !rows.some(row => UNIT_OF_AMOUNT.test(folded(row[column.index] ?? "").trim())))?.name;
    // Round LM-C223: "courier.company" of a list with a row an order did not place, cook and bring it.
    const comeBack = caseIndex >= 0 && new Set(rows.map(row => row[caseIndex] ?? "")).size <= 0.9 * rows.length;
    if (comeBack) guess.resourceColumn ??= notDates().find(column => hinted(column.name, COMPANY_WORD) && column.numbers < column.filled * 0.5 && column.filled >= rows.length * TEAM_ROWS && column.distinct > 1 && column.distinct <= Math.min(TEAMS, column.filled * 0.5) && caseIndex >= 0 && !caseLevelDate(rows, caseIndex, column.index))?.name;
    // Round LM-C117: the "provider" of a visit is who saw the patient; elsewhere it is a company or a program.
    if (names.some(name => /patient|visit|encounter|appointment/i.test(name))) guess.resourceColumn ??= notDates().find(column => /(^|[^a-z])provider(?:[ _-]?(?:name|id))?$/i.test(column.name.trim()) && column.distinct > 1)?.name;
    if (!guess.resourceColumn) delete guess.resourceColumn;
  }
  // Round LM-C340: the step is done by who enters it; the "CHECKER" beside a "MAKER" only lets it pass. A "Maker" alone is whose make a thing is.
  const maker = guess.resourceColumn !== undefined && !suggested.resourceColumn && CHECKER.test(folded(guess.resourceColumn).trim()) ? names.find(name => MAKER.test(folded(name).trim()) && !Object.values(guess).includes(name)) : undefined;
  if (maker) guess.resourceColumn = maker;
  const doer = doerBeside(names, rows, guess);
  if (doer) guess.resourceColumn = doer;
  // Round LM-C343: of an on-call program's messages (xMatters) the "Recipient" gets and answers them, and the "Device" is what they go to: a phone does no step.
  const answers = guess.resourceColumn === undefined || SENT_TO_WHAT.test(folded(guess.resourceColumn).trim()) ? names.find((name, index) => SENT_TO_WHOM.test(folded(name).trim()) && !Object.values(guess).includes(name) && names.some(other => SENT_TO_WHAT.test(folded(other).trim())) && namedPeople(rows, index)) : undefined;
  if (answers) guess.resourceColumn = answers;
  if (ofItsCustomers(names, rows, guess) || namesHomes(names, rows, guess.resourceColumn)) delete guess.resourceColumn;
  guess.lifecycleColumn ??= guessLifecycleColumn(names, rows, taken(), guess.caseColumn);
  if (!guess.lifecycleColumn) delete guess.lifecycleColumn;
  return guess;
}

/** Round OY: "Call Type Group" with "Potentially Life-Threatening" is a sort of call, though its values are written as names are. */
const SORT_OF = /(^|[^a-z])(?:type|category|class|priority|severity|status|kategorie|klasse|prioritat)([^a-z]|$)/;

/** Round LM-C210: a "user_id", "Login" or "Member", which may be who works on a case or whose case it is; not "user_by" or "assigned_user". */
const SOME_USER = /^(?:(?:app|web|end|external|distinct|anonymous)[ _-]?)?(?:users?(?:[ _-]?pseudo)?|usr|login|member|player|person|nutzer|benutzer|usuario|utilisateur|utente|gebruiker)[ _-]?(?:id|name|nr|no|number|key|uuid|e-?mail|code)?$/;
/** So many cases tell that, and this share of them has a user of its own. */
const CUSTOMERS_CASES = 20, CUSTOMERS_OWN = 0.6;
/** Round LM-C340: who plays a game or uses an app, however many sessions they come back for ("user_pseudo_id", "player_id"). */
const USES_IT = /pseudo|anonymous|distinct|player/;
const HOME = /^(?:unit|apartment|apt|flat|suite|room|wohnung|wohneinheit|appartement|logement|apartamento|piso|appartamento)(?:[ _-]?(?:no|nr|number|num|id))?\.?$/;
/** "2C", "104", "B-12". */
const DOOR = /^(?:\d{1,5} ?[A-Z]?|[A-Z] ?-?\d{1,4})$/i;
/** Round LM-C329: whether the resource is the flat that something was done in: "Unit" of a property's work orders reads like a team's name. */
export function namesHomes(names: readonly string[], rows: readonly string[][], column: string | undefined): boolean {
  if (column === undefined || !HOME.test(folded(column).trim())) return false;
  const index = names.indexOf(column), told = rows.map(row => (row[index] ?? "").trim()).filter(Boolean);
  return told.length > 0 && told.filter(value => DOOR.test(value)).length >= told.length * 0.9;
}
/**
 * Round LM-C210: 6,000 rentals of 2,205 users opened with those as who did the steps: Resources said for whom of them cases wait and asked
 * which one is a robot. Who has one case, or now and then another, and is on all of its events, is its customer and stays a column of the log.
 */
export function ofItsCustomers(names: readonly string[], rows: readonly string[][], {caseColumn, resourceColumn}: CsvRoleColumns): boolean {
  if (caseColumn === undefined || resourceColumn === undefined || !SOME_USER.test(folded(resourceColumn.replace(/([a-z\d])([A-Z])/g, "$1 $2")).trim())) return false;
  const caseIndex = names.indexOf(caseColumn), index = names.indexOf(resourceColumn), whose = new Map<string, string>();
  if (caseIndex < 0 || index < 0 || !caseLevelDate(rows, caseIndex, index)) return false;
  for (const row of rows) { const id = (row[caseIndex] ?? "").trim(), user = (row[index] ?? "").trim(); if (id && user) whose.set(id, user); }
  return whose.size >= CUSTOMERS_CASES && rows.length >= 2 * whose.size && (USES_IT.test(folded(resourceColumn)) || new Set(whose.values()).size >= CUSTOMERS_OWN * whose.size);
}

/** Whether each value of a column stands on one row, or on two of which one starts and the other ends a step. */
const ROW_BEFORE = /(^|[^a-z])(?:parent|previous|prev|predecessor|preceding|prior)([^a-z]|$)/;
/** Whether a column names the row before this one: another one on each row, and one value ("0", "-1") on those that have none. */
function namesRowBefore(rows: readonly (readonly string[])[], {name, index}: Pick<ColumnProfile, "name" | "index">): boolean {
  if (!ROW_BEFORE.test(folded(name).trim())) return false;
  const values = rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "" && !/^(?:0|-1|none|null)$/i.test(value));
  return new Set(values).size >= values.length * 0.98;
}

/**
 * Round LM-C147: the column that names each case by its address ("Case URL", "Ticket link"). Addresses are never taken for a
 * case otherwise, so "Type of request" beside it was, and a log of 858 requests opened with 3 cases.
 */
function linkedCase(columns: readonly ColumnProfile[], rows: number): string | undefined {
  const ending = /[ _-]*(?:url|uri|href|web ?link|link|address|adresse|permalink)$/i, own = (name: string) => name.replace(/([a-z\d])(?=(?:Url|URL|Uri|URI|Link|Href)$)/, "$1 ").replace(ending, "");
  const link = columns.find(({ name, filled, coded, distinct }) => ending.test(name) && own(name) !== "" && (whichCase(own(name)) || aboutSubject(own(name))) && filled >= 0.9 * rows && coded >= 0.9 * filled && distinct > 1 && distinct <= 0.8 * filled);
  return link && !columns.some((other) => other !== link && other.coded < 0.5 * other.filled && whichCase(other.name) && other.distinct >= 0.5 * link.distinct) ? link.name : undefined;
}

function stepOfItsOwn(rows: readonly string[][], index: number, marks: number): boolean {
  const seen = new Map<string, Array<ReturnType<typeof stepMark>>>();
  for (const row of rows) { const id = (row[index] ?? "").trim(); if (id) seen.set(id, [...seen.get(id) ?? [], stepMark(row[marks] ?? "")]); }
  const several = [...seen.values()].filter(held => held.length > 1);
  return several.length >= seen.size * 0.5 && several.every(held => held.length === 2 && held.includes("start") && held.includes("complete"));
}

/**
 * Round LM-C195: whether all that comes back in a table, but for its steps and people, stays the same for each value of a column: the
 * section and the length of a magazine's "Article", the hall and the guests of a venue's "Event name".
 */
function saysTheRest(column: ColumnProfile, columns: readonly ColumnProfile[], rows: readonly string[][], step: string | undefined): boolean {
  if (column.distinct < 5 || column.distinct * 1.5 > column.filled || personNamed(column.name)) return false;
  const others = columns.filter(other => other !== column && other.name !== step && other.distinct > 1 && other.distinct < other.filled && other.dates < other.filled * 0.5 && other.clock < other.filled * 0.5 && !personNamed(other.name) && !surelyStep(other.name));
  return others.length > 0 && others.every(other => other.distinct * 1.5 <= column.distinct && within(rows, column.index, other.index));
}

/** Whether every value of a column goes with one value of another. */
function within(rows: readonly string[][], index: number, outer: number): boolean {
  const held = new Map<string, string>();
  return rows.every(row => { const id = row[index] ?? "", value = row[outer] ?? "", known = held.get(id); if (known === undefined) held.set(id, value); return known === undefined || known === value; });
}

/** What a tracking service calls the text beside its status. */
const FINER = /(?:^|[^a-z])(?:message|description|desc|details?|text|event|sub[ _-]?status|status[ _-]?(?:message|detail|text)|beschreibung|meldung|descripcion|descrizione|libelle)$/;
/** The part of the steps that must come right after the same status for it to be too coarse, and how many different texts a step may be told in. */
const STAYS_SAME = 0.25, FINEST = 40;

/**
 * Round LM-C306: a parcel tracker's "status" is "in_transit" four times in a row, and the "message" beside it says what happened: "Picked up",
 * "Arrived at Facility", "Departed Facility". Where a status comes again and again within its cases and each text beside it goes with one status,
 * the text is the step. Null where the status tells as much.
 */
export function finerStep(names: readonly string[], rows: readonly string[][], step: string | undefined, caseColumn: string | undefined): string | null {
  const at = step === undefined ? -1 : names.indexOf(step), of = caseColumn === undefined ? -1 : names.indexOf(caseColumn);
  if (at < 0 || of < 0 || rows.length < 20 || !/(?:^|[^a-z])(?:status|state|code|tag)$/.test(folded(names[at]).trim())) return null;
  const kinds = (index: number) => new Set(rows.map(row => (row[index] ?? "").trim()).filter(Boolean)).size, coarse = kinds(at);
  let pairs = 0, same = 0;
  const lasts = new Map<string, readonly string[]>(), stays: [readonly string[], readonly string[]][] = [];
  for (const row of rows) { const id = row[of] ?? "", last = lasts.get(id); if (last) { pairs++; if (last[at] === row[at]) { same++; stays.push([last, row]); } } lasts.set(id, row); }
  if (coarse < 2 || !pairs || same < STAYS_SAME * pairs) return null;
  return names.find((name, index) => index !== at && index !== of && FINER.test(folded(name).trim()) && !personNamed(name) && !oldValueColumn(name)
    && kinds(index) <= Math.min(FINEST, rows.length / 5) && rows.filter(row => (row[index] ?? "").trim()).length >= rows.length * 0.95
    && within(rows, index, at) && stays.filter(([last, row]) => last[index] !== row[index]).length >= stays.length / 2) ?? null;
}

/** What a payment network, a carrier or a ticket tool calls the reason of a status. */
const REASON = /(?:^|[^a-z])(?:reason|sub[ _-]?status|sub[ _-]?state|status[ _-]?reason|cause|motivo|motif|raison|grund|statusgrund|reden|powod)(?:[ _-]?(?:code|cd|id))?$/;

/**
 * Round LM-C307: the column that is read with a status that comes again and again: a payment's "status" is "ACSP" three times in a row, and the
 * "reason" beside it ("G000", "G001", "G002"; empty for a status that needs none) says which step it was. Neither tells it alone, so both are
 * the step together. Null where the status changes from row to row, or where the reason is one of many or does not part the steps.
 */
export function reasonOfStep(names: readonly string[], rows: readonly string[][], step: string | undefined, caseColumn: string | undefined): string | null {
  const at = step === undefined ? -1 : names.indexOf(step), of = caseColumn === undefined ? -1 : names.indexOf(caseColumn);
  if (at < 0 || of < 0 || rows.length < 20 || !/(?:^|[^a-z])(?:status|state|code)$/.test(folded(names[at]).trim())) return null;
  const cell = (row: readonly string[], index: number) => (row[index] ?? "").trim(), lasts = new Map<string, readonly string[]>(), stays: [readonly string[], readonly string[]][] = [];
  let pairs = 0;
  for (const row of rows) { const last = lasts.get(row[of] ?? ""); if (last) { pairs++; if (cell(last, at) === cell(row, at)) stays.push([last, row]); } lasts.set(row[of] ?? "", row); }
  if (!pairs || stays.length < STAYS_SAME * pairs) return null;
  return names.find((name, index) => {
    if (index === at || index === of || !REASON.test(folded(name).trim())) return false;
    const together = new Set(rows.map(row => `${cell(row, at)}\n${cell(row, index)}`)).size;
    return together <= Math.min(FINEST, rows.length / 5) && stays.filter(([last, row]) => cell(last, index) !== cell(row, index)).length >= stays.length * 0.75;
  }) ?? null;
}

/** Messages that tell how something stands ("StatusNotification", "status_changed", "State update"), and the column of what they told. */
const TELLS_STATUS = /(?:^|[^a-z])(?:status|state|zustand|statut|estado|stato)(?:[^a-z]|$)/, STATUS_TOLD = /(?:^|[^a-z.]|\.)(?:status|state|zustand|statut|estado|stato)$/;
/** States such a message may tell, and rows it must be. */
const MOST_STATES = 20, TOLD_ROWS = 10;
/**
 * Round LM-C329: of a charging station's messages "StatusNotification" comes three times a session, and only the "status" beside it, which no other
 * message has, says that the car was charging or the plug broke down. That 24% of the sessions of one model end in "Faulted" was told of a column.
 */
export function statusOfStep(names: readonly string[], rows: readonly string[][], step: string | undefined): string | null {
  const at = step === undefined ? -1 : names.indexOf(step);
  if (at < 0) return null;
  const cell = (row: readonly string[], index: number) => (row[index] ?? "").trim(), tells = new Set(rows.map(row => cell(row, at)).filter(value => hinted(value, TELLS_STATUS)));
  const steps = new Set(rows.map(row => cell(row, at)).filter(Boolean)).size;
  if (!tells.size || tells.size === steps || steps < 3) return null;
  return names.find((name, index) => {
    if (index === at || !hinted(name.trim(), STATUS_TOLD) || oldValueColumn(name)) return false;
    const told = rows.filter(row => cell(row, index));
    return told.length >= TOLD_ROWS && told.every(row => tells.has(cell(row, at))) && told.length >= 0.9 * rows.filter(row => tells.has(cell(row, at))).length && new Set(told.map(row => cell(row, index))).size > 1 && new Set(told.map(row => cell(row, index))).size <= MOST_STATES;
  }) ?? null;
}

/** What says which part someone or something has in a case: a phone call's customer, its queue and its agent. */
const PART_IN_IT = /(?:^|[^a-z])(?:purpose|role|rolle|party|participant[ _]?type|leg[ _]?type|kind)$/;
/** Round LM-C307: that column of the lists the events stand in (`between`), where the same step is done by several: "interact" of a call is the customer's, the queue's or the agent's. Round LM-C331: so do the segments of calls in a table of their own ("segmentType" beside "purpose"): waiting in the queue and talking were one step. */
export function partOfStep(names: readonly string[], rows: readonly string[][], step: string | undefined, between: readonly string[] | undefined): string | null {
  const at = step === undefined ? -1 : names.indexOf(step), among = between ?? (at >= 0 && /^segment[ _]?type$/i.test(names[at].trim()) ? names : undefined);
  if (at < 0 || !among) return null;
  return among.find((name) => {
    const by = names.indexOf(name), whose = new Map<string, Set<string>>();
    if (by < 0 || by === at || !PART_IN_IT.test(folded(name).trim())) return false;
    for (const row of rows) { const what = (row[at] ?? "").trim(), who = (row[by] ?? "").trim(); if (!who) return false; whose.set(what, (whose.get(what) ?? new Set()).add(who)); }
    return new Set([...whose.values()].flatMap((parts) => [...parts])).size <= 12 && [...whose.values()].some((parts) => parts.size > 1);
  }) ?? null;
}

/** Round LM-C88: the column whose words say only whether a row starts or ends its step, where another text could be the step. */
function stepMarksColumn(names: readonly string[], rows: readonly string[][], activity: string | undefined): {name: string; index: number} | null {
  const index = names.findIndex((name, at) => {
    if (name === activity) return false;
    const marks = rows.map(row => (row[at] ?? "").trim()).filter(Boolean).map(stepMark);
    return marks.length >= rows.length * 0.9 && marks.includes("start") && marks.includes("complete") && marks.every(Boolean);
  });
  if (index < 0) return null;
  const others = names.some((name, at) => {
    if (at === index) return false;
    const values = rows.map(row => (row[at] ?? "").trim()).filter(Boolean), distinct = new Set(values).size;
    return values.length >= rows.length * 0.9 && distinct > 1 && distinct <= values.length * 0.5 && !personNamed(name) && !caseNamed(name) && !values.every(value => NUMBER.test(value) || looksLikeDate(value));
  });
  return others ? { name: names[index], index } : null;
}

/** A step written as a code: a number, up to three capitals, or capitals with digits ("10", "E", "A04", "ME-21"). */
export const STEP_CODE = /^(?:\d+|[A-Z]{1,3}|(?=.*\d)[A-Z0-9._-]{1,10})$/;
/** Round LM-C328: under a name that says so ("Activity Code"), a longer word in capitals is one too: "RNEW", "SUBM" beside "Renewal review started". */
const CODES_NAMED = /(?:^|[^a-z])(?:codes?|cd|kurzel|kz|schlussel)$/, NAMED_CODE = /^[A-Z0-9][A-Z0-9_./=&+*-]{0,11}$/;
/** Round LM-C334: how a workflow engine names its steps for itself (Flowable's "TASK_DEF_KEY_" "assessClaim" beside "NAME_" "Assess claim"). */
const KEYS_NAMED = /(?:^|[^a-z])(?:key|id)_?$/, NAMED_KEY = /^\p{L}[\p{L}\d_.-]*$/u;
export const CODE_TEXT_HINT = /name|text|txt|desc|label|title|bezeichnung|beschreibung|benennung|omschrijving|naam|libelle|(^|[^a-z])nom([^a-z]|$)|nombre|meaning/;

/** Round LM-C379: the part of the codes that must have a text of their own: a patent office has two for "Email Notification" ("EML_NTR", "EML_NTF"). */
const OWN_TEXTS = 0.8;
/** What a code and its text are of: "event" of "eventCode" and "eventDescriptionText". */
const nameStem = (name: string): string => folded(name.trim().replace(/([a-z\d])([A-Z])/g, "$1 $2")).replace(/(?:[ _.-]*(?:codes?|cd|descriptions?|descr?|text|txt|name|label|title))+$/, "");

/**
 * Round LM-C66: the column that says in words what the activity column's codes stand for ("Step" 10, 20, 30 beside "Step
 * description"; "Activity" A04 beside "Activity Name"): one text a code and one code a text, named as a text or after
 * the codes' column. Undefined when the activities are words themselves or no column names them.
 * Round LM-C110: "step" 1, 2, 3 beside "step_title" only counts the steps, and each automation has its own first one: there
 * the texts named after the numbers' column are the steps although a number stands for several of them.
 */
export function codeNameColumn(names: readonly string[], rows: readonly string[][], activity: string | undefined, skip: readonly (string | undefined)[] = []): string | undefined {
  const at = activity === undefined ? -1 : names.indexOf(activity);
  if (at < 0) return undefined;
  const codes = rows.map(row => (row[at] ?? "").trim());
  const filled = codes.filter(code => code !== "");
  const named = hinted(activity!.trim(), CODES_NAMED), keyed = hinted(activity!.trim(), KEYS_NAMED), isCode = (text: string) => STEP_CODE.test(text) || named && NAMED_CODE.test(text) || keyed && NAMED_KEY.test(text);
  if (new Set(filled).size < 2 || !filled.every(isCode)) return undefined;
  const stem = activity!.trim().toLowerCase();
  const counted = !filled.every(code => /^\d{1,3}$/.test(code)) ? undefined : names.find((name, index) => {
    const lower = name.trim().toLowerCase();
    if (index === at || skip.includes(name) || !lower.startsWith(stem) || !/^[ _.-]/.test(lower.slice(stem.length)) || !hinted(lower.slice(stem.length + 1), CODE_TEXT_HINT)) return false;
    const texts = rows.map(row => (row[index] ?? "").trim()), said = texts.filter(Boolean), kinds = new Set(said).size;
    return said.length === filled.length && texts.every((text, row) => (text === "") === (codes[row] === "")) && kinds > 1 && kinds <= Math.max(10, said.length / 2)
      && !said.some(text => looksLikeDate(text) || NUMBER.test(text));
  });
  return names.find((name, index) => {
    if (index === at || skip.includes(name) || !(hinted(name, CODE_TEXT_HINT) || name.trim().toLowerCase().startsWith(`${stem} `))) return false;
    if (personNamed(name) && !name.trim().toLowerCase().startsWith(stem)) return false;
    const textOf = new Map<string, string>(), codeOf = new Map<string, string>(), shared = named && hinted(name, CODE_TEXT_HINT) && nameStem(name) === nameStem(activity!);
    for (let row = 0; row < rows.length; row += 1) {
      const code = codes[row], text = (rows[row][index] ?? "").trim();
      if (code === "" && text === "") continue;
      if (code === "" || text === "" || looksLikeDate(text) || NUMBER.test(text)) return false;
      if ((textOf.get(code) ?? text) !== text || (codeOf.get(text) ?? code) !== code && !shared) return false;
      textOf.set(code, text); codeOf.set(text, code);
    }
    return codeOf.size >= textOf.size * OWN_TEXTS && [...codeOf.keys()].some(text => !isCode(text));
  }) ?? counted;
}

/** A person's name in two to four capitalised words, the last name first or last, an initial among them. */
const FULL_NAME = /^\p{Lu}[\p{L}'’-]+(?:,? (?:(?:van|von|de|der|den|del|di|da|la|le|ten|ter|al) )*\p{Lu}(?:[\p{L}'’-]+|\.)){1,3}$/u;
/** An address or a login made of a name ("anna.schulz@firma.de", "a.schulz"). */
const LOGIN = /^[\p{L}][\p{L}'-]*[._]\p{L}[\p{L}'-]+(?:@\S+)?$|^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
/** A person by title, last name first, or address: "Dr. Koch", "Frau Weiss", "Koch, Anna", "a.koch@firma.de". */
const TITLED = /^(?:(?:dr|prof|mr|mrs|ms|hr|fr|sr|sra|dott|ing)\.\s*|(?:herr|frau|mme|mevr)\s+)\p{L}|^[^\s@]+@[^\s@]+\.[^\s@]+$/iu;
const LAST_FIRST = /^\p{Lu}[\p{L}'’-]+, \p{Lu}(?:[\p{L}'’-]+|\.)(?: \p{Lu}(?:[\p{L}'’-]+|\.))?$/u;
/** Round LM-C88: whether nearly every text of a column can only be a person. */
function addressed(rows: readonly string[][], index: number): boolean {
  const values = rows.map(row => (row[index] ?? "").trim()).filter(Boolean);
  return values.length > 0 && values.filter(value => TITLED.test(value) || LAST_FIRST.test(value)).length >= values.length * 0.9
    // Round LM-C141: "Dallas, TX" is a place.
    && !values.some(value => /, [A-Z]{2}$/.test(value));
}
/** Round LM-C343: whether nearly all texts of a column read as names or logins, whichever share a first or a last name. */
const namedPeople = (rows: readonly string[][], index: number) => { const texts = rows.map(row => (row[index] ?? "").trim()).filter(Boolean); return texts.length > 0 && texts.filter(text => FULL_NAME.test(text) || LOGIN.test(text)).length >= texts.length * 0.9; };
/** Whether texts read as people: nearly all of them, by at least two different first words ("Check Invoice", "Check Order" are steps). */
export function peopleValues(values: readonly string[]): boolean {
  if (!values.length || values.filter(value => FULL_NAME.test(value) || LOGIN.test(value)).length < values.length * 0.9) return false;
  // Round OW: "NOT COMPETED" and "FULL AND OPEN COMPETITION" of the government's contracts were who did the steps.
  if (values.some(value => /\s(?:and|or|of|the|for|with|not)\s|^not\s/i.test(value))) return false;
  const all = [...new Set(values)], firsts = new Set(all.map(value => value.split(/[\s,._@]+/)[0])), lasts = new Set(all.map(value => value.split("@")[0].split(/[\s,._]+/).pop()));
  return firsts.size >= all.length * 0.6 && lasts.size >= all.length * 0.6;
}

/** Places and things whose names look like people's ("New York", "Mona Lisa"). */
const NO_PERSON = /(^|[^a-z])(city|town|place|location|ort|stadt|ville|ciudad|citta|street|strasse|address|adresse|country|region|site|product|produkt|item|artikel|model|title|titel|company|firma|vendor|supplier|lieferant|customer|kunde|client|account|carrier|warehouse|lager|restaurant|shop|store|hotel|merchant|branch|filiale|source|program|software|app|application)([^a-z]|$)/;
/** A program that writes a log, but in a clinic's tables who saw the patient. */
const PROVIDER = /(^|[^a-z])provider([^a-z]|$)/, CLINIC = /patient|visit|encounter|appointment/i;
/**
 * Round LM-C134: the columns whose values read as people's names under whatever name ("Vyřídil", "Käsittelijä") and
 * change within the cases, where another text is the step: cases begin with the same few steps, and with anyone. In every
 * seventh table an office may keep, the people were the steps, or were told to be nobody.
 */
function peopleBeside(names: readonly string[], rows: readonly string[][], caseColumn: string | undefined): Set<string> {
  const caseIndex = caseColumn === undefined ? -1 : names.indexOf(caseColumn), found = new Set<string>();
  if (caseIndex < 0 || rows.length < 20) return found;
  // Round LM-C223: in a table of one row a case, cases go from nobody to nobody: the restaurant of an order cooked, fetched and brought it.
  if (new Set(rows.map(row => row[caseIndex] ?? "")).size > 0.9 * rows.length) return found;
  const begins = (index: number) => {
    const seen = new Set<string>(), first = new Map<string, number>();
    for (const row of rows) { const id = row[caseIndex] ?? "", value = (row[index] ?? "").trim(); if (!seen.has(id)) { seen.add(id); first.set(value, (first.get(value) ?? 0) + 1); } }
    return seen.size < 5 ? 0 : Math.max(...first.values()) / seen.size;
  };
  const shares = names.map((_, index) => {
    const values = rows.map(row => (row[index] ?? "").trim()).filter(Boolean), kinds = new Set(values).size;
    return index === caseIndex || values.length < rows.length * 0.5 || kinds < 2 || kinds > values.length * 0.5 || values.filter(value => looksLikeDate(value) || looksLikeTimeOfDay(value)).length > values.length * 0.2 || caseLevelDate(rows, caseIndex, index) ? -1 : begins(index);
  });
  names.forEach((name, index) => {
    if (shares[index] < 0 || hinted(name, NO_PERSON) || hinted(name, PROVIDER) && !names.some(other => CLINIC.test(other)) || surelyStep(name) || !peopleValues(rows.map(row => (row[index] ?? "").trim()).filter(Boolean))) return;
    if (shares.some((share, other) => other !== index && share >= shares[index] + 0.2 && share >= 1.3 * shares[index])) found.add(name);
  });
  return found;
}

/** Round LM-C62: the first column of people ("Deal owner", "Operator") in a table read as steps, whose resource the guesses above left out or took for the case. */
export function peopleColumn(names: readonly string[], rows: readonly string[][], skip: readonly (string | undefined)[]): string | undefined {
  return profile(names, rows).find(column => !skip.includes(column.name) && column.filled > 0 && column.distinct > 1 && column.numbers < column.filled * 0.5 && column.dates < column.filled * 0.5 &&
    personNamed(column.name) && !/(^|[^a-z])by$/i.test(column.name) && !kindsOfCustomers(column.name, rows.map(row => row[column.index] ?? "")))?.name;
}

/**
 * Whether a column says no step though its name does: the same in each of ten rows or more or, given the case column,
 * the same all through every case (Round LM-C69).
 */
const STATUS_NAME = /^(?:\W|payment|transaction|zahlungs?)*(?:status|state|estado|etat|statut|stato)\W*$/, KIND_NAME = /^(?:\W|payment|transaction|booking|buchungs?|transaktions?|zahlungs?)*(?:type|typ|art|kind|tipo|soort|description|beschreibung)\W*$/;
/** How often a column changes from one row of a case to its next. */
function movesOf(rows: readonly string[][], index: number, caseIndex: number): number {
  const held = new Map<string, string>();
  let changed = 0;
  for (const row of rows) { const id = row[caseIndex] ?? "", value = (row[index] ?? "").trim(), before = held.get(id); if (before !== undefined && before !== value) changed++; held.set(id, value); }
  return changed;
}
/** Whether a column's values are events as services call them, a few of them: "invoice.payment_failed", "order.created". */
const namesEvents = (rows: readonly string[][], index: number) => { const values = rows.map(row => (row[index] ?? "").trim()).filter(Boolean), kinds = new Set(values).size; return kinds > 1 && kinds <= 40 && values.length >= rows.length * 0.95 && values.every(value => /^[a-z][a-z_]*(?:\.[a-z_]+)+$/i.test(value)); };
/** Whether nearly every value of one column comes with one value of another. */
function saysAll(rows: readonly string[][], index: number, other: number): boolean {
  const pairs = new Map<string, Map<string, number>>();
  for (const row of rows) { const value = (row[index] ?? "").trim(), beside = (row[other] ?? "").trim(), counts = pairs.get(value) ?? new Map<string, number>(); counts.set(beside, (counts.get(beside) ?? 0) + 1); pairs.set(value, counts); }
  return [...pairs.values()].every(counts => { const all = [...counts.values()]; return Math.max(...all) >= 0.9 * all.reduce((sum, count) => sum + count, 0); });
}
/** Whether three rows in four say the same in a column. */
function mostlyOne(rows: readonly string[][], index: number): boolean {
  const counts = new Map<string, number>();
  for (const row of rows) { const value = (row[index] ?? "").trim(); counts.set(value, (counts.get(value) ?? 0) + 1); }
  return Math.max(...counts.values()) >= 0.75 * rows.length;
}

/**
 * Round LM-C95: the column of kinds ("Payment", "Refund", "Withdrawal") beside a status that says the same on three rows
 * in four, where the kinds change within the cases more often than the status does. A ticket's "Type" stays the same
 * through it and is no step.
 */
export function kindBeside(names: readonly string[], rows: readonly string[][], status: number, caseIndex: number): string | undefined {
  if (rows.length < 10 || caseIndex < 0) return undefined;
  // Round LM-C239: "Completed" at nearly every stop of a tour ("Stop Status") says less than which one it was ("Stop Name").
  const of = /^(\S.*?)[ _-]?(?:status|state)$/.exec(folded(names[status] ?? "").trim())?.[1];
  const itself = of === undefined || !mostlyOne(rows, status) ? -1 : names.findIndex((name) => [of, `${of}name`, `${of}title`].includes(folded(name).trim().replace(/[ _-](?=name$|title$)/, "")));
  if (itself >= 0 && itself !== caseIndex && new Set(rows.map(row => row[itself] ?? "")).size <= rows.length * 0.5 && movesOf(rows, itself, caseIndex) > 2 * movesOf(rows, status, caseIndex)) return names[itself];
  // Round LM-C342: nor than the "Label" beside the plain "Status" of OutSystems' activities, "Closed" once they are done.
  const label = STATUS_NAME.test(folded(names[status] ?? "")) && mostlyOne(rows, status) ? names.findIndex((name, index) => index !== status && index !== caseIndex && /^(?:label|bezeichnung|libelle)$/.test(folded(name).trim())) : -1;
  if (label >= 0 && new Set(rows.map(row => row[label] ?? "")).size <= Math.min(40, rows.length * 0.3) && movesOf(rows, label, caseIndex) > 2 * movesOf(rows, status, caseIndex)) return names[label];
  if (!STATUS_NAME.test(folded(names[status] ?? ""))) {
    // Round LM-C219: what a service sends whenever something happens names it ("invoice.finalized", "invoice.payment_failed"); the status
    // within what it is about ("data.object.status") stays "open" through both. Unless the status says more: a dispute is closed "won" or "lost".
    const event = STATUS_NAME.test(folded(names[status] ?? "").replace(/^.*\./, "")) ? names.findIndex((name, index) => index !== status && index !== caseIndex && /^(?:(?:event|webhook)[ _.]?)?(?:type|name|topic|event)$/.test(folded(name).trim()) && namesEvents(rows, index)) : -1;
    if (event >= 0) return movesOf(rows, event, caseIndex) > movesOf(rows, status, caseIndex) && saysAll(rows, event, status) ? names[event] : undefined;
    // Round LM-C297: "Violations were cited" is the "ACTION" of 95 inspections in 100; which kind each was stands beside its date ("INSPECTION TYPE", "INSPECTION DATE").
    if (!mostlyOne(rows, status)) return undefined;
    const kinds = names.map((name) => /^(\S.*?)[ _-]?type$/.exec(folded(name).trim())?.[1]), kind = kinds.findIndex((own, index) => own !== undefined && index !== status && index !== caseIndex && names.some((name) => /^(?:date|time)[ _-]?(?:time)?$/.test(folded(name).trim().startsWith(own) ? folded(name).trim().slice(own.length).replace(/^[ _-]/, "") : "")));
    return kind >= 0 && new Set(rows.map((row) => row[kind] ?? "")).size <= 40 && movesOf(rows, kind, caseIndex) > 2 * movesOf(rows, status, caseIndex) ? names[kind] : undefined;
  }
  // Round LM-C333: "STARTED" and "COMPLETED" stand once for each of the jobs beside them.
  const ran = ranBeside(names, rows, status, caseIndex);
  if (ran) return ran;
  // Round PA: "success", "failed" and "upstream_failed" are how a pipeline's tasks went, and "task_id" ("extract", "load") which they were.
  if (tellsRuns(rows, status)) {
    const task = names.find((name, index) => index !== status && index !== caseIndex && TASK_ITSELF.test(folded(name).trim()) && new Set(rows.map(row => row[index] ?? "")).size <= rows.length * 0.5 && movesOf(rows, index, caseIndex) > movesOf(rows, status, caseIndex));
    if (task !== undefined) return task;
  }
  // Round LM-C240: where the status only says how each went ("success", "declined" of a payment), any kinds that differ within the cases do ("purchase", "refund").
  const results = tellsResults(rows, status);
  if (!results && !mostlyOne(rows, status)) return undefined;
  const moves = (index: number) => movesOf(rows, index, caseIndex);
  const own = results ? 0 : moves(status);
  return names.find((name, index) => index !== status && index !== caseIndex && KIND_NAME.test(folded(name)) && new Set(rows.map(row => row[index] ?? "")).size <= rows.length * 0.5 && moves(index) > 2 * own);
}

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

/** Whether a column has another value on most rows of a case than on the row before, in cases of several rows. */
function movesWithin(rows: readonly string[][], caseIndex: number, index: number): boolean {
  const last = new Map<string, string>();
  let next = 0, moved = 0;
  for (const row of rows) {
    const key = (row[caseIndex] ?? "").trim(), value = (row[index] ?? "").trim(), before = last.get(key);
    if (!key) continue;
    if (before !== undefined) { next++; if (before !== value) moved++; }
    last.set(key, value);
  }
  return next >= rows.length * 0.2 && moved >= next * 0.8;
}

/**
 * Round LM-C337: a clinic's list of changes has the appointment's own day and hour in two columns ("Appt Date", "Appt Time") and when each status was
 * set in a third ("Changed At"). The first two were joined, and every step of a visit was at the time it was booked for. Where the two stay the
 * same through each case and another column holds a day and a time that move on: that one.
 */
export function momentBeside(names: readonly string[], rows: readonly string[][], joined: readonly string[], caseColumn: string | undefined): string | undefined {
  const caseIndex = caseColumn === undefined ? -1 : names.indexOf(caseColumn);
  if (caseIndex < 0 || !joined.every(name => caseLevelDate(rows, caseIndex, names.indexOf(name)))) return undefined;
  return names.find((name, index) => index !== caseIndex && !joined.includes(name) && !plannedColumnName(name) && movesWithin(rows, caseIndex, index) &&
    rows.filter(row => { const value = (row[index] ?? "").trim(); return /\d:\d\d/.test(value) && looksLikeDate(value); }).length >= rows.length * 0.9);
}

/** Round LM-C148: the other column of the same name ("Date (2)" beside "Date", as namesApart calls it) where only that one changes within the cases, else the column itself. */
export function twinWithinCases(names: readonly string[], rows: readonly string[][], name: string, caseIndex: number): string {
  const at = names.indexOf(name);
  if (at < 0 || !caseLevelDate(rows, caseIndex, at)) return name;
  const filled = (index: number) => rows.filter(row => (row[index] ?? "").trim() !== "").length;
  return names.find((other, index) => other.startsWith(`${name} (`) && /^ \(\d+\)$/.test(other.slice(name.length)) && 2 * filled(index) >= filled(at) && !caseLevelDate(rows, caseIndex, index)) ?? name;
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
export function guessLifecycleColumn(names: readonly string[], rows: readonly string[][], taken: ReadonlySet<string> = new Set(),
  /** Round LM-C320: whose rows are told apart: "Current Status" ("complete", "withdrawn"), the same on all of a permit's, says how the permit stands. */
  caseColumn?: string): string | undefined {
  const caseIndex = caseColumn === undefined ? -1 : names.indexOf(caseColumn);
  if (names.some(name => name === "lifecycle" || name === "lifecycle:transition")) return undefined;
  let best: {name: string; score: number} | undefined;
  names.forEach((name, index) => {
    if (taken.has(name)) return;
    const values = rows.map(row => (row[index] ?? "").trim()).filter(value => value !== "");
    if (values.length < Math.max(1, rows.length * 0.5)) return;
    // Round LM-C78: or the start and end words of other languages and tools ("Beginn", "Ende"; "done"), both of them.
    // Round LM-C108: and jBPM's "type" beside its nodes, 0 where one was entered and 1 where it was left.
    if (!best && /^(log[ _]?)?type$/i.test(name.trim()) && names.some(other => flowNode(other, names)) && values.includes("0") && values.includes("1") && values.every(value => value === "0" || value === "1")) { best = {name, score: 1}; return; }
    const marks = values.map(stepMark), marked = marks.includes("start") && marks.includes("complete");
    const words = values.filter((value, at) => LIFECYCLE_VALUE.test(value) || (marked && marks[at] !== null));
    if (words.length < values.length * 0.95) return;
    const distinct = new Set(words.map(value => value.toLowerCase())).size;
    if (!hinted(name, LIFECYCLE_NAME) && (distinct < 2 || caseIndex >= 0 && caseLevelDate(rows, caseIndex, index))) return;
    const score = distinct + (hinted(name, LIFECYCLE_NAME) ? 100 : 0);
    if (!best || score > best.score) best = {name, score};
  });
  return best?.name;
}

/** Who sent each message: a bank by its BIC, a party or a system. */
const SENT_FROM = /^(?:from|sender|sending|reported[ _-]?by|instructing)[ _-]?(?:bic|bank|party|agent|institution|org(?:anisation|anization)?|participant)$/;

/** Round LM-C201: whose job the step is, where the person told so far stays the same through each case. */
const HANDLES = /(^|[^a-z])(?:officer|(?:case|claims?)[ _-]?(?:handler|worker|manager)|handler|sachbearbeiter(?:in)?|bearbeiter(?:in)?|technician|operator|clerk)([^a-z]|$)/;

/**
 * Round LM-C117: the "Employee" a request is about, or whom a ticket belongs to, stays the same through each case; who did
 * each of its steps stands beside it ("Action By"). Null where the person told so far changes within the cases, or no other does.
 */
export function doerBeside(names: readonly string[], rows: readonly string[][], roles: CsvRoleColumns): string | null {
  const {caseColumn, resourceColumn} = roles, caseIndex = caseColumn === undefined ? -1 : names.indexOf(caseColumn), who = resourceColumn === undefined ? -1 : names.indexOf(resourceColumn);
  // Round LM-C139: "Aktion von" beside "Aktion", rather than the "Mitarbeiter" it is about.
  const step = roles.activityColumn === undefined ? "" : folded(roles.activityColumn).trim(), by = !step ? -1 : names.findIndex(name => beside(name, WHO_OF) === step);
  if (by >= 0 && by !== who && caseIndex >= 0 && !Object.values(roles).includes(names[by]) && (who < 0 || caseLevelDate(rows, caseIndex, who)) && !caseLevelDate(rows, caseIndex, by) && rows.filter(row => (row[by] ?? "").trim()).length >= rows.length * 0.5) return names[by];
  const done = who < 0 || !GIVEN_TO.test(folded(resourceColumn!).trim()) ? -1 : names.findIndex(name => DONE_BY.test(folded(name).trim()));
  if (done >= 0 && !Object.values(roles).includes(names[done]) && rows.filter(row => (row[done] ?? "").trim()).length >= rows.length * 0.5) return names[done];
  // Round LM-C239: a result entered on "Tested On" is by whoever is named under "Tested By", not by whom the test was given to.
  const when = /^(?!(?:sys[ _])?(?:updated|modified|changed|edited|created))(\w+ed)[ _-]?(?:on|at|date|time)$/.exec(folded(roles.timestampColumn ?? "").trim())?.[1], did = !when || who < 0 || !GIVEN_TO.test(folded(resourceColumn!).trim()) ? -1 : names.findIndex(name => new RegExp(`^${when}[ _-]?by$`).test(folded(name).trim()));
  if (did >= 0 && !Object.values(roles).includes(names[did]) && rows.filter(row => (row[did] ?? "").trim()).length >= rows.length * 0.5) return names[did];
  // Round LM-C247: whoever wrote each entry of a task's history ("Updated By", another one from entry to entry), not whom the task is given to. Beside "Updated On" it is only who touched a record last.
  const entered = /^(?:(?:entry|event)[ _-]?)?(?:date|time|timestamp|when)(?:[ _-]?time)?$/.test(folded(roles.timestampColumn ?? "").trim());
  const wrote = who < 0 || caseIndex < 0 || !entered || !GIVEN_TO.test(folded(resourceColumn!).trim()) ? -1 : names.findIndex(name => /^(?:updated|changed|modified|edited)[ _-]?by$/.test(folded(name).trim()));
  if (wrote >= 0 && !Object.values(roles).includes(names[wrote]) && !caseLevelDate(rows, caseIndex, wrote) && rows.filter(row => (row[wrote] ?? "").trim()).length >= rows.length * 0.9) return names[wrote];
  // Round LM-C138: the "Resource" of a workshop's plan is a bench or a machine, and who works at it the "Operator" beside it.
  if (who >= 0 && /^resource$/.test(folded(resourceColumn!).trim())) {
    const texts = (index: number) => rows.map(row => (row[index] ?? "").trim()).filter(Boolean), hand = names.findIndex(name => /^(?:operator|worker|employee|technician)(?:[ _]?name)?$/.test(folded(name).trim()));
    if (hand >= 0 && !Object.values(roles).includes(names[hand]) && !peopleValues(texts(who)) && texts(hand).length >= rows.length * 0.5 && peopleValues(texts(hand))) return names[hand];
  }
  // Round LM-C236: whoever took the task on, rather than the group it was given to (Appian's "Task Owner" beside "Assigned To").
  const taken = who < 0 || !GIVEN_TO.test(folded(resourceColumn!).trim()) ? -1 : names.findIndex(name => TOOK_ON.test(folded(name).trim()));
  if (taken >= 0 && !Object.values(roles).includes(names[taken]) && caseIndex >= 0 && !caseLevelDate(rows, caseIndex, taken) && rows.filter(row => (row[taken] ?? "").trim()).length >= rows.length * 0.5) return names[taken];
  const given = who < 0 || !AT_COMPUTER.test(folded(resourceColumn!).trim()) || !names.some(name => machineNamed(name)) ? -1 : names.findIndex(name => GIVEN_TO.test(folded(name).trim()));
  if (given >= 0 && !Object.values(roles).includes(names[given]) && rows.filter(row => (row[given] ?? "").trim()).length >= rows.length * 0.3) return names[given];
  if (caseIndex < 0 || who < 0 || !caseLevelDate(rows, caseIndex, who)) return null;
  const used = new Set(Object.values(roles));
  // Round LM-C307: the bank each message of a payment came from, not the one it goes through from start to end.
  const from = names.findIndex((name, index) => SENT_FROM.test(folded(name).trim()) && !used.has(name) && !caseLevelDate(rows, caseIndex, index) && rows.filter(row => (row[index] ?? "").trim()).length >= rows.length * 0.9 && new Set(rows.map(row => row[index])).size <= Math.max(3, rows.length * 0.3));
  if (from >= 0) return names[from];
  return names.find((name, index) => {
    if (used.has(name) || /(^|[^a-z])(?:author|creator)([^a-z]|$)/i.test(name) || !personNamed(name)) return false;
    const values = rows.map(row => (row[index] ?? "").trim()).filter(Boolean);
    // Round LM-C184: or names of people under another word: the "Dispatcher" of each of a train's events beside its "Operator", a railway.
    // Round LM-C201: nor is it the "Agent" who sent in a planning application, but the "Case Officer" of each of its steps.
    return (hinted(name, DOER_HINT) || hinted(name, HANDLES) || peopleValues(values) && !peopleValues(rows.map(row => (row[who] ?? "").trim()).filter(Boolean))) && values.length >= rows.length * 0.5 && new Set(values).size > 1 && !values.every(looksLikeDate) && !caseLevelDate(rows, caseIndex, index);
  }) ?? null;
}

/** What a step is worked on: "Maschine", "Work center", "Arbeitsplatz", "Machine ID". Not a server or a browser. */
const WORKS_ON = /^(?:(?:used|cnc|production)[ _-]?)?(?:machine|maschine|macchina|maquina|workstation|work[ _-]?(?:station|cent(?:er|re))|arbeitsplatz|arbeitsstation|anlage|equipment|station|bench)(?:[ _-]?(?:id|no|nr|name|code|number|nummer))?\.?$/;

/** Round LM-C315: "Robot" of an automation's queue: it does the work, also where most cases are done in one go. */
const ROBOT = /^(?:(?:ro)?bot|(?:job[ _-]?|build[ _-]?)?(?:runner|build[ _-]?agent))(?:[ _.-]?(?:name|id))?$/;
/**
 * Round LM-C167: a workshop's list names the machine of each step and nobody who works at it. Read as any other column it
 * left Resources empty, and that the rework comes from one machine with one material was not found, as only a resource is
 * asked for that. Null where the machine only says the step or the case again.
 */
export function machineBeside(names: readonly string[], rows: readonly string[][], roles: CsvRoleColumns): string | null {
  const {caseColumn, activityColumn, resourceColumn} = roles, caseIndex = names.indexOf(caseColumn ?? ""), stepIndex = names.indexOf(activityColumn ?? ""), used = new Set(Object.values(roles));
  if (resourceColumn || caseIndex < 0 || stepIndex < 0) return null;
  return names.find((name, index) => {
    if (used.has(name) || !WORKS_ON.test(folded(name).trim()) && !ROBOT.test(folded(name).trim())) return false;
    const at = new Map<string, Set<string>>(), all = new Set<string>();
    let filled = 0;
    for (const row of rows) {
      const value = (row[index] ?? "").trim(), step = (row[stepIndex] ?? "").trim();
      if (!value) continue;
      filled++;
      all.add(value);
      (at.get(step) ?? at.set(step, new Set()).get(step)!).add(value);
    }
    return filled >= rows.length * 0.5 && all.size <= filled * 0.5 && [...at.values()].some(values => values.size > 1) && (ROBOT.test(folded(name).trim()) || !caseLevelDate(rows, caseIndex, index));
  }) ?? null;
}

/**
 * Round LM-C316: "actor" is who pushed the change, the same for all jobs of a run, and "runner_name" the machine that did each: whoever
 * stands on every row of a case gives way to the robot or runner that changes from step to step.
 */
export function runnerBeside(names: readonly string[], rows: readonly string[][], roles: CsvRoleColumns): string | null {
  const {resourceColumn, ...others} = roles, at = names.indexOf(resourceColumn ?? ""), caseIndex = names.indexOf(roles.caseColumn ?? "");
  if (at < 0 || caseIndex < 0 || !caseLevelDate(rows, caseIndex, at)) return null;
  const found = machineBeside(names, rows, others);
  return found && found !== resourceColumn && ROBOT.test(folded(found).trim()) && !caseLevelDate(rows, caseIndex, names.indexOf(found)) ? found : null;
}

/** A header that only says there is a name, and one that says it is somebody's on a computer. */
const ONLY_NAME = /^(?:(?:full|display)[ _-]?)?(?:name|nom|nombre|nome|naam|namn|navn)$/, ONLY_LOGIN = /^(?:log[ _-]?in|logon|identifiant|kurzzeichen|kurzel|initialen)(?:[ _-]?(?:name|id))?$/;

/**
 * Round LM-C171: who did each step under a bare "Name" or "Login": it was a column like any other, and Resources was empty.
 * A "Name" may be a customer's or an article's, so it must change within the cases, a step be done by more than one, and
 * most of the names be people's; the rest may be programs ("ci-bot", "monitoring").
 */
export function nameBeside(names: readonly string[], rows: readonly string[][], roles: CsvRoleColumns): string | null {
  const {caseColumn, activityColumn, resourceColumn} = roles, caseIndex = names.indexOf(caseColumn ?? ""), stepIndex = names.indexOf(activityColumn ?? ""), used = new Set(Object.values(roles));
  if (resourceColumn || caseIndex < 0 || stepIndex < 0) return null;
  return names.find((name, index) => {
    const own = folded(name).trim(), login = ONLY_LOGIN.test(own);
    if (used.has(name) || !login && !ONLY_NAME.test(own) || caseLevelDate(rows, caseIndex, index)) return false;
    const at = new Map<string, Set<string>>(), all = new Set<string>();
    let filled = 0, told = 0;
    const person = (value: string) => FULL_NAME.test(value) || LOGIN.test(value) || LAST_FIRST.test(value) || TITLED.test(value);
    for (const row of rows) {
      const value = (row[index] ?? "").trim(), step = (row[stepIndex] ?? "").trim();
      if (!value) continue;
      filled++; all.add(value);
      if (login ? !/\s/.test(value) && !looksLikeDate(value) : person(value)) told++;
      (at.get(step) ?? at.set(step, new Set()).get(step)!).add(value);
    }
    if (filled < rows.length * 0.5 || all.size > filled * 0.5 || told < filled * (login ? 0.9 : 0.5) || ![...at.values()].some(values => values.size > 1)) return false;
    const people = [...all].filter(person);
    return login || people.length >= all.size * 0.6 && peopleValues(people);
  }) ?? null;
}

/**
 * Round LM-C113: a table whose case, step and time go by the usual names opens without the picker; who did each step may
 * stand under a name of its own there ("Ausgeführt von"), which the picker would have found. Null where none does.
 */
export function resourceBeside(names: readonly string[], rows: readonly string[][], roles: CsvRoleColumns): string | null {
  const doer = doerBeside(names, rows, roles);
  if (doer) return doer;
  if (roles.resourceColumn || names.includes("org:resource") || names.includes("resource")) return null;
  const found = guessCsvRoles(names, rows).resourceColumn;
  // "Case Owner" is whose case it is, not who did the step.
  return found && personNamed(found) && !/^case\b/i.test(found) && !Object.values(roles).includes(found) ? found : nameBeside(names, rows, roles) ?? machineBeside(names, rows, roles);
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
  // Round LM-C98: or a column with the right name and nothing in it, or decisions beside the steps they were taken at.
  if (unresolvedCsvRoles(names, withoutHollow(suggested, names, rows)).length > 0) return true;
  if (wholeCase(names, rows, suggested.caseColumn)) return true;
  if (stepBeside(names, rows, suggested.activityColumn, suggested.caseColumn ?? native(["case_id"]))) return true;
  if (stepDurationColumns(names, rows, timestamp ?? native(["timestamp", "time:timestamp"]), suggested.caseColumn ?? native(["case_id"])).some(column => column.picked)) return true;
  // Round LM-C134: and one whose time by its usual name is when each step began, with its end beside it ("StartTime", "StopTime").
  if (timestamp !== undefined && sampleEndColumn(names, rows, timestamp, suggested.caseColumn ?? native(["case_id"])) !== null) return true;
  // Round LM-C66: and one whose steps are codes with their names in another column.
  if (codeNameColumn(names, rows, suggested.activityColumn ?? native(["activity", "concept:name"]))) return true;
  const split = splitDateTimeColumns(names, rows);
  return split !== null && timestamp !== undefined && [split.date, split.time, split.start?.date, split.start?.time].includes(timestamp);
}
