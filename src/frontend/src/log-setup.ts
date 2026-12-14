import {csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader, suggestCsvColumns} from "./app-logic";

/**
 * How a CSV log given to a tool (learn from, check) is read: its case, activity and timestamp
 * columns (named as pm4py, Disco or ProM export them), and the activity and
 * timestamp keys the fitting looks up, which are the CSV's own column names.
 */
export async function learnedLogSetup(log: File, chosen: Record<string, string> = {}): Promise<{importFields: Record<string, string>; keys: Record<string, string>}> {
  if (!/\.(?:csv|tsv|txt)$/i.test(log.name)) return {importFields: chosen, keys: {}};
  const sample = await log.slice(0, 1 << 16).text(), header = csvHeaderLine(sample);
  const delimiter = chosen.delimiter || delimiterForHeader(log.name, header, csvDataRows(sample, log.size > 1 << 16)) || ",";
  const names = csvHeaderNames(header, delimiter), suggested = suggestCsvColumns(names), importFields = {...chosen};
  if (delimiter !== "," && !importFields.delimiter) importFields.delimiter = delimiter;
  for (const [role, field] of [["caseColumn", "case_column"], ["activityColumn", "activity_column"], ["timestampColumn", "timestamp_column"], ["resourceColumn", "resource_column"]] as const)
    if (!importFields[field] && suggested[role]) importFields[field] = suggested[role]!;
  const keys: Record<string, string> = {};
  const activity = importFields.activity_column || names.find(name => name === "concept:name" || name === "activity");
  const timestamp = importFields.timestamp_column || names.find(name => name === "time:timestamp" || name === "timestamp");
  if (activity) keys.activity_key = activity;
  if (timestamp) keys.timestamp_key = timestamp;
  return {importFields, keys};
}
