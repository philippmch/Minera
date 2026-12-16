import { useState, type ReactNode } from "react";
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

// Rules about what never happens are most of a real log's rules (receipt.xes:
// 333 of 359), so they fold below the rules about what does happen.
const NEGATIVE = new Set(["absence", "noncoexistence", "nonsuccession", "nonchainsuccession"]);
const SHOWN_CASES = 20;

/** Support counts the cases a rule applies to, confidence the ones that keep it. */
export function declareRuleStats(support: number, confidence: number): string {
  const n = (value: number) => Number.isFinite(value) ? value.toLocaleString("en-US") : String(value);
  return `kept in ${n(confidence)} of the ${n(support)} ${support === 1 ? "case" : "cases"} it applies to`;
}

export function DeclareModel({ model, conformance, data, title = "Declare", actions, onCheckLog }: DeclareModelProps) {
  const [allCases, setAllCases] = useState(false);
  const listed = DECLARE_TEMPLATES.filter((template) => Array.isArray(model[template]));
  // Families with rules first-class; the empty ones are named in one line below.
  const families = listed.filter((template) => (model[template]?.length ?? 0) > 0);
  const positive = families.filter((family) => !NEGATIVE.has(family)), negative = families.filter((family) => NEGATIVE.has(family));
  const negativeCount = negative.reduce((total, family) => total + (model[family]?.length ?? 0), 0);
  const empty = listed.filter((template) => (model[template]?.length ?? 0) === 0);
  const rulesFile = () => new File([declareModelJson(model, data)], `${(data.dataset || "log").replace(/\.[^.]+$/, "")}-declare-rules.json`, { type: "application/json" });
  const familySection = (family: string) => {
    const rules = model[family as keyof DeclareData] as DeclareData[keyof DeclareData] | undefined ?? [];
    return (
      <section className="declare-family" key={family}>
        <h3>{labels[family] ?? family} <span className="declare-count">{rules.length}</span></h3>
        <ul className="declare-rules">
          {rules.map((rule, index) => {
            const binary = "source" in rule && "target" in rule;
            const sentence = binary ? declareRuleSentence(family, activityName(data, rule.source), activityName(data, rule.target)) : declareRuleSentence(family, activityName(data, rule.activity));
            return <li key={`${family}-${index}`} title={sentence}>
              <span className="declare-rule-activities">
                {binary ? `${activityName(data, rule.source)} → ${activityName(data, rule.target)}` : activityName(data, rule.activity)}
              </span>
              <span className="declare-rule-stats" title={`support ${rule.support} · confidence ${rule.confidence}`}>{declareRuleStats(rule.support, rule.confidence)}</span>
            </li>;
          })}
        </ul>
      </section>
    );
  };
  const unfit = (conformance ?? []).filter((trace) => !trace.is_fit);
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
      {conformance && conformance.length > 0 && <p className="declare-fit-summary"><strong>{(conformance.length - unfit.length).toLocaleString("en-US")} of {conformance.length.toLocaleString("en-US")} cases keep every rule.</strong></p>}
      <div className="declare-families">
        {positive.map(familySection)}
      </div>
      {negative.length > 0 && <details className="declare-negative">
        <summary>{negativeCount.toLocaleString("en-US")} {negativeCount === 1 ? "rule" : "rules"} about what never happens <small className="muted">({negative.map((family) => labels[family] ?? family).join(", ")})</small></summary>
        <div className="declare-families">{negative.map(familySection)}</div>
      </details>}
      {empty.length > 0 && <p className="muted declare-empty-families">No rules for {empty.map((family) => labels[family] ?? family).join(", ")}.</p>}
      {unfit.length > 0 && (
        <section className="declare-conformance">
          <h3>Cases that break a rule</h3>
          <div className="declare-diagnostics">
            {(allCases ? unfit : unfit.slice(0, SHOWN_CASES)).map((trace, index) => (
              <article className="declare-trace unfit" key={trace.trace_index ?? index}>
                <header><strong>{trace.case_id || `trace ${trace.trace_index ?? index}`}</strong><span>keeps {(trace.dev_fitness * 100).toFixed(1)}% of the rules</span></header>
                <ul>
                  {trace.deviations.map((deviation, deviationIndex) => {
                    const binary = "source" in deviation && "target" in deviation;
                    const sentence = binary ? declareRuleSentence(deviation.template, activityName(data, deviation.source), activityName(data, deviation.target)) : declareRuleSentence(deviation.template, activityName(data, deviation.activity));
                    return <li key={`${trace.trace_index ?? index}-${deviationIndex}`} title={deviation.template}>{sentence}</li>;
                  })}
                </ul>
              </article>
            ))}
          </div>
          {unfit.length > SHOWN_CASES && <button className="btn-ghost" onClick={() => setAllCases(!allCases)}>{allCases ? `Show the first ${SHOWN_CASES}` : `Show all ${unfit.length.toLocaleString("en-US")} cases`}</button>}
        </section>
      )}
    </section>
  );
}
