import { useMemo, useState, type ReactNode } from "react";
import { activitiesNamed, RULES_STEP, rulesAbout } from "../rule-lists";
import { RuleList, RuleSearch } from "./RuleList";
import {
  type LogSkeletonConformanceTrace,
  type LogSkeletonModel as LogSkeletonData,
  type MineraExport,
} from "../types";

const FAMILIES: Array<[keyof Omit<LogSkeletonData, "activ_freq">, string, string]> = [
  ["equivalence", "Equivalence", "Both steps occur equally often in every case"],
  ["always_after", "Always-after", "Whenever the first step occurs, the second follows later"],
  ["always_before", "Always-before", "Whenever the first step occurs, the second came earlier"],
  ["never_together", "Never-together", "The two steps never occur in the same case"],
  ["directly_follows", "Directly-follows", "The second step may come right after the first"],
];
// Equivalence and never-together hold both ways round.
const SYMMETRIC = new Set(["equivalence", "never_together"]);
const SHOWN_CASES = 20;

const activityName = (data: MineraExport, id: number) =>
  data.activities[id]?.name ?? `#${id}`;

const relationLabel = (data: MineraExport, source: number, target: number) =>
  `${activityName(data, source)} → ${activityName(data, target)}`;

interface LogSkeletonModelProps {
  model: LogSkeletonData;
  conformance?: LogSkeletonConformanceTrace[];
  data: MineraExport;
  title?: string;
  actions?: ReactNode;
}

/** A compact, text-first view of log-skeleton constraints and deviations. */
export function LogSkeletonModel({
  model,
  conformance,
  data,
  title = "Log skeleton",
  actions,
}: LogSkeletonModelProps) {
  const [allCases, setAllCases] = useState(false);
  const traces = conformance ?? [];
  const fitCount = traces.filter((trace) => trace.is_fit).length;
  const meanFitness =
    traces.length > 0
      ? traces.reduce((sum, trace) => sum + (Number.isFinite(trace.dev_fitness) ? trace.dev_fitness : 0), 0) /
        traces.length
      : null;
  const deviations = traces.filter((trace) => trace.deviations?.length > 0);
  const [search, setSearch] = useState("");
  const steps = useMemo(() => activitiesNamed(data.activities, search), [data.activities, search]);
  const relationsOf = useMemo(() => new Map(FAMILIES.map(([key]) => [key, rulesAbout(Array.isArray(model[key]) ? model[key] : [], steps)])), [model, steps]);
  const frequencies = useMemo(() => Object.entries(model.activ_freq ?? {}).filter(([id]) => steps === null || steps.has(Number(id))).sort(
    ([left], [right]) => Number(left) - Number(right),
  ), [model, steps]);
  const ruleCount = FAMILIES.reduce((total, [key]) => total + (Array.isArray(model[key]) ? model[key].length : 0), 0);
  const found = steps && FAMILIES.reduce((total, [key]) => total + relationsOf.get(key)!.length, 0) + frequencies.length;

  return (
    <section className="panel map-panel log-skeleton-panel reveal">
      <div className="panel-head">
        <div>
          <p className="eyebrow">Constraint model</p>
          <h2>{title}</h2>
        </div>
        {actions && <div className="panel-actions">{actions}</div>}
      </div>
      <p className="model-caption">
        Rules that every case of the log keeps. Hover a family for what it means.
      </p>
      {ruleCount > 2 * RULES_STEP && <RuleSearch value={search} onChange={setSearch} found={found} />}
      <div className="log-skeleton-families">
        {FAMILIES.map(([key, label, meaning]) => {
          const relations = relationsOf.get(key)!;
          return (
            <section className="log-skeleton-family" key={key} title={meaning}>
              <h3>{label}{relations.length > RULES_STEP && <span className="declare-count">{relations.length.toLocaleString("en-US")}</span>}</h3>
              <p className="muted log-skeleton-meaning">{meaning}.</p>
              {relations.length === 0 ? (
                <p className="model-empty-inline">No relations</p>
              ) : (
                <RuleList key={search} rules={relations}>
                  {(relation, index) => (
                    <li key={`${relation.source}-${relation.target}-${index}`}>
                      {SYMMETRIC.has(key) ? `${activityName(data, relation.source)} ↔ ${activityName(data, relation.target)}` : relationLabel(data, relation.source, relation.target)}
                    </li>
                  )}
                </RuleList>
              )}
            </section>
          );
        })}
        <section className="log-skeleton-family" title="How many times each step may occur in one case">
          <h3>Activity frequency</h3>
          <p className="muted log-skeleton-meaning">How many times each step may occur in one case.</p>
          {frequencies.length === 0 ? (
            <p className="model-empty-inline">No frequency constraints</p>
          ) : (
            <RuleList key={search} rules={frequencies}>
              {([id, allowed]) => (
                <li key={id}>
                  {activityName(data, Number(id))}: {allowed.length ? allowed.join(", ") : "none"}
                </li>
              )}
            </RuleList>
          )}
        </section>
      </div>

      <section className="log-skeleton-conformance">
        <div className="panel-head compact">
          <h3>Conformance</h3>
          {traces.length > 0 && (
            <span className="panel-meta">
              {fitCount}/{traces.length} traces fit
              {meanFitness === null ? "" : ` · mean deviation fitness ${(meanFitness * 100).toFixed(1)}%`}
            </span>
          )}
        </div>
        {traces.length === 0 ? (
          <p className="model-empty-inline">
            No trace conformance is embedded in this export.
          </p>
        ) : deviations.length === 0 ? (
          <p className="model-empty-inline">All traces satisfy the selected constraints.</p>
        ) : (
          <div className="log-skeleton-deviations">
            {(allCases ? deviations : deviations.slice(0, SHOWN_CASES)).map((trace, index) => (
              <article
                className="log-skeleton-trace"
                key={`${trace.case_id}-${index}`}
              >
                <div className="log-skeleton-trace-head">
                  <strong>{trace.case_id}</strong>
                  <span>{trace.deviations.length} deviation{trace.deviations.length === 1 ? "" : "s"} · {(trace.dev_fitness * 100).toFixed(1)}%</span>
                </div>
                <RuleList rules={trace.deviations}>
                  {(deviation, index) => {
                    if ("activity" in deviation) {
                      return (
                        <li key={index}>
                          {deviation.constraint}: {activityName(data, deviation.activity)} observed {deviation.observed_frequency}; allowed {deviation.allowed_frequencies.join(", ") || "none"}
                        </li>
                      );
                    }
                    return (
                      <li key={index}>
                        {deviation.constraint}: {relationLabel(data, deviation.source, deviation.target)}
                      </li>
                    );
                  }}
                </RuleList>
              </article>
            ))}
            {deviations.length > SHOWN_CASES && <button className="btn-ghost" onClick={() => setAllCases(!allCases)}>{allCases ? `Show the first ${SHOWN_CASES}` : `Show all ${deviations.length.toLocaleString("en-US")} cases that break a rule`}</button>}
          </div>
        )}
      </section>
    </section>
  );
}
