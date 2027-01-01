import { NativeResultDetails } from "./RawJsonDetails";
import { withInputHints } from "../input-file-hint";
import { CaseLink } from "./CaseLink";
import { PathSteps } from "./PathSteps";
import { CheckedCases, type CheckedLog } from "./CheckedCases";
import { modelCheck, type ModelCheck } from "../model-check";
import { asksWords, type Held, type ModelVerdict } from "../model-verdict";
import { keepCheck, keptCheck, pathsModelName, type CheckStep } from "../kept-checks";
import { DRAWING_FILES, DrawingError } from "../drawing-file";
import { fineIn } from "../model-fine";
import { fineForIn, countedAlignments, differencesIn, knownOf, modelForLog, modelToCheck, openOwnModel, rememberModel, stepsThatFit, tooFewFound, withUndrawn, type OwnModel } from "../own-model";
import { keepFormer, knownOfVersion } from "../model-versions";
import { takeAskToWrite } from "../ask-to-write";
import { overSteps, pathsAsText, textOf, writtenBefore } from "../written-process";
import { WrittenSteps } from "./WrittenSteps";
import { useFineForSome } from "./useFineForSome";
import { OwnModelNames, OwnModelResult, type OwnModelView } from "./OwnModel";
import { mainSteps } from "../main-steps";
import { noUsualWay, usualPaths } from "../model-paths";
import { MainStepsOffer } from "./MainStepsOffer";
import { alignProgressText, useAlignProgress, type AlignProgress } from "../align-progress";
import { DurationValue } from "./DurationValue";
import {OriginalBoseWorkspace} from "./OriginalBoseWorkspace";
import { useStepFocus } from "../step-focus";
import { Advanced } from "./ui";
import { downloadBlob } from "../download";
import { SERVER_EXTENSIVE_MAX_LENGTH, extensiveTreeTooLong } from "../process-tree-playout-bounds";
import {OriginalEditDistanceWorkspace} from "./OriginalEditDistanceWorkspace";
import {LiteralControlsPanel} from "./LiteralControlsPanel";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type UnalignedVariant,
  type Alignments as AlignmentsResult,
  type AlignmentMove,
  type AlignmentDiagnostics,
  type AlignmentOptions,
  type AlignmentVariant,
  type AlignmentCostProfile,
  DEFAULT_ALIGNMENT_OPTIONS,
  longerAlignmentBudget, UI_ALIGNMENT_TIME_BUDGET_SECONDS,
  type Decisions as DecisionsResult,
  type DecisionPoint,
  type MineraExport,
  type ModelConformance,
  type TokenReplayTraceDiagnostics,
  type TokenReplayDurationDiagnostics,
  type TokenReplayRootCauseDiagnostics,
  type DfgAlignmentOptions,
  type DfgAlignmentResult,
  type EditDistanceOptions,
  type EditDistanceResult,
  type EvaluationFamily,
  type EvaluationOptions,
  type ModelEvaluation,
  type EmdOptions,
  type EmdResult,
  type ProcessTreeAlignmentOptions,
  type ProcessTreeAlignmentResult,
  type DecomposedAlignmentOptions,
  type DecomposedAlignmentResult,
  type PetriAntiAlignmentOptions,
  type PetriAntiAlignmentResult,
  type PetriMultiAlignmentOptions,
  type PetriMultiAlignmentResult,
  type ProcessTreeReductionOptions,
  type ProcessTreeReductionResult,
  type PetriAnalysisOptions,
  type PetriAnalysisResult,
  type ProcessTreePlayoutOptions,
  type ProcessTreeNode,
  type BasicPlayoutOptions,
  type BasicPlayoutVisitedResult,
  type ExtensivePlayoutVisitedResult,
  type StochasticPlayoutOptions,
  type DfgPlayoutOptions,
  type PetriUsageComparison,
  type ConceptDriftResult,
  numberFormat,
} from "../types";
import { fetchDfgPlayout, fetchPlayout, fetchProcessTreePlayoutDownload, fetchBasicPlayoutVisited, fetchExtensivePlayoutVisited, parseDfgCostMapInput, parseMarkingInput, comparePetriUsage, type ImportedModelCheck, type ConceptDriftOptions, type DecisionMiningOptions } from "../api";
import {
  CONFORMANCE_METHODS,
  deviatingActivities,
  flattenDecisionRules,
  rulesTellMore,
} from "../conformance";
import { MINER_GROUPS } from "../miners";
import { entryCount, shownEntries } from "../repeated-results";
import { evaluationModelIds, optionalNumber } from "../app-logic";
import { precomputedQualityRows } from "../model-comparison";
import { PetriAnalysis } from "./PetriAnalysis";
import { DecisionWorkspace } from "./DecisionWorkspace";
import { SimulationWorkspace } from "./SimulationWorkspace";
import { AlignmentInspection } from "./AlignmentInspection";
import { type AlignmentEntry, type AlignmentKind } from "../alignment-inspection";
import { ModelDiagnosticsInspection } from "./ModelDiagnosticsInspection";
import { parseDiagnosticWeight, type DiagnosticEntry } from "../model-diagnostics";

import { ReplayResultFitness } from "./ReplayResultFitness";
import { ModelComparison } from "./ModelComparison";
import { shareText } from "../share-words";
import { traceFacts, useTraces } from "../mine-traces";
import { TraceLoadNote } from "./TraceLoadNote";

type Step = CheckStep;

/** The conformance tab's extra, non-miner model: a user-uploaded PNML or BPMN model. */
const IMPORTED = "imported";

// One decimal, but a score short of a bound never prints as the bound: 0.9997
// is "99.97%", not a perfect "100.0%" next to deviating traces.
export const percent = (value: number) => {
  // pm4py's less-memory search with standard costs can score a case below 0
  // (its cost over the cheapest model run alone); the exact value is no
  // percentage anyone can read, so it shows as such.
  if (value < 0) return "below 0%";
  const shown = (value * 100).toFixed(1);
  if ((shown === "100.0" && value < 1) || (shown === "0.0" && value > 0)) {
    for (let digits = 2; digits <= 3; digits += 1) {
      const finer = (value * 100).toFixed(digits);
      if (Number(finer) !== 100 && Number(finer) !== 0) return `${finer.replace(/0+$/, "")}%`;
    }
    return value < 1 ? "<100%" : ">0%";
  }
  return `${shown}%`;
};

// Maps a [0, 1] quality score to a traffic-light class so fitness and
// precision read at a glance.
export const grade = (value: number) =>
  value >= 0.95 ? "good" : value >= 0.8 ? "fair" : "poor";

// A metric the backend could not compute carries no value and is never graded.
export interface Gauge { label: string; value: number | null; hint: string }
// Why precision can be missing. Alignment precision stops only when its
// silent-transition search runs out of budget. Token-replay precision also
// stops there, and additionally, with backwards replay, at a prefix that
// cannot be replayed (no consumed or produced tokens), where the reference
// evaluator raises instead of returning a value.
export type PrecisionSource = "alignments" | "token_replay";
const INCOMPLETE_PRECISION_HINTS: Record<PrecisionSource, string> = {
  alignments:
    "Not computed: the model's silent transitions allow more states than the precision search explores, so any number would understate the escaping behavior.",
  token_replay:
    "Not computed: either the model's silent transitions allow more states than the precision search explores, or backwards token replay reached a log prefix it cannot replay, where the reference evaluator raises instead of returning a value.",
};
/** The precision gauge: unavailable when the backend could not compute it. */
export function precisionGauge(precision: number | null, incomplete: boolean | undefined, hint: string, source: PrecisionSource = "alignments", error?: string): Gauge {
  if (error) return { label: "Precision", value: null, hint: `Not computed: the reference evaluator raises ${error}.` };
  return precision === null || incomplete
    ? { label: "Precision", value: null, hint: INCOMPLETE_PRECISION_HINTS[source] }
    : { label: "Precision", value: precision, hint };
}
/**
 * The alignment fitness gauge. pm4py's log fitness is 1 - total cost / total
 * worst cost, and its cost counts every silent step as 1 next to 10,000 for a
 * deviation, so a log whose every trace fits still reads 99.997%. When every
 * trace fits, show 100% and say why the exact value is lower.
 */
export function alignmentFitnessGauge(fitness: number | null, fittingTraces: number, traceCount: number, hint: string): Gauge {
  if (fitness !== null && traceCount > 0 && fittingTraces === traceCount && fitness < 1 && fitness > 0.999)
    return { label: "Fitness", value: 1, hint: `Every trace fits the model. The exact value is ${(fitness * 100).toFixed(4).replace(/0+$/, "")}% because the silent steps the alignments use cost a tiny amount each, as in pm4py.` };
  return { label: "Fitness", value: fitness, hint };
}
export function GaugeTile({ metric }: { metric: Gauge }) {
  return <div className={`conf-gauge ${metric.value === null ? "unavailable" : grade(metric.value)}`}>
    <div className="conf-gauge-value">{metric.value === null ? "—" : percent(metric.value)}</div>
    <div className="conf-gauge-label">{metric.label}</div>
    <p className="conf-gauge-hint">{metric.hint}</p>
  </div>;
}

// A small wizard mirroring ProcessModel: conformance checks a log against a
// discovered model, so it takes two choices — which miner produced the model,
// then which conformance method to replay with — before showing results.
// Both come from shared registries (MINER_GROUPS, CONFORMANCE_METHODS) so new
// miners and methods appear here automatically.
/** Round RD: the mined model a way of checking opens on: Inductive models can always be finished, so every way works on them. */
export function methodModel(data: Pick<MineraExport, "conformance">): string | null {
  return ["inductive", "heuristic", "powl", "alpha"].find((id) => data.conformance?.[id]) ?? null;
}

export function Conformance({
  data,
  onRequestAlignment,
  onRequestDecisions,
  onCheckModel,
  initialModel,
  onInitialModelConsumed,
  initialMethod,
  onInitialMethodConsumed,
  onRequestDfg,
  onRequestEditDistance,
  onRequestProcessTree,
  onRequestDecomposed,
  onRequestPetriAnti,
  onRequestPetriMulti,
  onRequestReduction,
  onRequestEvaluation,
  onRequestPetriAnalysis,
  onRequestEmd,
  onRequestConceptDrift,
  onOpenSimulation,
  playoutSourceId,
  checkedLog,
}: {
  data: MineraExport;
  onRequestAlignment: (minerId: string, options?: AlignmentOptions, signal?: AbortSignal, progressId?: string) => Promise<AlignmentsResult>;
  onRequestDecisions?: (minerId: string, options?: DecisionMiningOptions) => Promise<DecisionsResult>;
  onCheckModel?: (file: File, sourceId?: string, activityKey?: string, inferLegacyBoundaries?: boolean) => Promise<ImportedModelCheck>;
  initialModel?: {file:File;sourceId:string;activityKey?:string;inferLegacyBoundaries?:boolean;method?:string;/** Of a drawing with several pools. */process?:string}|null;
  onInitialModelConsumed?: (file:File) => void;
  /** Round RD: a tool leads here to one way of checking; without a model of one's own it is that of a model found in the log. */
  initialMethod?: string | null;
  onInitialMethodConsumed?: () => void;
  onRequestDfg?: (options?: DfgAlignmentOptions) => Promise<DfgAlignmentResult>;
  onRequestEditDistance?: (reference: File, options?: EditDistanceOptions) => Promise<EditDistanceResult>;
  onRequestProcessTree?: (options?: ProcessTreeAlignmentOptions) => Promise<ProcessTreeAlignmentResult>;
  onRequestDecomposed?: (miner: string, options?: DecomposedAlignmentOptions) => Promise<DecomposedAlignmentResult>;
  onRequestPetriAnti?: (miner: string, options?: PetriAntiAlignmentOptions) => Promise<PetriAntiAlignmentResult>;
  onRequestPetriMulti?: (miner: string, options?: PetriMultiAlignmentOptions) => Promise<PetriMultiAlignmentResult>;
  onRequestReduction?: (traceIndex: number, options?: ProcessTreeReductionOptions) => Promise<ProcessTreeReductionResult>;
  onRequestEvaluation?: (miner: string, options?: EvaluationOptions) => Promise<ModelEvaluation>;
  onRequestPetriAnalysis?: (options?: PetriAnalysisOptions) => Promise<PetriAnalysisResult>;
  onRequestEmd?: (reference: File, options?: EmdOptions) => Promise<EmdResult>;
  onRequestConceptDrift?: (options?: ConceptDriftOptions) => Promise<ConceptDriftResult>;
  onOpenSimulation?: (file: File) => void;
  /** Mined source behind `data`; absent for a saved analysis opened on its own. */
  playoutSourceId?: string;
  /** Round QJ: the open log, whose cases a check shows. */
  checkedLog?: Omit<CheckedLog, "data">;
}) {
  const analysisIdentity = useRef({ data, id: 0 });
  if (analysisIdentity.current.data !== data) {
    analysisIdentity.current = { data, id: analysisIdentity.current.id + 1 };
  }
  const analysisId = analysisIdentity.current.id;
  const [diagnosticHistory, setDiagnosticHistory] = useState<{analysisId:number;entries:DiagnosticEntry[]}>({analysisId,entries:[]});
  const diagnosticCounter = useRef(0);
  // The backend holds a loaded model by the run it was checked in: after an undone filter the same data stand for another one.
  const kept = useMemo(() => keptCheck(data), [data]);
  const [step, setStep] = useState<Step>(kept?.step ?? "miner");
  const flowRef = useStepFocus<HTMLDivElement>(step);
  const [minerId, setMinerId] = useState<string | null>(kept?.minerId ?? null);
  const [methodId, setMethodId] = useState<string | null>(kept?.methodId ?? null);

  // A user-uploaded PNML or BPMN model, checked server-side against the mined log.
  const [imported, setImported] = useState<ImportedModelCheck | null>(kept?.imported ?? null);
  const [importedAnalysisId, setImportedAnalysisId] = useState<number | null>(kept?.imported ? analysisId : null);
  const [importedGeneration, setImportedGeneration] = useState(kept?.importedGeneration ?? 0);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [pathsError, setPathsError] = useState<string | null>(null);
  /** Round QJ: what the loaded model is, where it was not uploaded: the log's main paths. */
  const [importedName, setImportedName] = useState<string | null>(kept?.importedName ?? null);
  const [importedFile, setImportedFile] = useState<string | null>(kept?.importedFile ?? null);
  /** Round RI: a model whose steps were found in the log by their names; `asked`: one of which hardly any were, before it is checked. */
  const [own, setOwn] = useState<OwnModel | null>(kept?.own ?? null), [asked, setAsked] = useState<OwnModel | null>(null);
  const logNames = useMemo(() => data.activities.map(({ name }) => name), [data.activities]);
  /** Round RN: the process being written down as a list of steps: what the list starts with; null where it is closed. */
  const [writing, setWriting] = useState<string | null>(null);
  const uploadSequence = useRef(0);
  const initialModelAttempt = useRef<File|null>(null);
  const saveDiagnostic = (kind: DiagnosticEntry["kind"], result: ModelEvaluation | PetriAnalysisResult, model: string) => {
    const family = "family" in result ? result.family : Object.keys(result).find(key => key !== "miner" && key !== "public_result") ?? "evaluation";
    const entry: DiagnosticEntry = {id:++diagnosticCounter.current,kind,label:String(family),dataset:data.dataset,
      model,model_generation:importedGeneration,result};
    setDiagnosticHistory(current => ({analysisId,entries:[...(current.analysisId===analysisId?current.entries:[]),entry]}));
  };

  // A re-mine invalidates the uploaded model's results (and the server drops
  // its cached net), so fall back to the start of the wizard.
  const startedOver = useRef(data);
  useEffect(() => {
    if (startedOver.current === data) return;
    startedOver.current = data;
    uploadSequence.current += 1;
    setImported(null);
    setImportedAnalysisId(null);
    setImportedGeneration(0);
    setDiagnosticHistory({analysisId,entries:[]});
    setImporting(false);
    setImportError(null);
    setPathsError(null);
    setOwn(null);
    setAsked(null);
    setWriting(null);
    setMinerId(null);
    setStep("miner");
  }, [data]);

  const isImported = minerId === IMPORTED;
  const currentImported = importedAnalysisId === analysisId ? imported : null;
  // Round QJ: a check looked at stays while its cases are looked at on other pages.
  useEffect(() => {
    if (startedOver.current === data) keepCheck(data, { step, minerId, methodId, imported: currentImported, importedName, importedFile, importedGeneration, own: currentImported ? own : null });
  }, [data, step, minerId, methodId, currentImported, importedName, importedFile, importedGeneration, own]);
  const miner = MINER_GROUPS.find((g) => g.id === minerId) ?? null;
  // Used in prose ("The … model isn't sound"), so lowercase for the upload.
  const minerName = isImported ? "imported" : miner?.name ?? "";
  const method = CONFORMANCE_METHODS.find((m) => m.id === methodId) ?? null;

  const chooseMiner = (id: string) => {
    setMinerId(id);
    setMethodId(null);
    setStep("method");
  };
  const chooseMethod = (id: string) => {
    setMethodId(id);
    setStep("result");
  };
  // "Check this model" in the model table opens the model's alignments at once (round LM-B); the method tabs above
  // the result switch to token replay, footprints or decisions.
  const checkWithAlignments = (id: string) => {
    setMinerId(id);
    chooseMethod("alignments");
  };

  const uploadModel = async (file: File, sourceId?: string, activityKey?: string, inferLegacyBoundaries?: boolean, method?: string, model: OwnModel | null = null) => {
    if (!onCheckModel) return;
    const sequence = ++uploadSequence.current;
    const requestedAnalysis = analysisId;
    setImporting(true);
    setImportError(null);
    setPathsError(null);
    try {
      const result = await onCheckModel(file, sourceId, activityKey, inferLegacyBoundaries);
      if (sequence !== uploadSequence.current || requestedAnalysis !== analysisIdentity.current.id) return;
      setImported(result);
      setImportedAnalysisId(requestedAnalysis);
      setImportedGeneration((current) => current + 1);
      setImportedName(pathsModelName(file.name));
      setImportedFile(model?.name ?? file.name);
      setOwn(model);
      setAsked(null);
      setWriting(null);
      if (model) { keepFormer(model, logNames); rememberModel(model); }
      setMinerId(IMPORTED);
      chooseMethod(method ?? "alignments");
    } catch (cause) {
      if (sequence === uploadSequence.current && requestedAnalysis === analysisIdentity.current.id) {
        const message = await withInputHints(cause instanceof Error ? cause.message : String(cause), [[file, "model"]]);
        if (sequence === uploadSequence.current && requestedAnalysis === analysisIdentity.current.id) setImportError(message);
      }
    } finally {
      if (sequence === uploadSequence.current && requestedAnalysis === analysisIdentity.current.id) setImporting(false);
    }
  };

  // Round RI: a model of the user's own is read here first, so that its steps are held against the log's by the names they have there.
  const checkOwn = async (model: OwnModel, method?: string) => { const { file } = modelToCheck(model); await uploadModel(file, undefined, undefined, model.bpmn ? undefined : false, method, model); };
  const openModel = async (file: File, before = knownOf(file.name), method?: string, otherwise: () => Promise<void> = () => uploadModel(file, undefined, undefined, undefined, method)) => {
    if (pathsModelName(file.name)) return otherwise();
    const sequence = ++uploadSequence.current, requestedAnalysis = analysisId;
    setImporting(true);
    setImportError(null);
    setPathsError(null);
    let refused: string | null = null;
    const read = await openOwnModel(file, logNames, before).catch((cause) => { if (cause instanceof DrawingError) refused = cause.message; return null; }), version = read && (read.carried ? read : knownOfVersion(read, logNames)), model = version !== read ? version : read && !read.carried && !before.uncounted && !tooFewFound(read, logNames) ? withUndrawn(read, data) : read;
    if (sequence !== uploadSequence.current || requestedAnalysis !== analysisIdentity.current.id) return;
    if (refused) { setImportError(refused); setImporting(false); return; }
    if (!model) return otherwise();
    if (tooFewFound(model, logNames)) { setAsked(model); setWriting(null); setImporting(false); setStep("miner"); return; }
    await checkOwn(model, method);
  };
  // After a filter, or with the next export of the same process, the model checked last is one click away.
  const again = useMemo(() => onCheckModel ? modelForLog(logNames) : null, [logNames, onCheckModel, own]);

  // Round QJ: who has no model to check against still has the way most cases take.
  const noWay = useMemo(() => Boolean(onCheckModel) && noUsualWay(data) && !mainSteps(data), [data, onCheckModel]);
  const mainPaths = useMemo(() => onCheckModel ? usualPaths(data) : null, [data, onCheckModel]);
  const usual = useMemo(() => mainPaths ? pathsAsText(mainPaths.variants, logNames, data.variants ?? undefined) : "", [mainPaths, logNames, data.variants]);
  const over = useMemo(() => overSteps(data.variants ?? [], logNames), [data.variants, logNames]);
  // Round RO: come here from "Check against how it should go" (ask-to-write.ts).
  useEffect(() => { if (onCheckModel && takeAskToWrite()) { setAsked(null); setImportError(null); setStep("miner"); setWriting(writtenBefore(logNames) ?? usual); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const checkMainPaths = async (method?: string) => {
    if (!mainPaths) return;
    const sequence = ++uploadSequence.current, requestedAnalysis = analysisId;
    setImporting(true);
    setPathsError(null);
    try {
      const file = await (await import("../common-paths")).pathsModelFile(data.activities.map(({ name }) => name), mainPaths);
      if (sequence === uploadSequence.current && requestedAnalysis === analysisIdentity.current.id) await uploadModel(file, undefined, undefined, undefined, method);
    } catch (cause) {
      if (sequence === uploadSequence.current && requestedAnalysis === analysisIdentity.current.id) { setPathsError(cause instanceof Error ? cause.message : String(cause)); setImporting(false); }
    }
  };

  useEffect(() => {
    if (!initialModel || initialModelAttempt.current === initialModel.file || !onCheckModel) return;
    const {file,sourceId,activityKey,inferLegacyBoundaries,method,process} = initialModel;
    initialModelAttempt.current = file;
    const asItIs = () => uploadModel(file,sourceId,activityKey,inferLegacyBoundaries,method);
    // Held against another column than the steps, its names are that column's.
    void (activityKey ? asItIs() : openModel(file,{...knownOf(file.name),...(process?{process}:{})},method,asItIs)).finally(()=>onInitialModelConsumed?.(file));
  },[initialModel,data]);

  // Round RD: the mined models come after a big log's overview, so this waits for them.
  useEffect(() => {
    if (!initialMethod || !CONFORMANCE_METHODS.some(({ id }) => id === initialMethod)) return;
    // A model mined from the log fits it by itself: what the cases do is held against the ways most of them take.
    if (mainPaths && (initialMethod === "token-replay" || initialMethod === "alignments")) { void checkMainPaths(initialMethod); onInitialMethodConsumed?.(); return; }
    const mined = methodModel(data);
    if (!mined) return;
    setMinerId(mined);
    chooseMethod(initialMethod);
    onInitialMethodConsumed?.();
  }, [initialMethod, data]);

  // The backend checks every discovered model both ways, keyed by miner id, so
  // any miner × any method has results — as long as this export carries them.
  // The imported model's results come from the upload (or are embedded when a
  // CLI export was produced with --check-pnml / --check-bpmn).
  const models = isImported
    ? currentImported?.model ?? data.conformance?.[IMPORTED]
    : miner
      ? data.conformance?.[miner.id]
      : undefined;
  const supported = Boolean(models && method);

  // An uploaded model can name activities the log never shows; its response
  // carries the extended registry, so the result panels resolve every id.
  const viewData =
    isImported && currentImported ? { ...data, activities: currentImported.activities } : data;
  const petriMiners = [
    data.inductive_petri_net ? { id: "inductive", label: "Inductive" } : null,
    data.petri_net ? { id: "alpha", label: "Alpha" } : null,
    data.heuristic_petri_net ? { id: "heuristic", label: "Heuristic" } : null,
    data.powl_petri_net ? { id: "powl", label: "POWL" } : null,
  ].filter((candidate): candidate is { id: string; label: string } => candidate !== null);

  const qualityRows = precomputedQualityRows(evaluationModelIds(data, Boolean(currentImported || data.conformance?.imported)), data.conformance);

  return (
    <div className="miner-flow reveal" ref={flowRef}>
      {/* At the first step the trail would be a lone "Miner". */}
      {step !== "miner" && <nav className="miner-trail">
        <button className="trail-item" onClick={() => setStep("miner")}>
          Miner
        </button>
        {minerId && (
          <>
            <span className="trail-sep">›</span>
            <button
              className={step === "method" ? "trail-item active" : "trail-item"}
              onClick={() => setStep("method")}
            >
              {isImported ? importedName ?? own?.name ?? "Imported model" : miner?.name}
            </button>
          </>
        )}
        {minerId && method && step === "result" && (
          <>
            <span className="trail-sep">›</span>
            <span className="trail-item current">{method.name}</span>
          </>
        )}
      </nav>}

      {step === "miner" && (
        <div className="miner-step">
          <section className="check-main-paths" aria-label={mainPaths ? "Check against the main paths" : "Check against your own model"}>
            <h3>{mainPaths ? "Which cases do not go the usual way?" : "Which cases do not go as they should?"}</h3>
            <p>{mainPaths ? <>Holds every case against {mainPaths.variants.length === 1 ? "the one path" : `the ${numberFormat.format(mainPaths.variants.length)} most common paths, which`} {shareText(mainPaths.variants.reduce((sum, own) => sum + own.count, 0), data.trace_count)} of the cases take, and says what the others do instead.</> : "Holds every case against a model of how the process should go, and says what the cases do instead."}</p>
            <MainStepsOffer data={data} />
            {noWay && <p className="main-steps-note" role="note">This log has no usual way to compare with: its {numberFormat.format(data.trace_count)} cases take {numberFormat.format(data.variants.length)} different paths. What should always or never happen, such as one step before another, can be checked on Rules.</p>}
            <div className="query-actions">
              {mainPaths && <button type="button" className="btn-open" disabled={importing} onClick={() => void checkMainPaths()}>{importing ? "Checking…" : "Check against the main paths"}</button>}
              <label className="btn-ghost stream-file" title="A process drawn in draw.io, Visio, PowerPoint or Mermaid, a BPMN 2.0 process, a PNML workflow net or a PTML process tree">
                <input
                  type="file"
                  accept={`.pnml,.bpmn,.ptml,.xml,${DRAWING_FILES}`}
                  aria-label="Upload your model (BPMN, a drawing, PNML or PTML)"
                  disabled={importing}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void openModel(file);
                  }}
                />
                {importing && !mainPaths ? "Checking…" : "Check against your own model…"}
              </label>
              {onCheckModel && writing === null && <button type="button" className="btn-ghost" disabled={importing} title="Without a drawing: the steps as a list, with choices and times" onClick={() => { setAsked(null); setImportError(null); setWriting(writtenBefore(logNames) ?? usual); }}>Write the steps down…</button>}
              {again && !(currentImported && own?.name === again.name) && <button type="button" className="btn-ghost" disabled={importing} title="The model checked last, with the names chosen then" onClick={() => void openModel(new File([again.text], again.name), again)}>Check against {again.name}</button>}
              {currentImported && <button type="button" className="btn-ghost" disabled={importing} onClick={() => checkWithAlignments(IMPORTED)}>Back to {importedName ? `the ${importedName.toLowerCase()}` : own?.name ?? "your model"}</button>}
            </div>
            <p className="check-model-kinds">Your own model can be a drawing from draw.io, Visio, PowerPoint or Mermaid, or a BPMN, PNML or PTML file. Its steps may be named differently from the log's. Without one, write down how the process should go, step by step.</p>
            {(pathsError ?? (writing === null ? importError : null)) && <p className="miner-card-error" role="alert">{pathsError ?? importError}</p>}
          </section>
          {writing !== null && <WrittenSteps start={writing} names={logNames} over={over} data={data} paths={data.variants ?? undefined} busy={importing} error={importError} usual={usual} onCheck={(file) => void openModel(file)} onClose={() => { setWriting(null); setImportError(null); }} />}
          {asked && <OwnModelNames own={asked} names={logNames} busy={importing} onChange={setAsked} onCheck={() => void checkOwn({ ...asked, chosen: new Set([...asked.chosen, ...asked.unsure]), unsure: new Set() })} onClose={() => setAsked(null)} />}
          <ModelComparison key={`comparison-${analysisId}-${importedGeneration}`} models={evaluationModelIds(data, Boolean(currentImported || data.conformance?.imported))} onRequestEvaluation={onRequestEvaluation} onCheck={checkWithAlignments} initialRows={qualityRows} />
          <Advanced title="Other ways to check" hint="Pick a mined model, then token replay, alignments, footprints or decision mining" defaultOpen={!qualityRows && !mainPaths}>
          <div className="miner-cards">
            {MINER_GROUPS.filter((g) => Boolean(data.conformance?.[g.id])).map((g) => (
              <button
                key={g.id}
                className="miner-card"
                onClick={() => chooseMiner(g.id)}
              >
                <span className="miner-card-name">{g.name}</span>
                <span className="miner-card-count">
                  {g.variants.length} variant{g.variants.length > 1 ? "s" : ""}
                </span>
                <p className="miner-card-desc">{g.tagline}</p>
                <span className="miner-card-go">Select →</span>
              </button>
            ))}
            {(currentImported || data.conformance?.[IMPORTED]) && (
              <button className="miner-card" onClick={() => chooseMiner(IMPORTED)}>
                <span className="miner-card-name">Imported model</span>
                <span className="miner-card-count">PNML / BPMN / PTML</span>
                <p className="miner-card-desc">
                  A model you supplied, checked against this log.
                </p>
                <span className="miner-card-go">Select →</span>
              </button>
            )}
          </div>
          </Advanced>
        </div>
      )}

      {step === "method" && minerId && (
        <div className="miner-step">
          <p className="miner-step-label">Step 2 — Conformance method</p>
          <h2 className="miner-step-title">Choose a method</h2>
          <div className="miner-cards">
            {CONFORMANCE_METHODS.map((m) => (
              <button
                key={m.id}
                className="miner-card"
                onClick={() => chooseMethod(m.id)}
              >
                <span className="miner-card-name">{m.name}</span>
                <p className="miner-card-desc">{m.description}</p>
                <span className="miner-card-go">Check →</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {step === "result" && minerId && method && (
        <div className="map-mode conf-method-tabs" role="group" aria-label="Conformance method">
          {CONFORMANCE_METHODS.map((m) => (
            <button key={m.id} className={m.id === method.id ? "mode-btn active" : "mode-btn"} aria-pressed={m.id === method.id} title={m.description} onClick={() => chooseMethod(m.id)}>
              {m.name}
            </button>
          ))}
        </div>
      )}
      {step === "result" &&
        minerId &&
        method &&
        (supported && models ? (
          models.computed === false ? (
            <section className="panel map-panel">
              <div className="model-empty">
                {models.error ?? "Conformance is unavailable for this model."}
              </div>
            </section>
          ) : method.artifact === "alignments" ? (
            <Alignments
              key={isImported ? `${minerId}-${importedGeneration}` : minerId}
              own={isImported && currentImported && own ? { own, left: modelToCheck(own).left, busy: importing, error: importError, onChange: (next) => { setOwn(next); rememberModel(next); }, onCheck: (next) => void checkOwn(next), ...(own.bpmn ? { onVersion: (file: File) => void openModel(file) } : {}), ...(textOf(own.text) !== null ? { onRewrite: () => { setWriting(textOf(own.text)); setStep("miner"); } } : {}) } : undefined}
              data={viewData}
              minerId={minerId}
              minerName={minerName}
              model={models}
              onRequestAlignment={onRequestAlignment}
              log={checkedLog && { ...checkedLog, data }}
              alternatives={{
                tokenReplay: () => chooseMethod("token-replay"),
                ...(minerId !== "inductive" && MINER_GROUPS.some((group) => group.id === "inductive")
                  ? {inductive: () => { setMinerId("inductive"); chooseMethod("alignments"); }} : {}),
              }}
            />
          ) : method.artifact === "footprints" ? (
            <Footprints
              data={viewData}
              footprints={models.footprints}
              minerName={minerName}
            />
          ) : method.artifact === "decisions" ? (
            <DecisionsView
              data={viewData}
              minerId={minerId}
              minerName={minerName}
              onRequestDecisions={onRequestDecisions}
            />
          ) : (
            <TokenReplay
              data={viewData}
              conformance={models.token_replay}
              minerName={minerName}
              sound={models.sound}
              reachabilityExhausted={models.reachability_exhausted === true}
            />
          )
        ) : (
          <section className="panel map-panel">
            <div className="model-empty">
              No conformance results for {minerName} via {method.name}. This
              export predates per-model conformance — re-open the event log to
              check it against every discovered model.
            </div>
          </section>
        ))}
      <Advanced className="conformance-more" title="More conformance tools" hint="Weighted quality scores, decision mining, Petri net analysis, other alignments, playout, simulation and concept drift">
      <ModelEvaluationPanel key={`evaluation-${analysisId}-${importedGeneration}-${minerId ?? ""}`} preferredMiner={minerId ?? undefined} data={data} importedAvailable={Boolean(currentImported || data.conformance?.imported)} onRequestEvaluation={onRequestEvaluation} onInspect={result=>saveDiagnostic("evaluation",result,result.miner)} />
      <ReplayResultFitness key={`replay-result-fitness-${analysisId}`} />
      <DecisionWorkspace key={`decision-workspace-${analysisId}`} importedGeneration={importedGeneration} models={evaluationModelIds(data,Boolean(currentImported || data.conformance?.imported))} live={!!onRequestDecisions} embedded={data.decision_tables} dataset={data.dataset} caseCount={data.trace_count} eventCount={data.event_count} onOpenUnderlying={onCheckModel?(file,sourceId)=>void uploadModel(file,sourceId):undefined}/>
      <PetriAnalysis key={`petri-analysis-${analysisId}-${importedGeneration}`} data={data} importedAvailable={Boolean(currentImported || data.conformance?.imported)} onRequest={onRequestPetriAnalysis} onInspect={(result,model)=>saveDiagnostic("petri",result,model)} />
      <ModelDiagnosticsInspection key={`model-diagnostics-${analysisId}`} entries={diagnosticHistory.analysisId===analysisId?diagnosticHistory.entries:[]} />
      <OtherAlignments key={`other-alignments-${analysisId}-${importedGeneration}`} data={data} importedAvailable={Boolean(currentImported || data.conformance?.imported)} onRequestDfg={onRequestDfg} onRequestEditDistance={onRequestEditDistance} onRequestProcessTree={onRequestProcessTree} onRequestDecomposed={onRequestDecomposed} onRequestPetriAnti={onRequestPetriAnti} onRequestPetriMulti={onRequestPetriMulti} onRequestReduction={onRequestReduction} onRequestEmd={onRequestEmd} />
      <ProcessTreePlayoutPanel dataset={data.dataset} available={Boolean(data.process_tree)} tree={data.process_tree} sourceId={playoutSourceId} />
      <PetriPlayoutPanel key={`petri-playout-${analysisId}`} dataset={data.dataset} miners={petriMiners} sourceId={playoutSourceId} />
      <StochasticPetriPlayoutPanel key={`stochastic-playout-${analysisId}`} dataset={data.dataset} miners={petriMiners} sourceId={playoutSourceId} />
      <SimulationWorkspace key={`simulation-workspace-${analysisId}`} importedGeneration={importedGeneration} dataset={data.dataset} models={evaluationModelIds(data,Boolean(currentImported || data.conformance?.imported))} live={!!onRequestDecisions} onOpenLog={onOpenSimulation} onOpenUnderlying={onCheckModel?(file,sourceId)=>void uploadModel(file,sourceId):undefined} />
      <DfgPlayoutPanel dataset={data.dataset} available={data.edges.length > 0} sourceId={playoutSourceId} />
      <LiteralControlsPanel group="dfg_precision" available={Boolean(onRequestDfg)} configurationIdentity={data} />
      <PetriUsageComparisonPanel />
      <ConceptDriftPanel key={`concept-drift-${analysisId}`} onRequest={onRequestConceptDrift} />
      <OriginalBoseWorkspace />
      </Advanced>
    </div>
  );
}

function ConceptDriftPanel({ onRequest }: { onRequest?: (options?: ConceptDriftOptions) => Promise<ConceptDriftResult> }) {
  const [result, setResult] = useState<ConceptDriftResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [subLogSize, setSubLogSize] = useState(50);
  const [windowSize, setWindowSize] = useState(8);
  const [numPermutations, setNumPermutations] = useState(100);
  const [threshold, setThreshold] = useState(0.5);
  const [maxChangePoints, setMaxChangePoints] = useState(5);
  const [seed, setSeed] = useState(0);
  const [includeTimestamps, setIncludeTimestamps] = useState(false);
  const [activityAttribute, setActivityAttribute] = useState("concept:name");
  const [timestampAttribute, setTimestampAttribute] = useState("time:timestamp");
  const [caseIdAttribute, setCaseIdAttribute] = useState("case:concept:name");
  const requestId = useRef(0);
  const invalidSettings = !Number.isSafeInteger(subLogSize) || subLogSize < 1 ||
    !Number.isSafeInteger(windowSize) || windowSize < 1 ||
    !Number.isSafeInteger(numPermutations) || numPermutations < 1 || numPermutations > 1_000_000 ||
    !Number.isFinite(threshold) || threshold < 0 || threshold > 1 ||
    !Number.isSafeInteger(maxChangePoints) || maxChangePoints < 0 || maxChangePoints > 1_000_000 ||
    !Number.isSafeInteger(seed) || seed < 0;
  const run = async () => {
    if (!onRequest) return;
    const id = ++requestId.current;
    setBusy(true); setError(null); setResult(null);
    try {
      const next = await onRequest({
        drift_variant: "bose",
        drift_sub_log_size: subLogSize,
        drift_window_size: windowSize,
        drift_num_permutations: numPermutations,
        drift_threshold: threshold,
        drift_max_no_change_points: maxChangePoints,
        drift_seed: seed,
        drift_include_timestamps: includeTimestamps,
        drift_activity_attribute: activityAttribute.trim() || "concept:name",
        drift_timestamp_attribute: timestampAttribute.trim() || "time:timestamp",
        drift_case_id_attribute: caseIdAttribute.trim() || "case:concept:name",
      });
      if (id === requestId.current) setResult(next);
    } catch (cause) {
      if (id === requestId.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (id === requestId.current) setBusy(false);
    }
  };
  return <section className="panel other-align-card">
    <h3>Concept drift</h3>
    <p>Detect distribution changes across consecutive sub-logs.</p>
    <div className="align-settings-grid">
      <label>Sub-log size<input type="number" min={1} step={1} value={subLogSize} onChange={event => setSubLogSize(event.target.valueAsNumber)} /></label>
      <label>Window size<input type="number" min={1} step={1} value={windowSize} onChange={event => setWindowSize(event.target.valueAsNumber)} /></label>
      <label>Permutations<input type="number" min={1} max={1_000_000} step={1} value={numPermutations} onChange={event => setNumPermutations(event.target.valueAsNumber)} /></label>
      <label>Threshold<input type="number" step="any" value={threshold} onChange={event => setThreshold(event.target.valueAsNumber)} /></label>
      <label>Maximum change points<input type="number" min={0} max={1_000_000} step={1} value={maxChangePoints} onChange={event => setMaxChangePoints(event.target.valueAsNumber)} /></label>
      <label>Random seed<input type="number" min={0} step={1} value={seed} onChange={event => setSeed(event.target.valueAsNumber)} /></label>
      <label>Activity attribute<input value={activityAttribute} onChange={event => setActivityAttribute(event.target.value)} /></label>
      <label>Timestamp attribute<input value={timestampAttribute} onChange={event => setTimestampAttribute(event.target.value)} /></label>
      <label>Case-id attribute<input value={caseIdAttribute} onChange={event => setCaseIdAttribute(event.target.value)} /></label>
      <label><input type="checkbox" checked={includeTimestamps} onChange={event => setIncludeTimestamps(event.target.checked)} /> Include drift timestamps</label>
    </div>
    <button className="button" disabled={!onRequest || busy || invalidSettings || !activityAttribute.trim() || !timestampAttribute.trim() || !caseIdAttribute.trim()} onClick={() => void run()}>{busy ? "Detecting…" : "Detect concept drift"}</button>
    {error && <div className="error-banner" role="alert">{error}</div>}
    {result && <small>{result.change_points.length} change point(s), {result.returned_sublogs.length} segment(s) across {result.sublogs.length} sub-logs.</small>}
  </section>;
}

function PetriUsageComparisonPanel() {
  const [reference, setReference] = useState<File | null>(null);
  const [miner, setMiner] = useState("inductive");
  const [activityAttribute, setActivityAttribute] = useState("");
  const [initialMarking, setInitialMarking] = useState("");
  const [finalMarking, setFinalMarking] = useState("");
  const [walkThroughHidden, setWalkThroughHidden] = useState(true);
  const [reachFinalThroughHidden, setReachFinalThroughHidden] = useState(true);
  const [stopImmediatelyUnfit, setStopImmediatelyUnfit] = useState(false);
  const [cleaningTokenFlood, setCleaningTokenFlood] = useState(false);
  const [exhaustiveInvisibleExploration, setExhaustiveInvisibleExploration] = useState(false);
  const [result, setResult] = useState<PetriUsageComparison | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    if (!reference) return;
    setBusy(true); setError(null); setResult(null);
    const parseMarking = (value: string): number[] | undefined => {
      const trimmed = value.trim();
      return trimmed === "" ? undefined : trimmed.split(",").map((entry) => Number(entry.trim()));
    };
    try {
      setResult(await comparePetriUsage(reference, miner, {
        activity_attribute: activityAttribute.trim() || undefined,
        initial_marking: parseMarking(initialMarking),
        final_marking: parseMarking(finalMarking),
        walk_through_hidden_trans: walkThroughHidden,
        try_to_reach_final_marking_through_hidden: reachFinalThroughHidden,
        stop_immediately_unfit: stopImmediatelyUnfit,
        cleaning_token_flood: cleaningTokenFlood,
        exhaustive_invisible_exploration: exhaustiveInvisibleExploration,
      }));
    }
    catch (cause) { setResult(null); setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  const rows = result?.transitions
    .map((row) => ({ ...row, delta: row.log2_occurrences - row.log1_occurrences }))
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 8) ?? [];
  return <section className="panel conf-panel other-alignments">
    <div className="panel-head"><h2>Petri element usage comparison</h2><span className="panel-meta">Compare replay counts with a reference log</span></div>
    <div className="align-settings-grid">
      <label>Reference log<input type="file" accept=".csv,.xes,.xes.gz,.gz" onChange={e => { setReference(e.target.files?.[0] ?? null); setResult(null); setError(null); }} /></label>
      <label>Discovery algorithm<select value={miner} onChange={e => { setMiner(e.target.value); setResult(null); setError(null); }}><option value="inductive">Inductive</option><option value="alpha">Alpha</option><option value="heuristic">Heuristic</option><option value="powl">POWL</option></select></label>
      <label>Activity attribute<input value={activityAttribute} placeholder="optional: business_activity" onChange={e => { setActivityAttribute(e.target.value); setResult(null); setError(null); }} /></label>
      <label>Initial marking<input value={initialMarking} placeholder="optional: 1,0,…" onChange={e => { setInitialMarking(e.target.value); setResult(null); setError(null); }} /></label>
      <label>Final marking<input value={finalMarking} placeholder="optional: 0,…,1" onChange={e => { setFinalMarking(e.target.value); setResult(null); setError(null); }} /></label>
      <label className="checkbox-label"><input type="checkbox" checked={walkThroughHidden} onChange={e => { setWalkThroughHidden(e.target.checked); setResult(null); }} /> Route hidden transitions before events</label>
      <label className="checkbox-label"><input type="checkbox" checked={reachFinalThroughHidden} onChange={e => { setReachFinalThroughHidden(e.target.checked); setResult(null); }} /> Route hidden transitions after traces</label>
      <label className="checkbox-label"><input type="checkbox" checked={stopImmediatelyUnfit} onChange={e => { setStopImmediatelyUnfit(e.target.checked); setResult(null); }} /> Stop each trace at first deviation</label>
      <label className="checkbox-label"><input type="checkbox" checked={cleaningTokenFlood} onChange={e => { setCleaningTokenFlood(e.target.checked); setResult(null); }} /> Clean excess tokens during replay</label>
      <label className="checkbox-label"><input type="checkbox" checked={exhaustiveInvisibleExploration} onChange={e => { setExhaustiveInvisibleExploration(e.target.checked); setResult(null); }} /> Exhaustive hidden exploration</label>
    </div>
    <button className="button" disabled={!reference || busy} onClick={() => void run()}>{busy ? "Comparing…" : "Compare element usage"}</button>
    {error && <p className="conf-inline-note">{error}</p>}
    {rows.length > 0 && <table className="activity-table deviation-table"><thead><tr><th>Transition</th><th className="num">Log 1</th><th className="num">Log 2</th><th className="num">Δ</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td><span style={{ color: row.color ?? "inherit" }}>{row.label ?? row.id}</span></td><td className="num">{numberFormat.format(row.log1_occurrences)}</td><td className="num">{numberFormat.format(row.log2_occurrences)}</td><td className="num">{row.delta > 0 ? "+" : ""}{numberFormat.format(row.delta)}</td></tr>)}</tbody></table>}
  </section>;
}

// Playout runs on the server's mined session, so it is offered only while the
// page shows that session's own analysis (not a saved export opened later).
const PLAYOUT_NEEDS_SOURCE = "Playout runs on a mined event log. Open the event log behind this analysis to play out its models.";

function ProcessTreePlayoutPanel({ dataset, available, tree, sourceId }: { dataset: string; available: boolean; tree?: ProcessTreeNode; sourceId?: string }) {
  const [options, setOptions] = useState<ProcessTreePlayoutOptions>({ variant: "TOPBOTTOM", traces: 100, max_trace_cap: 1000 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const run = async () => {
    setBusy(true); setError(null); setTruncated(false);
    try {
      if (sourceId === undefined) throw new Error(PLAYOUT_NEEDS_SOURCE);
      const download = await fetchProcessTreePlayoutDownload(options, sourceId);
      const blob = new Blob([download.xes], { type: "application/xml" });
      downloadBlob(blob, `${dataset.replace(/\.[^.]+$/, "")}-process_tree-playout.xes`);
      setTruncated(download.truncated);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  const number = (name: keyof ProcessTreePlayoutOptions, value: string) => setOptions((current) => ({ ...current, [name]: value === "" ? undefined : Number(value) }));
  // The server refuses EXTENSIVE when the tree's shortest trace is longer
  // than its max_length limit (an omitted max_length defaults to that
  // length), and no allowed max_length keeps a trace then: say so before the
  // request and offer the sampled variant instead.
  const tooLong = extensiveTreeTooLong(tree, options);
  const useSampling = () => { setOptions((current) => ({ ...current, variant: "TOPBOTTOM", max_length: undefined })); setError(null); };
  return <section className="panel conf-panel other-alignments">
    <div className="panel-head"><h2>Process-tree playout</h2><span className="panel-meta">Synthetic XES from the cached process tree</span></div>
    {!available ? <p className="conf-inline-note">No inductive process tree is present in this analysis.</p> : <>
      <div className="align-settings-grid">
        <label>Variant<select value={options.variant} onChange={e => setOptions({ ...options, variant: e.target.value as ProcessTreePlayoutOptions["variant"] })}><option value="BASIC_PLAYOUT">Basic playout</option><option value="EXTENSIVE">Extensive</option><option value="TOPBOTTOM">Top-bottom</option></select></label>
        <label>Traces<input type="number" min={1} value={options.traces ?? ""} onChange={e => number("traces", e.target.value)} /></label>
        <label>Max steps<input type="number" min={0} value={options.max_steps ?? ""} onChange={e => number("max_steps", e.target.value)} /></label>
        <label>Seed<input type="number" min={0} value={options.seed ?? ""} onChange={e => number("seed", e.target.value)} /></label>
        <label>Min length<input type="number" min={0} value={options.min_length ?? ""} onChange={e => number("min_length", e.target.value)} /></label>
        <label>Max length<input type="number" min={0} max={options.variant === "EXTENSIVE" ? SERVER_EXTENSIVE_MAX_LENGTH : undefined} placeholder={options.variant === "EXTENSIVE" ? "shortest trace length" : undefined} value={options.max_length ?? ""} onChange={e => number("max_length", e.target.value)} /></label>
        <label>Max loop occurrences<input type="number" min={0} value={options.max_loop_occurrences ?? ""} onChange={e => number("max_loop_occurrences", e.target.value)} /></label>
        <label>Max trace cap<input type="number" min={1} value={options.max_trace_cap ?? ""} onChange={e => number("max_trace_cap", e.target.value)} /></label>
      </div>
      {tooLong !== null && <p className="conf-inline-note" role="status" data-testid="extensive-too-long">Every trace of this tree has at least {tooLong} activities. Extensive playout on the server allows a max length of at most {SERVER_EXTENSIVE_MAX_LENGTH} (left empty, it uses the shortest trace length, {tooLong}), so no trace fits. <button type="button" className="btn-ghost" onClick={useSampling}>Use top-bottom sampling</button></p>}
      {sourceId === undefined && <p className="conf-inline-note">{PLAYOUT_NEEDS_SOURCE}</p>}
      <button className="button" disabled={busy || sourceId === undefined || (tooLong !== null && options.max_length === undefined)} onClick={() => void run()}>{busy ? "Generating…" : "Download process-tree playout"}</button>
      {truncated && <p className="conf-inline-note" role="status" data-testid="process-tree-playout-truncated">The downloaded log is truncated: the server stopped at its word budget or at the max trace cap ({options.max_trace_cap ?? 10000} traces), so some traces of the model are missing. Lower the max length or raise the max trace cap (at most 10000) to keep more.</p>}
      {error && <p className="conf-inline-note">{error}</p>}
    </>}
  </section>;
}

function PetriPlayoutPanel({ dataset, miners, sourceId }: { dataset: string; miners: Array<{ id: string; label: string }>; sourceId?: string }) {
  type VisitedResult = BasicPlayoutVisitedResult | ExtensivePlayoutVisitedResult;
  const [mode, setMode] = useState<"basic" | "extensive">("basic");
  const [miner, setMiner] = useState(miners[0]?.id ?? "inductive");
  const [options, setOptions] = useState<BasicPlayoutOptions>({ traces: 100, max_steps: 1000, max_length: 8 });
  const [initialText, setInitialText] = useState("");
  const [finalText, setFinalText] = useState("");
  const [returnVisited, setReturnVisited] = useState(false);
  const [visited, setVisited] = useState<VisitedResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true); setError(null); setVisited(null);
    try {
      if (sourceId === undefined) throw new Error(PLAYOUT_NEEDS_SOURCE);
      const selectedMiner = miners.some((candidate) => candidate.id === miner) ? miner : (miners[0]?.id ?? "inductive");
      const common: BasicPlayoutOptions = {
        traces: options.traces,
        initial_marking: parseMarkingInput(initialText),
        final_marking: parseMarkingInput(finalText),
        ...(mode === "basic" ? { mode, max_steps: options.max_steps, seed: options.seed } : {
          mode, max_length: options.max_length, max_marking_occ: options.max_marking_occ,
        }),
      };
      if (returnVisited) {
        const result = mode === "basic"
          ? await fetchBasicPlayoutVisited(selectedMiner, common, sourceId)
          : await fetchExtensivePlayoutVisited(selectedMiner, common, sourceId);
        setVisited(result);
        const blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
        downloadBlob(blob, `${dataset.replace(/\.[^.]+$/, "")}-${selectedMiner}-${mode}-playout.json`);
      } else {
        const xes = await fetchPlayout(selectedMiner, common, sourceId);
        const blob = new Blob([xes], { type: "application/xml" });
        downloadBlob(blob, `${dataset.replace(/\.[^.]+$/, "")}-${selectedMiner}-${mode}-playout.xes`);
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  const number = (name: keyof BasicPlayoutOptions, value: string) =>
    setOptions((current) => ({ ...current, [name]: value === "" ? undefined : Number(value) }));
  return <section className="panel conf-panel other-alignments">
    <div className="panel-head"><h2>Petri-net playout</h2><span className="panel-meta">Basic sampling or extensive enumeration from a cached model</span></div>
    {miners.length === 0 ? <p className="conf-inline-note">No Petri net is present in this analysis.</p> : <>
      <div className="align-settings-grid">
        <label>Discovery algorithm<select value={miner} onChange={e => setMiner(e.target.value)}>{miners.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}</select></label>
        <label>Mode<select value={mode} onChange={e => { setMode(e.target.value as "basic" | "extensive"); setVisited(null); setError(null); }}><option value="basic">Basic sampling</option><option value="extensive">Extensive enumeration</option></select></label>
        <label>Traces<input type="number" min={1} value={options.traces ?? ""} onChange={e => number("traces", e.target.value)} /></label>
        {mode === "basic" ? <>
          <label>Max visible events per case<input type="number" min={0} value={options.max_steps ?? ""} onChange={e => number("max_steps", e.target.value)} /></label>
          <label>Seed<input type="number" min={0} value={options.seed ?? ""} onChange={e => number("seed", e.target.value)} /></label>
        </> : <>
          <label>Max length<input type="number" min={0} value={options.max_length ?? ""} onChange={e => number("max_length", e.target.value)} /></label>
          <label>Max marking occurrences<input type="number" min={1} value={options.max_marking_occ ?? ""} onChange={e => number("max_marking_occ", e.target.value)} /></label>
        </>}
        <label>Initial marking<input value={initialText} placeholder="optional: 1,0" onChange={e => setInitialText(e.target.value)} /></label>
        <label>Final marking<input value={finalText} placeholder="optional: 0,1" onChange={e => setFinalText(e.target.value)} /></label>
        <label><input type="checkbox" checked={returnVisited} onChange={e => setReturnVisited(e.target.checked)} /> Return visited elements</label>
      </div>
      {sourceId === undefined && <p className="conf-inline-note">{PLAYOUT_NEEDS_SOURCE}</p>}
      <button className="button" disabled={busy || sourceId === undefined} onClick={() => void run()}>{busy ? "Generating…" : returnVisited ? "Download visited playout" : "Download Petri playout"}</button>
      {error && <p className="conf-inline-note">{error}</p>}
      {visited && <details className="json-preview"><summary>Show visited elements</summary><pre>{JSON.stringify(visited, null, 2)}</pre></details>}
    </>}
  </section>;
}

function StochasticPetriPlayoutPanel({ dataset, miners, sourceId }: { dataset: string; miners: Array<{ id: string; label: string }>; sourceId?: string }) {
  const [options, setOptions] = useState<StochasticPlayoutOptions>({ traces: 1000, stop_at_final: true });
  const [miner, setMiner] = useState(miners[0]?.id ?? "inductive");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setError(null);
    try {
      if (sourceId === undefined) throw new Error(PLAYOUT_NEEDS_SOURCE);
      const selectedMiner = miners.some((candidate) => candidate.id === miner) ? miner : (miners[0]?.id ?? "inductive");
      const xes = await fetchPlayout(selectedMiner, options, sourceId);
      const blob = new Blob([xes], { type: "application/xml" });
      downloadBlob(blob, `${dataset.replace(/\.[^.]+$/, "")}-${selectedMiner}-stochastic-playout.xes`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  const number = (name: keyof StochasticPlayoutOptions, value: string) =>
    setOptions((current) => ({ ...current, [name]: value === "" ? undefined : Number(value) }));
  return <section className="panel conf-panel other-alignments">
    <div className="panel-head"><h2>Stochastic Petri-net playout</h2><span className="panel-meta">Weighted random XES from a cached Petri net</span></div>
    {miners.length === 0 ? <p className="conf-inline-note">No Petri net is present in this analysis.</p> : <>
      <div className="align-settings-grid">
        <label>Discovery algorithm<select value={miner} onChange={e => setMiner(e.target.value)}>{miners.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}</select></label>
        <label>Traces<input type="number" min={1} value={options.traces ?? ""} onChange={e => number("traces", e.target.value)} /></label>
        <label>Max steps<input type="number" min={0} value={options.max_steps ?? ""} onChange={e => number("max_steps", e.target.value)} /></label>
        <label>Seed<input type="number" min={0} value={options.seed ?? ""} onChange={e => number("seed", e.target.value)} /></label>
        <label>Transition weights<input type="text" value={options.transition_weights?.join(",") ?? ""} onChange={e => setOptions({ ...options, transition_weights: e.target.value.trim() ? e.target.value.split(",").map(Number) : undefined })} placeholder="1,1,0.5 (optional)" /></label>
        <label><input type="checkbox" checked={Boolean(options.fit_from_log)} onChange={e => setOptions({ ...options, fit_from_log: e.target.checked })} /> Fit weights from cached log</label>
        <label>Case interval (s)<input type="number" min={0} step={0.1} value={options.case_interval ?? ""} onChange={e => number("case_interval", e.target.value)} /></label>
        <label>Event interval (s)<input type="number" min={0} step={0.1} value={options.event_interval ?? ""} onChange={e => number("event_interval", e.target.value)} /></label>
        <label><input type="checkbox" checked={Boolean(options.stop_at_final)} onChange={e => setOptions({ ...options, stop_at_final: e.target.checked })} /> Stop at final marking</label>
      </div>
      {sourceId === undefined && <p className="conf-inline-note">{PLAYOUT_NEEDS_SOURCE}</p>}
      <button className="button" disabled={busy || sourceId === undefined} onClick={() => void run()}>{busy ? "Generating…" : "Download stochastic playout"}</button>
      {error && <p className="conf-inline-note">{error}</p>}
    </>}
  </section>;
}

function DfgPlayoutPanel({ dataset, available, sourceId }: { dataset: string; available: boolean; sourceId?: string }) {
  const [options, setOptions] = useState<DfgPlayoutOptions>({ variant: "classic" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setError(null);
    try {
      if (sourceId === undefined) throw new Error(PLAYOUT_NEEDS_SOURCE);
      const result = await fetchDfgPlayout(options, sourceId);
      const structured = typeof result !== "string";
      const body = structured ? JSON.stringify(result, null, 2) : result;
      const blob = new Blob([body], { type: structured ? "application/json" : "application/xml" });
      downloadBlob(blob, `${dataset.replace(/\.[^.]+$/, "")}-dfg-playout.${structured ? "json" : "xes"}`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  const number = (name: keyof DfgPlayoutOptions, value: string) =>
    setOptions((current) => ({ ...current, [name]: value === "" ? undefined : Number(value) }));
  const flag = (name: keyof DfgPlayoutOptions, value: boolean) =>
    setOptions((current) => ({ ...current, [name]: value }));
  const selectVariant = (variant: DfgPlayoutOptions["variant"]) =>
    setOptions((current) => variant === "classic"
      ? { variant, max_variants: current.max_variants, min_weighted_probability: current.min_weighted_probability, max_occurrences_per_activity: current.max_occurrences_per_activity, max_execution_time_ms: current.max_execution_time_ms, interrupt_when_dfg_complete: current.interrupt_when_dfg_complete, add_trace_if_takes_new_edges: current.add_trace_if_takes_new_edges, return_variants: current.return_variants, return_only_if_complete: current.return_only_if_complete, min_variant_occurrences: current.min_variant_occurrences, activity_key: current.activity_key, timestamp_key: current.timestamp_key, case_id_key: current.case_id_key, artificial_start_activity: current.artificial_start_activity, artificial_end_activity: current.artificial_end_activity }
      : { variant, traces: current.traces, case_arrival_rate: current.case_arrival_rate, seed: current.seed, max_events_per_trace: current.max_events_per_trace, start_time: current.start_time, activity_key: current.activity_key, timestamp_key: current.timestamp_key, case_id_key: current.case_id_key, artificial_start_activity: current.artificial_start_activity, artificial_end_activity: current.artificial_end_activity });
  return <section className="panel conf-panel other-alignments">
    <div className="panel-head"><h2>DFG playout</h2><span className="panel-meta">Synthetic XES from the directly-follows graph</span></div>
    {!available ? <p className="conf-inline-note">No directly-follows graph is present in this analysis.</p> : <>
      <div className="align-settings-grid">
        <label>Variant<select value={options.variant} onChange={e => selectVariant(e.target.value as DfgPlayoutOptions["variant"])}><option value="classic">Classic</option><option value="performance">Performance</option></select></label>
        <label>Activity attribute<input type="text" value={options.activity_key ?? ""} onChange={e => setOptions({ ...options, activity_key: e.target.value || undefined })} placeholder="concept:name" /></label>
        <label>Timestamp attribute<input type="text" value={options.timestamp_key ?? ""} onChange={e => setOptions({ ...options, timestamp_key: e.target.value || undefined })} placeholder="time:timestamp" /></label>
        <label>Case-id attribute<input type="text" value={options.case_id_key ?? ""} onChange={e => setOptions({ ...options, case_id_key: e.target.value || undefined })} placeholder="case:concept:name" /></label>
        <label>Artificial start label<input type="text" value={options.artificial_start_activity ?? ""} onChange={e => setOptions({ ...options, artificial_start_activity: e.target.value || undefined })} placeholder="▶" /></label>
        <label>Artificial end label<input type="text" value={options.artificial_end_activity ?? ""} onChange={e => setOptions({ ...options, artificial_end_activity: e.target.value || undefined })} placeholder="■" /></label>
        {options.variant === "classic" ? <>
          <label>Max variants<input type="number" min={1} value={options.max_variants ?? ""} onChange={e => number("max_variants", e.target.value)} /></label>
          <label>Probability floor<input type="number" min={0} max={1} step={0.01} value={options.min_weighted_probability ?? ""} onChange={e => number("min_weighted_probability", e.target.value)} /></label>
          <label>Max activity occurrences<input type="number" min={1} value={options.max_occurrences_per_activity ?? ""} onChange={e => number("max_occurrences_per_activity", e.target.value)} /></label>
          <label>Max execution (ms)<input type="number" min={0} value={options.max_execution_time_ms ?? ""} onChange={e => number("max_execution_time_ms", e.target.value)} /></label>
        </> : <>
          <label>Traces<input type="number" min={1} value={options.traces ?? ""} onChange={e => number("traces", e.target.value)} /></label>
          <label>Case arrival rate<input type="number" min={0} step={0.01} value={options.case_arrival_rate ?? ""} onChange={e => number("case_arrival_rate", e.target.value)} /></label>
          <label>Max events / trace<input type="number" min={1} value={options.max_events_per_trace ?? ""} onChange={e => number("max_events_per_trace", e.target.value)} /></label>
          <label>Seed<input type="number" min={0} value={options.seed ?? ""} onChange={e => number("seed", e.target.value)} /></label>
          <label>Start time<input type="text" value={options.start_time ?? ""} onChange={e => setOptions({ ...options, start_time: e.target.value || undefined })} placeholder="ISO-8601 (optional)" /></label>
        </>}
      </div>
      {options.variant === "classic" && <div className="align-settings-grid">
        <label><input type="checkbox" checked={Boolean(options.interrupt_when_dfg_complete)} onChange={e => flag("interrupt_when_dfg_complete", e.target.checked)} /> Stop when graph is complete</label>
        <label><input type="checkbox" checked={Boolean(options.add_trace_if_takes_new_edges)} onChange={e => flag("add_trace_if_takes_new_edges", e.target.checked)} /> Keep traces adding new edges</label>
        <label><input type="checkbox" checked={Boolean(options.return_variants)} onChange={e => flag("return_variants", e.target.checked)} /> Return discovered variants</label>
        <label><input type="checkbox" checked={Boolean(options.return_only_if_complete)} onChange={e => flag("return_only_if_complete", e.target.checked)} /> Complete variants only</label>
      </div>}
      {sourceId === undefined && <p className="conf-inline-note">{PLAYOUT_NEEDS_SOURCE}</p>}
      <button className="button" disabled={busy || sourceId === undefined} onClick={() => void run()}>{busy ? "Generating…" : "Download DFG playout"}</button>
      {error && <p className="conf-inline-note">{error}</p>}
    </>}
  </section>;
}

function embeddedEvaluation(data: MineraExport, miner: string, family: EvaluationFamily): ModelEvaluation | null {
  const value = data.evaluation?.[miner];
  if (family === "replay_fitness" && value?.replay_fitness) return { miner, replay_fitness: value.replay_fitness };
  if (family === "precision" && value?.precision) return { miner, precision: value.precision };
  if (family === "generalization" && value?.generalization) return { miner, generalization: value.generalization };
  if (family === "simplicity" && value?.simplicity) return { miner, simplicity: value.simplicity };
  if (family === "composite" && value?.composite) return { miner, composite: value.composite };
  return null;
}

const EVALUATION_ALIGNMENT_VARIANTS: Array<{
  value: NonNullable<EvaluationOptions["evaluation_alignment_variant"]>;
  label: string;
}> = [
  { value: "state_equation_a_star", label: "State-equation A*" },
  { value: "dijkstra_no_heuristics", label: "Dijkstra (no heuristics)" },
  { value: "dijkstra_less_memory", label: "Dijkstra (less memory)" },
  { value: "discounted_a_star", label: "Discounted A*" },
  { value: "generator_dijkstra_no_heuristics", label: "Generator Dijkstra (all optima)" },
  { value: "generator_dijkstra_less_memory", label: "Generator Dijkstra (less memory)" },
  { value: "recompos_maximal", label: "Decomposed recomposition" },
];

function ModelEvaluationPanel({ data, importedAvailable, onRequestEvaluation, onInspect, preferredMiner }: {
  preferredMiner?: string;
  data: MineraExport;
  importedAvailable: boolean;
  onRequestEvaluation?: (miner: string, options?: EvaluationOptions) => Promise<ModelEvaluation>;
  onInspect: (result: ModelEvaluation) => void;
}) {
  const modelIds = evaluationModelIds(data, importedAvailable);
  const modelKey = modelIds.join("|");
  const initialMiner = preferredMiner && modelIds.includes(preferredMiner) ? preferredMiner : modelIds[0] ?? "";
  const [miner, setMiner] = useState(initialMiner);
  const [options, setOptions] = useState<EvaluationOptions>({
    evaluation_family: "composite",
    fitness_variant: "auto",
    precision_variant: "auto",
    precision_use_task_ids: false,
    generalization_variant: "generalization_token",
    simplicity_variant: "arc_degree",
    fitness_weight: 0.25,
    precision_weight: 0.25,
    simplicity_weight: 0.25,
    generalization_weight: 0.25,
  });
  const [evaluationMarkings, setEvaluationMarkings] = useState({ initial: "", final: "" });
  const [simplicityMarkings, setSimplicityMarkings] = useState({ initial: "", final: "" });
  const [weights, setWeights] = useState({fitness_weight:"0.25",precision_weight:"0.25",generalization_weight:"0.25",simplicity_weight:"0.25"});
  const [result, setResult] = useState<ModelEvaluation | null>(null);
  const [resultSelectionKey, setResultSelectionKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const dataIdentity = useRef({ data, id: 0 });
  if (dataIdentity.current.data !== data) dataIdentity.current = { data, id: dataIdentity.current.id + 1 };
  const selectionKeyFor = (selectedMiner: string, selectedOptions: EvaluationOptions) =>
    JSON.stringify([dataIdentity.current.id, selectedMiner, selectedOptions,
      evaluationMarkings, simplicityMarkings, weights]);
  const selectionKey = selectionKeyFor(miner, options);
  const selectionKeyRef = useRef(selectionKey);
  const requestSequence = useRef(0);
  selectionKeyRef.current = selectionKey;

  useEffect(() => {
    requestSequence.current += 1;
    setLoading(false);
  }, [selectionKey]);

  useEffect(() => {
    requestSequence.current += 1;
    setLoading(false);
    const next = modelIds.includes(miner) ? miner : (preferredMiner && modelIds.includes(preferredMiner) ? preferredMiner : modelIds[0] ?? "");
    setMiner(next);
    const selected = options.evaluation_family ?? "composite";
    const embedded = next ? embeddedEvaluation(data, next, selected) : null;
    setResult(embedded);
    setResultSelectionKey(embedded ? selectionKeyFor(next, options) : null);
    setError(null);
  }, [data, modelKey]);

  const family = options.evaluation_family ?? "composite";
  const updateFamily = (next: EvaluationFamily) => {
    const nextOptions = { ...options, evaluation_family: next };
    if (next === "precision" &&
        nextOptions.evaluation_alignment_variant === "recompos_maximal") {
      nextOptions.evaluation_alignment_variant = "state_equation_a_star";
      nextOptions.evaluation_alignment_max_total_states = undefined;
      nextOptions.evaluation_alignment_threshold_border_agreement = undefined;
      nextOptions.evaluation_alignment_use_cache = undefined;
      nextOptions.evaluation_alignment_clear_cache = undefined;
    }
    setOptions(nextOptions);
    const embedded = embeddedEvaluation(data, miner, next);
    setResult(embedded);
    setResultSelectionKey(embedded ? selectionKeyFor(miner, nextOptions) : null);
    setError(null);
  };
  const run = async () => {
    if (!miner || !onRequestEvaluation) return;
    const sequence = ++requestSequence.current;
    const requestedSelection = selectionKeyRef.current;
    setLoading(true);
    setResult(null);
    setResultSelectionKey(null);
    setError(null);
    try {
      const request: EvaluationOptions = { ...options };
      request.process_tree_variant = miner === "inductive" ? options.process_tree_variant : undefined;
      for(const key of ["fitness_weight","precision_weight","generalization_weight","simplicity_weight"] as const) {
        request[key] = family === "composite" ? parseDiagnosticWeight(weights[key]) : undefined;
      }
      if (family === "simplicity") {
        request.simplicity_initial_marking = parseMarkingInput(simplicityMarkings.initial);
        request.simplicity_final_marking = parseMarkingInput(simplicityMarkings.final);
      } else {
        request.evaluation_initial_marking = parseMarkingInput(evaluationMarkings.initial);
        request.evaluation_final_marking = parseMarkingInput(evaluationMarkings.final);
      }
      const next = await onRequestEvaluation(miner, request);
      if (sequence === requestSequence.current && requestedSelection === selectionKeyRef.current) {
        setResult(next);
        setResultSelectionKey(requestedSelection);
      }
    } catch (cause) {
      if (sequence === requestSequence.current && requestedSelection === selectionKeyRef.current) {
        setError({ key: requestedSelection, message: cause instanceof Error ? cause.message : String(cause) });
      }
    } finally {
      if (sequence === requestSequence.current) setLoading(false);
    }
  };

  const numberOption = (name:
    | "precision_max_states"
    | "simplicity_arc_degree_k"
    | "simplicity_max_states"
    | "fitness_weight"
    | "precision_weight"
    | "simplicity_weight"
    | "generalization_weight"
    | "evaluation_alignment_max_states"
    | "evaluation_alignment_max_total_states"
    | "evaluation_alignment_max_time"
    | "evaluation_alignment_max_time_trace"
    | "evaluation_alignment_max_alignments"
    | "evaluation_alignment_exponent"
    | "evaluation_alignment_trace_cost"
    | "evaluation_alignment_model_cost"
    | "evaluation_alignment_silent_model_cost"
    | "evaluation_alignment_sync_cost"
    | "evaluation_alignment_threshold_border_agreement"
    | "evaluation_max_rows_to_materialize", value: string) =>
    setOptions((current) => ({ ...current, [name]: value === "" ? undefined : Number(value) }));
  const fitnessVariant = options.fitness_variant ?? "auto";
  const precisionVariant = options.precision_variant ?? "auto";
  const usesTokenReplay =
    (family === "replay_fitness" && fitnessVariant !== "alignment_based") ||
    (family === "precision" && precisionVariant !== "align_etconformance" &&
      precisionVariant !== "automaton_after_align");
  const usesAlignment = family === "replay_fitness" &&
    fitnessVariant !== "token_based";
  const alignmentVariant = options.evaluation_alignment_variant ??
    "state_equation_a_star";
  const generatorAlignment = alignmentVariant.startsWith("generator_");
  const discountedAlignment = alignmentVariant === "discounted_a_star";
  const decomposedAlignment = alignmentVariant === "recompos_maximal";
  const updateAlignmentVariant = (
    next: NonNullable<EvaluationOptions["evaluation_alignment_variant"]>,
  ) => setOptions((current) => ({
    ...current,
    evaluation_alignment_variant: next,
    evaluation_alignment_max_alignments: next.startsWith("generator_")
      ? current.evaluation_alignment_max_alignments : undefined,
    evaluation_alignment_exponent: next === "discounted_a_star"
      ? current.evaluation_alignment_exponent : undefined,
    evaluation_alignment_synchronous_dijkstra: next === "discounted_a_star"
      ? current.evaluation_alignment_synchronous_dijkstra : undefined,
    evaluation_alignment_max_total_states: next === "recompos_maximal"
      ? current.evaluation_alignment_max_total_states : undefined,
    evaluation_alignment_threshold_border_agreement: next === "recompos_maximal"
      ? current.evaluation_alignment_threshold_border_agreement : undefined,
    evaluation_alignment_use_cache: next === "recompos_maximal"
      ? current.evaluation_alignment_use_cache : undefined,
    evaluation_alignment_clear_cache: next === "recompos_maximal"
      ? current.evaluation_alignment_clear_cache : undefined,
    evaluation_alignment_cost_profile: next === "recompos_maximal"
      ? "standard" : current.evaluation_alignment_cost_profile,
  }));
  const updateTokenReplayVariant = (
    next: NonNullable<EvaluationOptions["evaluation_token_replay_variant"]>,
  ) => setOptions((current) => ({
    ...current,
    evaluation_token_replay_variant: next,
    fitness_consider_unknown_activities: next === "backwards"
      ? undefined : current.fitness_consider_unknown_activities,
    fitness_cleaning_token_flood: next === "backwards"
      ? undefined : current.fitness_cleaning_token_flood,
  }));

  return <section className="panel conf-panel other-alignments">
    <div className="panel-head"><h2>Model quality evaluation</h2><span className="panel-meta">Fitness · precision · generalization · simplicity · composite</span></div>
    <div className="align-settings-grid">
      <label>Model<select value={miner} onChange={(event) => { const next = event.target.value; setMiner(next); const embedded = embeddedEvaluation(data, next, options.evaluation_family ?? "composite"); setResult(embedded); setResultSelectionKey(embedded ? selectionKeyFor(next, options) : null); setError(null); }} disabled={modelIds.length === 0}>{modelIds.map((id) => <option value={id} key={id}>{id}</option>)}</select></label>
      <label>Family<select value={family} onChange={(event) => updateFamily(event.target.value as EvaluationFamily)}><option value="replay_fitness">Replay fitness</option><option value="precision">Precision</option><option value="generalization">Generalization</option><option value="simplicity">Simplicity</option><option value="composite">Composite</option></select></label>
      {miner === "inductive" && <label>Process-tree conversion<select value={options.process_tree_variant ?? ""} onChange={event => setOptions({...options,process_tree_variant:(event.target.value || undefined) as EvaluationOptions["process_tree_variant"]})}><option value="">Default</option><option value="standard">Standard</option><option value="transition_bordered">Transition bordered</option></select></label>}
      {family === "replay_fitness" && <label>Variant<select value={options.fitness_variant ?? "auto"} onChange={(event) => setOptions({ ...options, fitness_variant: event.target.value as EvaluationOptions["fitness_variant"] })}><option value="auto">Automatic</option><option value="token_based">Token based</option><option value="alignment_based">Alignment based</option></select></label>}
      {family === "precision" && <>
        <label>Variant<select value={options.precision_variant ?? "auto"} onChange={(event) => { const next = event.target.value as NonNullable<EvaluationOptions["precision_variant"]>; setOptions({ ...options, precision_variant: next, precision_use_task_ids: next === "automaton_after_align" ? options.precision_use_task_ids : false }); }}><option value="auto">Automatic</option><option value="etconformance_token">Token escaping edges</option><option value="align_etconformance">Alignment escaping edges</option><option value="automaton_after_align">Automaton after alignment</option></select></label>
        <label>State limit<input type="number" min={1} step={1} value={options.precision_max_states ?? ""} placeholder="100000" onChange={(event) => numberOption("precision_max_states", event.target.value)} /></label>
        <label className={`checkbox-label ${precisionVariant === "automaton_after_align" ? "" : "disabled"}`}><input type="checkbox" disabled={precisionVariant !== "automaton_after_align"} checked={options.precision_use_task_ids ?? false} onChange={(event) => setOptions({ ...options, precision_use_task_ids: event.target.checked })} /> Use task identities (automaton)</label>
      </>}
      {family === "generalization" && <label>Variant<select value="generalization_token" disabled><option value="generalization_token">Transition-frequency token</option></select></label>}
      {family !== "simplicity" && <label>Activity field<input value={options.evaluation_activity_attribute ?? ""} placeholder="concept:name" onChange={(event) => setOptions({ ...options, evaluation_activity_attribute: event.target.value || undefined })} /></label>}
      {family !== "simplicity" && <label>Evaluation input shape<select aria-label="Evaluation input shape" value={options.evaluation_input_adapter ?? ""} onChange={event => setOptions(current => ({...current,evaluation_input_adapter:(event.target.value || undefined) as EvaluationOptions["evaluation_input_adapter"]}))}><option value="">Default (log)</option><option value="log">Log</option><option value="stream">Event stream</option><option value="dataframe">Dataframe</option><option value="lazyframe">Lazyframe</option></select></label>}
      {family !== "simplicity" && <label>Case-id field<input value={options.evaluation_case_id_attribute ?? ""} placeholder="case:concept:name" onChange={(event) => setOptions({ ...options, evaluation_case_id_attribute: event.target.value || undefined })} /></label>}
      {family !== "simplicity" && <label>Input row cap<input type="number" min={0} step={1} value={options.evaluation_max_rows_to_materialize ?? ""} placeholder="none" onChange={(event) => numberOption("evaluation_max_rows_to_materialize", event.target.value)} /></label>}
      {family !== "simplicity" && <>
        <label>Initial marking<input value={evaluationMarkings.initial} placeholder="default source token" onChange={(event) => setEvaluationMarkings({ ...evaluationMarkings, initial: event.target.value })} /></label>
        <label>Final marking<input value={evaluationMarkings.final} placeholder="default sink token" onChange={(event) => setEvaluationMarkings({ ...evaluationMarkings, final: event.target.value })} /></label>
      </>}
      {usesTokenReplay && <>
        <label>Replay direction<select value={options.evaluation_token_replay_variant ?? "forward"} onChange={(event) => updateTokenReplayVariant(event.target.value as NonNullable<EvaluationOptions["evaluation_token_replay_variant"]>)}><option value="forward">Forward</option><option value="backwards">Backwards</option></select></label>
        {family === "replay_fitness" && <label className={`checkbox-label ${options.evaluation_token_replay_variant === "backwards" ? "disabled" : ""}`}><input type="checkbox" disabled={options.evaluation_token_replay_variant === "backwards"} checked={options.fitness_consider_unknown_activities ?? false} onChange={(event) => setOptions({ ...options, fitness_consider_unknown_activities: event.target.checked })} /> Penalize unknown activities (forward)</label>}
        {family === "replay_fitness" && <label className={`checkbox-label ${options.evaluation_token_replay_variant === "backwards" ? "disabled" : ""}`}><input type="checkbox" disabled={options.evaluation_token_replay_variant === "backwards"} checked={options.fitness_cleaning_token_flood ?? false} onChange={(event) => setOptions({ ...options, fitness_cleaning_token_flood: event.target.checked })} /> Clean token flooding (forward)</label>}
      </>}
      {usesAlignment && <>
        <label>Alignment variant<select value={alignmentVariant} onChange={(event) => updateAlignmentVariant(event.target.value as NonNullable<EvaluationOptions["evaluation_alignment_variant"]>)}>{EVALUATION_ALIGNMENT_VARIANTS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
        <label>Cost profile<select disabled={decomposedAlignment} value={decomposedAlignment ? "standard" : (options.evaluation_alignment_cost_profile ?? "standard")} onChange={(event) => setOptions({ ...options, evaluation_alignment_cost_profile: event.target.value as AlignmentCostProfile })}><option value="standard">Standard costs</option><option value="legacy">Legacy unit costs</option></select></label>
        <label>State limit<input type="number" min={1} step={1} value={options.evaluation_alignment_max_states ?? ""} placeholder="default" onChange={(event) => numberOption("evaluation_alignment_max_states", event.target.value)} /></label>
        <label>Global timeout (s)<input type="number" min={0} step={0.1} value={options.evaluation_alignment_max_time ?? ""} placeholder="none" onChange={(event) => numberOption("evaluation_alignment_max_time", event.target.value)} /></label>
        <label>Per-trace timeout (s)<input type="number" min={0} step={0.1} value={options.evaluation_alignment_max_time_trace ?? ""} placeholder="none" onChange={(event) => numberOption("evaluation_alignment_max_time_trace", event.target.value)} /></label>
        {generatorAlignment && <label>Maximum alternatives<input type="number" min={1} step={1} value={options.evaluation_alignment_max_alignments ?? ""} placeholder="default" onChange={(event) => numberOption("evaluation_alignment_max_alignments", event.target.value)} /></label>}
        {discountedAlignment && <>
          <label>Discount exponent<input type="number" min={1.01} step={0.1} value={options.evaluation_alignment_exponent ?? ""} placeholder="2" onChange={(event) => numberOption("evaluation_alignment_exponent", event.target.value)} /></label>
          <label className="checkbox-label"><input type="checkbox" checked={options.evaluation_alignment_synchronous_dijkstra ?? true} onChange={(event) => setOptions({ ...options, evaluation_alignment_synchronous_dijkstra: event.target.checked })} /> Synchronous Dijkstra</label>
        </>}
        {decomposedAlignment && <>
          <label>Total state limit<input type="number" min={1} step={1} value={options.evaluation_alignment_max_total_states ?? ""} placeholder="default" onChange={(event) => numberOption("evaluation_alignment_max_total_states", event.target.value)} /></label>
          <label>Border agreement<input type="number" min={0} step={0.1} value={options.evaluation_alignment_threshold_border_agreement ?? ""} placeholder="default" onChange={(event) => numberOption("evaluation_alignment_threshold_border_agreement", event.target.value)} /></label>
          <label className="checkbox-label"><input type="checkbox" checked={options.evaluation_alignment_use_cache ?? true} onChange={(event) => setOptions({ ...options, evaluation_alignment_use_cache: event.target.checked })} /> Reuse component cache</label>
          <label className="checkbox-label"><input type="checkbox" checked={options.evaluation_alignment_clear_cache ?? false} onChange={(event) => setOptions({ ...options, evaluation_alignment_clear_cache: event.target.checked })} /> Clear cache first</label>
        </>}
      </>}
      {family === "simplicity" && <>
        <label>Variant<select value={options.simplicity_variant ?? "arc_degree"} onChange={(event) => setOptions({ ...options, simplicity_variant: event.target.value as EvaluationOptions["simplicity_variant"] })}><option value="arc_degree">Arc degree</option><option value="extended_cardoso">Extended Cardoso</option><option value="extended_cyclomatic">Extended cyclomatic</option></select></label>
        {options.simplicity_variant === "arc_degree" && <label>Arc-degree k<input type="number" step={0.1} value={options.simplicity_arc_degree_k ?? ""} placeholder="2" onChange={(event) => numberOption("simplicity_arc_degree_k", event.target.value)} /></label>}
        <label>State limit<input type="number" min={1} step={1} value={options.simplicity_max_states ?? ""} placeholder="100000" onChange={(event) => numberOption("simplicity_max_states", event.target.value)} /></label>
        <label>Initial marking<input value={simplicityMarkings.initial} placeholder="0,1" onChange={(event) => setSimplicityMarkings({ ...simplicityMarkings, initial: event.target.value })} /></label>
        <label>Final marking<input value={simplicityMarkings.final} placeholder="2,3" onChange={(event) => setSimplicityMarkings({ ...simplicityMarkings, final: event.target.value })} /></label>
      </>}
      {family === "composite" && <>
        {([["fitness_weight","Fitness weight"],["precision_weight","Precision weight"],["generalization_weight","Generalization weight"],["simplicity_weight","Simplicity weight"]] as const).map(([key,label])=><label key={key}>{label}<input value={weights[key]} placeholder="default" onChange={event=>setWeights({...weights,[key]:event.target.value})} /></label>)}
      </>}
    </div>
    {usesAlignment && <div className="align-costs">
      <span className="align-settings-caption">Alignment move costs (optional overrides)</span>
      {([ ["evaluation_alignment_trace_cost", "Trace/log"], ["evaluation_alignment_model_cost", "Visible model"], ["evaluation_alignment_silent_model_cost", "Silent model"], ["evaluation_alignment_sync_cost", "Synchronous"] ] as const).map(([key, label]) => (
        <label key={key}>{label}<input type="number" min={0} step={1} value={options[key] ?? ""} onChange={(event) => numberOption(key, event.target.value)} placeholder="default" /></label>
      ))}
    </div>}
    {modelIds.length === 0 && <p className="conf-inline-note">No evaluable Petri model is available in this analysis.</p>}
    {family === "composite" && <p className="conf-inline-note">Each weight sets how much that score counts in the composite average; all four at 0.25 weigh them equally.</p>}
    <div className="align-settings-actions"><button type="button" className="button" disabled={!onRequestEvaluation || !miner || loading} onClick={() => void run()}>{loading ? "Evaluating…" : "Evaluate model"}</button></div>
    {error?.key === selectionKey && <div className="conf-notice"><span className="conf-notice-mark">⚠</span><p>{error.message}</p></div>}
    {result && resultSelectionKey === selectionKey && <><ModelEvaluationResultView result={result} /><button type="button" className="btn-ghost" onClick={()=>onInspect(result)}>Inspect and save evaluation</button></>}
  </section>;
}

// Why an evaluation has no result, in words, and what gives one instead.
export function evaluationStoppedWords(error: string, of: "fitness" | "precision" | null): string {
  const instead = of === "fitness" ? " The variant “Token based” gives a figure for it."
    : of === "precision" ? " The variant “Token escaping edges” gives a figure for it." : "";
  if (/exhausted|cap exceeded|timed out/.test(error))
    return `The check stopped without a result: this model leaves too many ways open to go through them all.${instead}`;
  if (/easy sound|final marking is unreachable/.test(error))
    return `There is no result: no run of this model gets to its end, so no case can be aligned to it.${instead}`;
  return error;
}

export function ModelEvaluationResultView({ result }: { result: ModelEvaluation }) {
  const family = result.replay_fitness ?? result.precision ?? result.generalization ?? result.simplicity ?? result.composite;
  const error = family?.error;
  if (!family) return null;
  const familyLabel = result.composite
    ? "composite"
    : "variant" in family
      ? family.variant.replaceAll("_", " ")
      : "unknown";
  const replayAverage = result.replay_fitness
    ? (result.replay_fitness.average_trace_fitness !== undefined
      ? result.replay_fitness.average_trace_fitness
      : (result.replay_fitness.averageFitness ?? null))
    : null;
  const replayPercentage = result.replay_fitness
    ? (result.replay_fitness.percentage_of_fitting_traces !== undefined
      ? result.replay_fitness.percentage_of_fitting_traces
      : (result.replay_fitness.perc_fit_traces ?? result.replay_fitness.percFitTraces ?? null))
    : null;
  const compositeAverage = result.composite
    ? (result.composite.metrics_average_weight !== undefined
      ? result.composite.metrics_average_weight
      : (result.composite.metricsAverageWeight ?? null))
    : null;
  const compositeFitnessScore = result.composite
    ? (result.composite.fitness !== null &&
      typeof result.composite.fitness === "object"
      ? (result.composite.fitness_score ?? result.composite.fitness.log_fitness)
      : (result.composite.fitness_score ?? result.composite.fitness))
    : null;
  const metrics: Array<[string, number | null]> = result.replay_fitness ? [
    ["Fitness", result.replay_fitness.variant === "alignment_based"
      ? alignmentFitnessGauge(result.replay_fitness.fitness, result.replay_fitness.fitting_traces, result.replay_fitness.trace_count, "").value
      : result.replay_fitness.fitness],
    ["Average trace fitness", replayAverage],
    ["Fitting traces", replayPercentage === null ? null : replayPercentage / 100],
  ] : result.precision ? [["Precision", result.precision.precision]]
    : result.generalization ? [["Generalization", result.generalization.score]]
      : result.simplicity ? [["Simplicity", result.simplicity.simplicity]]
        : [["Composite average", compositeAverage], ["F-score", result.composite?.fscore ?? null]];
  // A check that stopped has no figure: its precision of 1 read as 100 %.
  if (!family.computed) for (const metric of metrics) metric[1] = null;
  const stopped = !family.computed && error
    ? evaluationStoppedWords(error, result.replay_fitness ? "fitness" : result.precision ? "precision" : null) : null;
  return <div className="other-result">
    <div className="conf-metrics">{metrics.map(([label, value]) => <div className={`conf-gauge ${value === null ? "" : grade(value)}`} key={label}><div className="conf-gauge-value">{value === null ? "—" : percent(value)}</div><div className="conf-gauge-label">{label}</div></div>)}</div>
    <p><strong>{result.miner}</strong> · {familyLabel} · {family.computed ? "computed" : "not computed"}</p>
    {result.input_context && <p>{result.input_context.adapter === "model_only" ? "Model-only evaluation" : `Input ${result.input_context.adapter} · ${result.input_context.case_count} model-input cases · ${result.input_context.event_count} events`} · source {result.input_context.source_id} · {result.input_context.dataset}</p>}
    {result.replay_fitness?.computed && <small>{numberFormat.format(result.replay_fitness.fitting_traces)} / {numberFormat.format(result.replay_fitness.trace_count)} fitting traces · total cost {result.replay_fitness.total_cost ?? "—"}</small>}
    {result.generalization && <small>{numberFormat.format(result.generalization.executed_transitions)} / {numberFormat.format(result.generalization.transition_count)} transitions executed · frequencies {result.generalization.transition_frequencies.join(", ") || "none"}</small>}
    {result.simplicity && <small>Complexity {result.simplicity.complexity ?? "—"} · raw value {result.simplicity.value ?? "—"} · {numberFormat.format(result.simplicity.vertices)} vertices · {numberFormat.format(result.simplicity.edges)} edges · {numberFormat.format(result.simplicity.strongly_connected_components)} strongly connected components</small>}
    {result.composite && <small>Fitness {compositeFitnessScore === null ? "—" : percent(compositeFitnessScore)} · precision {result.composite.precision === null ? "—" : percent(result.composite.precision)} · generalization {result.composite.generalization === null ? "—" : percent(result.composite.generalization)} · simplicity {result.composite.simplicity === null ? "—" : percent(result.composite.simplicity)}</small>}
    {error && <p className="conf-inline-note">{stopped ?? error}</p>}
    {(result.replay_fitness?.token_replay || result.replay_fitness?.alignments || result.precision?.token_replay || result.precision?.alignments) && <NativeResultDetails summary="Replay details" value={(result.replay_fitness?.token_replay ?? result.replay_fitness?.alignments ?? result.precision?.token_replay ?? result.precision?.alignments)!} />}
  </div>;
}

/** Above this many cases the reduction trace is chosen by number: a select with one option per case freezes the view. */
export const REDUCTION_SELECT_LIMIT = 1000;

// The trace to reduce, listed by case id. Cases loaded on demand are fetched
// once the list is opened; until then the selected trace number is shown.
export function ReductionTraceField({ data, traceIndex, onChange }: { data: MineraExport; traceIndex: number; onChange: (index: number) => void }) {
  const [wanted, setWanted] = useState(false);
  const many = data.trace_count > REDUCTION_SELECT_LIMIT;
  const load = useTraces(data, wanted && !many);
  const want = () => setWanted(true);
  // The typed number, kept while it is not (yet) a valid trace number.
  const [draft, setDraft] = useState<string | null>(null);
  if (many) {
    const caseId = load.status === "ready" ? load.traces[traceIndex]?.case_id : undefined;
    return <label>Trace number (1–{numberFormat.format(data.trace_count)})<input type="number" min={1} max={data.trace_count} step={1} value={draft ?? String(traceIndex + 1)}
      onChange={e => { const text = e.target.value, n = Number(text); setDraft(text); if (text.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= data.trace_count) onChange(n - 1); }}
      onBlur={() => setDraft(null)} />
      {caseId !== undefined && <small>Case {caseId}</small>}</label>;
  }
  return <>
    <label>Trace<select value={traceIndex} onFocus={want} onPointerDown={want} onChange={e => onChange(Number(e.target.value))}>
      {load.status === "ready"
        ? load.traces.map((trace, i) => <option key={i} value={i}>#{i + 1} · {trace.case_id}</option>)
        : <>
            {traceFacts(data).hasCases && <option value={traceIndex}>#{traceIndex + 1}</option>}
            {load.status === "loading" && <option disabled value="">Loading {numberFormat.format(data.trace_count)} cases…</option>}
          </>}
    </select></label>
    {(load.status === "error" || (load.status === "unavailable" && !!data.trace_summary)) && <TraceLoadNote load={load} />}
  </>;
}

function OtherAlignments({ data, importedAvailable, onRequestDfg, onRequestEditDistance, onRequestProcessTree, onRequestDecomposed, onRequestPetriAnti, onRequestPetriMulti, onRequestReduction, onRequestEmd }: {
  data: MineraExport;
  importedAvailable?: boolean;
  onRequestDfg?: (options?: DfgAlignmentOptions) => Promise<DfgAlignmentResult>;
  onRequestEditDistance?: (reference: File, options?: EditDistanceOptions) => Promise<EditDistanceResult>;
  onRequestProcessTree?: (options?: ProcessTreeAlignmentOptions) => Promise<ProcessTreeAlignmentResult>;
  onRequestDecomposed?: (miner: string, options?: DecomposedAlignmentOptions) => Promise<DecomposedAlignmentResult>;
  onRequestPetriAnti?: (miner: string, options?: PetriAntiAlignmentOptions) => Promise<PetriAntiAlignmentResult>;
  onRequestPetriMulti?: (miner: string, options?: PetriMultiAlignmentOptions) => Promise<PetriMultiAlignmentResult>;
  onRequestReduction?: (traceIndex: number, options?: ProcessTreeReductionOptions) => Promise<ProcessTreeReductionResult>;
  onRequestEmd?: (reference: File, options?: EmdOptions) => Promise<EmdResult>;
}) {
  const [dfg, setDfg] = useState<DfgAlignmentResult | null>(null);
  const [edit, setEdit] = useState<EditDistanceResult | null>(null);
  const [processTree, setProcessTree] = useState<ProcessTreeAlignmentResult | null>(null);
  const [reference, setReference] = useState<File | null>(null);
  const [emdReference, setEmdReference] = useState<File | null>(null);
  const [emd, setEmd] = useState<EmdResult | null>(data.earth_movers_distance ?? null);
  const [emdResultSelectionKey, setEmdResultSelectionKey] = useState<string | null>(data.earth_movers_distance ? "embedded" : null);
  const [emdOptions, setEmdOptions] = useState<EmdOptions>({ emd_variant: "pyemd", normalize_masses: true, strict_equal_mass: false, use_fast_emd: true });
  const [emdError, setEmdError] = useState<string | null>(null);
  const [dfgOptions, setDfgOptions] = useState<DfgAlignmentOptions>({ variant: "CLASSIC", projection: "none" });
  const [editOptions, setEditOptions] = useState<EditDistanceOptions>({ variant: "EDIT_DISTANCE", projection: "none" });
  const [processTreeOptions, setProcessTreeOptions] = useState<ProcessTreeAlignmentOptions>({ variant: "SEARCH_GRAPH_PT" });
  const petriMiners = [
    data.inductive_petri_net ? "inductive" : null,
    data.petri_net ? "alpha" : null,
    data.heuristic_petri_net ? "heuristic" : null,
    data.powl_petri_net ? "powl" : null,
    importedAvailable ? "imported" : null,
  ].filter((miner): miner is string => miner !== null);
  const petriMinerKey = petriMiners.join("|");
  const [petriMiner, setPetriMiner] = useState(petriMiners[0] ?? "inductive");
  const [decomposed, setDecomposed] = useState<DecomposedAlignmentResult | null>(null);
  const [anti, setAnti] = useState<PetriAntiAlignmentResult | null>(null);
  const [multi, setMulti] = useState<PetriMultiAlignmentResult | null>(null);
  const [reduced, setReduced] = useState<ProcessTreeReductionResult | null>(null);
  const [advancedOptions, setAdvancedOptions] = useState<PetriAntiAlignmentOptions>({ variant: "version_discounted_a_star" });
  const [multiOptions, setMultiOptions] = useState<PetriMultiAlignmentOptions>({ variant: "version_discounted_a_star" });
  const [decomposedOptions, setDecomposedOptions] = useState<DecomposedAlignmentOptions>({ variant: "recompos_maximal" });
  const [decomposedText, setDecomposedText] = useState({ initial_marking: "", final_marking: "", activity_log_costs: "", activity_model_costs: "", activity_sync_costs: "" });
  const [petriText, setPetriText] = useState({ antiInitial: "", antiFinal: "", multiInitial: "", multiFinal: "" });
  const [traceIndex, setTraceIndex] = useState(0);
  const [reductionOptions, setReductionOptions] = useState<ProcessTreeReductionOptions>({ variant: "tree_tr_based" });
  const [busy, setBusy] = useState<"dfg" | "edit" | "emd" | "process-tree" | "decomposed" | "anti" | "multi" | "reduction" | null>(null);
  const [inspectionKind, setInspectionKind] = useState<AlignmentKind>("dfg");
  const otherRequestSequence = useRef(0);
  const otherData = useRef(data); otherData.current = data;
  useEffect(() => () => { otherRequestSequence.current += 1; }, [data]);
  const [error, setError] = useState<string | null>(null);
  const [costText, setCostText] = useState<Record<string, string>>({ sync_cost: "", model_move_cost: "", log_move_cost: "", internal_log_move_cost: "" });
  const emdDataIdentity = useRef({ data, id: 0 });
  if (emdDataIdentity.current.data !== data) emdDataIdentity.current = { data, id: emdDataIdentity.current.id + 1 };
  const emdSelectionKey = JSON.stringify([emdDataIdentity.current.id, emdReference?.name, emdReference?.size, emdReference?.lastModified, emdOptions]);
  const emdSelectionKeyRef = useRef(emdSelectionKey);
  const emdRequestSequence = useRef(0);
  emdSelectionKeyRef.current = emdSelectionKey;
  const invalidateEmd = () => {
    emdRequestSequence.current += 1;
    setBusy((current) => current === "emd" ? null : current);
    setEmdError(null);
  };
  useEffect(() => { emdRequestSequence.current += 1; setDfg(null); setEdit(null); setEmd(data.earth_movers_distance ?? null); setEmdResultSelectionKey(data.earth_movers_distance ? "embedded" : null); setEmdError(null); setProcessTree(null); setDecomposed(null); setAnti(null); setMulti(null); setReduced(null); setReference(null); setEmdReference(null); setBusy(null); setError(null); setTraceIndex(0); }, [data]);
  useEffect(() => { setPetriMiner((current) => petriMiners.includes(current) ? current : (petriMiners[0] ?? "")); }, [petriMinerKey]);
  const runOther = async <T,>(kind: Exclude<AlignmentKind, "emd">, task: () => Promise<T>, receive: (value: T) => void) => {
    const sequence = ++otherRequestSequence.current; const requestedData = data;
    const current = () => sequence === otherRequestSequence.current && requestedData === otherData.current;
    setBusy(kind); setError(null);
    try { const next = await task(); if (current()) { receive(next); setInspectionKind(kind); } }
    catch (cause) { if (current()) setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { if (current()) setBusy(null); }
  };
  const runDfg = async () => { if (!onRequestDfg) return; await runOther("dfg", () => { const maps = Object.fromEntries(Object.entries(costText).map(([key, text]) => [key, parseDfgCostMapInput(text)])); return onRequestDfg({ ...dfgOptions, ...maps }); }, setDfg); };
  const runEdit = async () => { if (!onRequestEditDistance || !reference) return; await runOther("edit", () => onRequestEditDistance(reference, editOptions), setEdit); };
  const runEmd = async () => {
    if (!onRequestEmd || !emdReference) return;
    const sequence = ++emdRequestSequence.current;
    const requestedSelection = emdSelectionKeyRef.current;
    setBusy("emd");
    setEmdError(null);
    try {
      const next = await onRequestEmd(emdReference, emdOptions);
      if (sequence === emdRequestSequence.current && requestedSelection === emdSelectionKeyRef.current) {
        setEmd(next);
        setEmdResultSelectionKey(requestedSelection);
        setInspectionKind("emd");
      }
    } catch (cause) {
      if (sequence === emdRequestSequence.current && requestedSelection === emdSelectionKeyRef.current) setEmdError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (sequence === emdRequestSequence.current && requestedSelection === emdSelectionKeyRef.current) setBusy(null);
    }
  };
  const runProcessTree = async () => { if (!onRequestProcessTree || !data.process_tree) return; await runOther("process-tree", () => onRequestProcessTree(processTreeOptions), setProcessTree); };
  const parseCostMap = (value: string) => value.trim() ? parseDfgCostMapInput(value) : undefined;
  const runDecomposed = async () => { if (!onRequestDecomposed) return; await runOther("decomposed", () => onRequestDecomposed(petriMiner, { ...decomposedOptions, initial_marking: parseMarkingInput(decomposedText.initial_marking), final_marking: parseMarkingInput(decomposedText.final_marking), activity_log_costs: parseCostMap(decomposedText.activity_log_costs), activity_model_costs: parseCostMap(decomposedText.activity_model_costs), activity_sync_costs: parseCostMap(decomposedText.activity_sync_costs) }), setDecomposed); };
  const runAnti = async () => { if (!onRequestPetriAnti) return; await runOther("anti", () => onRequestPetriAnti(petriMiner, { ...advancedOptions, initial_marking: parseMarkingInput(petriText.antiInitial), final_marking: parseMarkingInput(petriText.antiFinal) }), setAnti); };
  const runMulti = async () => { if (!onRequestPetriMulti) return; await runOther("multi", () => onRequestPetriMulti(petriMiner, { ...multiOptions, initial_marking: parseMarkingInput(petriText.multiInitial), final_marking: parseMarkingInput(petriText.multiFinal) }), setMulti); };
  const runReduction = async () => { if (!onRequestReduction || !data.process_tree || !traceFacts(data).hasCases) return; await runOther("reduction", () => onRequestReduction(traceIndex, reductionOptions), setReduced); };
  const inspectionEntries: AlignmentEntry[] = [];
  if (dfg) inspectionEntries.push({ kind: "dfg", label: "DFG classic", result: dfg });
  if (edit) inspectionEntries.push({ kind: "edit", label: "Edit distance", result: edit });
  if (processTree) inspectionEntries.push({ kind: "process-tree", label: "Process-tree alignment", result: processTree });
  if (decomposed) inspectionEntries.push({ kind: "decomposed", label: "Decomposed alignment", result: decomposed });
  if (anti) inspectionEntries.push({ kind: "anti", label: "Petri anti-alignment", result: anti });
  if (multi) inspectionEntries.push({ kind: "multi", label: "Petri multi-alignment", result: multi });
  if (reduced) inspectionEntries.push({ kind: "reduction", label: "Process-tree reduction", result: reduced });
  if (emd && (emdResultSelectionKey === emdSelectionKey || (emdResultSelectionKey === "embedded" && !emdReference))) inspectionEntries.push({ kind: "emd", label: "Stochastic-language distance", result: emd });
  return <section className="panel conf-panel other-alignments">
    <div className="panel-head"><h2>Other alignments</h2><span className="panel-meta">Native decomposed · Petri anti/multi · process-tree reduction</span></div>
     <div className="other-align-grid">
      <div className="other-align-card">
        <h3>Activity and timestamp selectors</h3>
        <p>Choose the event fields used by each alignment. Blank values are rejected.</p>
        <div className="align-settings-grid">
          <label>DFG activity attribute<input placeholder="concept:name" value={dfgOptions.activity_attribute ?? ""} onChange={e => setDfgOptions({ ...dfgOptions, activity_attribute: e.target.value })} /></label>
          <label>DFG timestamp attribute<input placeholder="time:timestamp" value={dfgOptions.timestamp_attribute ?? ""} onChange={e => setDfgOptions({ ...dfgOptions, timestamp_attribute: e.target.value })} /></label>
          <label>Edit activity attribute<input placeholder="concept:name" value={editOptions.activity_attribute ?? ""} onChange={e => setEditOptions({ ...editOptions, activity_attribute: e.target.value })} /></label>
          <label>Edit timestamp attribute<input placeholder="time:timestamp" value={editOptions.timestamp_attribute ?? ""} onChange={e => setEditOptions({ ...editOptions, timestamp_attribute: e.target.value })} /></label>
          <label>Process-tree activity attribute<input placeholder="concept:name" value={processTreeOptions.activity_attribute ?? ""} onChange={e => setProcessTreeOptions({ ...processTreeOptions, activity_attribute: e.target.value })} /></label>
          <label>Decomposed activity attribute<input placeholder="concept:name" value={decomposedOptions.activity_attribute ?? ""} onChange={e => setDecomposedOptions({ ...decomposedOptions, activity_attribute: e.target.value })} /></label>
          <label>Petri anti activity attribute<input placeholder="concept:name" value={advancedOptions.activity_attribute ?? ""} onChange={e => setAdvancedOptions({ ...advancedOptions, activity_attribute: e.target.value })} /></label>
          <label>Petri multi activity attribute<input placeholder="concept:name" value={multiOptions.activity_attribute ?? ""} onChange={e => setMultiOptions({ ...multiOptions, activity_attribute: e.target.value })} /></label>
        </div>
      </div>
      <div className="other-align-card"><h3>Decomposed recomposition</h3><p>RECOMPOS_MAXIMAL alignment over a selected Petri miner.</p><label>Petri miner<select value={petriMiner} onChange={e => setPetriMiner(e.target.value)}>{petriMiners.map(m => <option key={m} value={m}>{m}</option>)}</select></label><div className="align-settings-grid"><label>Border threshold<input type="number" min={0} value={decomposedOptions.threshold_border_agreement ?? ""} onChange={e => setDecomposedOptions({ ...decomposedOptions, threshold_border_agreement: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Trace time (s)<input type="number" min={0} step={0.1} value={decomposedOptions.max_time_trace ?? ""} onChange={e => setDecomposedOptions({ ...decomposedOptions, max_time_trace: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Total time (s)<input type="number" min={0} step={0.1} value={decomposedOptions.max_time_total ?? ""} onChange={e => setDecomposedOptions({ ...decomposedOptions, max_time_total: e.target.value ? Number(e.target.value) : undefined })} /></label><label>State limit<input type="number" min={1} value={decomposedOptions.max_states ?? ""} onChange={e => setDecomposedOptions({ ...decomposedOptions, max_states: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Total states<input type="number" min={1} value={decomposedOptions.max_total_states ?? ""} onChange={e => setDecomposedOptions({ ...decomposedOptions, max_total_states: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Use cache<select value={String(decomposedOptions.use_cache ?? true)} onChange={e => setDecomposedOptions({ ...decomposedOptions, use_cache: e.target.value === "true" })}><option value="true">On</option><option value="false">Off</option></select></label><label>Clear cache<select value={String(decomposedOptions.clear_cache ?? false)} onChange={e => setDecomposedOptions({ ...decomposedOptions, clear_cache: e.target.value === "true" })}><option value="false">Keep</option><option value="true">Before run</option></select></label><label>Log cost<input type="number" min={0} value={decomposedOptions.log_move_cost ?? ""} onChange={e => setDecomposedOptions({ ...decomposedOptions, log_move_cost: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Model cost<input type="number" min={0} value={decomposedOptions.model_move_cost ?? ""} onChange={e => setDecomposedOptions({ ...decomposedOptions, model_move_cost: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Tau cost<input type="number" min={0} value={decomposedOptions.tau_model_cost ?? ""} onChange={e => setDecomposedOptions({ ...decomposedOptions, tau_model_cost: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Sync cost<input type="number" min={0} value={decomposedOptions.sync_cost ?? ""} onChange={e => setDecomposedOptions({ ...decomposedOptions, sync_cost: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Initial marking<input placeholder="0,1" value={decomposedText.initial_marking} onChange={e => setDecomposedText({ ...decomposedText, initial_marking: e.target.value })} /></label><label>Final marking<input placeholder="2,3" value={decomposedText.final_marking} onChange={e => setDecomposedText({ ...decomposedText, final_marking: e.target.value })} /></label><label>Activity log costs<input placeholder="A=10000" value={decomposedText.activity_log_costs} onChange={e => setDecomposedText({ ...decomposedText, activity_log_costs: e.target.value })} /></label><label>Activity model costs<input placeholder="A=10000" value={decomposedText.activity_model_costs} onChange={e => setDecomposedText({ ...decomposedText, activity_model_costs: e.target.value })} /></label><label>Activity sync costs<input placeholder="A=0" value={decomposedText.activity_sync_costs} onChange={e => setDecomposedText({ ...decomposedText, activity_sync_costs: e.target.value })} /></label></div>{petriMiners.length === 0 && <small>No Petri model is available in this analysis.</small>}<button className="button" disabled={!onRequestDecomposed || petriMiners.length === 0 || busy !== null} onClick={() => void runDecomposed()}>{busy === "decomposed" ? "Aligning…" : "Run decomposed alignment"}</button>{decomposed && <DecomposedResultView result={decomposed} />}</div>
      <div className="other-align-card"><h3>Petri anti / multi</h3><p>VERSION_DISCOUNTED_A_STAR objectives over the selected miner.</p><label>Petri miner<select value={petriMiner} onChange={e => setPetriMiner(e.target.value)}>{petriMiners.map(m => <option key={m} value={m}>{m}</option>)}</select></label><div className="align-settings-grid"><label>Anti exponent<input type="number" min={1.01} step={0.1} placeholder="2" value={advancedOptions.exponent ?? ""} onChange={e => setAdvancedOptions({ ...advancedOptions, exponent: optionalNumber(e.target.value) })} /></label><label>Anti limit<input type="number" min={1} value={advancedOptions.marking_limit ?? ""} onChange={e => setAdvancedOptions({ ...advancedOptions, marking_limit: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Anti max states<input type="number" min={0} value={advancedOptions.max_states ?? ""} onChange={e => setAdvancedOptions({ ...advancedOptions, max_states: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Anti epsilon<input type="number" min={0} step={0.001} placeholder="0.005" value={advancedOptions.epsilon ?? ""} onChange={e => setAdvancedOptions({ ...advancedOptions, epsilon: optionalNumber(e.target.value) })} /></label><label>Anti initial<input placeholder="0,1" value={petriText.antiInitial} onChange={e => setPetriText({ ...petriText, antiInitial: e.target.value })} /></label><label>Anti final<input placeholder="2,3" value={petriText.antiFinal} onChange={e => setPetriText({ ...petriText, antiFinal: e.target.value })} /></label><label>Multi exponent<input type="number" min={1.01} step={0.1} placeholder="2" value={multiOptions.exponent ?? ""} onChange={e => setMultiOptions({ ...multiOptions, exponent: optionalNumber(e.target.value) })} /></label><label>Multi limit<input type="number" min={1} value={multiOptions.marking_limit ?? ""} onChange={e => setMultiOptions({ ...multiOptions, marking_limit: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Multi max states<input type="number" min={0} value={multiOptions.max_states ?? ""} onChange={e => setMultiOptions({ ...multiOptions, max_states: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Multi initial<input placeholder="0,1" value={petriText.multiInitial} onChange={e => setPetriText({ ...petriText, multiInitial: e.target.value })} /></label><label>Multi final<input placeholder="2,3" value={petriText.multiFinal} onChange={e => setPetriText({ ...petriText, multiFinal: e.target.value })} /></label></div><button className="button" disabled={!onRequestPetriAnti || petriMiners.length === 0 || busy !== null} onClick={() => void runAnti()}>{busy === "anti" ? "Aligning…" : "Run anti-alignment"}</button><button className="button" disabled={!onRequestPetriMulti || petriMiners.length === 0 || busy !== null} onClick={() => void runMulti()}>{busy === "multi" ? "Aligning…" : "Run multi-alignment"}</button>{anti && <PetriResultView kind="anti" result={anti} />}{multi && <PetriResultView kind="multi" result={multi} />}</div>
      <div className="other-align-card"><h3>Process-tree reduction</h3><p>Reduce the inductive tree for one trace using TREE_TR_BASED.</p><ReductionTraceField data={data} traceIndex={traceIndex} onChange={setTraceIndex} /><label>Activity key<input placeholder="concept:name" value={reductionOptions.activity_key ?? ""} onChange={e => setReductionOptions({ ...reductionOptions, activity_key: e.target.value || undefined })} /></label><button className="button" disabled={!onRequestReduction || !data.process_tree || !traceFacts(data).hasCases || busy !== null} onClick={() => void runReduction()}>{busy === "reduction" ? "Reducing…" : "Reduce process tree"}</button>{reduced && <><small>Reduced tree returned for trace #{reduced.trace_index + 1}.</small><details><summary>Show reduced tree</summary><pre className="json-preview">{JSON.stringify(reduced.process_tree, null, 2)}</pre></details></>}</div>
      <div className="other-align-card">
        <h3>Process tree</h3>
        <p>Align the latest mined inductive process tree against every trace.</p>
        <div className="align-settings-grid">
          <label>Variant<select value={processTreeOptions.variant ?? "SEARCH_GRAPH_PT"} onChange={e => setProcessTreeOptions({ ...processTreeOptions, variant: e.target.value as ProcessTreeAlignmentOptions["variant"] })}><option value="SEARCH_GRAPH_PT">Search graph</option><option value="DYNAMIC_PROGRAMMING">Dynamic programming</option><option value="MILP">MILP</option><option value="APPROXIMATED_ORIGINAL">Approximated original</option></select></label>
          <label>State limit<input type="number" min={0} value={processTreeOptions.max_states ?? ""} onChange={e => setProcessTreeOptions({ ...processTreeOptions, max_states: e.target.value ? Number(e.target.value) : undefined })} /></label>
          <label>Per-trace time (ms)<input type="number" min={0} value={processTreeOptions.max_time_ms ?? ""} onChange={e => setProcessTreeOptions({ ...processTreeOptions, max_time_ms: e.target.value ? Number(e.target.value) : undefined })} /></label>
          <label>Total time (ms)<input type="number" min={0} value={processTreeOptions.max_total_time_ms ?? ""} onChange={e => setProcessTreeOptions({ ...processTreeOptions, max_total_time_ms: e.target.value ? Number(e.target.value) : undefined })} /></label>
          {processTreeOptions.variant === "DYNAMIC_PROGRAMMING" && <>
            <label>Global cache<select value={String(processTreeOptions.use_global_cache ?? false)} onChange={e => setProcessTreeOptions({ ...processTreeOptions, use_global_cache: e.target.value === "true" })}><option value="false">Off</option><option value="true">On</option></select></label>
            <label>Batch size<input type="number" min={1} value={processTreeOptions.batch_size ?? ""} onChange={e => setProcessTreeOptions({ ...processTreeOptions, batch_size: e.target.value ? Number(e.target.value) : undefined })} /></label>
            <label>Clear cache<select value={String(processTreeOptions.clear_cache ?? true)} onChange={e => setProcessTreeOptions({ ...processTreeOptions, clear_cache: e.target.value === "true" })}><option value="true">Before run</option><option value="false">Keep</option></select></label>
          </>}
          {processTreeOptions.variant === "APPROXIMATED_ORIGINAL" && <>
            <label>Max trace length<input type="number" min={0} value={processTreeOptions.max_trace_length ?? ""} onChange={e => setProcessTreeOptions({ ...processTreeOptions, max_trace_length: e.target.value ? Number(e.target.value) : undefined })} /></label>
            <label>Max tree height<input type="number" min={0} value={processTreeOptions.max_process_tree_height ?? ""} onChange={e => setProcessTreeOptions({ ...processTreeOptions, max_process_tree_height: e.target.value ? Number(e.target.value) : undefined })} /></label>
            <label>Trace timeout (ms)<input type="number" min={0} value={processTreeOptions.max_trace_time_ms ?? ""} onChange={e => setProcessTreeOptions({ ...processTreeOptions, max_trace_time_ms: e.target.value ? Number(e.target.value) : undefined })} /></label>
            <label>Per-trace timeout (ms)<input type="number" min={0} value={processTreeOptions.max_per_trace_time_ms ?? ""} onChange={e => setProcessTreeOptions({ ...processTreeOptions, max_per_trace_time_ms: e.target.value ? Number(e.target.value) : undefined })} /></label>
          </>}
        </div>
        <button className="button" disabled={!onRequestProcessTree || busy !== null || !data.process_tree} onClick={() => void runProcessTree()}>{busy === "process-tree" ? "Aligning…" : "Run process-tree alignment"}</button>
        {!data.process_tree && <small>No inductive process tree is present in this analysis.</small>}
        {processTree && <ProcessTreeResultView result={processTree} />}
      </div>
      <div className="other-align-card"><h3>DFG classic</h3><p>Align the latest mined log against its directly-follows graph.</p>
        <div className="align-settings-grid"><label>State limit<input type="number" min={1} value={dfgOptions.max_states ?? ""} onChange={e => setDfgOptions({ ...dfgOptions, max_states: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Time limit (ms)<input type="number" min={1} value={dfgOptions.max_time_ms ?? ""} onChange={e => setDfgOptions({ ...dfgOptions, max_time_ms: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Projection<select value={dfgOptions.projection ?? "none"} onChange={e => setDfgOptions({ ...dfgOptions, projection: e.target.value as DfgAlignmentOptions["projection"] })}><option value="none">None</option><option value="log">Projected log</option><option value="metrics">Metrics</option></select></label><label>Sync costs<input placeholder="A=1,B=2" value={costText.sync_cost} onChange={e => setCostText({ ...costText, sync_cost: e.target.value })} /></label><label>Model-move costs<input placeholder="A=1,B=2" value={costText.model_move_cost} onChange={e => setCostText({ ...costText, model_move_cost: e.target.value })} /></label><label>Log-move costs<input placeholder="A=1,B=2" value={costText.log_move_cost} onChange={e => setCostText({ ...costText, log_move_cost: e.target.value })} /></label><label>Internal-log costs<input placeholder="A=1,B=2" value={costText.internal_log_move_cost} onChange={e => setCostText({ ...costText, internal_log_move_cost: e.target.value })} /></label></div>
        <small>Leave a cost field blank for defaults. Supplied maps must include every requested activity; enter {"{}"} for an empty map. Escape delimiters with a backslash; use \s, \t, \n, or \r for whitespace in activity names.</small>
        <button className="button" disabled={!onRequestDfg || busy !== null} onClick={() => void runDfg()}>{busy === "dfg" ? "Aligning…" : "Run DFG alignment"}</button>{dfg && <DfgResult result={dfg} />}
      </div>
      <div className="other-align-card"><h3>Edit distance</h3><p>Compare mined traces with a reference CSV/XES log.</p><label className="file-picker">Reference log<input type="file" accept=".csv,.xes,.xes.gz,.gz,.xml" onChange={e => setReference(e.target.files?.[0] ?? null)} /></label>
        <div className="align-settings-grid"><label>Mode<select value={editOptions.anti ? "anti" : "closest"} onChange={e => setEditOptions({ ...editOptions, anti: e.target.value === "anti" })}><option value="closest">Closest</option><option value="anti">Anti-alignment</option></select></label><label>Deviation cost<input type="number" min={1} value={editOptions.deviation_cost ?? ""} onChange={e => setEditOptions({ ...editOptions, deviation_cost: e.target.value ? Number(e.target.value) : undefined })} /></label><label>Projection<select value={editOptions.projection ?? "none"} onChange={e => setEditOptions({ ...editOptions, projection: e.target.value as EditDistanceOptions["projection"] })}><option value="none">None</option><option value="log">Projected log</option></select></label></div>
        <button className="button" disabled={!onRequestEditDistance || !reference || busy !== null} onClick={() => void runEdit()}>{busy === "edit" ? "Aligning…" : "Run edit-distance alignment"}</button>{edit && <EditDistanceResultView result={edit} />}
        <OriginalEditDistanceWorkspace />
      </div>
      <div className="other-align-card"><h3>Stochastic-language distance</h3><p>Compare trace distributions with a reference CSV/XES log using optimal transport.</p><label className="file-picker">Reference log<input type="file" accept=".csv,.xes,.xes.gz,.gz,.xml" onChange={e => { invalidateEmd(); setEmdReference(e.target.files?.[0] ?? null); }} /></label>
        <div className="align-settings-grid"><label>Distance variant<select value={emdOptions.emd_variant ?? "pyemd"} onChange={e => { invalidateEmd(); setEmdOptions({ ...emdOptions, emd_variant: e.target.value as EmdOptions["emd_variant"] }); }}><option value="pyemd">PYEMD-compatible</option><option value="exact">Exact native (explicit)</option></select></label><label>Normalize masses<select value={String(emdOptions.normalize_masses ?? true)} onChange={e => { invalidateEmd(); setEmdOptions({ ...emdOptions, normalize_masses: e.target.value === "true" }); }}><option value="true">On</option><option value="false">Off</option></select></label><label>Equal mass required<select value={String(emdOptions.strict_equal_mass ?? false)} onChange={e => { invalidateEmd(); setEmdOptions({ ...emdOptions, strict_equal_mass: e.target.value === "true" }); }}><option value="false">No</option><option value="true">Yes</option></select></label><label>Fast EMD backend<select value={String(emdOptions.use_fast_emd ?? true)} onChange={e => { invalidateEmd(); setEmdOptions({ ...emdOptions, use_fast_emd: e.target.value === "true" }); }}><option value="true">On</option><option value="false">Off</option></select></label></div>
        <button className="button" disabled={!onRequestEmd || !emdReference || busy !== null} onClick={() => void runEmd()}>{busy === "emd" ? "Comparing…" : "Compare stochastic languages"}</button>{emdError && <p className="conf-inline-note">{emdError}</p>}{emd && (emdResultSelectionKey === emdSelectionKey || (emdResultSelectionKey === "embedded" && !emdReference)) && <EmdResultView result={emd} />}
      </div>
    </div>{error && <div className="conf-notice" role="alert"><span className="conf-notice-mark">⚠</span><p>{error}</p></div>}
    <AlignmentInspection entries={inspectionEntries} selected={inspectionKind} onSelect={setInspectionKind} dataset={data.dataset} />
  </section>;
}

/** What the list below holds of a long result: the first entries, or (round PS) those that deviate most. */
function PreviewNote({ list }: { list: readonly unknown[] }) {
  const shown = shownEntries(list);
  if (shown) return <small>{shown.deviates ? "The 30 entries that deviate most, those first." : "No entry deviates. The first 30 are shown."} {numberFormat.format(list.length)} can be inspected below, all {numberFormat.format(shown.total)} downloaded.</small>;
  return list.length > 30 ? <small>Preview of the first 30 entries. Inspect every entry and download full results below.</small> : null;
}

function DfgResult({ result }: { result: DfgAlignmentResult }) {
  return <div className="other-result">
    <p><strong>{numberFormat.format(entryCount(result.alignments))}</strong> traces · {numberFormat.format(result.unique_variants)} unique variants searched</p>
    <PreviewNote list={result.alignments} />
    <ol className="variant-list">{result.alignments.slice(0, 30).map((a, i) =>
      !a.computed ? <li className="variant" key={i}>
        <strong>No alignment</strong><p>The DFG has no accepting path for this trace.</p>
      </li> : <li className="variant" key={i}>
        <div className="variant-top"><span className={`conf-pill ${grade(a.fitness)}`}>{percent(a.fitness)}</span><span className="variant-count">cost {numberFormat.format(a.cost)} · internal {numberFormat.format(a.internal_cost)} · states {numberFormat.format(a.visited_states)} · closed {numberFormat.format(a.closed_states)}</span></div>
        <div className="align-moves">{a.moves.map((m, j) => <span className={`align-move ${m.log === ">>" ? "model" : m.model === ">>" ? "log" : "sync"}`} key={j}>{m.log} / {m.model}</span>)}</div>
      </li>)}</ol>
    {result.projected_dfg && <small>{result.projected_dfg.edges.length} projected edges · {result.projected_dfg.activities.length} activities</small>}
  </div>;
}
function DecomposedResultView({ result }: { result: DecomposedAlignmentResult }) { const first = result.traces[0]; const moves = first?.moves ?? first?.alignment ?? []; return <div className="other-result"><p><strong>{numberFormat.format(entryCount(result.traces))}</strong> traces · {percent(result.fitness)} fitness · cost {numberFormat.format(result.total_cost)}</p><small>Visited {numberFormat.format(result.diagnostics.visited_states)} states · queued {numberFormat.format(result.diagnostics.queued_states)} · merges {numberFormat.format(result.diagnostics.merges)} · {result.complete ? "complete" : "incomplete"}{result.timed_out ? " · timed out" : ""}{result.exhausted ? " · exhausted" : ""}</small>{first && shownEntries(result.traces) && <p>{shownEntries(result.traces)!.deviates ? `The trace that deviates most, at cost ${numberFormat.format(first.cost)}.` : "No trace deviates. The first one:"} {numberFormat.format(result.traces.length)} can be inspected below, all {numberFormat.format(entryCount(result.traces))} downloaded.</p>}{first && <div className="align-moves">{moves.map((move, i) => <span className={`align-move ${move.log === ">>" ? "model" : move.model === ">>" ? "log" : "sync"}`} key={i}>{move.log ?? "τ"} / {move.model ?? "τ"}</span>)}</div>}</div>; }
function PetriResultView({ kind, result }: { kind: "anti" | "multi"; result: PetriAntiAlignmentResult | PetriMultiAlignmentResult }) { return <div className="other-result"><p><strong>{kind === "anti" ? "Anti-alignment" : "Multi-alignment"}</strong> · objective {numberFormat.format(result.objective)}</p><div className="align-moves">{result.activities.map((activity, i) => <span className="align-move model" key={i}>{activity}</span>)}</div><small>Visible sequence</small><div className="align-moves">{result.transitions.map((transition, i) => <span className="align-move model" key={i}>t{transition}</span>)}</div><small>Transition sequence (includes silent moves) · visited {numberFormat.format(result.diagnostics.visited_states)} states · traversed {numberFormat.format(result.diagnostics.traversed_arcs)} · {result.diagnostics.exhausted ? "search exhausted" : "complete"}{kind === "anti" && "precision" in result ? ` · precision ${percent(result.precision)}` : kind === "multi" && "max_distance_to_log" in result ? ` · max distance ${numberFormat.format(result.max_distance_to_log)}` : ""}</small></div>; }
function EditDistanceResultView({ result }: { result: EditDistanceResult }) { return <div className="other-result"><p><strong>{numberFormat.format(result.source_count)}</strong> source traces · {result.anti ? "anti-alignment" : "closest alignment"}</p><ol className="variant-list">{result.alignments.slice(0, 30).map((a, i) => <li className="variant" key={i}><div className="variant-top"><span className={`conf-pill ${grade(a.fitness)}`}>{percent(a.fitness)}</span><span className="variant-count">cost {numberFormat.format(a.cost)} · best/worst {numberFormat.format(a.best_worst_cost)} · denominator {numberFormat.format(a.denominator)} · target #{a.target_index}</span></div><div className="align-moves">{a.moves.map((m, j) => <span className={`align-move ${m.type}`} key={j}>{m.log} / {m.model}</span>)}</div></li>)}</ol></div>; }
function EmdResultView({ result }: { result: EmdResult }) { return <div className="other-result"><p><strong>{result.distance === null ? "—" : result.distance.toFixed(6)}</strong> distance · {result.variant ?? "exact"} · {result.normalized ? "normalized masses" : "original masses"} · {result.computed ? "computed" : "not computed"}</p>{result.error && <small>{result.error}</small>}</div>; }

function ProcessTreeResultView({ result }: { result: ProcessTreeAlignmentResult }) {
  return <div className="other-result">
    <p><strong>{numberFormat.format(entryCount(result.traces))}</strong> traces · {percent(result.fitness)} fitness · total cost {numberFormat.format(result.total_cost)}</p>
    <p className="variant-count">Variant {result.variant.replaceAll("_", " ")} · {result.computed ? "computed" : "not computed"} · {result.completed ? "completed" : "incomplete"}{result.timed_out ? " · timed out" : ""}{result.exhausted ? " · search exhausted" : ""}</p>
    <small>Visited {numberFormat.format(result.diagnostics.visited_states)} states · queued {numberFormat.format(result.diagnostics.queued_states)} · aligned {numberFormat.format(result.diagnostics.traces_aligned)} traces</small>
    <PreviewNote list={result.traces} />
    {result.diagnostics.message && <p className="variant-count">{result.diagnostics.message}</p>}
    <ol className="variant-list">{result.traces.slice(0, 30).map((trace, index) => <li className="variant" key={index}>
      <div className="variant-top"><span className={`conf-pill ${grade(trace.fitness)}`}>{percent(trace.fitness)}</span><span className="variant-count">cost {numberFormat.format(trace.cost)} · {trace.completed ? "complete" : "incomplete"}{trace.timed_out ? " · timed out" : ""}</span></div>
      <div className="align-moves">{trace.moves.map((move, moveIndex) => <span className={`align-move ${move.type}`} title={move.activity} key={moveIndex}>{move.log || "∅"} / {move.model || "∅"}</span>)}</div>
    </li>)}</ol>
  </div>;
}

// Token-replay results: quality gauges, the token tally, and per-variant
// deviation. Rendered when the "token-replay" method is selected.
function replayDiagnosticList(values: readonly (string | number)[]): string {
  if (values.length === 0) return "none";
  const shown = values.slice(0, 100).join(", ");
  return values.length > 100 ? `${shown} … (${numberFormat.format(values.length - 100)} more omitted)` : shown;
}

export function TokenReplayDiagnostics({ traces }: { traces?: TokenReplayTraceDiagnostics[] }) {
  if (traces === undefined) return null;
  const visible = traces.slice(0, 30);
  return (
    <section className="panel conf-panel">
      <div className="panel-head">
        <h2>Per-case replay diagnostics</h2>
        <span className="panel-meta">{numberFormat.format(traces.length)} source traces</span>
      </div>
      <p className="conf-inline-note">Source trace and event indices are zero-based. Transition IDs are model-local, including hidden transitions.</p>
      {visible.length === 0 ? <p className="conf-allfit">Diagnostics were requested, but there are no source traces.</p> : (
        <ol className="variant-list">
          {visible.map((trace) => (
            <li className="variant" key={trace.trace_index}>
              <div className="variant-top">
                <strong>Source trace #{trace.trace_index} · Case <CaseLink id={trace.case_id} from="the token replay" /></strong>
                <span className={`conf-pill ${trace.trace_is_fit ? "good" : "poor"}`}>
                  {trace.trace_is_fit ? "fit" : "unfit"} · fitness {percent(trace.trace_fitness)}
                </span>
              </div>
              <p>Produced {numberFormat.format(trace.produced)} · Consumed {numberFormat.format(trace.consumed)} · Missing {numberFormat.format(trace.missing)} · Remaining {numberFormat.format(trace.remaining)}</p>
              <details>
                <summary>Firing, problem, and unknown-event details</summary>
                <p>{numberFormat.format(trace.replayed_events)} replayed events · {trace.replay_stopped ? "replay stopped early" : "replay completed"}</p>
                <dl>
                  <dt>Fired transition IDs (firing order)</dt><dd>{replayDiagnosticList(trace.activated_transitions)}</dd>
                  <dt>Problem transition IDs</dt><dd>{replayDiagnosticList(trace.transitions_with_problems)}</dd>
                  <dt>Enabled transition IDs</dt><dd>{replayDiagnosticList(trace.enabled_transitions)}</dd>
                  <dt>Unknown event indices</dt><dd>{replayDiagnosticList(trace.unknown_event_indices)}</dd>
                  <dt>Unknown activity labels</dt><dd>{replayDiagnosticList(trace.unknown_activities.map(
                    (label, index) => trace.unknown_activity_is_null?.[index] ? "(null)" : label))}</dd>
                  <dt>Reached marking (tokens by place index, before final consumption)</dt><dd>{replayDiagnosticList(trace.reached_marking)}</dd>
                </dl>
                {trace.event_diagnostics && <>
                  <h3>Source-event firings</h3>
                  <p>Final hidden routing is included in the trace firing list only.</p>
                  <ul>{trace.event_diagnostics.slice(0, 100).map((event) => (
                    <li key={event.event_index}>Event #{event.event_index} · Fired: {replayDiagnosticList(event.activated_transitions)} · Problems: {replayDiagnosticList(event.transitions_with_problems)}</li>
                  ))}</ul>
                  {trace.event_diagnostics.length > 100 && <p>{numberFormat.format(trace.event_diagnostics.length - 100)} event records omitted.</p>}
                </>}
              </details>
            </li>
          ))}
        </ol>
      )}
      {traces.length > visible.length && <p className="conf-inline-note">Showing the first 30 source traces; {numberFormat.format(traces.length - visible.length)} diagnostic rows omitted.</p>}
    </section>
  );
}

export function TokenReplayDurationDiagnosticsView({ diagnostics }: {
  diagnostics?: TokenReplayDurationDiagnostics;
}) {
  if (diagnostics === undefined) return null;
  const groups = [
    {
      caption: "Transition duration comparisons",
      identity: "Transition ID",
      fitLabel: "Label present, no reported problem",
      problemLabel: "Problem execution",
      rows: diagnostics.transitions.slice(0, 100).map((row) => ({
        ...row, label: `Transition #${row.transition_index}`,
      })),
      total: diagnostics.transitions.length,
    },
    {
      caption: "Unknown activity duration comparisons",
      identity: "Unknown activity",
      fitLabel: "Free of unknown labels",
      problemLabel: "Containing activity",
      rows: diagnostics.unknown_activities.slice(0, 100).map((row) => ({
        ...row, label: row.activity_is_null ? "(null activity)" :
          row.activity === "" ? "(empty string)" : JSON.stringify(row.activity),
      })),
      total: diagnostics.unknown_activities.length,
    },
  ];
  return <section className="panel conf-panel">
    <div className="panel-head"><h2>Replay duration diagnostics</h2>
      <span className="panel-meta">Case durations in seconds</span></div>
    <p className="conf-inline-note">Timestamp attribute: <code>{diagnostics.timestamp_attribute}</code>.
      Transition comparisons group cases containing the transition's label with no reported problem for that transition
      against cases with a reported problem for it. The baseline does not require a recorded firing.
      Unknown activity comparisons group cases containing that activity against cases free of all observed unknown labels.
      Durations describe whole cases and may be negative. Transition IDs are model-local.
      Duration ratio is the problem cohort median divided by the baseline median;
      it is 0 when the baseline median is zero or negative.</p>
    {groups.every((group) => group.total === 0)
      ? <p className="conf-allfit">Duration diagnostics were requested, but there are no comparisons.</p>
      : groups.map((group) => <Fragment key={group.caption}>
        {group.total === 0 ? <p className="conf-inline-note">{group.caption}: no comparisons.</p> : <>
          <table className="activity-table deviation-table">
            <caption>{group.caption}</caption>
            <thead><tr>
              <th scope="col">{group.identity}</th>
              <th scope="col" className="num">{group.fitLabel} cases</th>
              <th scope="col" className="num">{group.problemLabel} cases</th>
              <th scope="col" className="num">{group.fitLabel} median</th>
              <th scope="col" className="num">{group.problemLabel} median</th>
              <th scope="col" className="num">Duration ratio</th>
            </tr></thead>
            <tbody>{group.rows.map((row, index) => <tr key={index}>
              <th scope="row">{row.label}</th>
              <td className="num">{numberFormat.format(row.fit_count)}</td>
              <td className="num">{numberFormat.format(row.problem_count)}</td>
              <td className="num"><DurationValue seconds={row.fit_median_seconds} /></td>
              <td className="num"><DurationValue seconds={row.problem_median_seconds} /></td>
              <td className="num">{numberFormat.format(row.relative_throughput)}×</td>
            </tr>)}</tbody>
          </table>
          {group.total > group.rows.length && <p className="conf-inline-note">{group.caption}: showing the first 100;
            {" "}{numberFormat.format(group.total - group.rows.length)} comparison rows omitted.</p>}
        </>}
      </Fragment>)}
  </section>;
}

export function TokenReplayRootCauseDiagnosticsView({ diagnostics }: {
  diagnostics?: TokenReplayRootCauseDiagnostics;
}) {
  if (diagnostics === undefined) return null;
  const activityLabel = (row: TokenReplayRootCauseDiagnostics["unknown_activities"][number]) => {
    const cell = row.activity_attribute;
    if (cell ? cell.null : row.activity_is_null) return "(null activity)";
    if (cell?.container === "tuple") return `${row.activity} (tuple)`;
    if (cell?.container === "set" || cell?.container === "frozenset") return row.activity;
    if (cell?.kind === "bytes") return row.activity;
    if (cell && cell.kind !== "string" && cell.kind !== "id") {
      if (cell.kind === "int") return `${row.activity} (${cell.kind})`;
      return `${String(cell.typed_value ?? cell.value)} (${cell.kind})`;
    }
    const value = cell?.value ?? row.activity;
    return value === "" ? "(empty string)" : JSON.stringify(value);
  };
  const groups = [
    { caption: "Transition classifiers", total: diagnostics.transitions.length,
      rows: diagnostics.transitions.slice(0, 30).map((row) => ({
        ...row, label: `Transition #${row.transition_index}`,
      })) },
    { caption: "Unknown activity classifiers", total: diagnostics.unknown_activities.length,
      rows: diagnostics.unknown_activities.slice(0, 30).map((row) => ({
        ...row, label: activityLabel(row),
      })) },
  ];
  const numericLabel = (value: number) => Object.is(value, -0) ? "-0" : String(value);
  return <section className="panel conf-panel">
    <div className="panel-head"><h2>Replay root-cause diagnostics</h2></div>
    <p className="conf-inline-note">These classifiers describe associations, not causal proof.</p>
    <p>String attributes: {replayDiagnosticList(diagnostics.string_attributes)} · Numeric attributes: {replayDiagnosticList(diagnostics.numeric_attributes)}.
      {" "}Balance fitting and problem samples: {diagnostics.enable_multiplier ? "yes" : "no"}.
      {" "}Balancing replicates the smaller class by an integer multiplier; cohort counts below are original case counts.</p>
    {groups.every((group) => group.total === 0)
      ? <p className="conf-allfit">Root-cause diagnostics were requested, but there are no comparisons.</p>
      : groups.map((group) => <Fragment key={group.caption}>
        <h3>{group.caption}</h3>
        {group.total === 0 ? <p>No comparisons.</p> : <>
          <p className="conf-inline-note">Showing {group.rows.length} of {group.total} classifiers (limit 30).</p>
          <ol className="variant-list">{group.rows.map((row, index) => <li className="variant" key={index}>
            <div className="variant-top"><strong>{row.label}</strong>
              <span className="variant-count">{numberFormat.format(row.fit_count)} fit cases · {numberFormat.format(row.problem_count)} problem cases</span></div>
            <p>Features ({row.feature_names.length}): {replayDiagnosticList(row.feature_names.map((name) => JSON.stringify(name)))}</p>
            <details><summary>Classifier tree and rules</summary>
              <p>Class 0: {row.classes[0]} · Class 1: {row.classes[1]}. Categorical features are one-hot indicators.
                {" "}Start at node #0; follow each condition to its next node.</p>
              <p>Showing {Math.min(row.tree.length, 100)} of {row.tree.length} tree nodes (limit 100).
                {" "}{row.data.length} training samples; {row.source_trace_indices.length} source trace references.</p>
              {row.tree.length === 0 ? <p>No classifier tree was returned.</p> : <ol>
                {row.tree.slice(0, 100).map((node, nodeIndex) => <li key={nodeIndex}>
                  Node #{nodeIndex}: {node.feature_index < 0 ? <>
                    predict {row.classes[node.class_counts[1] > node.class_counts[0] ? 1 : 0]}
                  </> : node.missing_only ? <>
                    if <code>{row.feature_names[node.feature_index] ?? `feature #${node.feature_index}`}</code> is present,
                    {" "}go to #{node.left}; if missing, go to #{node.right}
                  </> : <>
                    if <code>{row.feature_names[node.feature_index] ?? `feature #${node.feature_index}`}</code> ≤ {numericLabel(node.threshold)},
                    {" "}go to #{node.left}; otherwise go to #{node.right}.
                    {" "}Missing (NaN) values go to #{node.missing_go_to_left ? node.left : node.right}
                  </>}
                  {" "}({row.classes[0]}: {numericLabel(node.class_counts[0])}, {row.classes[1]}: {numericLabel(node.class_counts[1])})
                </li>)}
              </ol>}
              {row.tree.length > 100 && <p>{row.tree.length - 100} tree nodes omitted; referenced nodes may be outside this preview.</p>}
            </details>
          </li>)}</ol>
          {group.total > group.rows.length && <p>{group.total - group.rows.length} classifiers omitted.</p>}
        </>}
      </Fragment>)}
  </section>;
}

function TokenReplay({
  data,
  conformance,
  minerName,
  sound,
  reachabilityExhausted = false,
}: {
  data: MineraExport;
  conformance: NonNullable<NonNullable<MineraExport["conformance"]>[string]["token_replay"]>;
  minerName: string;
  sound: boolean;
  /** The soundness check stopped at its search limit without deciding. */
  reachabilityExhausted?: boolean;
}) {
  const fittingShare =
    conformance.trace_count > 0
      ? conformance.fitting_traces / conformance.trace_count
      : 1;
  const deviating = mostCasesFirst(conformance.variants.filter((v) => v.fitness < 0.9999));
  const [shownVariants, setShownVariants] = useState(VARIANT_PAGE);

  const metrics: Gauge[] = [
    {
      label: "Cases that fit",
      value: fittingShare,
      hint: `${numberFormat.format(conformance.fitting_traces)} of ${numberFormat.format(
        conformance.trace_count,
      )} cases replay with no deviation. Steps the model does not have are passed over here, so more cases can fit than under Alignments.`,
    },
    {
      label: "Fitness",
      value: conformance.fitness,
      hint: "Token-replay: how much of the log the model reproduces.",
    },
    precisionGauge(conformance.precision, conformance.precision_incomplete,
      "Escaping edges: how tightly the model matches the log (lower = the model allows more unseen behavior).", "token_replay",
      conformance.precision_error),
    ...(conformance.generalization !== undefined
      ? [
          {
            label: "Generalization",
            value: conformance.generalization,
            hint: "How evenly the log exercises the model (lower = parts of the model hinge on a few observations).",
          },
        ]
      : []),
    ...(conformance.simplicity !== undefined
      ? [
          {
            label: "Simplicity",
            value: conformance.simplicity,
            hint: "How lean the net itself is, by mean arc degree (lower = denser routing).",
          },
        ]
      : []),
  ];

  return (
    <div className="conformance reveal">
      {!sound && reachabilityExhausted && (
        <p className="conf-inline-note">
          The soundness check of the {minerName} model reached its search limit
          before deciding whether the end state is reachable, so the model may
          or may not be a sound workflow net.
        </p>
      )}
      {!sound && !reachabilityExhausted && (
        <p className="conf-inline-note">
          The {minerName} model isn't a sound workflow net, so token replay has to
          force missing tokens — read these numbers as approximate. Alignments
          can't be computed for it at all.
        </p>
      )}
      {conformance.activity_attribute &&
        conformance.activity_attribute !== "concept:name" && (
          <p className="conf-inline-note">
            Replay activity field: <code>{conformance.activity_attribute}</code>
          </p>
        )}
      <section className="conf-metrics">
        {metrics.map((metric) => <GaugeTile metric={metric} key={metric.label} />)}
      </section>

      <section className="panel conf-panel">
        <div className="panel-head">
          <h2>Token replay</h2>
          <span className="panel-meta">
            {minerName} model as a workflow net
          </span>
        </div>
        <div className="conf-tokens">
          {([
            ["produced", conformance.produced],
            ["consumed", conformance.consumed],
            ["missing", conformance.missing],
            ["remaining", conformance.remaining],
          ] as [string, number][]).map(([label, value]) => (
            <div className="conf-token" key={label}>
              <div className="conf-token-value">{numberFormat.format(value)}</div>
              <div className="conf-token-label">{label}</div>
            </div>
          ))}
        </div>
      </section>

      <TokenReplayDiagnostics traces={conformance.trace_diagnostics} />
      <TokenReplayDurationDiagnosticsView diagnostics={conformance.duration_diagnostics} />
      <TokenReplayRootCauseDiagnosticsView diagnostics={conformance.root_cause_diagnostics} />

      <section className="panel conf-panel">
        <div className="panel-head">
          <h2>Variant conformance</h2>
          <span className="panel-meta">
            {deviating.length > 0
              ? `${numberFormat.format(deviating.length)} deviating`
              : "all variants replay perfectly"}
          </span>
        </div>
        {deviating.length === 0 ? (
          <p className="conf-allfit">
            Every distinct path replays against the model with no missing or
            remaining tokens.
          </p>
        ) : (
          <>
          <ol className="variant-list">
            {deviating.slice(0, shownVariants).map((variant, index) => {
              const share =
                conformance.trace_count > 0
                  ? variant.count / conformance.trace_count
                  : 0;
              return (
                <li className="variant" key={index}>
                  <div className="variant-top">
                    <span className={`conf-pill ${grade(variant.fitness)}`}>
                      {percent(variant.fitness)}
                    </span>
                    <span className="variant-count">
                      {numberFormat.format(variant.count)}{" "}
                      <small>{(share * 100).toFixed(1)}%</small>
                    </span>
                  </div>
                  <div className="variant-steps">
                    <PathSteps count={variant.activities.length} nameOf={(i) => {
                      const activityId = variant.activities[i];
                      return variant.null_activity_indices?.includes(i) ? "(null)" :
                        variant.activity_names?.[i] ??
                        (activityId === null ? "?" : data.activities[activityId]?.name ?? "?");
                    }} />
                  </div>
                </li>
              );
            })}
          </ol>
          <MoreVariants shown={shownVariants} total={deviating.length} onMore={() => setShownVariants((n) => n + VARIANT_PAGE)} />
          </>
        )}
      </section>
    </div>
  );
}

// Footprint conformance: the two headline ratios, the relation tally, and the
// deviating successions the log and model disagree on. Computed at mine time and
// robust on unsound nets, so it always has a result to show.
function Footprints({
  data,
  footprints,
  minerName,
}: {
  data: MineraExport;
  footprints: ModelConformance["footprints"];
  minerName: string;
}) {
  if (!footprints) {
    return (
      <section className="panel map-panel">
        <div className="model-empty">
          No footprint comparison for the {minerName} model. This export predates
          footprint conformance — re-open the event log to compute it.
        </div>
      </section>
    );
  }

  const name = (id: number) => data.activities[id]?.name ?? "?";
  const pair = (relation: { source: number; target: number }, i: number) => (
    <li className="footprint-pair" key={i}>
      <span className="variant-step">{name(relation.source)}</span>
      <span className="variant-arrow">→</span>
      <span className="variant-step">{name(relation.target)}</span>
    </li>
  );

  const metrics = [
    {
      label: "Fitness",
      value: footprints.fitness,
      hint: "Share of the log's directly-follows successions the model also allows.",
    },
    {
      label: "Precision",
      value: footprints.precision,
      hint: "Share of the model's directly-follows successions the log also shows.",
    },
  ];

  return (
    <div className="conformance reveal">
      {footprints.exhausted && (
        <p className="conf-inline-note">
          The {minerName} model is large enough that its footprint exploration
          hit its bound — read the model-side numbers as a lower bound.
        </p>
      )}
      <section className="conf-metrics">
        {metrics.map((metric) => <GaugeTile metric={metric} key={metric.label} />)}
      </section>

      <section className="panel conf-panel">
        <div className="panel-head">
          <h2>Directly-follows relations</h2>
          <span className="panel-meta">
            {numberFormat.format(footprints.shared_relations)} shared ·{" "}
            {numberFormat.format(footprints.log_relations)} in log ·{" "}
            {numberFormat.format(footprints.model_relations)} in model
          </span>
        </div>
        <div className="footprint-columns">
          <div>
            <span className="filters-field-label">
              In log, not in model <small>({footprints.log_only.length})</small>
            </span>
            {footprints.log_only.length === 0 ? (
              <p className="conf-allfit">
                The model reproduces every succession the log shows.
              </p>
            ) : (
              <ul className="footprint-list">
                {footprints.log_only.map(pair)}
              </ul>
            )}
          </div>
          <div>
            <span className="filters-field-label">
              In model, not in log{" "}
              <small>({footprints.model_only.length})</small>
            </span>
            {footprints.model_only.length === 0 ? (
              <p className="conf-allfit">
                The model allows no succession the log never shows.
              </p>
            ) : (
              <ul className="footprint-list">
                {footprints.model_only.map(pair)}
              </ul>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

// Decision mining is deferred like alignments: this wrapper uses the embedded
// result when a CLI export carries one for the selected miner, and otherwise
// fetches it on demand from the backend.
function DecisionsView({
  data,
  minerId,
  minerName,
  onRequestDecisions,
}: {
  data: MineraExport;
  minerId: string;
  minerName: string;
  onRequestDecisions?: (minerId: string, options?: DecisionMiningOptions) => Promise<DecisionsResult>;
}) {
  const embedded =
    data.decisions && data.decisions.miner === minerId
      ? data.decisions
      : undefined;
  const [fetched, setFetched] = useState<DecisionsResult | null>(
    embedded ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<DecisionMiningOptions>({});
  const [requestedOptions, setRequestedOptions] = useState<DecisionMiningOptions>({});
  const requestRef = useRef(onRequestDecisions);
  requestRef.current = onRequestDecisions;

  useEffect(() => {
    if (embedded) {
      setFetched(embedded);
      return;
    }
    if (!requestRef.current) return;
    let cancelled = false;
    setFetched(null);
    setError(null);
    setLoading(true);
    requestRef
      .current(minerId, requestedOptions)
      .then((result) => !cancelled && setFetched(result))
      .catch(
        (cause) =>
          !cancelled &&
          setError(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [minerId, embedded, requestedOptions]);

  if (!embedded && !onRequestDecisions) {
    return (
      <section className="panel map-panel">
        <div className="model-empty">
          No decision mining for the {minerName} model in this export. Produce
          it with <code>minera_export --decisions {minerId}</code>, or open the
          raw event log so it can be mined on demand.
        </div>
      </section>
    );
  }
  if (error) {
    return (
      <section className="panel conf-panel">
        <div className="conf-notice">
          <span className="conf-notice-mark">⚠</span>
          <div>
            <h3>Couldn't mine decisions</h3>
            <p>{error}</p>
          </div>
        </div>
      </section>
    );
  }
  if (loading || !fetched) {
    return (
      <section className="panel conf-panel">
        <p className="conf-loading">Mining decision points</p>
      </section>
    );
  }
  const setNumber = (name: keyof DecisionMiningOptions, raw: string) =>
    setOptions((current) => ({ ...current, [name]: raw === "" ? undefined : Number(raw) }));
  const applyOptions = () => {
    const attributes = (options.attributes ?? []).map((value) => value.trim()).filter(Boolean);
    const activityAttribute = options.activity_attribute?.trim();
    setRequestedOptions({
      ...options,
      attributes: attributes.length > 0 ? attributes : undefined,
      activity_attribute: activityAttribute || undefined,
    });
  };
  return <>
    {!embedded && onRequestDecisions && <section className="panel conf-panel">
      <div className="panel-head"><h3>Decision-tree controls</h3><span className="panel-meta">Bounded context and split search</span></div>
      <div className="align-settings-grid">
        <label>Max depth<input type="number" min={0} max={64} value={options.max_depth ?? ""} onChange={(event) => setNumber("max_depth", event.target.value)} /></label>
        <label>Min split<input type="number" min={2} value={options.min_split ?? ""} onChange={(event) => setNumber("min_split", event.target.value)} /></label>
        <label>Min leaf<input type="number" min={1} value={options.min_leaf ?? ""} onChange={(event) => setNumber("min_leaf", event.target.value)} /></label>
        <label>Min gain<input type="number" min={0} step={0.000001} value={options.min_gain ?? ""} onChange={(event) => setNumber("min_gain", event.target.value)} /></label>
        <label>Activity field<input placeholder="concept:name" value={options.activity_attribute ?? ""} onChange={(event) => setOptions((current) => ({ ...current, activity_attribute: event.target.value }))} /></label>
        <label>Context attributes<input placeholder="amount,region" value={(options.attributes ?? []).join(",")} onChange={(event) => setOptions((current) => ({ ...current, attributes: event.target.value.split(",") }))} /></label>
        <label className="checkbox-label"><input type="checkbox" checked={options.include_trace_attributes ?? true} onChange={(event) => setOptions((current) => ({ ...current, include_trace_attributes: event.target.checked }))} /> Include case attributes</label>
      </div>
      <button className="button" disabled={loading} onClick={applyOptions}>Remine decisions</button>
    </section>}
    <DecisionsResultView decisions={fetched} minerName={minerName} />
  </>;
}

// One readable rule per leaf of the mined tree: the conjunction of conditions
// on the path down, the branch the tree predicts there, and its support.
function DecisionRules({
  point,
}: {
  point: DecisionPoint;
}) {
  return (
    <div className="decision-tree">
      {flattenDecisionRules(point.tree).map((rule, index) => (
        <div className="decision-rule" key={index}>
          <span className="decision-rule-prefix">
            {rule.conditions.length > 0
              ? `if ${rule.conditions.join(" and ")}`
              : "always"}{" "}
            →
          </span>
          <span className="decision-rule-branch">
            {point.branches[rule.branch]?.label ?? "?"}
          </span>
          <span className="decision-rule-support">
            {numberFormat.format(rule.hit)} of {numberFormat.format(rule.total)}
          </span>
        </div>
      ))}
    </div>
  );
}

// The mined decision points, most-consulted first: each shows its branch
// frequencies and the attribute rules that explain the choice, with the
// tree's accuracy against the always-guess-the-majority baseline.
function DecisionsResultView({
  decisions,
  minerName,
}: {
  decisions: DecisionsResult;
  minerName: string;
}) {
  if (decisions.decision_points.length === 0) {
    return (
      <section className="panel map-panel">
        <div className="model-empty">
          The {minerName} model has no observed decision points —
          {decisions.observed_traces === 0
            ? " no trace replays cleanly against it, so no choice can be trusted."
            : " it offers no choices along the paths the log takes."}
        </div>
      </section>
    );
  }

  return (
    <div className="conformance reveal">
      {decisions.activity_attribute &&
        decisions.activity_attribute !== "concept:name" && (
          <p className="conf-inline-note">
            Replay activity field: <code>{decisions.activity_attribute}</code>
          </p>
        )}
      {decisions.observed_traces < decisions.trace_count && (
        <p className="conf-inline-note">
          Mined from the {numberFormat.format(decisions.observed_traces)} of{" "}
          {numberFormat.format(decisions.trace_count)} cases that replay
          cleanly against the {minerName} model — a deviating case's choices
          can't be trusted, so it contributes none.
        </p>
      )}
      {decisions.decision_points.map((point, index) => {
        const explains = rulesTellMore(point);
        return (
          <section className="panel conf-panel" key={point.place}>
            <div className="panel-head">
              <h2>Decision point {index + 1}</h2>
              <span className="panel-meta">
                {numberFormat.format(point.observations)} observations ·{" "}
                {point.branches.length} branches
              </span>
            </div>
            <div className="decision-branches">
              {point.branches.map((branch) => (
                <span className="decision-branch" key={branch.label}>
                  <span className="decision-branch-label">{branch.label}</span>
                  <span className="decision-branch-count">
                    {numberFormat.format(branch.count)}
                    <small>
                      {" "}
                      ·{" "}
                      {point.observations > 0
                        ? `${((branch.count / point.observations) * 100).toFixed(1)}%`
                        : "—"}
                    </small>
                  </span>
                </span>
              ))}
            </div>
            {explains ? (
              <>
                <DecisionRules point={point} />
                <p className="decision-accuracy">
                  These rules predict {percent(point.accuracy)} of the
                  observations; always guessing the most frequent branch gets{" "}
                  {percent(point.majority_share)}.
                </p>
              </>
            ) : (
              <p className="decision-accuracy">
                No attribute in scope separates these branches better than
                always guessing the most frequent one (
                {percent(point.majority_share)}).
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}

// Alignments are the costly check, so the server defers them: this wrapper uses
// the embedded result (CLI exports) when present, skips the work entirely for an
// unsound model, and otherwise fetches the result on demand for the model the
// user actually opened.
function Alignments({
  data,
  minerId,
  minerName,
  model,
  onRequestAlignment,
  alternatives,
  log,
  own,
}: {
  data: MineraExport;
  minerId: string;
  minerName: string;
  model: ModelConformance;
  onRequestAlignment: (minerId: string, options?: AlignmentOptions, signal?: AbortSignal, progressId?: string) => Promise<AlignmentsResult>;
  /** Ways on when this model cannot be aligned (token replay; the Inductive Miner's model, always sound). */
  alternatives?: AlignmentAlternatives;
  log?: CheckedLog;
  own?: OwnModelView;
}) {
  const embedded = model.alignments;
  const [fetched, setFetched] = useState<AlignmentsResult | null>(embedded ?? null);
  const embeddedActivityAttribute = embedded?.activity_attribute &&
    embedded.activity_attribute !== "concept:name"
      ? embedded.activity_attribute
      : undefined;
  const defaults = defaultAlignmentOptionsFor(minerId);
  const initialAlignmentOptions: AlignmentOptions = {
    ...defaults,
    ...(embeddedActivityAttribute
      ? { activity_attribute: embeddedActivityAttribute }
      : {}),
  };
  const [draftOptions, setDraftOptions] = useState<AlignmentOptions>(initialAlignmentOptions);
  const [appliedOptions, setAppliedOptions] = useState<AlignmentOptions>(initialAlignmentOptions);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Names the running request so the wait shows how many cases are aligned.
  const [progressId, setProgressId] = useState<string | null>(null);
  const progress = useAlignProgress(progressId, loading);
  const requestRef = useRef(onRequestAlignment);
  requestRef.current = onRequestAlignment;

  useEffect(() => {
    const isDefault = isDefaultAlignmentOptions(appliedOptions);
    if (embedded && isDefault && !embeddedActivityAttribute) {
      setFetched(embedded);
      return;
    }
    // Unsound: nothing to fetch, the notice says why. A model whose soundness
    // check stopped at its limit is still tried (the alignment search has its
    // own, configurable, limit).
    if (!model.sound && model.reachability_exhausted !== true) return;
    let cancelled = false;
    // Leaving the view (or changing the options) aborts the request, and the
    // backend stops a search nobody is waiting for.
    const controller = new AbortController();
    setFetched(null);
    setError(null);
    setLoading(true);
    const id = newProgressId();
    setProgressId(id);
    requestRef
      .current(minerId, appliedOptions, controller.signal, id ?? undefined)
      .then((result) => !cancelled && setFetched(result))
      .catch((cause) =>
        !cancelled && setError(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [minerId, model.sound, model.reachability_exhausted, embedded, appliedOptions]);

  // Folded once a result is shown; open while there is none, so a failed or
  // exhausted search shows the limits to change.
  const settingsFor = (open: boolean) => (
    <Advanced className="align-settings-section" title="Alignment settings" hint="Variant, move costs, state limit and timeouts" defaultOpen={open}>
    <AlignmentSettings
      defaults={defaults}
      draft={draftOptions}
      onChange={setDraftOptions}
      applied={appliedOptions}
      onApply={(next) => {
        setError(null);
        setAppliedOptions(next);
      }}
    />
    </Advanced>
  );
  const settings = settingsFor(true);
  const longer = longerAlignmentBudget(appliedOptions.max_align_time);
  const searchLonger = longer === null ? undefined : {
    seconds: longer,
    start: () => {
      setError(null);
      setDraftOptions((draft) => ({ ...draft, max_align_time: longer }));
      setAppliedOptions((applied) => ({ ...applied, max_align_time: longer }));
    },
  };

  // Known up front from the mine: an unsound model can't be aligned at all.
  if (!model.sound && model.reachability_exhausted !== true) {
    return <AlignmentNotice minerName={minerName} exhausted={false} alternatives={alternatives} />;
  }
  if (error) {
    return (
      <>
        {settings}
        <section className="panel conf-panel">
        <div className="conf-notice">
          <span className="conf-notice-mark">⚠</span>
          <div>
            <h3>Couldn't compute alignments</h3>
            <p>{error}</p>
          </div>
        </div>
        </section>
      </>
    );
  }
  if (loading || !fetched) {
    return (
      <>
        {settings}
        <section className="panel conf-panel">
          <p className="conf-loading">Computing optimal alignments</p>
          <AlignProgressLine progress={progress} />
          {appliedOptions.max_align_time === undefined && (
            <p className="conf-inline-note">
              Stops after {UI_ALIGNMENT_TIME_BUDGET_SECONDS} s unless you set a global timeout (0 for no limit).
            </p>
          )}
        </section>
      </>
    );
  }
  // Sound but the search could not finish (reachable yet unbounded/too large).
  if (!fetched.computed) {
    return <>{settings}<AlignmentNotice minerName={minerName} exhausted={fetched.exhausted}
      timeLimitReached={fetched.time_limit_reached}
      budgetSeconds={appliedOptions.max_align_time === undefined ? UI_ALIGNMENT_TIME_BUDGET_SECONDS : undefined}
      searchLonger={searchLonger}
      alternatives={alternatives} /></>;
  }
  return <><AlignmentResultView data={data} alignments={fetched} searchLonger={searchLonger} log={log} own={own} fieldChosen={appliedOptions.activity_attribute !== undefined} />{settingsFor(false)}</>;
}

/** A fresh id for GET /api/align-progress; null where the browser cannot make one. */
function newProgressId(): string | null {
  try { return crypto.randomUUID(); } catch { return null; }
}

/** How far the running alignment has come: a bar and "664 of 1,020 cases checked · 0:34". */
export function AlignProgressLine({ progress }: { progress: AlignProgress | null }) {
  const text = alignProgressText(progress);
  if (!text || !progress) return null;
  const total = progress.casesTotal ?? undefined, settled = progress.casesSettled ?? undefined;
  return (
    <p className="conf-progress" role="status">
      {total !== undefined && settled !== undefined && total > 0 && (
        <progress className="conf-progress-bar" max={total} value={Math.min(settled, total)} aria-label="Cases checked" />
      )}
      <span>{text}</span>
    </p>
  );
}

/**
 * Deviating paths shown at first, and added by each "Show more": BPIC 2019
 * against its Alpha net deviates on all 11,973 paths, and drawing them all
 * froze the view for 13 s (round LG).
 */
export const VARIANT_PAGE = 50;
/** Round QJ: of a check by alignments, whose cases are told above their paths: fifty of these were six screens. */
const FIRST_PATHS = 10;

/** The paths with the most cases first; equal counts keep their order. */
export function mostCasesFirst<T extends { count: number }>(variants: readonly T[]): T[] {
  return variants.map((v, i) => [v, i] as const).sort((a, b) => b[0].count - a[0].count || a[1] - b[1]).map(([v]) => v);
}

/** "Showing 50 of 11,973 paths, most cases first" and a button for the next ones. */
export function MoreVariants({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  if (total <= shown) return null;
  const next = Math.min(VARIANT_PAGE, total - shown);
  return (
    <p className="conf-more-variants">
      Showing {numberFormat.format(shown)} of {numberFormat.format(total)} paths, most cases first.{" "}
      <button className="btn-ghost" onClick={onMore}>Show {numberFormat.format(next)} more</button>
    </p>
  );
}

const ALIGNMENT_VARIANTS: { value: AlignmentVariant; label: string }[] = [
  { value: "state_equation_a_star", label: "State-equation A*" },
  { value: "dijkstra_no_heuristics", label: "Dijkstra (no heuristics)" },
  { value: "dijkstra_less_memory", label: "Dijkstra (less memory)" },
  { value: "discounted_a_star", label: "Discounted A*" },
  { value: "generator_dijkstra_no_heuristics", label: "Generator Dijkstra (all optima)" },
  { value: "generator_dijkstra_less_memory", label: "Generator Dijkstra (less memory)" },
];

/**
 * The alignment settings a model's view starts from: the less-memory search
 * with legacy costs for every model, a supplied one included. Round AI started
 * supplied models on the reference's public default (state-equation A*), but
 * that search solves an LP per state: receipt against its own BPMN model took
 * 54 s though every case fits, the less-memory search under a second (it walks
 * a fitting case's token replay run). State-equation A* stays one setting away.
 */
export function defaultAlignmentOptionsFor(_minerId: string): Required<Pick<AlignmentOptions, "variant" | "cost_profile">> {
  return DEFAULT_ALIGNMENT_OPTIONS;
}

function isDefaultAlignmentOptions(options: AlignmentOptions): boolean {
  return options.variant === DEFAULT_ALIGNMENT_OPTIONS.variant &&
    options.cost_profile === DEFAULT_ALIGNMENT_OPTIONS.cost_profile &&
    (options.activity_attribute === undefined ||
      options.activity_attribute.trim() === "concept:name") &&
    Object.keys(options).every((key) =>
      key === "variant" || key === "cost_profile" || key === "activity_attribute");
}

function AlignmentSettings({
  defaults,
  draft,
  applied,
  onChange,
  onApply,
}: {
  defaults: Required<Pick<AlignmentOptions, "variant" | "cost_profile">>;
  draft: AlignmentOptions;
  applied: AlignmentOptions;
  onChange: (options: AlignmentOptions) => void;
  onApply: (options: AlignmentOptions) => void;
}) {
  const variant = draft.variant ?? defaults.variant;
  const generator = variant.startsWith("generator_");
  const discounted = variant === "discounted_a_star";
  const numeric = (key: keyof AlignmentOptions, value: string) => {
    const next = value.trim() === "" ? undefined : Number(value);
    onChange({ ...draft, [key]: next });
  };
  const invalid = isInvalidAlignmentOptions(draft);
  const appliedKey = JSON.stringify(applied);
  const draftKey = JSON.stringify(draft);
  const value = (key: keyof AlignmentOptions) => {
    const v = draft[key];
    return v === undefined ? "" : String(v);
  };
  return (
    <section className="panel conf-panel align-settings">
      <div className="panel-head">
        <h2>Alignment settings</h2>
        <span className="panel-meta">Search controls</span>
      </div>
      <div className="align-settings-grid">
        <label>Variant<select value={variant} onChange={(e) => onChange({ ...draft, variant: e.target.value as AlignmentVariant })}>
          {ALIGNMENT_VARIANTS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select></label>
        <label>Cost profile<select value={draft.cost_profile ?? "legacy"} onChange={(e) => onChange({ ...draft, cost_profile: e.target.value as AlignmentCostProfile })}>
          <option value="legacy">Legacy (unit deviations)</option><option value="standard">Standard costs</option>
        </select></label>
        <label>Activity field<input value={value("activity_attribute")} onChange={(e) => onChange({ ...draft, activity_attribute: e.target.value })} placeholder="concept:name" /></label>
        <label>State limit<input type="number" min={1} step={1} value={value("max_states")} onChange={(e) => numeric("max_states", e.target.value)} placeholder="default" /></label>
        <label>Global timeout (s)<input type="number" min={0} step={0.1} value={value("max_align_time")} onChange={(e) => numeric("max_align_time", e.target.value)} placeholder="none" /></label>
        <label>Per-trace timeout (s)<input type="number" min={0} step={0.1} value={value("max_align_time_trace")} onChange={(e) => numeric("max_align_time_trace", e.target.value)} placeholder="none" /></label>
        <label className={!generator ? "disabled" : ""}>Maximum alternatives<input disabled={!generator} type="number" min={1} step={1} value={value("max_alignments")} onChange={(e) => numeric("max_alignments", e.target.value)} placeholder="default" /></label>
        <label className={!discounted ? "disabled" : ""}>Discount exponent<input disabled={!discounted} type="number" min={1.01} step={0.1} value={value("exponent")} onChange={(e) => numeric("exponent", e.target.value)} placeholder="2" /></label>
        <label className={!discounted ? "disabled checkbox-label" : "checkbox-label"}><input disabled={!discounted} type="checkbox" checked={draft.synchronous_dijkstra ?? true} onChange={(e) => onChange({ ...draft, synchronous_dijkstra: e.target.checked })} /> Synchronous Dijkstra</label>
      </div>
      <div className="align-costs">
        <span className="align-settings-caption">Move costs (profile defaults can be overridden)</span>
        {([ ["trace_cost", "Trace/log"], ["model_cost", "Visible model"], ["silent_model_cost", "Silent model"], ["sync_cost", "Synchronous"] ] as const).map(([key, label]) => (
          <label key={key}>{label}<input type="number" min={0} step={1} value={value(key)} onChange={(e) => numeric(key, e.target.value)} placeholder="default" /></label>
        ))}
      </div>
      <div className="align-settings-actions">
        {invalid && <span className="conf-inline-note">Enter valid non-negative numbers; limits and alternatives must be whole numbers, and the discount exponent must be greater than 1.</span>}
        <button type="button" className="button" disabled={invalid || draftKey === appliedKey} onClick={() => onApply(cleanAlignmentOptions(draft))}>Apply</button>
        <button type="button" className="button secondary" disabled={draftKey === JSON.stringify(defaults)} onClick={() => { const reset = { ...defaults }; onChange(reset); onApply(reset); }}>Reset</button>
      </div>
    </section>
  );
}

/** Whether alignment settings contain an invalid value that applies to the selected variant. */
export function isInvalidAlignmentOptions(draft: AlignmentOptions): boolean {
  const variant = draft.variant ?? DEFAULT_ALIGNMENT_OPTIONS.variant;
  const generator = variant.startsWith("generator_");
  const discounted = variant === "discounted_a_star";
  return (
    (draft.activity_attribute !== undefined && draft.activity_attribute.trim() === "") ||
    (draft.max_states !== undefined && (!Number.isInteger(draft.max_states) || draft.max_states < 1)) ||
    (draft.max_align_time !== undefined && (!Number.isFinite(draft.max_align_time) || draft.max_align_time < 0)) ||
    (draft.max_align_time_trace !== undefined && (!Number.isFinite(draft.max_align_time_trace) || draft.max_align_time_trace < 0)) ||
    (generator && draft.max_alignments !== undefined && (!Number.isInteger(draft.max_alignments) || draft.max_alignments < 1)) ||
    (discounted && draft.exponent !== undefined && (!Number.isFinite(draft.exponent) || draft.exponent <= 1)) ||
    [draft.trace_cost, draft.model_cost, draft.silent_model_cost, draft.sync_cost].some(
      (value) => value !== undefined && (!Number.isFinite(value) || value < 0),
    )
  );
}

export function cleanAlignmentOptions(options: AlignmentOptions): AlignmentOptions {
  const clean: AlignmentOptions = {
    variant: options.variant ?? DEFAULT_ALIGNMENT_OPTIONS.variant,
    cost_profile: options.cost_profile ?? DEFAULT_ALIGNMENT_OPTIONS.cost_profile,
  };
  const activityAttribute = options.activity_attribute?.trim();
  if (activityAttribute && activityAttribute !== "concept:name")
    clean.activity_attribute = activityAttribute;
  for (const key of ["max_states", "max_align_time", "max_align_time_trace", "trace_cost", "model_cost", "silent_model_cost", "sync_cost"] as const) {
    if (options[key] !== undefined) clean[key] = options[key];
  }
  if (options.variant?.startsWith("generator_") && options.max_alignments !== undefined) clean.max_alignments = options.max_alignments;
  if (options.variant === "discounted_a_star") {
    if (options.exponent !== undefined) clean.exponent = options.exponent;
    if (options.synchronous_dijkstra !== undefined) clean.synchronous_dijkstra = options.synchronous_dijkstra;
  }
  return clean;
}

// Explains why a model could not be aligned: unsound (unreachable end state) or
// exhausted (reachable but the search hit its bound). For an exhausted search,
// `timeLimitReached` says which bound stopped it: a time limit (true) or the
// state limit (false); older servers leave it undefined.
export interface AlignmentAlternatives {
  tokenReplay?: () => void;
  /** Absent when the model shown is the Inductive Miner's. */
  inductive?: () => void;
}

/** Asks again with more time for the whole log. */
export interface SearchLonger {
  seconds: number;
  start: () => void;
}

function SearchLongerButton({ longer }: { longer: SearchLonger }) {
  const minutes = Math.round(longer.seconds / 60);
  return <button type="button" className="btn-ghost" onClick={longer.start}>Search for up to {minutes} minutes</button>;
}

export function AlignmentNotice({
  minerName,
  exhausted,
  timeLimitReached,
  budgetSeconds,
  searchLonger,
  alternatives,
}: {
  minerName: string;
  exhausted: boolean;
  timeLimitReached?: boolean;
  /** The app's own time budget, when it applied (the global timeout was left empty). */
  budgetSeconds?: number;
  searchLonger?: SearchLonger;
  alternatives?: AlignmentAlternatives;
}) {
  const stoppedBy =
    timeLimitReached === true ? "ran out of time"
      : timeLimitReached === false ? "reached its state limit"
        : "hit a configured state or time limit";
  return (
    <section className="panel conf-panel">
      <div className="conf-notice">
        <span className="conf-notice-mark">⚠</span>
        <div>
          <h3>Alignments unavailable for the {minerName} model</h3>
          {exhausted ? (
            <>
              <p>
                The alignment search for the {minerName} model{" "}
                {stoppedBy} before finding optimal alignments (or before
                confirming that its end state is reachable). This can happen
                because the model is complex or admits unbounded behavior. No
                alignment fitness, precision or cost is available for this run.
              </p>
              {timeLimitReached === true && budgetSeconds !== undefined && (
                <p>
                  With no global timeout set, the app stops alignments after{" "}
                  {budgetSeconds} s. To search longer, set <strong>Global timeout</strong>{" "}
                  in the settings above (0 for no limit) and apply.
                </p>
              )}
              {timeLimitReached === true && budgetSeconds === undefined && (
                <p>
                  To search longer, raise <strong>Global timeout</strong> or{" "}
                  <strong>Per-trace timeout</strong> in the settings above and apply.
                </p>
              )}
              {timeLimitReached === false && (
                <p>
                  To search further, raise <strong>State limit</strong> in the
                  settings above and apply.
                </p>
              )}
            </>
          ) : (
            <p>
              The {minerName} model isn't a <strong>sound workflow net</strong>:
              its end state can't be reached without leftover or duplicated
              tokens. (Nets from the Alpha and ILP Miners are often like this, for
              example when parallel steps start or end the process.) Optimal
              alignments require a sound net.
            </p>
          )}
          <p>
            <strong>Token Replay</strong> still works on this model
            {minerName === "Inductive Miner" ? "." : <>, and the <strong>Inductive Miner</strong>'s model is always sound.</>}
          </p>
          {(alternatives?.tokenReplay || alternatives?.inductive || (exhausted && timeLimitReached === true && searchLonger)) && (
            <div className="conf-notice-actions">
              {exhausted && timeLimitReached === true && searchLonger && <SearchLongerButton longer={searchLonger} />}
              {alternatives?.tokenReplay && <button type="button" className="btn-ghost" onClick={alternatives.tokenReplay}>Check this model with token replay</button>}
              {alternatives?.inductive && <button type="button" className="btn-ghost" onClick={alternatives.inductive}>Align the Inductive Miner's model</button>}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/** Safe display label for ordinary and silent alignment moves. */
export function alignmentMoveLabel(
  move: AlignmentMove,
  activities: MineraExport["activities"],
): string {
  if (alignmentMoveIsSilent(move)) return "τ";
  // A blank event label is a visible move of its own (the server names it "").
  if (move.activity_name === "") return '""';
  if (move.activity_name) return move.activity_name;
  return move.activity === null ? "?" : activities[move.activity]?.name ?? "?";
}

function alignmentMoveIsSilent(move: AlignmentMove) {
  return move.silent === true || (move.activity === null && move.activity_name == null);
}

function alignmentDiagnosticItems(diagnostics?: AlignmentDiagnostics) {
  if (!diagnostics) return [];
  return [
    ["Visited states", diagnostics.visited_states],
    ["Queued states", diagnostics.queued_states],
    ["Traversed arcs", diagnostics.traversed_arcs],
    ["LP solves", diagnostics.lp_solved],
    ["Closed set", diagnostics.closed_set_length],
    ["Visited markings", diagnostics.num_visited_markings],
  ].filter((item): item is [string, number] => item[1] !== undefined);
}

// The cases whose alignment search stopped at its bound: what the numbers
// leave out, and the setting that brings them in.
export function UnalignedNotice({ unaligned, unalignedCases, alignedCases, searchLonger }: {
  unaligned: UnalignedVariant[];
  unalignedCases: number;
  alignedCases: number;
  searchLonger?: SearchLonger;
}) {
  const cases = (n: number) => (n === 1 ? "1 case" : `${numberFormat.format(n)} cases`);
  // Variants the total time budget never finished, and those stopped at their own bound.
  const late = unaligned.filter((v) => v.total_time_reached);
  const bounded = unaligned.filter((v) => !v.total_time_reached);
  const lateCases = late.reduce((sum, v) => sum + v.count, 0);
  const boundedCases = Math.max(0, unalignedCases - lateCases);
  const byTime = bounded.filter((v) => v.time_limit_reached).length;
  const bound = byTime === 0 ? "the state limit" : byTime === bounded.length ? "the per-trace timeout" : "the state limit or the per-trace timeout";
  const setting = byTime === 0 ? "State limit" : byTime === bounded.length ? "Per-trace timeout" : "State limit and Per-trace timeout";
  const longest = bounded.length ? Math.max(...bounded.map((v) => v.activity_names.length)) : 0;
  const total = alignedCases + unalignedCases;
  return (
    <div className="conf-notice" role="status">
      <span className="conf-notice-mark">⚠</span>
      {late.length > 0 ? (
        <div>
        <p>
          <strong>
            The time budget ran out after {alignedCases === total ? "all" : `${numberFormat.format(alignedCases)} of ${numberFormat.format(total)}`} cases were aligned
          </strong>
          , so fitness, precision and the alignments below cover those {numberFormat.format(alignedCases)}, starting with the most
          common paths; {cases(lateCases)} {lateCases === 1 ? "was" : "were"} not finished.
          {boundedCases > 0 && <> Another {cases(boundedCases)} could not be aligned within {bound}.</>}{" "}
          {searchLonger
            ? <>More time settles more of them. <strong>Global timeout</strong> under Alignment settings, below the results, sets any other limit (0 for none).</>
            : <>Raise <strong>Global timeout</strong> under Alignment settings, below the results (0 for no limit), to align the
              rest; this model may need much longer.</>}
        </p>
        {searchLonger && <div className="conf-notice-actions"><SearchLongerButton longer={searchLonger} /></div>}
        </div>
      ) : (
        <p>
          <strong>{cases(unalignedCases)} could not be aligned</strong>{" "}
          within {bound}{bounded.length > 1 ? ` (${numberFormat.format(bounded.length)} distinct paths, the longest ${numberFormat.format(longest)} events)` : ` (${numberFormat.format(longest)} events)`}, so
          fitness, precision and the alignments below cover the other{" "}
          {numberFormat.format(alignedCases)} {alignedCases === 1 ? "case" : "cases"}. Raise <strong>{setting}</strong> under
          Alignment settings, below the results, to include {unalignedCases === 1 ? "it" : "them"}; a higher limit takes more memory and time.
        </p>
      )}
    </div>
  );
}

// Renders a computed alignment result: cost-based gauges and, per deviating
// variant, the optimal alignment move by move so a log-only insertion or a
// model-only skip is visible at a glance.
export function AlignmentResultView({
  data,
  alignments: given,
  searchLonger,
  log,
  own,
  fieldChosen = false,
}: {
  data: MineraExport;
  alignments: AlignmentsResult;
  searchLonger?: SearchLonger;
  /** The open log, where these are alignments of its cases. */
  log?: CheckedLog;
  /** Round RI: the user's own model, drawn, with which step is which. */
  own?: OwnModelView;
  /** Another field than the log's steps was asked for. */
  fieldChosen?: boolean;
}) {
  // Round RN: with a model of one's own a step that does not count is told of nowhere: "75% of the cases" stood above "0.0% cases that fit".
  // Round RR: what is fine for some cases only sets these apart on their paths.
  const found = useFineForSome(given, own?.own, data, log?.logSpan?.[1] ?? null), some = own ? fineForIn(own.own).length : 0;
  const aside = own?.own.uncounted, fine = useMemo(() => own ? fineIn(own.own) : undefined, [own?.own.fine, own?.own.match]), alignments = useMemo(() => aside ? countedAlignments(found, data.activities, aside, own?.own.over, fine) : found, [found, data.activities, aside, own?.own.over, fine]);
  const deviating = mostCasesFirst(alignments.variants.filter((v) => own ? differencesIn(v.moves) > 0 : v.cost > 0));
  const [shownVariants, setShownVariants] = useState(FIRST_PATHS);
  // Silent (τ) moves are the model's own routing: hidden by default so the deviations stand out (round LM-B).
  const [showSilent, setShowSilent] = useState(false);
  const visibleMoves = (moves: AlignmentMove[]) => showSilent ? moves : moves.filter((move) => !alignmentMoveIsSilent(move));
  const anySilent = alignments.variants.some((v) => v.moves.some(alignmentMoveIsSilent));
  const deviationRows = deviatingActivities(alignments.activity_deviations);
  const unaligned = alignments.unaligned_variants ?? [];
  const unalignedCases = alignments.unaligned_traces ?? unaligned.reduce((sum, v) => sum + v.count, 0);
  const alignedCases = Math.max(0, alignments.trace_count - unalignedCases);
  const negativeScores = (alignments.fitness ?? 0) < 0 || alignments.variants.some((v) => v.fitness < 0);

  // Round QJ: what the cases do instead, told by the case; the scores come after it, how many fit first of them.
  const check = useMemo(() => modelCheck(found, data.activities, own?.own.uncounted, own ? [...own.own.match.values()].flat() : undefined, own?.own.over, fine), [found, data.activities, own?.own.uncounted, own?.own.match, own?.own.over, fine]);
  const [settled, setSettled] = useState<ModelCheck | null>(null);
  // Round RT: "100% of the cases" stood above the 902 that go another way: what the model says besides its steps counts as well.
  const [held, setHeld] = useState<Held | null>(null), [verdict, setVerdict] = useState<ModelVerdict | null>(null), onSettled = useCallback((found: ModelCheck, all: ModelVerdict | null) => { setSettled(found); setVerdict(all); }, []), told = own && verdict?.cases === check.cases ? verdict : check;
  const loose = typeof alignments.precision === "number" && !alignments.precision_incomplete && alignments.precision < 0.5;

  const steps = own ? stepsThatFit(alignments) : null, uncountedHere = own ? data.activities.filter(({ name }) => own.own.uncounted.has(name)).map(({ name }) => `“${name}”`) : [];
  const metrics: Gauge[] = [
    own ? {
      label: "Cases that fit",
      value: check.cases ? told.through / check.cases : 1,
      hint: `${numberFormat.format(told.through)} of ${numberFormat.format(check.cases)} cases ${told === check ? "do just what the model says" : `keep to ${asksWords(verdict!)}`}.${unalignedCases > 0 ? ` ${numberFormat.format(unalignedCases)} could not be aligned.` : ""}${uncountedHere.length ? ` ${uncountedHere.length > 3 ? `${numberFormat.format(uncountedHere.length)} steps do` : `${uncountedHere.join(", ")} ${uncountedHere.length > 1 ? "do" : "does"}`} not count.` : ""}${fine?.size || some ? ` ${(fine?.size ?? 0) + some === 1 ? "One thing" : `${numberFormat.format((fine?.size ?? 0) + some)} things`} it is not meant strictly about ${(fine?.size ?? 0) + some === 1 ? "is" : "are"} taken as fine${some ? fine?.size ? ", in part for some cases only" : ", for some cases only" : ""}.` : ""}`,
    } : {
      // Round SO: as the sentence above counts them: the silent steps of a model that lets nearly anything follow cost a little as well, and
      // "0.0%, 0 of 90,000 cases" stood under "99% of the cases do what the model says".
      label: "Cases that fit",
      value: check.cases ? check.through / check.cases : 1,
      hint: `${numberFormat.format(check.through)} of ${numberFormat.format(check.cases)} cases do just what the model says${unalignedCases > 0 ? ` (${numberFormat.format(unalignedCases)} could not be aligned)` : ""}.`,
    },
    // The scores of pm4py count every step only the log has, and may lie below 0%.
    own && steps ? { label: "Steps that fit", value: steps.share, hint: `${numberFormat.format(steps.fit)} of ${numberFormat.format(steps.of)} steps are as the model says; the others are done besides it or left out.` } : alignmentFitnessGauge(alignments.fitness, alignments.fitting_traces, alignments.trace_count, negativeScores
      ? "A score for how much the cases differ, 100% for not at all. As in pm4py, the less-memory search with standard costs leaves a case's own steps out of the scale, so that a case that differs a lot counts below 0% and pulls this down. Legacy unit costs or the State-equation A* variant, under Alignment settings, score every case from 0% to 100%."
      : "A score for how much the cases differ: 100% where none does anything the model does not say."),
    // Alignment-based precision is absent in exports from older versions.
    ...(alignments.precision !== undefined || alignments.precision_incomplete
      ? [
          precisionGauge(alignments.precision ?? null, alignments.precision_incomplete,
            "How little the model allows beyond what the cases do: low where it lets cases go ways that none of them took."),
        ]
      : []),
  ];

  return (
    <div className="conformance reveal">
      {unaligned.length > 0 && <UnalignedNotice unaligned={unaligned} unalignedCases={unalignedCases} alignedCases={alignedCases} searchLonger={searchLonger} />}
      {/* The log's own steps need no saying. */}
      {(!log || fieldChosen) && alignments.activity_attribute &&
        alignments.activity_attribute !== "concept:name" && (
          <p className="conf-inline-note">
            Alignment activity field: <code>{alignments.activity_attribute}</code>
          </p>
        )}
      <CheckedCases check={check} log={log} loose={loose} onSettled={own && onSettled} own={own} held={own?.own.bpmn && log ? held : undefined} />
      {own && log && <OwnModelResult {...own} onHeld={setHeld} log={log} data={log.data} alignments={found} asGiven={given} activities={data.activities} check={settled?.cases === check.cases && settled.through === check.through ? settled : check} />}
      <section className="conf-metrics">
        {metrics.map((metric) => <GaugeTile metric={metric} key={metric.label} />)}
      </section>

      <section className="panel conf-panel">
        <div className="panel-head">
          <h2>{deviating.length > 0 ? "The paths that differ, step by step" : "Step by step"}</h2>
          <span className="panel-meta">
            {deviating.length > 0
              ? `${numberFormat.format(deviating.length)} ${deviating.length === 1 ? "path" : "paths"} · optimal alignments${own ? "" : ` · total cost ${numberFormat.format(alignments.total_cost)}`}`
              : "optimal alignments"}
          </span>
        </div>

        <div className="align-legend">
          <span className="align-move sync">A</span> as the model says
          <span className="align-move log">A</span> done, not in the model there
          <span className="align-move model">A</span> in the model, left out
          {anySilent && deviating.length > 0 && (
            <label className="align-silent-toggle">
              <input type="checkbox" checked={showSilent} onChange={(event) => setShowSilent(event.target.checked)} /> Show the model's silent steps (τ)
            </label>
          )}
        </div>

        {deviating.length === 0 ? (
          <p className="conf-allfit">
            Every path goes through the model step by step: nothing is done besides
            it and nothing left out.
          </p>
        ) : (
          <>
          <ol className="variant-list">
            {deviating.slice(0, shownVariants).map((variant, index) => {
              const share =
                alignments.trace_count > 0
                  ? variant.count / alignments.trace_count
                  : 0;
              return (
                <li className="variant" key={index}>
                  <div className="variant-top">
                    {/* Where some score below 0%, the scores of single paths say nothing anyone can read. */}
                    {!negativeScores && !own && <span className={`conf-pill ${grade(variant.fitness)}`}>{percent(variant.fitness)}</span>}
                    <span
                      className="variant-count"
                      title={alignmentDiagnosticItems(variant.diagnostics).map(([label, value]) => `${label}: ${numberFormat.format(value)}`).join("\n") || undefined}
                    >
                      {numberFormat.format(variant.count)}{" "}
                      <small>
                        {variant.count === 1 ? "case" : "cases"} · {(share * 100).toFixed(1)}% ·{" "}
                        {own ? `${numberFormat.format(differencesIn(variant.moves))} ${differencesIn(variant.moves) === 1 ? "difference" : "differences"}` : `cost ${numberFormat.format(variant.cost)}`}
                      </small>
                    </span>
                  </div>
                  <div className="align-moves">
                    {visibleMoves(variant.moves).map((move, i) => {
                      const name = alignmentMoveLabel(move, data.activities);
                      return (
                        <span
                          key={i}
                          className={`align-move ${move.type}${alignmentMoveIsSilent(move) ? " silent" : ""}`}
                          title={alignmentMoveIsSilent(move) ? "model (silent): τ" : `${move.type}: ${name}`}
                        >
                          {name}
                        </span>
                      );
                    })}
                  </div>
                  {(() => {
                    const alternatives = variant.alternatives ?? variant.optimal_alignments;
                    // One alternative is the alignment shown above: only further ones are worth a fold.
                    return alternatives && alternatives.length > 1 ? (
                      <details className="align-alternatives">
                        <summary>{numberFormat.format(alternatives.length)} equal-optimal alignments (including primary)</summary>
                        {alternatives.map((moves, altIndex) => (
                          <div className="align-moves" key={altIndex}>
                            {visibleMoves(moves).map((move, i) => {
                              const name = alignmentMoveLabel(move, data.activities);
                              const silent = alignmentMoveIsSilent(move);
                              return <span key={i} className={`align-move ${move.type}${silent ? " silent" : ""}`} title={silent ? "model (silent): τ" : `${move.type}: ${name}`}>{name}</span>;
                            })}
                          </div>
                        ))}
                      </details>
                    ) : null;
                  })()}
                </li>
              );
            })}
          </ol>
          <MoreVariants shown={shownVariants} total={deviating.length} onMore={() => setShownVariants((n) => n + VARIANT_PAGE)} />
          </>
        )}
      </section>
      {deviationRows.length > 0 && (
        <Advanced title="How often each step differs" hint={`Counted by the times it was done, ${unalignedCases > 0 ? `in the ${numberFormat.format(alignedCases)} aligned cases` : `in all ${numberFormat.format(alignments.trace_count)} cases`}`}>
          <table className="activity-table deviation-table">
            <thead>
              <tr>
                <th>Step</th>
                <th
                  className="num"
                  title="Synchronous moves: log and model agree on this step"
                >
                  As the model says
                </th>
                <th
                  className="num"
                  title="Log moves: the step was done where the model does not have it"
                >
                  Not in the model there
                </th>
                <th
                  className="num"
                  title="Model moves: the model asks for the step and the case lacks it"
                >
                  Left out
                </th>
              </tr>
            </thead>
            <tbody>
              {deviationRows.map((row) => (
                <tr key={row.activity_name ?? row.activity ?? "unknown"}>
                  <td>{row.activity_name ?? (row.activity === null ? "?" : data.activities[row.activity]?.name ?? "?")}</td>
                  <td className="num">
                    {row.synchronous > 0
                      ? numberFormat.format(row.synchronous)
                      : "·"}
                  </td>
                  <td className="num">
                    {row.log_moves > 0
                      ? numberFormat.format(row.log_moves)
                      : "·"}
                  </td>
                  <td className="num">
                    {row.model_moves > 0
                      ? numberFormat.format(row.model_moves)
                      : "·"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Advanced>
      )}

      {/* The search counters matter for tuning only, so they follow the results. */}
      {(alignments.variant || alignments.alignment_variant || alignments.diagnostics) && (
        <section className="panel conf-panel align-diagnostics">
          <div className="panel-head">
            <h2>Alignment run</h2>
            <span className="panel-meta">{(alignments.variant ?? alignments.alignment_variant)?.replaceAll("_", " ") ?? "legacy export"}</span>
          </div>
          {alignments.diagnostics && (
            <div className="align-diagnostics-grid">
              {alignmentDiagnosticItems(alignments.diagnostics).map(([label, value]) => <span key={label}><strong>{label}</strong>{numberFormat.format(value)}</span>)}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
