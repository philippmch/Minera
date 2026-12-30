// Round LM-C321: an airport's list of turnarounds, whose times are headed by the codes of A-CDM (Airport Collaborative Decision
// Making, the same at every airport that shares them):
//
//   ARCID,  GROUND_HANDLER, SIBT,             AIBT,             SOBT,             TOBT,             ARDT,             AOBT
//   KLM468, SwiftGround,    02/03/2026 05:21, 02/03/2026 05:29, 02/03/2026 06:26, 02/03/2026 06:52, 02/03/2026 06:54, 02/03/2026 07:18
//
// The first letter says whether a time is the scheduled (S), estimated (E), targeted (T), calculated (C) or actual (A) one, the others of what.
// Nothing took them for dates of steps: the table opened with "Remote" and "Contact", the kinds of stands, as its steps. In words
// they are read as any other table's: what happened is a step, and what was planned a date it is held to.

const OF_WHAT: Readonly<Record<string, string>> = {
  LDT: "Landing", IBT: "In-block", OBT: "Off-block", TOT: "Take-off", GHT: "Ground handling", CGT: "Ground handling start", EGT: "Ground handling end",
  SBT: "Boarding start", RDT: "Ready", SRT: "Start-up request", SAT: "Start-up approval", RZT: "Ready for de-icing", CZT: "De-icing start", EZT: "De-icing end",
};
const HOW: Readonly<Record<string, string>> = { S: "Scheduled", E: "Estimated", T: "Target", C: "Calculated target" };
/** Such times a table has at least, one of them when an aircraft came to its stand, left it, landed or took off. */
const TIMES = 4, SURELY = /^A(?:LDT|IBT|OBT|TOT)$/;

/** What the code of a column stands for, or null. */
function inWords(name: string): string | null {
  const [, how, what] = /^([SETCA])([A-Z]{3})$/.exec(name.trim()) ?? [], said = what && OF_WHAT[what];
  if (!said) return null;
  return how === "A" ? said : `${HOW[how]} ${said.toLowerCase()}`;
}

/** The names of an airport's list with its codes in words; the same names for any other table. */
export function airportNames(names: readonly string[]): readonly string[] {
  const words = names.map(inWords);
  if (words.filter(Boolean).length < TIMES || !names.some((name) => SURELY.test(name.trim()))) return names;
  return names.map((name, at) => words[at] && !names.includes(words[at]) ? words[at] : name);
}
