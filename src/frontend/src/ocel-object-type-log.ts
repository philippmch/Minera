import { requestOcelFlatten } from "./api";
import { keptXesFile } from "./kept-uploads";

/**
 * The name a classic log made from one object type of an object-centric log
 * opens under: the source's name with the type in brackets, as XES
 * ("recruiting-red (applications).xes").
 */
export function objectTypeLogName(source: string, type: string): string {
  let base = source.replace(/\.gz$/i, "");
  // A converted source carries both extensions ("orders.xmlocel.json").
  for (let i = 0; i < 2; i++) base = base.replace(/\.(jsonocel|xmlocel|sqlite|json|xml|csv)$/i, "");
  base ||= "object-centric log";
  const name = type.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim() || "objects";
  return `${base} (${name}).xes`;
}

/**
 * One object type of an object-centric log as a classic event log: each
 * object of the type becomes a case holding the events it takes part in, in
 * time order (the backend's OCEL flattening), ready to open with every view
 * of a classic log.
 */
export async function objectTypeLogFile(ocel: File, type: string): Promise<File> {
  const blob = await requestOcelFlatten(ocel, { object_type: type }, true);
  return keptXesFile(blob, objectTypeLogName(ocel.name, type));
}
