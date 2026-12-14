import type { ReactNode } from "react";
import { declareModelJson, declareRuleSentence } from "../declare-rules";
import { downloadQueryBlob } from "../log-query";
import {
  DECLARE_TEMPLATES,
  type DeclareConformanceTrace,
  type DeclareModel as DeclareData,
  type MineraExport,
} from "../types";

interface DeclareModelProps {
  model: DeclareData;
  conformance?: DeclareConformanceTrace[];
  data: MineraExport;
  title?: string;
  actions?: ReactNode;
  /** Opens the Declare check with these rules, to check another log against them. */
  onCheckLog?: (model: File) => void;
}

const labels: Record<string, string> = {
  existence: "Existence", exactly_one: "Exactly one", init: "Init",
  responded_existence: "Responded existence", response: "Response", precedence: "Precedence",
  succession: "Succession", altresponse: "Alternate response", altprecedence: "Alternate precedence",
  altsuccession: "Alternate succession", chainresponse: "Chain response", chainprecedence: "Chain precedence",
  chainsuccession: "Chain succession", absence: "Absence", coexistence: "Coexistence",
  noncoexistence: "Non-coexistence", nonsuccession: "Non-succession", nonchainsuccession: "Non-chain succession",
};

function activityName(data: MineraExport, id: unknown): string {
  if (typeof id !== "number" || !Number.isInteger(id) || id < 0 || id >= data.activities.length)
    return `unknown (${String(id)})`;
  return data.activities[id]?.name ?? `unknown (${id})`;
}

export function DeclareModel({ model, conformance, data, title = "Declare", actions, onCheckLog }: DeclareModelProps) {
  const listed = DECLARE_TEMPLATES.filter((template) => Array.isArray(model[template]));
  // Families with rules first-class; the empty ones are named in one line below.
  const families = listed.filter((template) => (model[template]?.length ?? 0) > 0);
  const empty = listed.filter((template) => (model[template]?.length ?? 0) === 0);
  const rulesFile = () => new File([declareModelJson(model, data)], `${(data.dataset || "log").replace(/\.[^.]+$/, "")}-declare-rules.json`, { type: "application/json" });
  return (
    <section className="model-card declare-model reveal">
      <div className="model-card-header">
        <div><p className="eyebrow">Declarative discovery</p><h2>{title}</h2></div>
        <div className="model-actions">
          {actions}
          {onCheckLog && <button className="btn-ghost" onClick={() => onCheckLog(rulesFile())}>Check another log against these rules</button>}
          <button className="btn-ghost" onClick={() => { const file = rulesFile(); downloadQueryBlob(file, file.name); }}>Download rules (JSON)</button>
        </div>
      </div>
      <p className="model-caption">{families.reduce((total, family) => total + (model[family]?.length ?? 0), 0)} rules in {families.length} template {families.length === 1 ? "family" : "families"}. Hover a rule to read it in words.</p>
      <div className="declare-families">
        {families.map((family) => {
          const rules = model[family] ?? [];
          return (
            <section className="declare-family" key={family}>
              <h3>{labels[family] ?? family} <span className="declare-count">{rules.length}</span></h3>
              {rules.length === 0 ? <p className="muted">No rules discovered.</p> : (
                <ul className="declare-rules">
                  {rules.map((rule, index) => {
                    const binary = "source" in rule && "target" in rule;
                    const sentence = binary ? declareRuleSentence(family, activityName(data, rule.source), activityName(data, rule.target)) : declareRuleSentence(family, activityName(data, rule.activity));
                    return <li key={`${family}-${index}`} title={sentence}>
                      <span className="declare-rule-activities">
                        {binary ? `${activityName(data, rule.source)} → ${activityName(data, rule.target)}` : activityName(data, rule.activity)}
                      </span>
                      <span className="declare-rule-stats">support {rule.support} · confidence {rule.confidence}</span>
                    </li>;
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
      {empty.length > 0 && <p className="muted declare-empty-families">No rules for {empty.map((family) => labels[family] ?? family).join(", ")}.</p>}
      {conformance && conformance.length > 0 && (
        <section className="declare-conformance">
          <h3>Per-trace conformance</h3>
          <div className="declare-diagnostics">
            {conformance.map((trace, index) => (
              <article className={trace.is_fit ? "declare-trace fit" : "declare-trace unfit"} key={trace.trace_index ?? index}>
                <header><strong>{trace.case_id || `trace ${trace.trace_index ?? index}`}</strong><span>{trace.is_fit ? "fit" : "unfit"} · fitness {trace.dev_fitness.toFixed(3)}</span></header>
                {trace.deviations.length === 0 ? <p className="muted">No deviations.</p> : <ul>
                  {trace.deviations.map((deviation, deviationIndex) => {
                    const binary = "source" in deviation && "target" in deviation;
                    return <li key={`${trace.trace_index ?? index}-${deviationIndex}`}>
                      {deviation.template}: {binary ? `${activityName(data, deviation.source)} → ${activityName(data, deviation.target)}` : activityName(data, deviation.activity)}
                    </li>;
                  })}
                </ul>}
                <small>{trace.no_dev_total} deviations / {trace.no_constr_total} constraints</small>
              </article>
            ))}
          </div>
        </section>
      )}
    </section>
  );
}
