// Round LM-C290: a plan that was drawn up, sent or agreed is something done, not a day to come.
//
// A garage's list has "Estimate sent" and "Estimate approved", a council's "Planning permission granted", a ward's "Care plan signed" and
// "Transplant date", a debt collector's "Payment plan agreed". All of them have "plan" or "estimate" in them, were read as "Planned start" and
// "Estimated delivery" are, and were left out: of 41 lists with the headings such lists usually have, 18 opened without one of their steps.
// What is taken out here is only what says that it was done; "Planned plan approval" is still a plan.

/** Words that only have the letters in them: an implant, a plant, an explanation, a consolidation; "Sollicitatie" is an application, a "Sollstellung" what is booked as owed. */
const LETTERS_ONLY = /(?:im|trans|re|ex)plant[a-z]*|(?<![a-z])plant(?:s|ed|ing|er|ation|as?|ad[oa]s?)?(?![a-z])|(?:ex|es)plan[a-z]*|sollici[a-z]*|sollstellung[a-z]*/g;
/** A town's permissions, an audit before a sale, a notice that something is owed. */
const SET_WORDS = /(?<![a-z])(?:planning[ _-](?:permission|permit|application|approval|committee|consent|decision|condition|refus|grant|inquiry|appeal|meeting)[a-z]*|town[ _-]planning|due[ _-]?diligence|past[ _-]due[ _-](?:notice|letter|reminder)s?)(?![a-z])/g;

const DONE = [
  "(?:re)?(?:sent|submitted|approved|accepted|rejected|declined|agreed|signed|received|issued|reviewed|checked|published|extended|created|made|drafted|prepared|updated|changed|confirmed|returned|requested|granted|refused|denied|validated|calculated|revised|presented|shared|discussed|written|lifted|raised|upgraded|cancelled|canceled|provided|given|set|set up|drawn up|signed off)",
  "genehmigt|geprueft|gepruft|erstellt|versendet|versandt|verschickt|ubermittelt|eingereicht|eingegangen|erhalten|unterschrieben|unterzeichnet|beschlossen|vereinbart|verlangert|abgestimmt|freigegeben|aktualisiert|angepasst|vorgelegt|besprochen|beantragt|abgelehnt",
  "valide|approuve|signe|envoye|etabli|recu|accepte|refuse|revise|firmad[oa]|aprobad[oa]|aceptad[oa]|enviad[oa]|recibid[oa]|elaborad[oa]|revisad[oa]|presentad[oa]|rechazad[oa]|aprovad[oa]|assinad[oa]|recebid[oa]|recusad[oa]",
  "goedgekeurd|ontvangen|verstuurd|verzonden|ondertekend|opgesteld|besproken|vastgesteld|afgewezen|godkand|godkendt|godkjent|skickad|sendt|upprattad|faststalld|signerad|mottagen|zatwierdzon[aey]|podpisan[aey]|wyslan[aey]|odrzucon[aey]",
].join("|");
/** What may stand behind it: "Estimate approved at", "Plan approved date". */
const SAID = `(?:${DONE})(?![a-z])`;
/** "Plan", "Care plans", "Bauplan", "Plan of action", "Plano"; "Planned" and "Plantermin" are none. */
const PLAN = "[a-z]*?(?:plans?|planes?|planos?)(?:[ _-](?:of|de|van|d')[ _-]?[a-z]+)?";
const DONE_PLANS: readonly RegExp[] = [
  new RegExp(`(?<![a-z])${PLAN}(?:[ _-](?!start|end|fin|deliver|date|ship|complet)[a-z]+)?[ _-]${SAID}`, "g"),
  // A plan's review is done to the plan ("Plan review completed"), a target's or a schedule's is one that is planned.
  /(?<![a-z])plans?[ _-](?:review|check|examination|approval|submission|submittal|signature|sign[ _-]?off|consultation|conference|meeting)(?:[ _-](?:completed?|done|finished|passed|started|begun|held))?(?![a-z])/g,
  /[a-z]*plan(?:prufung|genehmigung|freigabe|erstellung|gesprach|besprechung|feststellung)(?:[ _-](?:abgeschlossen|begonnen|erfolgt|fertig))?(?![a-z])/g,
  new RegExp(`(?<![a-z])(?:estimates?|limits?|deadlines?|schedules?|planning)[ _-]${SAID}`, "g"),
  /(?<![a-z])(?:limits?|deadlines?|targets?)[ _-](?:exceeded|missed|reached|achieved|met|identified|hit|breached|set|agreed)(?![a-z])/g,
  /(?<![a-z])(?:forecasts?|terminplan)[ _-](?:submitted|sent|updated|published|revised|versendet|erstellt)(?![a-z])/g,
  /(?<![a-z])estimate(?:[ _-](?:date|no))?$/g,
  /(?<![a-z])[a-z]*?frist(?:en)?[ _-](?:verlangert|abgelaufen|versaumt|gesetzt)(?![a-z])|(?<![a-z])[a-z]*?frist(?:verlangerung|setzung|versaumnis|stillelse)[a-z]*(?:[ _-](?:beantragt|genehmigt|gewahrt|abgelehnt))?(?![a-z])/g,
];
/** A column's name, in small letters without accents, without what says of a plan that something was done to it. */
export const withoutDonePlans = (name: string): string => /plan|estimat|limit|deadline|schedul|target|forecast|frist|due|solli|sollst/.test(name)
  ? [LETTERS_ONLY, SET_WORDS, ...DONE_PLANS].reduce((rest, said) => rest.replace(said, " "), name) : name;
