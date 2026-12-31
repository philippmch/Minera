// Round QJ: what Conformance was checking when its page was left, for coming back to it. Round QK: and for the report, which holds the same check.
import type { ImportedModelCheck } from "./api";
import type { OwnModel } from "./own-model";
import type { MineraExport } from "./types";

export type CheckStep = "miner" | "method" | "result";
export interface KeptCheck {
  run: string | undefined; step: CheckStep; minerId: string | null; methodId: string | null;
  imported: ImportedModelCheck | null;
  /** What the loaded model is, where it was not uploaded: the log's main paths. */
  importedName: string | null;
  /** The file it was read from. */
  importedFile: string | null;
  importedGeneration: number;
  /** Round RI: which step of the log each of its steps is, where it was read here. */
  own?: OwnModel | null;
}
const checksOf = new WeakMap<MineraExport, KeptCheck>();

export function keptCheck(data: MineraExport): KeptCheck | null {
  const held = checksOf.get(data);
  return held && held.run === data.source_id ? held : null;
}
export const keepCheck = (data: MineraExport, check: Omit<KeptCheck, "run">): void => { checksOf.set(data, { run: data.source_id, ...check }); };

export const MAIN_PATHS = "Main paths";
export const pathsModelName = (file: string): string | null => /-main-paths\./.test(file) ? MAIN_PATHS : /-most-common\./.test(file) ? "Most common paths" : null;
