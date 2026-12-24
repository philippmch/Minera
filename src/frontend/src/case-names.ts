/** Round LM-C148: an address ("https://claims.example.com/app/#/claims/2025003"), and where one may be cut: after "/", "=" or "#". */
const ADDRESS = /^https?:\/\/[^\s/]+\/\S+$/i, CUTS = /[/=#]/;

/** Whether a case's id is the address of its page, which then can be opened from the case. */
export const isAddress = (id: string): boolean => ADDRESS.test(id);

/**
 * Round LM-C148: the part all cases' addresses begin with. Cases named by their address took two lines each on the Event log,
 * most of it "https://claims.example.com/app/#/claims/" again and again. Empty where the cases are no addresses, or there is only one.
 */
export function sharedLead(ids: Iterable<string>): string {
  let lead: string | null = null, several = false;
  for (const id of ids) {
    if (!ADDRESS.test(id)) return "";
    if (lead === null) { lead = id; continue; }
    if (id.startsWith(lead) && id.length > lead.length) { several = true; continue; }
    if (id === lead) continue;
    several = true;
    let same = 0;
    while (same < lead.length && lead[same] === id[same]) same += 1;
    lead = lead.slice(0, same);
  }
  if (!lead || !several) return "";
  let end = lead.length;
  while (end > 0 && !CUTS.test(lead[end - 1])) end -= 1;
  // "https://" alone, or a host that differs, says nothing that could be left out.
  return /^https?:\/\/[^/]+\//i.test(lead.slice(0, end)) ? lead.slice(0, end) : "";
}

/** A case's id without the lead it shares with the others ("…/2025003"). */
export const shortCase = (id: string, lead: string): string => lead && id.length > lead.length && id.startsWith(lead) ? `…${lead.slice(-1)}${id.slice(lead.length)}` : id;
