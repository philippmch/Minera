/** A readable overview of an acquired event log (the connector's native log snapshot). */
export interface AcquiredLogSummary {
  cases: number;
  events: number;
  activities: Array<{name: string; count: number}>;
  resources: number;
  first: string | null;
  last: string | null;
  sample: Array<{case_id: string; activity: string; timestamp: string; resource: string}>;
}

const text = (value: unknown): string => typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);

/** Counts cases, events, activities and resources of a native log snapshot value ({traces: [{case_id, events: [...]}]}). */
export function acquiredLogSummary(log: unknown, sampleSize = 8): AcquiredLogSummary | null {
  if (!log || typeof log !== "object" || !Array.isArray((log as {traces?: unknown}).traces)) return null;
  const traces = (log as {traces: unknown[]}).traces;
  const activities = new Map<string, number>(), resources = new Set<string>(), sample: AcquiredLogSummary["sample"] = [];
  let events = 0, first: string | null = null, last: string | null = null;
  for (const trace of traces) {
    if (!trace || typeof trace !== "object") continue;
    const caseId = text((trace as {case_id?: unknown}).case_id), list = (trace as {events?: unknown}).events;
    if (!Array.isArray(list)) continue;
    for (const event of list) {
      if (!event || typeof event !== "object") continue;
      const e = event as Record<string, unknown>, activity = text(e.activity), timestamp = text(e.timestamp), resource = text(e.resource);
      events += 1;
      activities.set(activity, (activities.get(activity) ?? 0) + 1);
      if (resource) resources.add(resource);
      // ISO texts of one zone order as text.
      if (timestamp && (first === null || timestamp < first)) first = timestamp;
      if (timestamp && (last === null || timestamp > last)) last = timestamp;
      if (sample.length < sampleSize) sample.push({case_id: caseId, activity, timestamp, resource});
    }
  }
  return {
    cases: traces.length, events, resources: resources.size, first, last, sample,
    activities: [...activities].map(([name, count]) => ({name, count})).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

/** What a failed acquisition says to the user: what could not be read, the connector's reason, and what to try. */
export function acquisitionFailureText(connector: string, fileName: string | null, message: string | null): string {
  const reason = (message ?? "the connector returned an error").replace(/^native:\s*/, "");
  const what = fileName ? `${fileName} as ${/^[aeiou]/i.test(connector) ? "an" : "a"} ${connector}` : `the ${connector} source`;
  const hint = /not a database|invalid database schema|no such table/i.test(reason)
    ? " Choose a copy of the database file itself (Chrome: the \"History\" file in the profile folder; Firefox: \"places.sqlite\"), made while the browser is closed."
    : /Repository history: endpoint returned status (403|429)/.test(reason) ? " GitHub refused the request. Without a token GitHub allows 60 requests an hour and Minera reads one page per issue: add a personal access token (read-only is enough), or lower the maximum repository issues under Native acquisition limits."
    : /Repository history: endpoint returned status 404/.test(reason) ? " Check the owner and repository name; a private repository also needs a token."
    : /Repository history: endpoint request failed/.test(reason) ? " The server running Minera could not reach the repository API; check its network connection or proxy."
    : /csv|column/i.test(reason) ? " Check that the file has the CSV header this connector expects (Download source CSV header shows it)." : "";
  return `Could not read ${what}: ${reason}.${hint}`.replace(/\.\./g, ".");
}
