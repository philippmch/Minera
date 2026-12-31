// Round RK: a length of time as people write it into a drawing of their process: "5 Tage", "innerhalb von 2 Arbeitstagen",
// "max. 48h", "after two weeks", and as an engine reads it: "P5D", "R3/PT2H".

export type SaidUnit = "second" | "minute" | "hour" | "day" | "week" | "month" | "year";
export interface TimeSaid {
  amount: number;
  unit: SaidUnit;
  /** "2 working days", "4 business hours". */
  working: boolean;
  /** Done within it, or not before it is over; null where only the time stands there. */
  side: "within" | "after" | null;
  /** Nothing else is said that tells of a step: "5 Tage", "nach 24 h". */
  only: boolean;
}

const COUNTS: Record<string, number> = { one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fourteen: 14, ein: 1, eine: 1, einem: 1, einer: 1, eines: 1, zwei: 2, drei: 3, vier: 4, "fünf": 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, "zwölf": 12, vierzehn: 14, un: 1, une: 1, deux: 2, trois: 3, dos: 2, tres: 3 };
const UNITS: readonly [SaidUnit, string][] = [
  ["second", String.raw`seconds?|secs?|sekunden?|sek\.?|secondes?|segundos?|secondi`],
  ["minute", String.raw`minutes?|mins?\.?|minuten?|minutos?|minuti`],
  ["hour", String.raw`hours?|hrs?\.?|stunden?|std\.?|stdn|heures?|horas?|ore|uur|h`],
  ["day", String.raw`days?|tage?n?|at|jours?|d[ií]as?|giorni|giorno|dagen|dag|d`],
  ["week", String.raw`weeks?|wks?|wochen?|semaines?|semanas?|settimane|weken|week|w`],
  ["month", String.raw`months?|monate?n?|mois|mes(?:es)?|mesi|maanden|maand`],
  ["year", String.raw`years?|yrs?|jahre?n?|ans?|années?|años?|anni|jaar`],
];
const WORK = String.raw`working|work|business|arbeits|werk|bank|bankarbeits|kalender|calendar`;
const NUMBER = String.raw`\d+(?:[.,]\d+)?|(?<!\p{L})(?:${Object.keys(COUNTS).join("|")})(?!\p{L})`;
const LENGTH = new RegExp(String.raw`(?:(?:${NUMBER})\s*(?:-|–|—|to|bis|or|oder|à)\s*)?(?<number>${NUMBER})\s*-?\s*(?<work>(?:${WORK})[\s-]*)?(?<unit>${UNITS.map(([, words]) => words).join("|")})(?![\p{L}\d])(?<after>\s*(?:ouvr(?:és?|ables?)|laborables|h[aá]biles|lavorativi))?`, "giu");
const WITHIN = /(?:(?<!\p{L})(?:within|net|netto|innerhalb(?: von)?|innert|binnen|max(?:imal|imum)?|höchstens|spätestens(?: nach| in)?|längstens|at most|at the latest(?: after| in)?|(?:no|not) (?:later|longer|more) than|nicht (?:länger|später|mehr) als|up to|bis zu|in less than|less than|under|unter|deadline|due(?: in| after)?|sla|frist|target|ziel|soll(?:zeit)?|time ?limit|dans les|en moins de|sous|entro|en menos de|máximo|massimo|in)|<=?|≤)[\s:.=()–-]*(?:of |von |de |in )?$/iu;
const AFTER = /(?:(?<!\p{L})(?:after|nach|wait(?: for)?|warte[nt]?|warten auf|wartezeit|frühestens(?: nach)?|earliest(?: after)?|not before|nicht vor|at least|mindestens|for|für|après|después de|tras|dopo|na|timeout|time ?out|expired?|elapsed?|abgelaufen|über|more than|mehr als|länger als|longer than|over)|>=?|≥)[\s:.=()–-]*$/iu;
const WITHIN_BEHIND = /^[\s,()]*(?:max(?:imal|imum)?|at most|höchstens|or less|oder weniger|sla|deadline|frist|time ?limit)(?!\p{L})/iu, AFTER_BEHIND = /^[\s,()]*(?:later|später|after|vorbei|over|passed|abgelaufen|elapsed|expired|gone by|no (?:answer|reply|response)|keine antwort|ohne antwort|timeout|wait|warten|wartezeit|minimum|mindestens|or more)(?!\p{L})/iu;
/** How often something is done, about how long it takes, or a time of day ("24 hours a day"): no limit. */
const NO_LIMIT_BEFORE = /(?:(?<!\p{L})(?:every|each|alle|jede[nrs]?|all|tous les|cada|ogni|ca|circa|approx(?:imately)?|about|around|etwa|ungefähr|rund|durchschnittlich|average|avg|typically|typisch(?:erweise)?|dauer|dauert|duration|takes?|last|letzten?|past|vergangenen?|effort|aufwand)[\s.:=(]*|[~øØ≈]\s*|\d\s*)$/iu, NO_LIMIT_BEHIND = /^\s*(?:a|per|pro|am|je|\/)\s*(?:day|tag|week|woche|month|monat)|^\s*(?:old|alt|before|vor|on average|im schnitt|durchschnitt)(?!\p{L})/iu;
/** Words that name no step beside a time. */
const FILLING = /(?<!\p{L})(?:within|net|netto|sous|dans|les|entro|innerhalb|innert|binnen|von|max|maximal|maximum|höchstens|spätestens|längstens|at|most|the|latest|no|not|later|longer|more|than|nicht|länger|später|mehr|als|up|to|bis|zu|in|less|under|unter|deadline|due|sla|frist|target|ziel|soll|time|limit|after|nach|wait|for|warten|warte|frühestens|earliest|before|vor|least|mindestens|für|timeout|timer|out|over|expired|elapsed|passed|abgelaufen|vorbei|über|or|oder|and|und|weniger|dans|les|de|en|moins|entro|on|bei|dauer|r)(?!\p{L})/giu;
const ISO = /^\s*(?:R\d*\/)?(?:[^/]*\/)?P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)W)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?\s*$/i;

/** The length an engine is given: "P5D", "R1/PT36H"; several parts as the smallest of them ("P1DT12H" is 36 hours). */
function isoTime(text: string): TimeSaid | null {
  const parts = ISO.exec(text);
  if (!parts) return null;
  const [years, months, weeks, days, hours, minutes, seconds] = parts.slice(1).map((part) => Number(part ?? 0)), said = (amount: number, unit: SaidUnit): TimeSaid | null => amount > 0 ? { amount, unit, working: false, side: null, only: true } : null;
  if (years || months) return weeks || days || hours || minutes || seconds ? null : months ? said(12 * years + months, "month") : said(years, "year");
  if (seconds) return said(((weeks * 7 + days) * 24 + hours) * 3600 + minutes * 60 + seconds, "second");
  if (minutes) return said(((weeks * 7 + days) * 24 + hours) * 60 + minutes, "minute");
  if (hours) return said((weeks * 7 + days) * 24 + hours, "hour");
  return days ? said(weeks * 7 + days, "day") : said(weeks, "week");
}

/** The length of time a text names; null where it names none, or only how often or about how long. */
export function timeSaid(text: string): TimeSaid | null {
  const iso = isoTime(text);
  if (iso) return iso;
  // Of several the first that says what it is for: "Net 30 days: paid at the latest 30 days after the invoice".
  const found = [...text.matchAll(LENGTH)], often = (at: number) => at >= 0 && NO_LIMIT_BEHIND.test(text.slice(found[at].index + found[at][0].length));
  // The day of "24 hours a day" is none either.
  const all = found.filter((_, at) => !often(at - 1)).map((one) => lengthAt(text, one)).filter((said) => said !== null);
  return all.find(({ side }) => side !== null) ?? all[0] ?? null;
}

function lengthAt(text: string, found: RegExpExecArray): TimeSaid | null {
  const { number, work = "", unit: named, after } = found.groups!, amount = COUNTS[number.toLowerCase()] ?? Number(number.replace(",", ".")), unit = UNITS.find(([, words]) => new RegExp(`^(?:${words})$`, "iu").test(named))![0];
  const before = text.slice(0, found.index), behind = text.slice(found.index + found[0].length);
  if (!(amount > 0) || NO_LIMIT_BEFORE.test(before) || NO_LIMIT_BEHIND.test(behind)) return null;
  // "AT" is German for working days only where it is written so ("2 AT").
  if (/^at$/i.test(named) && named !== "AT") return null;
  const side = WITHIN.test(before) || WITHIN_BEHIND.test(behind) ? "within" : AFTER.test(before) || AFTER_BEHIND.test(behind) ? "after" : null;
  return { amount, unit, working: named === "AT" || !!after || !!work && !/^(?:kalender|calendar)/i.test(work), side, only: !/\p{L}/u.test(`${before} ${behind}`.replace(FILLING, " ")) };
}

const shown = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });
/** "2 working days", "48 hours". */
export const saidWords = ({ amount, unit, working }: Pick<TimeSaid, "amount" | "unit" | "working">): string => `${shown(amount)} ${working ? "working " : ""}${unit}${amount === 1 ? "" : "s"}`;
