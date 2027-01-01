// How a case stands or what came of it, in the words exports have for it (from case-columns.ts, round LM-C305).
/** What was not done came to nothing: the jobs after a failed one are "skipped", whatever they run on. Nor is known what comes of what still runs. */
export const NOT_DONE = /^(skipped|upstream[ _-]?failed|not[ _-]built|not (run|started|done|executed|applicable)|in[ _-]?progress|running|pending|queued|waiting|open|scheduled|planned|übersprungen|nicht (ausgeführt|gestartet)|laufend|offen|geplant|in bearbeitung|in (work|process))$/iu;
export const STILL_OPEN = /^(open|still open|pending|outstanding|to[ -]?do|not (started|done)( yet)?|in[ _-]?progress|in (work|process)|ongoing|awaiting|offen|ausstehend|in bearbeitung|nicht begonnen|en cours|[àa] faire|pendiente|en curso|in corso|openstaand|in behandeling)$/iu, DONE_WITH = /^(done|completed?|closed|finished|erledigt|abgeschlossen|fertig|termin[ée]e?|fait|hecho|completad[oa]|terminado|completato|chiuso|afgerond|gereed|voltooid)$/iu;
/** What is told sooner: that something went wrong, not that a call was passed on. */
export const WENT_WRONG = /(^|[^\p{L}])(fail(ed|ure|s)?|errors?|exceptions?|crash(ed)?|abandon(ed)?|reject(ed|ion)?|refused|denied|declined|cancell?ed|abort(ed)?|timed?[ _-]?out|lost|missed|defect(ive)?|scrap(ped)?|nok|not ok|no show|unsuccessful|incomplete|returned|(?:sent|pushed|kicked) back|fehler(haft)?|fehlgeschlagen|abgelehnt|abgebrochen|storniert|verloren|ausschuss|nicht (ok|bestanden|konform)|n\. ?i\. ?o\.?|nio|no access|not in order)([^\p{L}]|$)/iu;
/** That it went as it should. */
export const WENT_RIGHT = /^(success(ful(ly)?)?|succeeded|passed|pass|ok(ay)?|done|completed?|finished|erfolg(reich)?|erledigt|bestanden|abgeschlossen|i\.? ?o\.?)$/iu;
/** Round OZ: how something ended, in the words exports have for it: "Dismissed", "Paid", "Abgelehnt", "Partially paid", "Not guilty". Round LM-C306: a tender is awarded ("vergeben") or cancelled ("aufgehoben", "sans suite", "desierto"). */
export const VERDICT = /^(?:(?:not|partly|partially|fully|auto|teilweise|voll|nicht)[ -]?)?(?:(?:true|false|benign)[ _-]?positive|false alarm|fehlalarm|fallen through|fell through|dismissed|paid|unpaid|settled|refunded|reimbursed|written off|approved|accepted|granted|denied|rejected|refused|declined|cancell?ed|withdrawn|abandoned|voided|upheld|overturned|guilty|liable|convicted|acquitted|pass(?:ed)?|fail(?:ed)?|success|successful|succeeded|failure|unsuccessful|timed out|won|lost|hired|bezahlt|beglichen|genehmigt|bewilligt|angenommen|abgelehnt|zurückgezogen|storniert|eingestellt|bestanden|durchgefallen|gewonnen|verloren|payée?|acceptée?|refusée?|annulée?|pagado|pagada|aprobad[oa]|rechazad[oa]|cancelad[oa]|pagat[oa]|approvat[oa]|respint[oa]|annullat[oa]|betaald|goedgekeurd|afgewezen|geannuleerd|awarded|aufgehoben|vergeben|bezuschlagt|adjudicad[oa]|desiert[oa]|attribuée?|infructueu(?:x|se)|(?:classée? |déclarée? )?sans suite|aggiudicat[oa]|desert[oa]|gegund|udzielon[eaoy]|unieważnion[eaoy])$/iu;
export const isVerdict = (value: string): boolean => VERDICT.test(value.trim());
/** Round LM-C317: that somebody said no. Nothing went wrong there: a request was turned down. */
const TURNED_DOWN = /^(?:rejected|refused|declined|denied|not approved|turned down|sent back|pushed back|abgelehnt|zurückgewiesen|nicht genehmigt|refusée?|rechazad[oa]|denegad[oa]|respint[oa]|afgewezen|afgekeurd)$/iu;
export const isRefusal = (value: string): boolean => TURNED_DOWN.test(value.trim());
/** That a case was called off or given up on the way ("Cancelled", "Withdrawn"). Round LM-C320: said here, for the steps as well. */
const GIVEN_UP = /^(?:fallen through|fell through|cancell?ed|called off|missed|aborted|withdrawn|storniert|abgesagt|annul[ée]e?|cancelad[oa]|anulad[oa]|annullat[oa]|geannuleerd|odwołan[aey]|ausgefallen|entfallen|fällt aus|entfällt|supprim[ée]e?|soppress[oa]|suprimid[oa])(?![\p{L}\d])/iu;
export const isGivenUp = (value: string): boolean => GIVEN_UP.test(value.trim());
/** The same of a step: "Cancelled", "Order cancelled", "Cancel order". */
export const stepGivenUp = (name: string): boolean => { const words = name.replace(/([a-z])([A-Z])/g, "$1 $2").trim().split(/[\s_.-]+/u); return isGivenUp(name) || isGivenUp(words[words.length - 1]) || /^(?:cancel|withdraw|abort)$/i.test(words[0]); };
/** Round LM-C341: that what was begun came to nothing, as an end is called: "Quote lost", "Expired", "Cancelled", "No response", "Closed". */
const TO_NOTHING = /(^|[^\p{L}])(expired?|lapsed?|unanswered|no (?:response|reply|answer|show|decision)|closed|dropped|dormant|dead|write[ _-]?off|written off|abgelaufen|verfallen|geschlossen|keine (?:antwort|rückmeldung)|expirée?|périmée?|sans réponse|caducad[oa]|vencid[oa]|sin respuesta|cerrad[oa]|scadut[oa]|verlopen|vervallen|gesloten)([^\p{L}]|$)/iu;
/**
 * Round LM-C365: how a ticket is closed that nothing was done for: "Won't Do", "Won't Fix", "Not planned", "Duplicate", "As designed", "Cannot reproduce", "Wird nicht umgesetzt".
 * The whole of the value or what stands behind the step ("Resolved: Won't Do"), as "Duplicate check" is work.
 */
const NOT_TO_BE = /^(?:(?:closed|resolved|geschlossen)\s*(?:as|[-–:/(])\s*)?(?:won['’]?t (?:do|fix|be done|be fixed|implement)|wont ?(?:do|fix)|will not (?:do|fix|be (?:done|fixed))|not (?:planned|needed|required|an? (?:issue|bug|defect)|reproducible|applicable|valid|feasible|solved(?: \(.+\))?)|no (?:longer (?:needed|required|relevant)|action(?: (?:needed|required|taken))?|fix)|duplicate[sd]?|as designed|(?:by|works as) design(?:ed)?|works for me|working as (?:designed|intended|expected)|can(?:no|['’])t (?:reproduce|replicate|duplicate)|unable to reproduce|invalid|obsolete|out of scope|superseded|spam|(?:wird )?nicht (?:umgesetzt|umsetzen|reproduzierbar|relevant|n[öo]tig|erforderlich)|dublette|duplikat|doublon|duplicad[oa]|duplicat[oa]|dubbel|ung[üu]ltig|hinf[äa]llig|ne sera pas (?:fait|corrig[ée])|sans objet|no se har[áa]|non (?:sar[àa]|verr[àa]) fatto|wordt niet (?:gedaan|uitgevoerd))\)?$/iu;
export const notToBeDone = (value: string): boolean => { const said = plain(value); return NOT_TO_BE.test(said) || NOT_TO_BE.test(said.replace(/^.*?: /u, "")); };
/** Round LM-C365: that a case ended otherwise than it should have, in a word of its state: turned down, called off, failed, run out or not to be done. */
export const endedOtherwise = (value: string): boolean => notToBeDone(value) || isRefusal(value) || isGivenUp(value) || WENT_WRONG.test(value) || /^(?:expired|lapsed|abandoned|dropped|abgelaufen|verfallen|expir[ée]e?|caducad[oa]|scadut[oa]|verlopen|vervallen)$/iu.test(value.trim());

export const cameToNothing = (name: string): boolean => WENT_WRONG.test(name) || TO_NOTHING.test(name) || isRefusal(name) || stepGivenUp(name) || notToBeDone(name);

const plain = (text: string) => text.trim().replace(/[\s_]+/g, " ");
/** Round LM-C339: that somebody is at it, or it waits for somebody, beside "Open", "Pending" and "In progress" (STILL_OPEN). Round LM-C359: "New", "Blocked", "Ready for test", "Backlog". */
const AT_IT = /^(?:(?:in|under|pending|awaiting|waiting(?: for| on)?) \p{L}+(?: \p{L}+){0,2}|(?:on|auf) hold|hold|new|re-?opened|triaged?|assigned|unassigned|escalated|blocked|backlog|waiting|queued|work in progress|wip|ready (?:for|to) \p{L}+(?: \p{L}+)?|selected for development|active|neu|zugewiesen|zurückgestellt|wieder geöffnet|blockiert|nuev[oa]|asignad[oa]|nouveau|assignée?|nuovo|assegnato|nieuw|toegewezen|laufend|aktiv|wartend|wartet auf .+|in (?:prüfung|klärung|arbeit)|en (?:revisión|trámite|instruction|attente(?: .+)?)|in (?:lavorazione|attesa)|wacht op .+)$/iu;
/** In words like those, that it is over all the same: "in effect", "in service", "in force". */
const IN_FORCE = /^in (?:effect|force|service|use|stock|full|kraft|betrieb)$/iu;
/** Round LM-C359: of an invoice, that money is still owed. */
const OWED = /^(?:unpaid|not paid|not yet paid|part(?:ly|ially)?[ -]paid|part[ -]payment|overdue|past due|due|reminded|reminder(?: sent)?|(?:1st|2nd|3rd|first|second|third|final|last) (?:reminder|notice)|unbezahlt|nicht bezahlt|teil(?:weise )?bezahlt|überfällig|fällig|(?:an)?gemahnt|(?:\d\. |letzte )?mahnung|mahnstufe \d|impayée?|en retard|vencid[oa]|scadut[oa])$/iu;
/** Round LM-C359: what comes before the reason: "On Hold - Awaiting Vendor", "Pending (customer)", "Waiting: parts". */
const WHY = /\s+[-–—/]\s+.*$|\s*[(:].*$/u;
export const saysItIsOver = (value: string): boolean => { const said = plain(value); return !OWED.test(said) && (isVerdict(said) || DONE_WITH.test(said) || isGivenUp(said) || isRefusal(said) || notToBeDone(said) || /^(?:final(?:i[sz])?ed|resolved|gelöst|expired)$/iu.test(said)); };
export function saysItIsOpen(value: string): boolean {
  const said = plain(value), own = said.replace(WHY, "");
  return [said, own].some((text) => STILL_OPEN.test(text) || AT_IT.test(text) || OWED.test(text)) && !IN_FORCE.test(own) && !saysItIsOver(own) && !saysItIsOver(said);
}
/** A state that says nothing of something being done: customers and contracts are "active". */
export const isBeing = (value: string): boolean => /^(?:active|aktiv|laufend|running)$/iu.test(plain(value));
