// Round LM-C196: a unit beside its number, not in the name of the column.
//
// Exports name their columns "distance_km", "Zahlbetrag EUR", "Weight (kg)" or "Discount %", and the sentences on them read
// "36% of the cases with distance_km of 40 or more" and "Discount % of 10 or more: 100%". The number has the unit now:
// "distance of 40 km or more", "Discount of 10% or more". Only what is shown is written so: filters, tables and what
// one finding is told from another by keep the column's own name.

const WRITTEN: Readonly<Record<string, string>> = { kwh: "kWh", mwh: "MWh", kw: "kW", km: "km", kg: "kg", cm: "cm", mm: "mm", lbs: "lbs", lb: "lb", pct: "%", percent: "%", prozent: "%" };
/** Units that are told from words wherever they end a name, and those only in brackets ("Duration (min)") or after an underscore ("length_m"). */
const UNIT = "km|kg|cm|mm|lbs?|kwh|mwh|kw|eur|euros?|usd|gbp|chf|sek|nok|dkk|pln|czk|huf|jpy|cny|inr|aud|cad|nzd|brl|mxn|zar|sgd|hkd|m²|m³|%|pct|percent|prozent|€|£|\\$";
const BRACKETED = `${UNIT}|m2|m3|m|g|t|l|h|hrs?|hours?|mins?|minutes?|sec|seconds?|days?|weeks?|months?|years?|std|stunden|minuten|tagen?|jours?|heures?|°c|mb|gb|tons?|tonnes?`;
const NUMBER = "[-−]?\\d[\\d,]*(?:\\.\\d+)?";
/** A name (not the number of "40% of 12 cases"), its unit, and a range of numbers after it. A name is needed: of a column that is called "km" the cases are those "with km of 40 or more". */
const RANGE = new RegExp(`([\\p{L}\\p{N}]+)(?:(?:[ _.-]+(?:in )?|\\b(?=[%€£$]))(${UNIT})|_([mglth])| ?[([](?:in )?(${BRACKETED})[)\\]])( (?:of|in|under|over|up to)) (${NUMBER})(?: – (${NUMBER}))?(?![\\d%])`, "giu");
const NO_NAME = /^(?:\d+|with|and|or|where|have|has|of|in|by|the|their|no|those|for)$/iu;

const beside = (from: string, to: string | undefined, unit: string): string => {
  const range = to === undefined ? from : `${from} – ${to}`;
  if (/^[€£$]$/u.test(unit)) return to === undefined ? `${unit}${from}` : `${unit}${from} – ${unit}${to}`;
  const own = WRITTEN[unit.toLowerCase()] ?? (/^[a-z]{3}$/iu.test(unit) && new RegExp(`^(?:${UNIT})$`, "iu").test(unit) ? unit.toUpperCase() : unit);
  return own === "%" ? to === undefined ? `${from}%` : `${from}% – ${to}%` : `${range} ${own}`;
};

/** "distance_km of 40 or more" as "distance of 40 km or more"; everything else as it stands. */
export function withUnits(text: string): string {
  // Most sentences hold no range at all.
  if (!/ (?:of|in|under|over|up to) [-−]?\d/u.test(text)) return text;
  return text.replace(RANGE, (all: string, name: string, plain: string | undefined, one: string | undefined, bracketed: string | undefined, how: string, from: string, to: string | undefined) =>
    NO_NAME.test(name) || how.trim().toLowerCase() === "in" && to === undefined ? all : `${name}${how} ${beside(from, to, (plain ?? one ?? bracketed)!)}`);
}
