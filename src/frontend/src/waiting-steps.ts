// Round OQ: steps that are waits themselves.
//
// A hospital's movements list "Waiting for doctor" from 14:05 to 15:20 between "Triage" and "Examination", a hotline's
// calls "Waiting" and "Hold" between the menu and the talk. Both have a start and an end like the work beside them, so the
// time a patient sits in the corridor counted as work on them: "Of the time cases take, 95% is work on them".

/** "Waiting", "Waiting for doctor", "Wait time", "Hold", "On hold", "In queue", "Wartezeit", "Warten auf Arzt", "En attente", "In attesa di", "En espera". Not "Wait list updated", "Put on hold" or "Hold meeting". */
const WAITING = new RegExp(`^(?:${[
  "wait(?:ing)?(?: (?:time|room|area)| (?:for|on|in|until|to) .+)?", "await(?:ing)? .+", "(?:on |customer on )?hold(?: time)?", "(?:in |waiting )?queue(?:d| time)?", "queu(?:e)?ing(?: .+)?", "idle(?: time)?",
  "warten(?: (?:auf|bis|in|im) .+)?", "wartet(?: (?:auf|bis) .+)?", "wartezeit(?: .+)?", "wartezimmer", "(?:in )?(?:der )?warteschlange", "liegezeit", "gehalten",
  "(?:en )?attente(?: (?:de|du|d'|pour) ?.+)?", "(?:en )?espera(?: (?:de|por|para) .+)?", "esperando(?: .+)?", "(?:em )?espera", "aguardando(?: .+)?", "(?:in )?attesa(?: .+)?",
  "wachten(?: op .+)?", "(?:in )?wacht(?:rij|tijd|kamer)", "vantar(?: pa .+)?", "ventetid", "venter(?: pa .+)?", "oczekiwanie(?: .+)?",
].join("|")})$`);

/** Whether a step says by its name that the case waits in it. */
export const isWaitingStep = (name: string): boolean => WAITING.test(name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[_\-–:.…]+/g, " ").replace(/\s+/g, " ").trim());

const told = new WeakMap<readonly string[], Uint8Array | null>();
/** The steps of a log that are waits, by their place in `names`; null where none is. */
export function waitSteps(names: readonly string[]): Uint8Array | null {
  let found = told.get(names);
  if (found === undefined) {
    const flags = Uint8Array.from(names, (name) => isWaitingStep(name) ? 1 : 0);
    told.set(names, found = flags.includes(1) ? flags : null);
  }
  return found;
}

/** The header over each step's part of the time all steps take: not all of it is work where some are waits. */
export const stepShareHeader = (steps: readonly { activity: string }[]): string => steps.some(({ activity }) => isWaitingStep(activity)) ? "Share of the steps' time" : "Share of all work";
