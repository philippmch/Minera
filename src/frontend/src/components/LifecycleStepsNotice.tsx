import { lifecycleSteps } from "../lifecycle-steps";
import { FoldingNote } from "./FoldingNote";

interface LifecycleStepsNoticeProps {
  state: "offer" | "merged";
  /** On Timing the start events carry each step's duration. */
  timing: boolean;
  lifecycles: string[];
  onApply: (merge: boolean) => void;
}

/**
 * A log that records schedule, start and complete events counts each step
 * several times on the map and in the variants. One click keeps the complete
 * events only; the same notice takes it back.
 */
export function LifecycleStepsNotice({ state, timing, lifecycles, onApply }: LifecycleStepsNoticeProps) {
  const steps = lifecycleSteps(lifecycles);
  if (!steps) return null;
  const others = steps.others.map((name) => `“${name.toLowerCase()}”`).join(" and ");
  if (state === "offer") {
    // Timing reads the start events for how long each step takes; offering to drop them there would only cost.
    if (timing) return null;
    return (
      <FoldingNote role="status" short={<><strong>Each step is recorded as several events</strong>: {others} beside “{steps.complete.toLowerCase()}”.</>}
        actions={<button type="button" className="lifecycle-steps-action" onClick={() => onApply(true)}>Count each step once</button>}>
          <strong>Each step is recorded as several events.</strong> This log has {others} events beside “{steps.complete.toLowerCase()}”,
          so the map, variants and models count {steps.others.length === 1 ? "each step twice" : `a step up to ${steps.others.length + 1} times`} and draw loops from a step to itself.
      </FoldingNote>
    );
  }
  return (
    <div className="lifecycle-steps-notice" role="status">
      <p>
        <strong>Each step counted once.</strong> Only the “{steps.complete.toLowerCase()}” events are shown
        {timing ? "; how long each step takes needs the start events." : "."}
      </p>
      <button type="button" className="lifecycle-steps-action" onClick={() => onApply(false)}>Show every event</button>
    </div>
  );
}

interface LifecycleStatusNoticeProps {
  state: "offer" | "merged";
  lifecycles: string[];
  /** The log's step names, for the example in the notice. */
  activities: string[];
  onApply: (named: boolean) => void;
}

/**
 * A log whose transitions are statuses of a step (BPIC 2013: “In Progress”,
 * “Wait - User”) shows a few steps that loop to themselves. One click names
 * each step by activity and status; the same notice takes it back.
 */
export function LifecycleStatusNotice({ state, lifecycles, activities, onApply }: LifecycleStatusNoticeProps) {
  const named = lifecycles.filter((name) => name.trim() !== "");
  const shown = named.slice(0, 3).map((name) => `“${name}”`).join(", ");
  const more = named.length > 3 ? ` and ${named.length - 3} more` : "";
  const example = activities[0] ?? "";
  if (state === "offer") {
    return (
      <FoldingNote role="status" short={<><strong>Each event also records a status</strong>: {named.slice(0, 2).map((name) => `“${name}”`).join(", ")}{named.length > 2 ? ` and ${named.length - 2} more` : ""}.</>}
        actions={<button type="button" className="lifecycle-steps-action" onClick={() => onApply(true)}>Name steps by status too</button>}>
          <strong>Each event also records a status.</strong> This log has {named.length} statuses ({shown}{more}),
          so the map shows {activities.length === 1 ? "one step" : `only ${activities.length} steps`} with loops from a step to itself.
          Naming each step by activity and status (“activity+status”) shows how cases move between statuses.
      </FoldingNote>
    );
  }
  return (
    <div className="lifecycle-steps-notice" role="status">
      <p><strong>Steps named by activity and status,</strong> like “{example}”.</p>
      <button type="button" className="lifecycle-steps-action" onClick={() => onApply(false)}>Use activity names only</button>
    </div>
  );
}
