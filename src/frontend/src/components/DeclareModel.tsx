import { useMemo, useState, type ReactNode } from "react";
import { CaseLink } from "./CaseLink";
import { declareCheckSummary, declareModelJson, declareRuleSentence, type DeclareCheckCase } from "../declare-rules";
import { downloadQueryBlob } from "../log-query";
import { activitiesNamed, RULES_STEP, rulesAbout } from "../rule-lists";
import { RuleList, RuleSearch } from "./RuleList";
import {
  DECLARE_TEMPLATES,
  type DeclareConformanceTrace,
  type DeclareModel as DeclareData,
  type DeclareRule,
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

const SHOWN_BROKEN_RULES = 10;
const ruleSupport = (rule: DeclareRule) => rule.support;

/** The model's conformance cases in the Declare check's shape (activity names instead of ids). */
export function declareConformanceCases(conformance: readonly DeclareConformanceTrace[], data: MineraExport): DeclareCheckCase[] {
  return conformance.map((trace) => ({
    deviations: trace.deviations.map((deviation) => "source" in deviation && "target" in deviation
      ? { template_name: deviation.template, first: activityName(data, deviation.source), second: activityName(data, deviation.target), binary: true }
      : { template_name: deviation.template, first: activityName(data, (deviation as { activity: number }).activity), second: "", binary: false }),
    no_constr_total: trace.no_constr_total,
    is_fit: trace.is_fit,
    dev_fitness: trace.dev_fitness,
  }));
}

export function DeclareModel({ model, conformance, data, title = "Declare", actions, onCheckLog }: DeclareModelProps) {
  const [allCases, setAllCases] = useState(false);
  const [search, setSearch] = useState("");
  const listed = DECLARE_TEMPLATES.filter((template) => Array.isArray(model[template]));
  // Families with rules first-class; the empty ones are named in one line below.
  const discovered = listed.filter((template) => (model[template]?.length ?? 0) > 0);
  const ruleCount = discovered.reduce((total, family) => total + (model[family]?.length ?? 0), 0);
  const steps = useMemo(() => activitiesNamed(data.activities, search), [data.activities, search]);
  const rulesOf = useMemo(() => new Map(DECLARE_TEMPLATES.map((family) => [family as string, rulesAbout(model[family] ?? [], steps)])), [model, steps]);
  const countOf = (family: string) => rulesOf.get(family)?.length ?? 0;
  const families = discovered.filter((family) => countOf(family) > 0);
  const positive = families.filter((family) => !NEGATIVE.has(family)), negative = families.filter((family) => NEGATIVE.has(family));
  const negativeCount = negative.reduce((total, family) => total + countOf(family), 0);
  const empty = listed.filter((template) => (model[template]?.length ?? 0) === 0);
  const rulesFile = () => new File([declareModelJson(model, data)], `${(data.dataset || "log").replace(/\.[^.]+$/, "")}-declare-rules.json`, { type: "application/json" });
  const familySection = (family: string) => {
    const rules = rulesOf.get(family) ?? [];
    return (
      <section className="declare-family" key={family}>
        <h3>{labels[family] ?? family} <span className="declare-count">{rules.length.toLocaleString("en-US")}</span></h3>
        <RuleList key={search} className="declare-rules" rules={rules} weight={ruleSupport} order="The most widely applicable">
          {(rule, index) => {
            const binary = "source" in rule && "target" in rule;
            const sentence = binary ? declareRuleSentence(family, activityName(data, rule.source), activityName(data, rule.target)) : declareRuleSentence(family, activityName(data, rule.activity));
            return <li key={`${family}-${index}`} title={sentence}>
              <span className="declare-rule-activities">
                {binary ? `${activityName(data, rule.source)} → ${activityName(data, rule.target)}` : activityName(data, rule.activity)}
              </span>
              <span className="declare-rule-stats" title={`support ${rule.support} · confidence ${rule.confidence}`}>{declareRuleStats(rule.support, rule.confidence)}</span>
            </li>;
          }}
        </RuleList>
      </section>
    );
  };
  const unfit = useMemo(() => (conformance ?? []).filter((trace) => !trace.is_fit), [conformance]);
  // Which rules the cases break, most cases first: on a log where most cases
  // break something, this says more than reading the cases one by one.
  const broken = useMemo(() => unfit.length > 0 ? declareCheckSummary(declareConformanceCases(unfit, data)).broken : [], [unfit, data]);
  const total = conformance?.length ?? 0;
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
      <p className="model-caption">{ruleCount.toLocaleString("en-US")} rules in {discovered.length} template {discovered.length === 1 ? "family" : "families"}. Hover a rule to read it in words.</p>
      {conformance && conformance.length > 0 && <p className="declare-fit-summary"><strong>{(conformance.length - unfit.length).toLocaleString("en-US")} of {conformance.length.toLocaleString("en-US")} cases keep every rule.</strong></p>}
      {ruleCount > 2 * RULES_STEP && <RuleSearch value={search} onChange={setSearch} found={steps && families.reduce((total, family) => total + countOf(family), 0)} />}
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
          {broken.length > 0 && <>
            <h3>Rules broken most often</h3>
            <table className="declare-broken-rules"><thead><tr><th>Rule</th><th>Cases breaking it</th></tr></thead><tbody>
              {broken.slice(0, SHOWN_BROKEN_RULES).map((rule) => <tr key={`${rule.template}|${rule.first}|${rule.second}`}><td>{rule.sentence} <small className="muted">({labels[rule.template] ?? rule.template})</small></td><td>{rule.cases.toLocaleString("en-US")} · {total ? `${(rule.cases / total * 100).toFixed(1)}%` : ""}</td></tr>)}
            </tbody></table>
            {broken.length > SHOWN_BROKEN_RULES && <p className="muted">{(broken.length - SHOWN_BROKEN_RULES).toLocaleString("en-US")} more {broken.length - SHOWN_BROKEN_RULES === 1 ? "rule breaks" : "rules break"} in fewer cases.</p>}
          </>}
          <h3>Cases that break a rule</h3>
          <div className="declare-diagnostics">
            {(allCases ? unfit : unfit.slice(0, SHOWN_CASES)).map((trace, index) => (
              <article className="declare-trace unfit" key={trace.trace_index ?? index}>
                <header><strong>{trace.case_id ? <CaseLink id={trace.case_id} from="the Declare check" /> : `trace ${trace.trace_index ?? index}`}</strong><span>keeps {(trace.dev_fitness * 100).toFixed(1)}% of the rules</span></header>
                <RuleList rules={trace.deviations}>
                  {(deviation, deviationIndex) => {
                    const binary = "source" in deviation && "target" in deviation;
                    const sentence = binary ? declareRuleSentence(deviation.template, activityName(data, deviation.source), activityName(data, deviation.target)) : declareRuleSentence(deviation.template, activityName(data, deviation.activity));
                    return <li key={`${trace.trace_index ?? index}-${deviationIndex}`} title={deviation.template}>{sentence}</li>;
                  }}
                </RuleList>
              </article>
            ))}
          </div>
          {unfit.length > SHOWN_CASES && <button className="btn-ghost" onClick={() => setAllCases(!allCases)}>{allCases ? `Show the first ${SHOWN_CASES}` : `Show all ${unfit.length.toLocaleString("en-US")} cases`}</button>}
        </section>
      )}
    </section>
  );
}
