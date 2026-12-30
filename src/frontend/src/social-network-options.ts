import { type OrganizationalSnaOptions, type OrganizationalSnaVariant } from "./types";

export const SOCIAL_NETWORK_VARIANTS: {id:OrganizationalSnaVariant;label:string}[] = [
  {id:"handover",label:"Handover of work"},{id:"working_together",label:"Working together"},
  {id:"subcontracting",label:"Subcontracting"},{id:"jointactivities",label:"Joint activities"},
  {id:"handover_pandas",label:"Handover of work · table"},{id:"working_together_pandas",label:"Working together · table"},
  {id:"subcontracting_pandas",label:"Subcontracting · table"},{id:"jointactivities_pandas",label:"Joint activities · table"},
];
/** Round QL: what the lines between two people stand for, in words; the table variants keep the names of the literature. */
export const NETWORK_LINES: Partial<Record<OrganizationalSnaVariant,string>> = {
  handover:"Who passes work on to whom",working_together:"Who works on the same cases",subcontracting:"Who gets work back from whom",jointactivities:"Who does the same steps",
};
export interface SocialNetworkSettings {variant:OrganizationalSnaVariant;activity:string;resource:string;caseId:string;beta:string;gap:string;normalize:boolean;}
export const DEFAULT_SOCIAL_NETWORK:SocialNetworkSettings = {variant:"handover",activity:"concept:name",resource:"org:resource",caseId:"case:concept:name",beta:"0",gap:"2",normalize:false};
/** The resource key of the mined session: a CSV upload's resource column under its own header (pm4py's frame has no
 * org:resource then, so the organizational routes raise KeyError for that key), an XES upload's resource attribute. */
export function sessionResourceKey(data:{active_source?:{source_selectors?:Partial<Record<string,unknown>>}}|null|undefined):string|undefined {
  const key=data?.active_source?.source_selectors?.resource_key;
  return typeof key==="string" && key.trim()!=="" ? key : undefined;
}
/** Social network settings whose resource field starts at the session's resource key. */
export function defaultSocialNetwork(resourceKey?:string):SocialNetworkSettings {return {...DEFAULT_SOCIAL_NETWORK,resource:resourceKey ?? DEFAULT_SOCIAL_NETWORK.resource};}
export function socialNetworkOptions(settings:SocialNetworkSettings):OrganizationalSnaOptions {
  if (!settings.activity.trim() || !settings.resource.trim()) throw new Error("Enter activity and resource field names.");
  const options:OrganizationalSnaOptions = {sna_variant:settings.variant,sna_activity_attribute:settings.activity.trim(),sna_resource_attribute:settings.resource.trim(),sna_metric_normalization:settings.normalize};
  if (["handover_pandas","working_together_pandas","subcontracting_pandas"].includes(settings.variant)) {
    if (!settings.caseId.trim()) throw new Error("Enter a case field for this table variant.");
    options.sna_case_id_attribute=settings.caseId.trim();
  }
  if (settings.variant.startsWith("handover") || settings.variant.startsWith("subcontracting")) {
    const beta=settings.beta.trim()==="" ? NaN : Number(settings.beta);
    if (!Number.isFinite(beta) || beta<0 || beta>1) throw new Error("What a step in between leaves of a tie must be from 0 to 1.");
    options.sna_beta=beta;
  }
  if (settings.variant.startsWith("subcontracting")) {
    const gap=settings.gap.trim()==="" ? NaN : Number(settings.gap);
    if (!Number.isInteger(gap) || gap<1 || gap>10000) throw new Error("The steps until the work comes back must be a whole number from 1 to 10000.");
    options.sna_n=gap;
  }
  return options;
}

/**
 * Round LM-C47: what a tie of the built network stands for in the cases, when the filters can keep or leave those
 * cases out: "handover" (work went straight from one person to the other: the handover metric without distance
 * decay, as the Resources view's handovers and the handover filter count it), "together" (both worked on the case),
 * or null (subcontracting, joint activities and decayed handovers weigh what no case filter can pick; a resource
 * field other than the log's own names other people than the filters see).
 */
export type NetworkTieCases = "handover" | "together";
export function networkTieCases(settings:SocialNetworkSettings,resourceKey?:string):NetworkTieCases|null {
  if (settings.resource.trim()!==(resourceKey ?? DEFAULT_SOCIAL_NETWORK.resource)) return null;
  if (settings.variant.endsWith("_pandas") && settings.caseId.trim()!==DEFAULT_SOCIAL_NETWORK.caseId) return null;
  if (settings.variant==="handover" || settings.variant==="handover_pandas") return Number(settings.beta)===0 ? "handover" : null;
  if (settings.variant==="working_together" || settings.variant==="working_together_pandas") return "together";
  return null;
}
/** Round LM-C47: the cases a tie stands for, in words ("cases where work went from “Huber” to “Kaya”"). */
export function networkTieText(kind:NetworkTieCases,from:string,to:string):string {
  if (kind==="together") return `cases “${from}” and “${to}” both worked on`;
  return from===to ? `cases where “${from}” did two steps in a row` : `cases where work went from “${from}” to “${to}”`;
}

/**
 * Round LM-C47: what a tie's weight means, read on the strongest tie ("0.04475" told nobody that Huber handed 4.5% of
 * all handovers to Kaya). Only for the metrics whose weights are plain shares (handovers without distance decay, the
 * share of cases two people both worked on), and not when the metric is normalized again.
 */
export function networkWeightMeaning(kind:NetworkTieCases|null,settings:SocialNetworkSettings|null,from:string|undefined,to:string|undefined,weight:number|null|undefined):string|null {
  if(!kind||!settings||settings.normalize||from===undefined||to===undefined||weight===null||weight===undefined||!Number.isFinite(weight))return null;
  const share=(weight*100).toLocaleString("en-US",{maximumSignificantDigits:3});
  if(kind==="together")return `A weight is the share of the cases both people worked on: “${from}” and “${to}” worked on ${share}% of the cases together.`;
  return from===to?`A weight is the tie's share of all handovers: “${from}” did ${share}% of them as two steps in a row.`:`A weight is the tie's share of all handovers: ${share}% of them went from “${from}” to “${to}”.`;
}
