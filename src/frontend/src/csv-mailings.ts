// Round OT: what became of newsletters and campaign mails.
//
// Salesforce Marketing Cloud's tracking extracts, Mailchimp's, Braze's and others list one row a "Sent", "Open", "Click" or
// "Bounce", with the mailing and whom it went to. Neither says alone which mail a row is about: by the mailing a log of 40
// newsletters opened as 40 cases of 27,000 events, by the recipient as the reader's whole year. The mail is both together.
import { looksLikeDate } from "./csv-column-guess";

/** What happens to a mail. */
const MAIL_EVENT = /^(?:e-?mail[ _-]?)?(?:sent|sends?|processed|deliver(?:ed|y)|open(?:ed|s)?|(?:first|unique)[ _-]?open|(?:link[ _-]?)?click(?:ed|s)?|(?:hard|soft|block)?[ _-]?bounced?s?|unsub(?:scribed?|s)?|opt[ _-]?out|(?:spam[ _-]?)?(?:complaint|complained|report(?:ed)?)|spam|deferred|dropped|not[ _-]?sent|suppressed|converted|conversion|forward(?:ed)?)$/i;
const READ_BY_SOMEBODY = /open|click/i;
const plain = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().trim();
/** One mailing to many. */
const MAILING = /^(?:send|job|campaign|mailing|newsletter|blast|broadcast|triggered ?send|canvas|kampagne|versand)[ ._-]?(?:id|key|no|nr|number|nummer|name|code|title)?$/;
/** Whom a mail went to, the surest first. */
const RECIPIENT = [/^(?:subscriber|recipient|contact|empfanger|abonnent|destinataire|destinatario)[ ._-]?(?:key|id|no|nr|number|nummer)$/, /^(?:external[ ._-]?)?(?:user|customer|lead|person|profile|kunden?)[ ._-]?(?:key|id|no|nr|number|nummer)$/, /^(?:(?:subscriber|recipient|contact|to|empfanger)[ ._-]?)?e-?mail(?:[ ._-]?(?:address|adresse))?$/, /^(?:subscriber|recipient|contact|empfanger|abonnent|destinataire|destinatario)$/];

export interface MailColumns { recipient: string; mailing: string; step: string }

/** The columns that name a mail together, and the one that says what became of it; null for any other table. */
export function mailColumns(names: readonly string[], rows: readonly (readonly string[])[]): MailColumns | null {
  const words = names.map(plain), cells = (at: number) => rows.map((row) => (row[at] ?? "").trim());
  const mailings = words.flatMap((name, at) => MAILING.test(name) ? [at] : []);
  if (!mailings.length) return null;
  const step = names.findIndex((_, at) => {
    const said = new Set(cells(at).filter(Boolean));
    return said.size > 1 && said.size <= 20 && [...said].some((text) => READ_BY_SOMEBODY.test(text)) && [...said].every((text) => MAIL_EVENT.test(text));
  });
  if (step < 0) return null;
  const full = (at: number) => cells(at).filter(Boolean).length >= rows.length * 0.95;
  const recipient = RECIPIENT.map((pattern) => words.findIndex((name, at) => at !== step && pattern.test(name) && full(at))).find((at) => at >= 0);
  if (recipient === undefined) return null;
  const people = new Set(cells(recipient)).size;
  // A job of its own for each mail (a triggered one) names it by itself.
  const mailing = mailings.find((at) => at !== step && full(at) && !looksLikeDate(cells(at)[0]) && new Set(cells(at)).size < people);
  return mailing === undefined ? null : { recipient: names[recipient], mailing: names[mailing], step: names[step] };
}
