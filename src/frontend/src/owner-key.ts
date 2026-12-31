// Whose cases they are, by the log's own word for it.
/**
 * Round LM-C168: the name of the column that says in whose hands each case is, where one person has it from its first step to
 * its last (a deal's owner, a recruiter, an account manager). Whose deals are won, and whose take longer, was only said
 * where the file names them a second time. The filters know them as the resource.
 * Round LM-C251: every text said "Case owner “Lena Vogt”", though the list of applicants calls her "Recruiter": the
 * column goes by the name the log's file has for it, where that says who somebody is.
 */
const PLAIN = "Case owner";
export let OWNER_KEY = PLAIN;

/** Names that say that somebody did something or is somebody, not who they are to the case; and numbers and codes. */
const SAYS_NOTHING = /^(?:org:.*|resources?|users?|user ?names?|names?|full ?names?|log[io]ns?|who|persons?|people|benutzer|nutzer|person(?:al|en)?|mitarbeiter|bearbeitet von|erledigt von|column ?\d+)$|\b(?:by|von|par|por|door|av|af)$|\b(?:ids?|nos?|nr|num(?:ber)?|numbers?|codes?|keys?|nummer|kennung|e ?mails?)$/iu;

/** Names the column of the cases' owners after the one the open log has them in; before anything is found out about the log. `others`: its other columns, which none may be taken for. */
export function nameOwners(column: string | null | undefined, others: readonly string[] = []): void {
  const name = column?.trim() ?? "", words = name.replace(/([a-z])([A-Z])/gu, "$1 $2").replace(/[_\-.\s]+/gu, " ").trim();
  OWNER_KEY = !name || name.length > 40 || !/\p{L}{2}/u.test(name) || SAYS_NOTHING.test(words) || others.includes(name) ? PLAIN : name;
}

/** In a helper thread: the name the page goes by. */
export const ownersAsNamed = (name: string | undefined): void => { OWNER_KEY = name ?? PLAIN; };

/** Round LM-C328: whether the log has no word of its own for them ("InterviewerID"): of a single step nobody is the "Case owner". */
export const ownersUnnamed = (): boolean => OWNER_KEY === PLAIN;
