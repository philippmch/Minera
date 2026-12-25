/** A share as the views say it: "under 1%", "49%", "over 99%". */
export function shareText(part: number, whole: number): string {
  if (!(whole > 0) || part <= 0) return "0%";
  const percent = (100 * part) / whole;
  return percent < 1 ? "under 1%" : part < whole && percent >= 99.5 ? "over 99%" : `${Math.round(percent)}%`;
}

/** Round LM-C137: in brackets behind what the cases do: "(all of them, none before)", not "(100%, 0% before)". */
export const amongCases = (part: number, whole: number): string => part > 0 && part === whole ? "all of them" : shareOfCases(part, whole);

/** Round LM-C127: as a sentence says it of cases: "none" of them, not "0%" ("None" where it starts one). */
export const shareOfCases = (part: number, whole: number, starts = false): string => part > 0 ? shareText(part, whole) : starts ? "None" : "none";

/** Round LM-C175: and "all" of them for "100%": "None of the late ones go through “Refused”, all of those in time.". */
export const shareOrAll = (part: number, whole: number, starts = false): string => part > 0 && part === whole ? starts ? "All" : "all" : shareOfCases(part, whole, starts);
