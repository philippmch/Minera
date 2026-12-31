// Round LM-C323: a time that was agreed beforehand, in a column that does not say so.
//
// A yard's gate log has the "Appointment" of each lorry beside its "Gate In", "Called To Dock" and "Gate Out", a practice's list the "Termin" beside
// "Angemeldet" and "Aufgerufen". Nobody comes on the quarter of an hour each time: what is so, beside times that are not, is what the diary says. It was
// read as a step, before the gate for most and after it for those who came early, and that one haulier comes late to every second appointment was told nowhere.

/** Columns named as what is agreed on, without a word that it is a plan ("Scheduled …" is one anyway). */
const AGREED_NAME = /(?<!\p{L})(?:(?:reserved|reserviert|gebucht|reservee?|reservad[oa]|prenotat[oa]|gereserveerd|geboekt) (?:for|fur|pour|para|per|voor)|appointments?|appt|booking|booked|bookings?|slot|time ?slot|window|reservation|arrival|departure|visit|session|shift|termin|zeitfenster|rendez ?vous|rdv|creneau|cita|turno|appuntamento|prenotazione|afspraak|tijdslot|wizyta|marcacao|agendamento|avtale|aftale|bokad|bestilt)(?!\p{L})/u;
/** Of what was done rather than agreed: "Appointment made", "Booked at" say when somebody agreed. */
const MADE = /(?<!\p{L})(?:made|created|entered|requested|confirmed|cancell?ed|booked (?:at|on|by)|actual|real|gebucht(?! fur)|erstellt|angelegt|completed?|finished|ended|closed)(?!\p{L})/u;
/** Whether a column may hold the time a case was agreed for, by its name. */
export function agreedName(name: string): boolean {
  const words = name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_\s-]+/gu, " ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  return AGREED_NAME.test(words) && !MADE.test(words);
}

const QUARTER = 900_000, DAY = 86_400_000;
/** The part of what is agreed that is on the quarter of an hour, and the most of the times something is done at that may be. */
export const ON_QUARTERS = 0.95, SELDOM_ON_QUARTERS = 0.5;
/** The part of these times (ms) that lies on a quarter of an hour; NaN for days without a time, or for too few. */
export function onQuarters(times: Iterable<number>, fewest = 5): number {
  let timed = 0, round = 0, midnight = 0;
  for (const time of times) if (!Number.isNaN(time)) { timed++; if (time % QUARTER === 0) round++; if (time % DAY === 0) midnight++; }
  return timed < fewest || midnight > 0.5 * timed ? NaN : round / timed;
}

/** The step somebody arrives with, who is late if it comes after what was agreed. */
const ARRIVES = /(?<!\p{L})(?:gate ?in|arriv(?:ed|al|es)|check(?:ed)? ?in|signed ?in|registered|on site|ankunft|angekommen|einfahrt|angemeldet|eingecheckt|arrivee?|llegada|arrivo|aankomst|aangemeld|przyjazd|chegada|ankomst)(?!\p{L})/u;
export const arrivesWith = (step: string): boolean => ARRIVES.test(step.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_\s-]+/gu, " ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase());
