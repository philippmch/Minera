// Round LM-C80: a hospital's HL7 messages open as an event log.
//
// Hospital systems tell each other what happens to a patient in HL7 version 2
// messages: admitted, moved to another ward, a test ordered, its result,
// discharged. An interface engine writes them one after another into a file
// ("MSH|^~\&|…", a segment a line). That is the log of a hospital's visits,
// but opened as a table with "|" between its columns and no sense. Each
// message is one event here: its case the visit, its step what the message
// says in words. Names, birth dates and addresses are left out.

/** What a message's event says happened (HL7 table 0003), for those a visit is made of. */
const EVENTS: Record<string, string> = {
  A01: "Admission", A02: "Transfer", A03: "Discharge", A04: "Registration", A05: "Pre-admission", A06: "Outpatient becomes inpatient", A07: "Inpatient becomes outpatient", A08: "Patient information updated",
  A09: "Patient leaves the ward", A10: "Patient arrives on the ward", A11: "Admission cancelled", A12: "Transfer cancelled", A13: "Discharge cancelled", A14: "Admission planned", A15: "Transfer planned", A16: "Discharge planned",
  A21: "Leave of absence", A22: "Return from leave of absence", A25: "Planned discharge cancelled", A26: "Planned transfer cancelled", A27: "Planned admission cancelled", A28: "Person added", A31: "Person information updated",
  A34: "Patients merged", A38: "Pre-admission cancelled", A40: "Patients merged", A54: "Attending doctor changed", A60: "Allergies updated",
  S12: "Appointment booked", S13: "Appointment moved", S14: "Appointment changed", S15: "Appointment cancelled", S17: "Appointment deleted", S26: "Patient did not come",
  P03: "Charge posted", P01: "Account opened", P05: "Account updated", V04: "Vaccination", T01: "Document announced", T02: "Document written", T08: "Document edited", T11: "Document cancelled",
};
const MESSAGES: Record<string, string> = { ORM: "Order", OMG: "Order", OML: "Lab order", OMI: "Imaging order", OMP: "Medication order", RDE: "Medication order", RDS: "Medication dispensed", RAS: "Medication given", ORU: "Result", MDM: "Document", DFT: "Charge posted", BAR: "Account updated", SIU: "Appointment", VXU: "Vaccination", ADT: "Patient information updated" };
/** Orders say in ORC-1 whether they are new. */
const ORDERS: Record<string, string> = { CA: "cancelled", OC: "cancelled", DC: "stopped", OD: "stopped", HD: "on hold", XO: "changed", RO: "changed", SC: "status changed", CM: "completed" };

/** Files named for the format: an interface engine often writes one a message, which open together as one log. */
export const isHl7Name = (name: string): boolean => /\.hl7$/i.test(name);

/** Whether a text begins as HL7 messages do (behind a batch's header, or the sign a socket puts before each). */
export const isHl7Head = (head: string): boolean => /^[\uFEFF\u000b\s]*(?:[FB]HS\|[^\r\n]*[\r\n]+\s*)*MSH\|[^\w\s]{3,5}\|/.test(head);

/** "20250303081530.123+0100" as ISO; "" for none. */
export function hl7Time(value: string): string {
  const found = /^(\d{4})(\d\d)?(\d\d)?(?:(\d\d)(\d\d)(\d\d)?(\.\d{1,6})?\d*)?([+-]\d{4})?$/.exec(value.trim());
  if (!found || !found[2] || !found[3]) return "";
  const [, year, month, day, hour, minute, second, part, zone] = found;
  return hour ? `${year}-${month}-${day}T${hour}:${minute}:${second ?? "00"}${part ?? ""}${zone ? `${zone.slice(0, 3)}:${zone.slice(3)}` : ""}` : `${year}-${month}-${day}`;
}

export interface Hl7Note { messages: number; events: number; cases: number; by: string; without: number; }
const notes = new WeakMap<File, Hl7Note>();
export const hl7Note = (file: File | null | undefined): Hl7Note | undefined => file ? notes.get(file) : undefined;
export function keepHl7Note(from: File, to: File): void { const note = notes.get(from); if (note) notes.set(to, note); }
const count = (n: number, one: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;
export const hl7NoteText = (note: Hl7Note): string =>
  `Read as HL7 messages: each of the ${count(note.messages, "message")} is ${note.events > note.messages ? `an event, or several where it is about several tests (${count(note.events, "event")} in all)` : "an event"}, and a case is a ${note.by} (${note.cases.toLocaleString("en-US")} of them). Patients' names, birth dates and addresses are left out.${note.without ? ` ${count(note.without, "message")} without a ${note.by} or a time ${note.without === 1 ? "was" : "were"} left out.` : ""}`;

const COLUMNS = ["case_id", "activity", "timestamp", "resource", "ward", "room", "patient class", "department", "doctor", "patient", "order", "message", "message type", "sent by"] as const;
const cell = (value: string) => /[",\r\n]|^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The ids a message can be put into a case by, the surest first. */
const CASES = [["visit", "visit"], ["account", "account"], ["patient", "patient"]] as const;
interface Message { visit: string; account: string; patient: string; of: number; row: string[]; }

/** The messages of a file as a table with a row each; null when it holds none that can be read. */
export async function hl7LogFile(file: File, signal?: AbortSignal): Promise<File | null> {
  const messages: Message[] = [];
  let segments: string[][] = [], separators = "|^~\\&", without = 0, read = 0, since = performance.now();
  const finish = () => {
    if (!segments.length) return;
    const [field, component, repetition, escape, sub] = separators, all = segments;
    segments = [];
    const plain = (text: string) => text === '""' ? "" : text.includes(escape) ? text.split(`${escape}F${escape}`).join(field).split(`${escape}S${escape}`).join(component).split(`${escape}T${escape}`).join(sub ?? "&").split(`${escape}R${escape}`).join(repetition).split(`${escape}E${escape}`).join(escape) : text;
    const segment = (name: string) => all.find((own) => own[0] === name);
    // The fields of MSH count from the separator itself.
    const part = (name: string, index: number, piece = 1) => plain((segment(name)?.[name === "MSH" ? index - 1 : index] ?? "").split(repetition)[0].split(component)[piece - 1]?.trim() ?? "");
    const person = (name: string, index: number) => [part(name, index, 2), part(name, index, 3)].filter(Boolean).reverse().join(" ") || part(name, index);
    const type = part("MSH", 9), event = part("MSH", 9, 2) || part("EVN", 1);
    // One message may order several tests or bring the results of several: a step each.
    const code = (text: string | undefined) => { const pieces = (text ?? "").split(repetition)[0].split(component).map((piece) => plain(piece.trim())); return pieces[1] || pieces[0]; };
    const tests = [...new Set(all.flatMap((own) => own[0] === "OBR" ? [code(own[4])] : own[0] === "RXE" ? [code(own[2])] : own[0] === "RXO" ? [code(own[1])] : []))].filter(Boolean), what = MESSAGES[type];
    const order = ORDERS[part("ORC", 1)] ?? "";
    const base = type === "ORU" && part("OBR", 25) === "P" ? "Preliminary result" : type === "ORU" && part("OBR", 25) === "C" ? "Corrected result" : EVENTS[event] ?? (what ? `${what}${order ? ` ${order}` : ""}` : [type, event].filter(Boolean).join(" "));
    const activities = tests.length && /^(ORM|OM[GLIP]|ORU|RDE|RDS|RAS)$/.test(type) ? tests.map((test) => `${base}: ${test}`) : [type === "MDM" && part("TXA", 2, 2) ? `${base}: ${part("TXA", 2, 2)}` : base];
    // When it happened, rather than when it was sent.
    const time = [part("EVN", 6), type === "ORU" ? part("OBR", 22) : "", /^(ORM|OM[GLIP])$/.test(type) ? part("ORC", 9) : "", part("EVN", 2), part("MSH", 7)].map(hl7Time).find((own) => own.length > 10) ?? hl7Time(part("MSH", 7));
    if (!time || !activities[0]) { without++; return; }
    const patient = part("PID", 3) || part("PID", 2);
    read++;
    for (const activity of activities) messages.push({ of: read, visit: part("PV1", 19), account: part("PID", 18), patient, row: [activity, time, person("EVN", 5) || person("ORC", 10), part("PV1", 3), part("PV1", 3, 2), { I: "inpatient", O: "outpatient", E: "emergency", P: "pre-admission", R: "recurring" }[part("PV1", 2)] ?? part("PV1", 2), part("PV1", 10), person("PV1", 7), patient, part("OBR", 2) || part("ORC", 2) || part("OBR", 3) || part("ORC", 3), part("MSH", 10), [type, event].filter(Boolean).join("^"), part("MSH", 3)] });
  };
  const take = (line: string) => {
    const text = line.replace(/^[\uFEFF\u000b\u001c\s]+/, "");
    if (text.startsWith("MSH")) { finish(); separators = text[3] + text.slice(4, 8).split(text[3])[0].padEnd(4, "&"); segments.push(text.split(separators[0])); }
    else if (segments.length && /^[A-Z][A-Z\d]{2}(?!\w)/.test(text)) segments.push(text.split(separators[0]));
  };
  // A segment ends with a carriage return; files moved between systems have line feeds or both.
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let carry = "";
  for (;;) {
    const { done, value } = await reader.read();
    signal?.throwIfAborted();
    if (done) break;
    const lines = (carry + value).split(/\r\n?|\n/);
    carry = lines.pop()!;
    for (const line of lines) take(line);
    if (performance.now() - since > 40) { await new Promise((resolve) => setTimeout(resolve, 0)); since = performance.now(); }
  }
  take(carry);
  finish();
  if (!messages.length) return null;
  // The visit where nearly all messages name one; a laboratory's messages may name the patient only.
  const [by, noun] = CASES.find(([name]) => messages.filter((message) => message[name]).length >= 0.8 * messages.length) ?? [...CASES].sort((a, b) => messages.filter((message) => message[b[0]]).length - messages.filter((message) => message[a[0]]).length)[0];
  const known = messages.filter((message) => message[by]), used = COLUMNS.map((name, index) => index < 3 || known.some(({ row }) => row[index - 1] !== "") && !(name === "patient" && by === "patient"));
  if (!known.length) throw new Error("these HL7 messages name no visit or patient (PV1-19, PID-18, PID-3), so they cannot be put together into cases.");
  const parts = [`${COLUMNS.filter((_, index) => used[index]).map(cell).join(",")}\n`];
  for (let from = 0; from < known.length; from += 5000) parts.push(known.slice(from, from + 5000).map((message) => `${[message[by], ...message.row].filter((_, index) => used[index]).map(cell).join(",")}\n`).join(""));
  const table = new File(parts, `${file.name}.csv`, { type: "text/csv", lastModified: file.lastModified });
  const unplaced = new Set(messages.filter((message) => !message[by]).map(({ of }) => of)).size;
  notes.set(table, { messages: read - unplaced, events: known.length, cases: new Set(known.map((message) => message[by])).size, by: noun, without: without + unplaced });
  return table;
}
