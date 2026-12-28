// Round LM-C264: what a status says of somebody who was expected and did not come ("Did not attend", "No-show"): the days such a
// row was planned for never were (csv-milestones.ts), and it is what came of the case (said-outcomes.ts).
export const DID_NOT_COME = /(?<!\p{L})(?:(?:did|does|was|were|has|have)(?: not|n['’]?t) (?:attend|show|come|appear|arrive|turn)\p{L}*|not attended|no[ -]?shows?|dna|nicht (?:erschienen|gekommen|angetreten)|non presente?|absente?|no (?:asistio|asistió|presentado)|non presentat[oa]|niet verschenen|nie (?:stawil|stawił)\p{L}*)(?!\p{L})/iu;
