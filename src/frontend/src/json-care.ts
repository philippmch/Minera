// Round LM-C89: FHIR, the JSON hospitals' systems exchange.
//
// A search's answer or a patient's record is a "Bundle" of resources: stays
// and visits, procedures, reports, prescriptions, each with a date under
// another name. As records like any other they opened with every resource as
// its own case. Read here are the resources that say something was done, by
// the stay or visit they belong to, or by patient where none is named.
import { count, inner, isObject, objects, word, known, type Json, type JsonFeed, type JsonObject } from "./json-values";

/** What a coded concept says: its text, its first coding's name, or its code. */
const said = (value: Json | undefined): string => {
  const concept = Array.isArray(value) ? value[0] : value, coding = objects(inner(concept, "coding"))[0] ?? inner(concept, "concept");
  return word(inner(concept, "text")) || word(inner(coding, "display")) || word(inner(coding, "text")) || word(inner(coding, "code")) || word(inner(concept, "display")) || word(concept);
};
/** "Encounter/12", "urn:uuid:12" and "https://…/Encounter/12/_history/1" are "12". */
const idOf = (value: Json | undefined): string => word(inner(value, "reference")).replace(/\/_history\/.*$/, "").replace(/^.*[/:]/, "");
const named = (value: Json | undefined): string => word(inner(value, "display")) || idOf(value);

/** What is done, and where its date stands (its end for one that lasts). */
const DONE = new Set(["Procedure", "Observation", "DiagnosticReport", "MedicationRequest", "MedicationAdministration", "ServiceRequest", "Immunization", "Condition", "ImagingStudy", "Appointment"]);
const WORDS: Readonly<Record<string, string>> = { DiagnosticReport: "Report", MedicationRequest: "Prescribed", MedicationAdministration: "Given", ServiceRequest: "Ordered", Immunization: "Vaccinated", Condition: "Diagnosed", ImagingStudy: "Imaging", Appointment: "Appointment" };
/** Measured or asked at every visit: no steps of the care. */
const ROUTINE = /vital-signs|social-history|survey/;
/** A stay, not a visit: it has an admission and a discharge. */
const STAY = /^(IMP|ACUTE|NONAC|OBSENC|EMER)$/i;

function span(resource: JsonObject): { start: string; end: string } {
  for (const key of ["performed", "occurrence", "effective", "onset"]) {
    const period = resource[`${key}Period`], at = word(resource[`${key}DateTime`]) || word(resource[`${key}Instant`]);
    if (at) return { start: "", end: at };
    if (isObject(period) && (period.start || period.end)) return { start: word(period.start), end: word(period.end) || word(period.start) };
  }
  if (resource.start) return { start: word(resource.start), end: word(resource.end) || word(resource.start) };
  return { start: "", end: word(resource.authoredOn) || word(resource.recordedDate) || word(resource.started) || word(resource.issued) };
}

function fhir(value: Json): JsonFeed | null {
  const bundles = (Array.isArray(value) ? objects(value) : isObject(value) ? [value] : []).filter((item) => typeof item.resourceType === "string");
  if (!bundles.length || Array.isArray(value) && bundles.length < value.length) return null;
  const all = bundles.flatMap((item) => item.resourceType === "Bundle" ? objects(item.entry).flatMap((entry) => isObject(entry.resource) ? [{ ...entry.resource, id: word(entry.resource.id) || word(entry.fullUrl).replace(/^.*[/:]/, "") } as JsonObject] : []) : [item]);
  const stays = new Map(all.filter((resource) => resource.resourceType === "Encounter").map((resource) => [word(resource.id), resource])), patients = new Map(all.filter((resource) => resource.resourceType === "Patient").map((resource) => [word(resource.id), resource]));
  const reports = all.some((resource) => resource.resourceType === "DiagnosticReport");
  const done = all.filter((resource) => DONE.has(word(resource.resourceType)) && !(resource.resourceType === "Observation" && (reports || ROUTINE.test(JSON.stringify(resource.category ?? "")))));
  const stayOf = (resource: JsonObject) => idOf(resource.encounter) || idOf(objects(resource.encounter)[0]) || idOf(resource.context);
  const byStay = stays.size > 0 && done.filter((resource) => stayOf(resource)).length >= done.length * 0.5;
  const patientOf = (resource: JsonObject) => idOf(resource.subject) || idOf(resource.patient) || idOf(stays.get(stayOf(resource))?.subject);
  const records: JsonObject[] = [];
  let left = 0;
  const add = (resource: JsonObject, stay: string, activity: string, timestamp: string, start: string, who: string) => {
    const patient = patientOf(resource), id = byStay ? stay : patient, person = patients.get(patient), at = stays.get(stay);
    if (!id || !activity || !timestamp) { left++; return; }
    records.push(known({ case_id: id, activity, timestamp, start_timestamp: start && start !== timestamp ? start : undefined, resource: who, kind: word(resource.resourceType), patient: byStay ? patient : undefined, gender: word(person?.gender), "birth date": word(person?.birthDate), class: word(inner(at?.class, "display")) || word(inner(at?.class, "code")) || said(at?.class), department: named(at?.serviceProvider) }));
  };
  for (const [id, stay] of stays) {
    const period = stay.period ?? stay.actualPeriod, from = word(inner(period, "start")), to = word(inner(period, "end")), who = named(inner(objects(stay.participant)[0], "individual") ?? inner(objects(stay.participant)[0], "actor"));
    if (STAY.test(word(inner(stay.class, "code")) || said(inner(objects(stay.class)[0], "coding") ? objects(stay.class)[0] : undefined))) { if (from) add(stay, id, "Admitted", from, "", who); if (to) add(stay, id, "Discharged", to, "", who); }
    else add(stay, id, said(stay.type) || "Visit", from || to, "", who);
  }
  for (const resource of done) {
    const { start, end } = span(resource), what = said(resource.code) || said(resource.medicationCodeableConcept) || said(resource.medication) || said(resource.vaccineCode) || word(resource.description) || said(resource.serviceType), kind = WORDS[word(resource.resourceType)];
    const performer = objects(resource.performer)[0] ?? resource.performer;
    add(resource, stayOf(resource), kind ? what ? `${kind}: ${what}` : kind : what, end, start, named(inner(performer, "actor") ?? performer) || named(resource.requester) || named(resource.recorder));
  }
  if (records.length < 2) return null;
  const cases = new Set(records.map((record) => record.case_id)).size, others = all.length - stays.size - patients.size - done.length;
  return { records, plain: Array.isArray(value) ? undefined : "entry", text: `Read as FHIR: a case is ${byStay ? "a stay or visit (Encounter)" : "a patient"} (${cases.toLocaleString("en-US")} of them), its steps are ${byStay || stays.size ? "admission, discharge and " : ""}what was done, ordered and found.${others ? ` ${count(others, "resource")} that ${others === 1 ? "says" : "say"} no step (measurements, bills, people) ${others === 1 ? "is" : "are"} left out.` : ""}${left ? ` ${count(left, "resource")} without ${byStay ? "a stay" : "a patient"} or a date ${left === 1 ? "is" : "are"} left out.` : ""}` };
}

export const careFeeds = [fhir];
