// Round LM-C325: who signs, approves or answers a document, a row each (DocuSign's "Envelope Recipient Report", Adobe Sign's
// participants, an approval tool's list of approvers): "Envelope ID", "Routing Order", "Recipient Name", "Recipient Role", "Sent On",
// "Viewed On", "Signed On". What each row does is its role's part ("Customer", "Legal counsel"), from when it was asked to when it answered.
// The report opened with the envelope's subject as its step, done by whoever sent it.
import {caseNamed, looksLikeDate} from "./csv-column-guess";

const plain = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Whom a document goes to. */
const PARTY = "(?:recipient|signer|signatory|participant|approver|reviewer|unterzeichner|empfanger|genehmiger|firmante|destinatario|signataire|destinataire|firmatario|ondertekenaar|ontvanger)";
const PART = new RegExp(`^(${PARTY})[ _.-]?(?:role|rolle|rol|funktion|function|title|position)$`), NAMED = new RegExp(`^(${PARTY})(?:[ _.-]?(?:(?:full|user)[ _.-]?)?(?:name|e-?mail|nombre|nom|nome|naam))?$`);
/** When it was asked for, and when the answer came. */
const ASKED = /(^|[^a-z])(?:sent|delivered|requested|assigned|received|gesendet|gesandt|angefragt|enviad[oa]|envoye|inviato|verzonden)([^a-z]|$)/;
const ANSWERED = /(^|[^a-z])(?:signed|completed|approved|decided|responded|answered|acted|unterzeichnet|unterschrieben|genehmigt|firmad[oa]|signe|firmato|getekend|ondertekend)([^a-z]|$)/;
/** Rows of a case that come again with the part the case had already. */
const TWICE = 0.1;

export interface SignerRoles { caseColumn: string; activityColumn: string; timestampColumn: string; resourceColumn?: string }

/** The columns of such a list: the document, the part, when it answered and who that was; null for any other table. */
export function signerRoles(names: readonly string[], rows: readonly string[][]): SignerRoles | null {
  if (rows.length < 6) return null;
  const said = names.map((name) => plain(name.replace(/([a-z\d])([A-Z])/g, "$1 $2")).trim()), cells = (at: number) => rows.map((row) => (row[at] ?? "").trim());
  const part = said.findIndex((name) => PART.test(name));
  if (part < 0) return null;
  const party = PART.exec(said[part])![1], parts = cells(part), kinds = new Set(parts.filter(Boolean)).size;
  if (kinds < 2 || kinds > rows.length * 0.3 || parts.filter(Boolean).length < rows.length * 0.9) return null;
  const dated = (at: number, share: number) => { const values = cells(at).filter(Boolean); return values.length >= rows.length * share && values.filter(looksLikeDate).length >= values.length * 0.9; };
  const answered = names.findIndex((_, at) => ANSWERED.test(said[at]) && dated(at, 0.4));
  if (answered < 0 || !names.some((_, at) => at !== answered && ASKED.test(said[at]) && dated(at, 0.7))) return null;
  // The document: an id that comes again, each time for another part.
  const of = names.findIndex((name, at) => {
    if (at === part || !caseNamed(name) || PART.test(said[at]) || NAMED.test(said[at])) return false;
    const ids = cells(at), different = new Set(ids).size;
    return ids.every(Boolean) && different > 1 && different <= rows.length * 0.8 && new Set(ids.map((id, row) => `${id}\0${parts[row]}`)).size >= rows.length * (1 - TWICE);
  });
  if (of < 0) return null;
  const who = said.findIndex((name) => NAMED.exec(name)?.[1] === party);
  return { caseColumn: names[of], activityColumn: names[part], timestampColumn: names[answered], ...(who < 0 ? {} : { resourceColumn: names[who] }) };
}
