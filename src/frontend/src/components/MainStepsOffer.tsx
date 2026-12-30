// Round QN: a log whose cases hardly share a path is looked at by its main steps alone, on every view, with one click (see main-steps.ts).
import { useContext, useMemo } from "react";
import { mainSteps, type MainStepsPaths } from "../main-steps";
import type { MineraExport } from "../types";
import { KeepCommonStepsContext } from "./CommonStepsOffer";

const listed = (names: readonly string[]) => names.map((name) => `“${name}”`).join(", ");

/** Leaves the other steps out of the log; nothing where it cannot be filtered. */
export function KeepMainSteps({ of: { steps, without }, plain = false }: { of: Pick<MainStepsPaths, "steps" | "without">; plain?: boolean }) {
  const offer = useContext(KeepCommonStepsContext);
  if (!offer?.drop) return null;
  return <button type="button" className={plain ? "link-button" : "button"} disabled={offer.busy} title={`Filters the log to ${listed(steps)}, on every view. Undo brings the others back.`} onClick={() => offer.drop!(without)}>{plain ? `Keep only the ${steps.length} main steps` : `Keep only these ${steps.length} steps on every view`}</button>;
}

/** Above the map, and where Conformance would name the usual way, of a log whose cases hardly share a path. */
export function MainStepsOffer({ data }: { data: MineraExport }) {
  const offer = useContext(KeepCommonStepsContext), own = useMemo(() => offer?.drop ? mainSteps(data) : null, [data, !offer?.drop]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!own) return null;
  return <p className="main-steps-note" role="note">Hardly two cases take the same path here. {own.steps.length} of the {own.steps.length + own.without.length} steps are done once by most cases, the others at any time between them. <KeepMainSteps of={own} plain /></p>;
}
