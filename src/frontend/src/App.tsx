import { ChangedFileError, openingFailure } from "./changed-file";
import { holdsTableRows, keptUpload } from "./kept-uploads";
import { onPageLogGone, showPageLog } from "./page-log";
import { focusTitle, usePageFocus } from "./page-focus";
import { usePageTitle } from "./page-title";
import { stayPut, useScrollBack } from "./scroll-back";
import { usePrintPage } from "./print-page";
import { readiedTable, readyTableAhead } from "./readied-table";
import {amountsText, fileWithPlainAmounts, readAmounts} from "./csv-amounts";
import {fileWithFilledDown, dittosText, filledDownColumns, filledDownText} from "./csv-filled-down";
import {fileWithSignedDates, signedDatesText} from "./csv-signed-dates";
import {fileWithHandTimes, handTimesText, markHeading} from "./csv-hand-times";
import {fileOfSheetTable, sheetLayoutText} from "./sheet-layout";
import {hasNoTimes, keepRowOrder, rowOrderText} from "./csv-row-order";
import {fileWithJsonCells, jsonCellsText} from "./csv-json-cells";
import {fileWithoutUnknownMarks, unknownMarksText} from "./csv-unknown-marks";
import {dayClocksText, fileWithDayClocks} from "./csv-day-clocks";
import { fileWithPlainDigits, plainDigitsText } from "./csv-digits";
import { fileWithVersionsApart, versionsText } from "./csv-versions";
import { fileWithOldDates, oldDatesText } from "./csv-old-dates";
import { fileWithTimeRanges, timeRangesText } from "./csv-time-ranges";
import { delayedClocksText, fileWithDelayedClocks } from "./csv-delayed-clocks";
import { fileWithRowZones, fileWithRowZonesTurned, keptZones, rememberZones, rowZonesOf, rowZonesText } from "./csv-row-zones";
import { FIRST_ROWS, rowsToGuessBy } from "./csv-guess-rows";
import {datePartsText, fileWithDateParts} from "./csv-date-parts";
import {datevText, fileOfDatev} from "./csv-datev";
import {fileWithOutline, outlineText} from "./csv-outline";
import {fileWithWholeNames, splitNamesText} from "./csv-split-names";
import {codeGroupsText, fileWithCodeGroups} from "./code-groups";
import {fileWithPathParts, pathPartsText} from "./path-parts";
import {fileWithMailDomains, mailDomainsText} from "./mail-domains";
import {fileWithSalesLines, salesLinesText} from "./sales-lines";
import {fileWithConversations, repliesText} from "./reply-threads";
import {fileWithTrips, tripsText} from "./trips";
import {bookingsText, fileWithBookings} from "./bookings";
import {fileWithKindTimes, kindTimesText} from "./kinds-time";
import {fileWithKindCodes, kindCodesText} from "./kind-codes";
import {fileWithoutStepsNotDone, notDoneText} from "./steps-not-done";
import {fileWithoutPlatformLines, platformLinesText} from "./platform-lines";
import {bedMovesText, fileWithBedMoves} from "./bed-moves";
import {fileWithLimitsKept, limitsText} from "./sla-kept";
import {codeWordsText, fileWithCodeWords} from "./code-words";
import {blankStepsText, fileWithBlankStepsNamed} from "./csv-blank-steps";
import {fileWithStatusesSet, statusRowsText} from "./csv-status-rows";
import {fileWithRelativeTimes, relativeTimesText} from "./csv-relative-times";
import {fileWithRunNumbers, runColumn, runNumbersText} from "./csv-run-numbers";
import {clockTimesText, fileWithClockTimes} from "./csv-clock-times";
import {fileWithWrittenChanges, writtenChangesText} from "./csv-written-changes";
import {ReadingsApart} from "./read-apart";
import {fileWithStepTexts, stepTexts, stepTextsText} from "./csv-step-texts";
import {fileWithNumberedSteps, numberedStepsText} from "./csv-numbered-steps";
import {fileWithStepsDown, stepsAcrossText} from "./csv-across";
import {fileWithStepsUntil, stepsUntilText} from "./days-until";
import {openEndsText} from "./csv-open-ends";
import {firstStagesText} from "./csv-first-stages";
import {fileWithNamesApart, fileWithRepeatedColumnsJoined, type RepeatedColumn} from "./csv-repeated";
import { describeFilters, timeFrameWords } from "./filter-summary";
import { mergeLookalikes, mergeLookalikeValues, renameShownStep, renameShownValue, type LookalikeSteps } from "./step-names";
import { CarriedFiltersNotice } from "./components/CarriedFiltersNotice";
import { FilteredFileNotice } from "./components/FilteredFileNotice";
import { filteredFileOf } from "./filtered-files";
import { SavedFilters } from "./components/SavedFilters";
import { nameOwners } from "./owner-key";
import { breakdownFilters, withCondition as withValues, handoverCaseFilters, OWNER_KEY, resourceCaseFilters, type BreakdownFilterRequest } from "./attribute-breakdown";
import { stoppedCasesFiltered } from "./open-cases";
import { withoutFilters, withoutOwnFilters, type CarriedFilters } from "./carry-filters";
import { exportBaseName, isSharedCopy } from "./log-csv";
import { fileNamesNoZone } from "./no-zone";
import { csvNeedsColumnChoice, guessLifecycleColumn, resourceBeside } from "./csv-column-guess";
import {dateOrderOf, dateOrderText, fileWithDatesTurned} from "./csv-date-order";
import { withoutPreamble } from "./csv-preamble";
import { closingOf, closingText, withoutClosing } from "./csv-closing";
import { incompleteRowsText } from "./untimed-rows";
import { UntimedRowsNotice, useLeftOutRows } from "./components/UntimedRowsNotice";
import { SampleFrameChooser } from "./components/SampleFrameChooser";
import { OwnColumnsChooser } from "./components/OwnColumnsChooser";
import { isXesName, narrowedLogFile, narrowedLogOf, narrowedNotice, type NarrowedLog } from "./own-columns";
import { logSampleOf, sampleNotice, sampleOfferLabel, sampledLogFile, sampleShare, SAMPLED_NOTE, samplesLog, tooLargeWords, type LogSample, type MineLimitEstimate, type SampleKind } from "./log-sample";
import { wayOfVariant } from "./variant-steps";
import { activitiesAtDetail, defaultActivityDetail, defaultPathDetail, pathsAtDetail, rareStepsNote, variantStepsOnMap } from "./process-map-detail";
import { TextEncodingNotice } from "./components/TextEncodingNotice";
import { CSV_PICKER_ROLES, CsvColumnPicker, ownColumnRoles, type CsvPickerRole, type PreparedTable } from "./components/CsvColumnPicker";
import { joinedFileChoice, rememberJoinedFile, type JoinedFileChoice } from "./csv-activity-join";
import { chosenColumns, columnsChosenBefore, forgetChosenColumns, forgetLogSetup, isDownload, keepDownload, keepLogSetup, logsLike, pickBefore, setupColumns, setupLike, type ChosenColumns } from "./log-setups";
import { ownColumnCount } from "./lookup-join";
import { ShortenedIdsNotice } from "./components/ShortenedIdsNotice";
import { LogColumnsLine, logColumnRoles, logExportNames, useCsvHeaderNames } from "./components/LogColumnsLine";
import {OriginalLogQueryWorkspace} from "./components/OriginalLogQueryWorkspace";
import { backendFetch } from "./backend-fetch";
import {OriginalLabelSplittingWorkspace} from "./components/OriginalLabelSplittingWorkspace";
import {OriginalFeaturesWorkspace} from "./components/OriginalFeaturesWorkspace";
import {OwnedExactFilterResult,exactFilterRun,type ExactFilterRun} from "./exact-filter-controls";
import {forgetViews, leaveView, viewAgain} from "./kept-views";
import {sourceImportOptions} from "./source-import-options";
import {ExactFilterInspection} from "./components/OriginalLtlFilter";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  type Alignments,
  type AlignmentOptions,
  type DfgAlignmentOptions,
  type EditDistanceOptions,
  type EvaluationOptions,
  type ModelEvaluation,
  type PetriAnalysisOptions,
  type PetriAnalysisResult,
  type EmdOptions,
  type ConceptDriftResult,
  type ProcessTreeAlignmentOptions,
  type DecomposedAlignmentOptions,
  type PetriAntiAlignmentOptions,
  type PetriMultiAlignmentOptions,
  type ProcessTreeReductionOptions,
  DEFAULT_ALIGNMENT_OPTIONS,
  withAlignmentTimeBudget,
  type CaseAttributeStat,
  type Decisions,
  type EventAttributeStat,
  type MineraExport,
  type OcelDiscoveryResult,
  type IncompleteRows,
  type UntimedRows,
} from "./types";
import { modelLayouts } from "./model-layouts";
import { setMapAcross, setMapWidth, useMapAcross } from "./map-direction";
import { useModels } from "./pending-models";
import ModelsPending from "./components/ModelsPending";
import { KeepCommonStepsContext } from "./components/CommonStepsOffer";
import { MainStepsOffer } from "./components/MainStepsOffer";
import { TooManySteps } from "./components/TooManySteps";
import { tooManySteps } from "./finding-help";
import { Sidebar, type SidebarDataset } from "./components/Sidebar";
import { CommandPalette, paletteCommands } from "./components/CommandPalette";
import { askCases, askTables } from "./table-asks";
import { asksForTable } from "./asked-words";
import { NoCasesLeft } from "./components/NoCasesLeft";
import { PanelPicture } from "./components/PanelPicture";
import { PageSections } from "./components/PageSections";
import { Advanced, PageHeader } from "./components/ui";
import { openAtPart } from "./components/PageSections";
import type { OcelOpenThen } from "./ocel-in-short-help";
import { toolById, toolGroup, viewById, VIEWS, VIEW_GROUPS, type ToolId } from "./tools";
import { initialToolFromHash, parseRoute, routeFor, routeHash, sameHash, unknownRoute } from "./routing";
import { fileSizeText, forgetEarlierLog, forgetLastLog, readEarlierLogs, takeEarlierLog, type EarlierLog, indexedDbStore, markTabLog, readLastLog, readLogCases, saveLastLog, saveLogCases, saveLastLogState, savedAgo, tabLogId, UNKEPT_LOG, type LastLog, type LastLogFile } from "./last-log";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Kpis, type KpiBaseline, kpiBaseline } from "./components/Kpis";
import { useMapAmount } from "./components/MapAmounts";
import { useMapWorking } from "./components/MapWorkingHours";
import { droppedEntries, droppedLogFile, pickedFolderLogFile } from "./folder-drop";
import { archiveLogFiles, archiveNote, archiveNoteText, archivePickFile, isZipName, LogChoiceError } from "./zip-archive";
import { filtersWithRenames, followedName, formFiltersFollowing } from "./rename-carry";
import { carriedWithoutFilters } from "./filter-form-seed";
import { withDraft, type FormDraft } from "./form-draft";
import { addressedLog, useLogAddress } from "./log-address";
import { entryOf, entryStep, filterEntry, filtersAt } from "./filter-entries";
import { filterParts, filtersApplied, NO_HISTORY, sameOptions, type FilterHistory, type FilterPart } from "./filter-parts";
import { fileWithPlainNames, withNumberedColumns } from "./csv-headerless";
import { dayRunsText, fileWithDayRuns } from "./csv-day-runs";
import { fileWithStepClocks, stepClocksText } from "./csv-step-clocks";
import { fileOfTablesApart } from "./csv-tables-apart";
import { PASTE_HELP, pastedFile, pastedLogFile, pasteIntoField } from "./pasted-log";
import { fileCaseColumn } from "./csv-file-cases";
import { CUT_OFF, xmlCutOff } from "./broken-files";
import { rolesInFile } from "./column-paths";
import { combinedLogFile, combinedLogOf, combinedNotice, combinedStandIn, eventsOnlyFile, processFiles, standInFiles, type CombinedLog } from "./combined-log";
import { ProcessMap, variantHighlight, type MapDetailsSource, type MapFilterRequest, type MapMode } from "./components/ProcessMap";
import { activityDetails, pathDetails } from "./map-details";
import { ProcessModel } from "./components/ProcessModel";
import { hl7Note, hl7NoteText } from "./hl7-log";
import { programLogBy, programLogNote, programLogNoteText, caseWord } from "./program-log";
import { isObjectCentricFile, jsonPickFile, jsonTableNote, jsonTableNoteText } from "./json-table";
import { fileMended, mendedNote, MendedTable, mendedText, orMended, TOO_MANY_VALUES, tooManyValuesMessage } from "./csv-mended";
import { processPick } from "./program-logs";
import { filePick, fileWithPick, type FilePick, keepLeftOutColumns, leftOutColumns, leftOutText, openableLogFile, rolesOfFile, shownLogName, sourceDisplayName, workbookNote, workbookNoteText, workbookSheetFile } from "./opened-log-file";
import { Conformance } from "./components/Conformance";
import { ReportView } from "./components/ReportView";
import { CompareView } from "./components/CompareView";
import { TablesView } from "./components/TablesView";
import { RemediesView } from "./components/RemediesView";
import { CarriedRemedies } from "./components/RemediesSince";
import { showTimeColumns, timeColumnsOf } from "./time-columns";
import { showCasesOf } from "./cases-again";
import { nameTaken, withColumnChanged, type AddedColumn } from "./added-columns";
import { asCaseAttributes, asEventAttributes, useAddedColumnStats } from "./added-column-stats";
import { AddedColumnsContext, AddedColumnsLine } from "./components/AddedColumns";
import { AddColumnForm } from "./components/AddColumnForm";
import { CaseListDialog } from "./components/CaseListDialog";
import { RulesView } from "./components/RulesView";
import { KeepWholeCases } from "./components/KeepWholeCases";
import { carrySystemMarks, NO_PERSON, setSystemMarks, systemMarksOf } from "./system-work";
import { stillOpenIn } from "./overdue-rows";
import { goneSince } from "./since-export";
import { showStillOpen } from "./still-open";
import { statedOpenInXes } from "./stated-open";
import { openListIn } from "./open-list";
import { watchedIn } from "./watched-until";
import { carryCaseNotes, caseNotesOf, noteMarksOf, setCaseNotes } from "./case-notes";
import { carryReview, mergedReview, reviewOf, reviewProgress, setReview } from "./case-review";
import { partLog, partName, partSetup, peopleIn } from "./part-analysis";
import { keepPartOf, partOf, forgetFiles, gaveWay, keepMyName, keepOpenedFile, myName, savedNow, seenHere, tellHanded, useHanded, withHandedNotes } from "./handover";
import { AnalysisNotice, SaveAnalysisDialog } from "./components/SavedAnalysis";
import { carryEndMarks, carryEndSteps, endMarksOf, followEndMarks, setEndMarks, showEndMarksOf, useShownEndMarks } from "./end-marks";
import { carryCaseRules, caseRulesOf, followRules, setCaseRules, type CaseRule } from "./case-rules";
import { carryCaseTargets, caseTargetsOf, followTargets, setCaseTargets } from "./case-target";
import { askRemedy, followRemedies, remediesOf, setRemedies } from "./remedies";
import { followTables, keepLastTable, lastTable, ownTablesOf, setOwnTables } from "./own-tables";
import { amountPicksWithColumns, choiceWithColumns, columnRenamed, renamedColumns, tablesWithColumns } from "./renamed-columns";
import { FEWEST_STEPS, followPhases, phasesOf, setPhases, usePhases, type Phase } from "./phases";
import { type StepsWith, withStepsOnly } from "./steps-only";
import { filtersWithPhases, putPhases, withCondition } from "./phase-conditions";
import type { CaseCondition } from "./case-conditions";
import { type MapOf, MapOfSwitch, PhaseMap } from "./components/PhaseMap";
import { downloadBlob } from "./download";
import { compareChoice, setCompareChoice, useCompareChoice } from "./compare-choice";
import { followAmountPicks } from "./case-amounts";
import { CELL, pickCell, type PickedCell } from "./compared-cell";
import { keepEarlierLog, otherLogs, wholeFlatCases } from "./flat-cases";
import { addedToOpen, exportsBeside, exportsTogether, fileBefore, keptExports, laterExport } from "./exports-together";
import { holdNewer } from "./components/NewerEvents";
import { forgetHeld, heldBeside, setHeld } from "./held-beside";
import { analysesAmong, analysisBlob, analysisFileName, analysisLog, analysisLogFile, readAnalysisFile, sameLog, type Analysis } from "./analysis-file";
import { keepReportWords, reportWords, titleOfMonth } from "./report-words";
import { inCaseWords, speakOf } from "./spoken";
import { keepWorkCalendar, setWorkingHours, shownCalendar, showWorkCalendar, workingHours } from "./working-hours";
import { brokenGroup, EVERY, HANDS, keptGroup, LOGS, NO_CHOICE, OTHERS, RULES, type CompareChoice } from "./case-groups";
import { reportMapNote } from "./report";
import { Resources } from "./components/Resources";
import { VariantList } from "./components/VariantList";
import { DottedChartView } from "./components/DottedChart";
import { WorkOverTimeView, type WorkSplitRequest } from "./components/WorkOverTime";
import { MapWorkNote, useWorkOnMap } from "./components/MapWorkFocus";
import type { MapFocusRequest, MapWho } from "./work-on-map";
import { CaseLead, CasesLikeContext, OpenCaseContext, ShowCaseOnChartContext, type CaseRequest, type ChartCaseRequest, type OpenCase, type ShowCaseOnChart } from "./components/CaseLink";
import { LogShownContext } from "./components/LogShown";
import { PerformanceSpectrumView } from "./components/PerformanceSpectrum";
import { Batches } from "./components/Batches";
import { TimingDiscovery } from "./components/TimingDiscovery";
import { BehaviorAnalysis } from "./components/BehaviorAnalysis";
import { helpersDone } from "./finding-help";
import { comingTraces, loadedTraces, loadTraces, retainTraces, traceFacts, traceLoad, useHasTimestamps } from "./mine-traces";
import type { Trace } from "./types";
import { networkTieText, type NetworkTieCases } from "./social-network-options";
import { countFiltered } from "./filter-count";
import { durationStartColumn, needsStartColumn, type DurationStartColumn, withDurationStart, likelyStartColumn } from "./start-durations";
import { ActivityTable } from "./components/ActivityTable";
import { Landing, MiningStatusBar } from "./components/Landing";
import { useMineProgress, watchMineProgress } from "./mine-progress";
import { EventLogView } from "./components/EventLogView";
import { EventuallyFollows } from "./components/EventuallyFollows";
import { DfgVariants } from "./components/DfgVariants";
import { DfgDiscovery } from "./components/DfgDiscovery";
import { DfgDataframe } from "./components/DfgDataframe";
import { CorrelationMining } from "./components/CorrelationMining";
import { Filters } from "./components/Filters";
import { askedOfOcel } from "./ocel-repairs";
import { OcelWorkspaceHub } from "./components/OcelWorkspaceHub";
import { OcelIoWorkspace } from "./components/OcelIoWorkspace";
import { RelatedLogsWorkspace } from "./components/RelatedLogsWorkspace";
import { SourceAcquisitionWorkspace } from "./components/SourceAcquisitionWorkspace";
import { StreamingWorkspace } from "./components/StreamingWorkspace";
import { DeclareCheck } from "./components/DeclareCheck";
import { ModelExchangeWorkspace } from "./components/ModelExchangeWorkspace";
import { ProcessCubeWorkspace } from "./components/ProcessCubeWorkspace";
import { TreeGenerationWorkspace } from "./components/TreeGenerationWorkspace";
import { TokenReplayWorkspace } from "./components/TokenReplayWorkspace";
import { PetriAlignmentWorkspace } from "./components/PetriAlignmentWorkspace";
import { WorkflowInputWorkspace } from "./components/WorkflowInputWorkspace";
import { GraphAlignmentWorkspace } from "./components/GraphAlignmentWorkspace";
import { InductiveInputWorkspace } from "./components/InductiveInputWorkspace";
import { ProcessTreeAlignmentWorkspace } from "./components/ProcessTreeAlignmentWorkspace";
import { PetriAntiMultiWorkspace } from "./components/PetriAntiMultiWorkspace";
import { ModelConversionWorkspace } from "./components/ModelConversionWorkspace";
import { MonteCarloWorkspace } from "./components/MonteCarloWorkspace";
import { PlayoutWorkspace } from "./components/PlayoutWorkspace";
import { OriginalDecisionWorkspace } from "./components/OriginalDecisionWorkspace";
import { OriginalDeclareWorkspace } from "./components/OriginalDeclareWorkspace";
import { OriginalLogSkeletonWorkspace } from "./components/OriginalLogSkeletonWorkspace";
import { OriginalFootprintsWorkspace } from "./components/OriginalFootprintsWorkspace";
import { OriginalGeneticMatrixWorkspace } from "./components/OriginalGeneticMatrixWorkspace";
import { OriginalEmbeddingFilterWorkspace } from "./components/OriginalEmbeddingFilterWorkspace";
import { OriginalEmdWorkspace } from "./components/OriginalEmdWorkspace";
import {OriginalBoseWorkspace} from "./components/OriginalBoseWorkspace";
import {OriginalDiscoveryWorkspace} from "./components/OriginalDiscoveryWorkspace";
import { OriginalPetriAnalysisWorkspace } from "./components/OriginalPetriAnalysisWorkspace";
import { OriginalRootCauseWorkspace } from "./components/OriginalRootCauseWorkspace";
import { ToolShortcut } from "./components/ToolShortcut";
import { DISCOVERY_WAYS, INDUCTIVE_WAYS, WORKFLOW_WAYS } from "./discovery-ways";
import { OriginalAnonymizationWorkspace } from "./components/OriginalAnonymizationWorkspace";
import {OriginalQualityWorkspace} from "./components/OriginalQualityWorkspace";
import {OriginalClusteringWorkspace} from "./components/OriginalClusteringWorkspace";
import {OriginalOrganizationalWorkspace} from "./components/OriginalOrganizationalWorkspace";
import {OriginalTemporalWorkspace} from "./components/OriginalTemporalWorkspace";
import {OriginalTimingWorkspace} from "./components/OriginalTimingWorkspace";
import {OriginalTimeAnalysisWorkspace} from "./components/OriginalTimeAnalysisWorkspace";
import {SavedStructuralWorkspace} from "./components/SavedStructuralWorkspace";
import { OriginalEditDistanceWorkspace } from "./components/OriginalEditDistanceWorkspace";
import { OriginalObjectCentricPlayoutWorkspace } from "./components/OriginalObjectCentricPlayoutWorkspace";
import {ActiveMiningSource} from "./components/ActiveMiningSource";
import {acknowledgeMiningRequest, activeDatasetAnalysis, activeMiningSourceText, assertMiningSourceBinding, cancelMiningRequest, classifyMiningJson, isActiveSourceMining, miningSourceDescriptor, miningSourceHash, miningSourceOptions, MiningSourceRequestGate, suggestMiningSourceForm, type ActiveMiningSourceDescriptor, type ActiveSourceMining, type MiningJsonClassification} from "./active-mining-source";
import { requestLogQuerySchema } from "./log-query";
import { EmbeddingSearch } from "./components/EmbeddingSearch";
import { AskLog } from "./components/AskLog";
import { AskModel,PromptChat } from "./components/AskModel";
import { QueryWorkspace } from "./components/QueryWorkspace";
import { AnonymizationWorkspace } from "./components/AnonymizationWorkspace";
import { ClusteringWorkspace } from "./components/ClusteringWorkspace";
import { TransformationHub } from "./components/TransformationHub";
import { CasesLike } from "./components/CasesLike";
import { VisualizationExplain } from "./components/VisualizationExplain";
import { type VisualizationDraft } from "./visualization-explanation";
import { lifecycleStatusState, lifecycleStepsState, oneEventPerStepFilters } from "./lifecycle-steps";
import { LifecycleStatusNotice, LifecycleStepsNotice } from "./components/LifecycleStepsNotice";
import { TextTimesNotice } from "./components/TextTimesNotice";
import { IdSpellingsNotice } from "./components/IdSpellingsNotice";
import { fileWithIdsAlike } from "./csv-id-spellings";
import { WrongColumnsNotice } from "./components/WrongColumnsNotice";
import { UsualOrderNotice } from "./components/UsualOrderNotice";
import { fileInUsualOrder } from "./csv-usual-order";
import { SnapshotsNotice } from "./components/SnapshotsNotice";
import { WorkedSpellsNotice } from "./components/WorkedSpellsNotice";
import { fileWithSpellsTogether } from "./csv-worked-spells";
import { ReadingNotes } from "./components/ReadingNotes";
import { LongNote } from "./components/LongNote";
import { fileWithChangesOnly } from "./csv-snapshots";
import { DoubledRowsNotice } from "./components/DoubledRowsNotice";
import { RowLooksNotice } from "./components/RowLooksNotice";
import { fileWithoutLook, HIDDEN, STRUCK } from "./row-looks";
import { fileWithRowsOnce } from "./csv-doubled-rows";
import { fileWithStepLinesTogether } from "./csv-step-lines";
import { xesWithCaseNames } from "./xes-case-names";
import { xesWithStatusSteps } from "./xes-status-steps";
import { xesStepWordsText, xesInUsualOrder, xesWithStepsTogether, xesWithStepWords } from "./xes-step-marks";
import { CasePartsNotice } from "./components/CasePartsNotice";
import { StepDetailsNotice } from "./components/StepDetailsNotice";
import { fileWithStepDetails, xesWithStepDetails } from "./step-details";
import { IdsAgainNotice } from "./components/IdsAgainNotice";
import { BurstsNotice, PauseSelect } from "./components/PauseNotice";
import { fileWithPartsApart, mayHoldParts, xesWithPartsApart } from "./case-parts";
import { fileWithIdsApart, xesWithIdsApart } from "./ids-again";
import { xesWithPauses } from "./log-pauses";
import { WHOLE_TABLE } from "./csv-visits";
import { caseReadFrom } from "./csv-case-join";
import { fileWithRounds, roundsBy, xesWithRounds } from "./log-rounds";
import { findStartSource } from "./step-durations";
import { StepsApartNotice, StepsTogetherNotice } from "./components/StepsTogetherNotice";
import {fileWithLivedSteps, stepMoment, wholeLifecycle, xesWithLivedSteps} from "./step-lifecycle";
import {fileWithStepsTogether, keepEveryEvent, keepsEveryEvent, keepStepsTogether, stepsReadTogether} from "./csv-step-marks";
import {
  alignModel,
  alignDfg,
  alignEditDistance,
  evaluateModel,
  analyzePetriModel,
  petriAnalysisQuery,
  evaluationQuery,
  evaluateEmd,
  emdQuery,
  alignProcessTree,
  processTreeAlignmentQuery,
  alignDecomposed,
  alignPetriAnti,
  alignPetriMulti,
  reduceProcessTree,
  decomposedAlignmentQuery,
  petriAntiAlignmentQuery,
  petriMultiAlignmentQuery,
  processTreeReductionQuery,
  conceptDriftQuery,
  requestConceptDrift,
  type ConceptDriftOptions,
  type DecisionMiningOptions,
  checkModel,
  decideModel,
  mineActiveDataset,
  MineLimitError,
  requestOcelDiscovery,
  type FilterOptions,
  type TimeFilterMode,
  type CsvOptions,
  type MinerOptions,
  type MineOptions,
  type OcelDiscoveryOptions,
  dropMineAhead,
  startMineAhead,
} from "./api";
import {
  LiveSourceHandback,
  type LiveSourceRollback,
  delimiterForFile,
  delimiterForHeader,
  csvHeaderLine,
  csvDataRows,
  isDelimitedTextName,
  columnNotFoundMessage,
  suggestCsvColumns,
  csvHeaderNames,
  hasActiveFilters,
  leavesOut,
  hasActiveMinerOptions,
  displayedTab,
  initialTab,
  isJsonExport,
  logLifecycles,
  maxEdgeCount,
  countLabel,
  ocelResultHasNoObjects,
  type Tab,
} from "./app-logic";
import { clockDay, dataClock, logSpan, rememberUnnamedZone, UTC_CLOCK, wallInputText, type LogClock, zoneUnnamed } from "./log-clock";
import { keepsOpenOnes, keptFrom, showKeptFrom, showKeptOpen, watchedSpan } from "./watched-span";

/** The choices a file's steps were put together with, as the column picker starts from them. */
/** How `sampleNotice` begins. */
const madeColumns = (made: Omit<JoinedFileChoice, "file" | "roles">) => ({initialJoin: made.join, initialSteps: made.steps, initialStepBy: made.stepBy, initialStepsApart: made.stepsApart, initialNamesTogether: made.namesTogether, initialTook: made.took ?? null, initialStatuses: made.statuses?.columns, initialPause: made.visits?.pause, initialCaseWith: made.caseWith});
/** The file opened at the part of it chosen in the one before, or null where it has no such part. */
/** Round LM-C79: the file a log's steps were read together from, to keep beside it. */
/** Round LM-C93: and the table its columns were chosen on, with the choices. */
const keptTable = (file: File): Partial<Pick<LastLogFile, "table">> => { const joined = joinedFileChoice(file), chosen = joined && chosenColumns(undefined, joined); return chosen ? {table: {file: joined.file, chosen}} : {}; };
const keptApart = (file: File): Partial<Pick<LastLogFile, "apart">> => { const read = stepsReadTogether(file); return read ? {apart: {file: read.apart, pick: filePick(read.apart), text: read.text, ...(read.back ? {back: read.back} : {}), ...(read.pause !== undefined ? {pause: read.pause} : {}), ...(read.roles ? {roles: read.roles} : {})}} : {}; };
const openedWithPart = (file: File, part: FilePick, signal: AbortSignal): Promise<File | null> => openableLogFile(fileWithPick(file, part), signal).catch(() => null);
const hasSomethingCarried = ({filters, setup}: CarriedFilters) => !setup || hasActiveFilters(filters) || hasActiveMinerOptions(filters) || setup.targets.length > 0 || (setup.rules?.length ?? 0) > 0 || (setup.tables?.length ?? 0) > 0 || (setup.remedies?.length ?? 0) > 0 || (setup.phases?.length ?? 0) > 0 || (setup.notes ?? 0) > 0 || (setup.reviewed ?? 0) > 0 || setup.compare !== null;
/** An XES log's attributes, by which a later export of it is told (a table goes by its header). */
const attributeNames = (analysis: MineraExport): string[] => [...new Set([...(analysis.case_attributes ?? []).map((item) => `case:${item.key}`), ...(analysis.event_attributes ?? []).map((item) => item.key)])].sort();
/** Round LM-C76: what the latest log of the same process was set up with, for `log` (its own targets stay). */
function carriedSetup(log: string, columns: readonly string[], steps: readonly string[]): CarriedFilters | null {
  if (isSharedCopy(log)) return null;
  const own = caseTargetsOf(log).length > 0, targets = (from: string) => own ? [] : caseTargetsOf(from), ruled = caseRulesOf(log).length > 0, rules = (from: string) => ruled ? [] : caseRulesOf(from), kept = ownTablesOf(log).length > 0, tables = (from: string) => kept ? [] : ownTablesOf(from), meant = remediesOf(log).length > 0, remedies = (from: string) => meant ? [] : remediesOf(from), phased = phasesOf(log).length > 0, phases = (from: string) => phased ? [] : phasesOf(from), noted = caseNotesOf(log), notes = (from: string) => from === log ? 0 : [...caseNotesOf(from).keys()].filter((id) => !noted.has(id)).length;
  const looked = reviewOf(log), reviewed = (from: string) => from === log ? 0 : [...reviewOf(from)].filter(([id, { who, done }]) => (who || done) && !looked.has(id)).length;
  const like = {columns, steps}, found = setupLike(like, (setup) => setup.filters !== null || setup.compare !== null || targets(setup.log).length > 0 || rules(setup.log).length > 0 || tables(setup.log).length > 0 || remedies(setup.log).length > 0 || phases(setup.log).length > 0 || notes(setup.log) > 0 || reviewed(setup.log) > 0);
  // With nothing set up, the two can still be compared.
  if (!found) { const [other] = logsLike(like, log); return other === undefined ? null : {from: other, filters: {}, setup: {targets: [], compare: null}}; }
  return found && {from: found.log, filters: found.filters ?? {}, setup: {targets: targets(found.log), rules: rules(found.log), tables: tables(found.log), remedies: remedies(found.log), phases: phases(found.log), notes: notes(found.log), reviewed: reviewed(found.log), compare: found.compare}};
}

/** What the models of a big log wait for: its cases, and round NH: what stands out in them, unless a view shows the models. */
const modelsAfter = (data: MineraExport): Promise<void> | null => comingTraces(data)?.then(() => helpersDone() ?? undefined) ?? null;

/** Round LM-C372: a log of up to so many events waits for its cases, and for so long at most. */
const CASES_FIRST_EVENTS = 300_000, CASES_FIRST_MS = 5_000;
const NO_COLUMNS: readonly AddedColumn[] = [];
export default function App() {
  const [exactInspection,setExactInspection] = useState<ExactFilterRun|null>(null);
  const [ownedExactInspection,setOwnedExactInspection] = useState(false);
  const [previousExactSuccess,setPreviousExactSuccess] = useState<ExactFilterRun|null>(null);
  const [data, setData] = useState<MineraExport | null>(null);
  const [ocelResult, setOcelResult] = useState<OcelDiscoveryResult | null>(null);
  // A #/tool/<id> link opens that tool directly; tools need no open log.
  const [tool, setTool] = useState<ToolId | null>(() => initialToolFromHash(typeof window === "undefined" ? "" : window.location.hash));
  const [confirmHome, setConfirmHome] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  /** Round LM-C371: the list of cases asked about, with what was pasted to ask. */
  const [caseList, setCaseList] = useState<{ text?: string } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [pendingSourceFile, setPendingSourceFile] = useState<File | null>(null);
  const [sourceOutcome, setSourceOutcome] = useState<ActiveSourceMining | null>(null);
  const [liveSourceId, setLiveSourceId] = useState<string | null>(null);
  const liveSource = useRef<string | null>(null), sourceGate = useRef(new MiningSourceRequestGate());
  // previousSource: the live backend source this load replaced, handed back if the load fails or is cancelled.
  const sourceRequest = useRef<{controller: AbortController; request_id: string; posted: boolean; previousSource: string | null} | null>(null);
  const liveSourceHandback = useRef(new LiveSourceHandback());
  const ocelRequest = useRef<AbortController | null>(null);
  const [ocelFile, setOcelFile] = useState<File | null>(null);
  // A classic log made from one object type of the open object-centric log (pending while it opens), and once open,
  // the object-centric log it came from, which the sidebar offers to go back to.
  const objectTypeOpen = useRef<{ log: File; parent: File; parentName: string; type: string; then?: OcelOpenThen } | null>(null);
  const [objectTypeParent, setObjectTypeParent] = useState<{ file: File; name: string; type: string; /** Round LM-C314: what is shown of it once it is open. */ then?: OcelOpenThen } | null>(null);
  const [ocelDataset, setOcelDataset] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Round LM-C7: a log the backend refused for its size offers a sample of its cases (shown with that error only).
  // Round LM-C27: an archive or folder whose logs are asked for before one opens.
  const [logChoice, setLogChoice] = useState<LogChoiceError | null>(null);
  const [sampleOffer, setSampleOffer] = useState<{error: string; offers: Array<{label: string; open: () => void}>} | null>(null);
  const pendingSample = useRef<{whole: File; share: number; estimate: MineLimitEstimate; options: MineOptions; kind: SampleKind; frame?: {from: string; to: string}} | null>(null);
  // Round LM-C10: the time frame a refused log's cases are picked by, while it is being chosen.
  // Round LM-C30: the columns the tables beside an event table add, being chosen (after the server refused the log, or from its note).
  // Round LM-C31: the columns of a wide table opened alone, being chosen (after the server refused it, or from its note),
  // and the choice on its way to the open.
  const [ownColumnsChoice, setOwnColumnsChoice] = useState<{whole: File; delimiter: string; estimate?: MineLimitEstimate; error?: string; kept?: readonly string[]; xesActivityAttribute?: string; xesOptions?: CsvOptions; options: MineOptions} | null>(null);
  const pendingColumns = useRef<{whole: File; delimiter: string; keep: number[]; estimate?: MineLimitEstimate; options: MineOptions} | null>(null);
  const [frameChoice, setFrameChoice] = useState<{error: string; whole: File; share: number; estimate: MineLimitEstimate; options: MineOptions; xesActivityAttribute?: string; xesOptions?: CsvOptions} | null>(null);
  /** A CSV whose columns did not match: the load error offers to open it in Source inspector. */
  const [inspectableFile, setInspectableFile] = useState<File | null>(null);
  // A CSV whose header names no case, activity or timestamp column the usual way: the person picks them first.
  const readApart = useRef(new ReadingsApart());
  const [columnChoice, setColumnChoice] = useState<{picked: File; file: File; xesActivityAttribute?: string; xesOptions?: CsvOptions; miningOptions?: MineOptions; skippedLines?: string[]; closing?: readonly string[]; groupTitles?: {groups: string[]; renamed: string[]}; repeated?: RepeatedColumn[];
    /** Round LM-C12: the columns the open log was read with, when its columns are chosen again. */
    initial?: Partial<Record<CsvPickerRole, string>>; alike?: boolean; again?: boolean; tab?: Tab;
    /** Round LM-C58: a change history's choices (its activity's second column, the field read alone), chosen again. */
    initialJoin?: JoinedFileChoice["join"]; initialSteps?: string[]; initialStepBy?: Record<string, string>; initialStepsApart?: boolean; initialNamesTogether?: boolean; initialTook?: JoinedFileChoice["took"]; initialStatuses?: string[]; initialPause?: number; initialCaseWith?: string[];
    /** Round LM-C76: the log whose columns, chosen by hand, these start from; `auto`: it opens with them without asking. */
    before?: string; auto?: boolean} | null>(null);
  const [fontsReady, setFontsReady] = useState(false);
  // The Process map's path detail (0-100%); null opens each log at its default (defaultPathDetail).
  const [pathDetail, setPathDetail] = useState<number | null>(null);
  // The share of activities it shows (most frequent first; 100 shows all).
  const [chosenActivityDetail, setActivityDetail] = useState<number | null>(null);
  const [selectedVariant, setSelectedVariant] = useState<number | null>(null);
  // "Keep only these cases" / "Remove these cases" on a variant: the Filters bar applies it.
  const [variantRequest, setVariantRequest] = useState<{serial: number; paths: string[][]; keep: boolean} | undefined>(undefined);
  const filterVariant = (paths: string[][], keep: boolean) =>
    setVariantRequest((current) => ({serial: (current?.serial ?? 0) + 1, paths, keep}));
  // "Keep cases with it" and the like in the details of a clicked activity or path on the Process map.
  const [mapFilterRequest, setMapFilterRequest] = useState<{serial: number; request: MapFilterRequest} | undefined>(undefined);
  const filterFromMap = (request: MapFilterRequest) => request.kind === "rename" ? renameStep(request.name, request.to) :
    setMapFilterRequest((current) => ({serial: (current?.serial ?? 0) + 1, request}));
  const [dragging, setDragging] = useState(false);
  const [tab, setTab] = useState<Tab>("log");
  // Round LM-C49: a case to open in the Event log, asked for from another view (the dotted chart, Timing, batches).
  const [caseRequest, setCaseRequest] = useState<CaseRequest | null>(null);
  const caseSerial = useRef(0);
  // Round LM-C50: a case marked on the dotted chart from the Event log.
  const [chartCase, setChartCase] = useState<ChartCaseRequest | null>(null);
  // Round LM-C50: Work over time split by a column, asked for from Cases by attribute.
  const [splitRequest, setSplitRequest] = useState<WorkSplitRequest | null>(null);
  // Round LM-C52: a person's or group's work lit on the Process map, asked for from the Resources view.
  const [mapFocus, setMapFocus] = useState<MapFocusRequest | null>(null);
  const reopenTab = useRef<Tab | null>(null);
  const [mining, setMining] = useState(false);
  // The mining_request_id of the load in progress, whose stages the overlay polls (GET /api/mine-progress).
  const [miningRequestId, setMiningRequestId] = useState<string | null>(null);
  const miningProgress = useMineProgress(mining ? miningRequestId : null);
  // What the running load is, for the status bar shown while a log is open: another file, or a re-mine of this one.
  const [miningLabel, setMiningLabel] = useState("Mining the event log…");
  // A mine this tab canceled that still holds the backend's single slot while it stops.
  const [stoppingMine, setStoppingMine] = useState(false);
  // Bumped by every new load: a cancel that settles after a newer load began no longer names the mine in the way.
  const loadEpoch = useRef(0);
  useEffect(() => {if (!stoppingMine || mining) return undefined; return watchMineProgress(null, progress => {if (!progress?.running || !progress.canceling) setStoppingMine(false);});}, [stoppingMine, mining]);
  const [visualizationDraft,setVisualizationDraft]=useState<{generation:number;draft:VisualizationDraft}|null>(null);
  const [discoveryModelDraft,setDiscoveryModelDraft]=useState<{generation:number;file:File;sourceId:string;activityKey?:string;inferLegacyBoundaries?:boolean;method?:string;process?:string}|null>(null);
  // The CSV upload behind the current view, kept so filters can re-mine it.
  // null when the data came from a pre-mined JSON export (not re-minable).
  const [source, setSource] = useState<ActiveMiningSourceDescriptor & {
    delimiter?: string;
    xesActivityAttribute?: string;
    xesOptions?: CsvOptions;
    activities: string[];
    resources: string[];
    lifecycles: string[];
    attributes: EventAttributeStat[];
    caseAttributes: CaseAttributeStat[];
    /** Cases of the unfiltered log (the first open), for "Showing 546 of 1,434 cases". */
    totalCases?: number;
    /** The unfiltered log's overview figures, which a filtered view's KPIs are read against. */
    baseline?: KpiBaseline;
    /** Round LM-C4: the unfiltered log's first and last instant (epoch ms), for the time frame inputs. */
    span?: readonly [number, number] | null;
    /** Round LM-C65: the time frame without the dates far from all the others, once the Event log has found some. */
    nearSpan?: readonly [number, number];
    /**
     * Round LM-C5: the unfiltered log's clock. A filtered log's clock knows only the offsets of the events it kept,
     * so after a time frame of December the log's own first day (October, summer time) read an hour off, and a
     * widened time frame was sent with the wrong offset.
     */
    clock?: LogClock;
    /** Round LM-C5: the CSV rows the first open left out for their time. */
    untimedRows?: UntimedRows;
    /** Round LM-C84: rows left out for an empty case or activity. */
    incompleteRows?: IncompleteRows;
    /** Round LM-C125: the lines under the table that were left out ("Total", "End of report"). */
    closing?: readonly string[];
    /** Round LM-C7: the sample of the cases opened in place of a log too large for the backend. */
    sample?: LogSample;
    /** Round LM-C9: the files a log opened from several was made of. */
    combined?: CombinedLog;
    /** Round LM-C31: the table this log was written from with some of its columns. */
    narrowed?: NarrowedLog;
    /** Round LM-C75: how the log was made, as its notes say it, for a reload and a saved analysis. */
    made?: string[];
    /** The log was opened again from this browser or an analysis: its notes are those kept with it. */
    reopened?: boolean;
    /** Round LM-C73: the file a reload opens (the sample or table with fewer columns, where that is what opened). */
    kept?: File;
    /** Round LM-C12: the file as picked (or joined) and the options it was opened with, to choose its columns again. */
    picked?: File;
    openOptions?: MineOptions;
    /** Round LM-C76: the names of its columns as picked (null: unknown for a log opened again from the browser's copy), those chosen by hand, and the log they were chosen on before. */
    columns?: readonly string[] | null;
    chosen?: ChosenColumns;
    columnsAs?: string;
  } | null>(null);
  // Round MJ: the log whose batches were asked for on the Timeline; its filtered views look for them again.
  const [batchesFor, setBatchesFor] = useState<string | null>(null);
  const [filtersActive, setFiltersActive] = useState(false);
  // The filters of the last applied re-mine (null for a fresh open), and a
  // serial that re-seeds the Filters bar when a notice applies filters.
  const [appliedFilters, setAppliedFilters] = useState<(FilterOptions & MinerOptions) | null>(null);
  // Round LM-C53: the open table's own names for its case, activity, time and resource columns, for the log's downloads.
  const sourceHeader = useCsvHeaderNames(source?.file, source?.options?.delimiter ?? source?.delimiter);
  // Round OC: names given anew leave nothing out: what is told of the whole log stands.
  const partShown = useMemo(() => filtersActive && appliedFilters !== null && leavesOut(appliedFilters), [filtersActive, appliedFilters]);
  const filterWords = useMemo(() => filtersActive && appliedFilters ? describeFilters(appliedFilters) : [], [filtersActive, appliedFilters]);
  // Round LM-C355: of cases cut at the edges of a time frame nothing later is known.
  const wholeSpan = source?.nearSpan ?? source?.span, watched = useMemo(() => { showKeptFrom(filtersActive ? keptFrom(appliedFilters) : null); showKeptOpen(filtersActive && keepsOpenOnes(appliedFilters)); return filtersActive ? watchedSpan(wholeSpan, appliedFilters) : wholeSpan; }, [filtersActive, wholeSpan, appliedFilters]);
  const exportNames = useMemo(() => logExportNames(sourceHeader, source?.options), [sourceHeader, source?.options]);
  // Round LM-C14: the filters of the log open before this one, offered on it.
  const [carriedFilters, setCarriedFilters] = useState<CarriedFilters | null>(null);
  // Round LM-C72: the filters applied before (and after) those shown, to undo a change.
  const [filterHistory, setFilterHistory] = useState<FilterHistory>(NO_HISTORY);
  const [filterSeed, setFilterSeed] = useState<{serial: number; removedLifecycles: string[]; activityWithLifecycle?: boolean; filters?: FilterOptions & MinerOptions; pending?: FilterOptions & MinerOptions}>({serial: 0, removedLifecycles: []});
  // Round LM-C295: the Filters form starts from the filters now applied, with what was set in it and not applied yet on top.
  const formDraft = useRef<FormDraft | null>(null);
  const seedForm = (filters: FilterOptions & MinerOptions) => { const {form, applied: pending} = withDraft(formDraft.current, filters); setFilterSeed(seed => ({serial: seed.serial + 1, removedLifecycles: form.removeLifecycles ?? [], filters: form, pending})); };
  // Counts completed fresh loads (not filter re-mines), so the filter panel starts over only for a new source.
  const [sourceLoadSerial, setSourceLoadSerial] = useState(0);
  // The last log opened in this browser (last-log.ts): a reload opens it again
  // with its filters and view; the start page offers it on a later visit.
  const lastLogStore = useRef(indexedDbStore());
  const [lastLogSaved, setLastLogSaved] = useState<string | null>(null);
  const [reopenable, setReopenable] = useState<LastLog | null>(null);
  const [earlierLogs, setEarlierLogs] = useState<EarlierLog[]>([]);
  const restoring = useRef<LastLog | null>(null), restoreLoad = useRef(false);
  // Round LM-C298: a view's address stands while its log is opened again: it was the start page's until then, and Back asked whether to close the log.
  const [reopening, setReopening] = useState(() => (tabLogId() ?? addressedLog(window.location)?.id ?? null) !== null && parseRoute(window.location.hash).kind === "view");
  // Alignments the backend computed on demand, cached per miner for the current
  // analysis so revisiting a model never refetches. Reset whenever data changes.
  const alignCache = useRef<Record<string, Alignments>>({});
  // Decision mining, deferred and cached the same way.
  const decideCache = useRef<Record<string, Decisions>>({});
  const dfgCache = useRef<Record<string, import("./types").DfgAlignmentResult>>({});
  const editCache = useRef<Record<string, import("./types").EditDistanceResult>>({});
  const processTreeCache = useRef<Record<string, import("./types").ProcessTreeAlignmentResult>>({});
  const decomposedCache = useRef<Record<string, import("./types").DecomposedAlignmentResult>>({});
  const petriAntiCache = useRef<Record<string, import("./types").PetriAntiAlignmentResult>>({});
  const petriMultiCache = useRef<Record<string, import("./types").PetriMultiAlignmentResult>>({});
  const reductionCache = useRef<Record<string, import("./types").ProcessTreeReductionResult>>({});
  const evaluationCache = useRef<Record<string, ModelEvaluation>>({});
  const petriAnalysisCache = useRef<Record<string, PetriAnalysisResult>>({});
  const emdCache = useRef<Record<string, import("./types").EmdResult>>({});
  const conceptDriftCache = useRef<Record<string, ConceptDriftResult>>({});
  // Any result started under an older backend session may still resolve, but
  // must never repopulate caches cleared for the new session.
  const cacheGeneration = useRef(0);
  // Counts imported-model checks. A check replaces only the backend's "imported" net, so it must not invalidate
  // requests in flight for other models (which cacheGeneration would); it scopes every result cache key instead,
  // so a result for the replaced imported net can never be read back.
  const importedModelGeneration = useRef(0);
  const resultCacheScope = () => `${liveSource.current ?? 'offline'}#${importedModelGeneration.current}`;
  const sourceAvailable = source !== null && liveSourceId === source.source_id;
  const clearSourceCaches = () => {cacheGeneration.current += 1; alignCache.current = {}; decideCache.current = {}; dfgCache.current = {}; editCache.current = {}; processTreeCache.current = {}; decomposedCache.current = {}; petriAntiCache.current = {}; petriMultiCache.current = {}; reductionCache.current = {}; evaluationCache.current = {}; petriAnalysisCache.current = {}; emdCache.current = {}; conceptDriftCache.current = {};};
  // Settles once every cancel-mine sent so far has been handled. A new mining POST waits for it, so the backend
  // applies an older load's rollback before the newer load begins (begin_active_mining drops the older rollback).
  const cancelBarrier = useRef<Promise<void>>(Promise.resolve());
  const sendCancel = (requestId: string) => {const rollback = cancelMiningRequest(requestId); cancelBarrier.current = Promise.all([cancelBarrier.current, rollback]).then(() => undefined); return rollback;};
  const abortSourceLoad = () => {sourceGate.current.invalidate(); const previous = sourceRequest.current; sourceRequest.current = null; previous?.controller.abort(); const rollback: Promise<LiveSourceRollback> = previous?.posted ? sendCancel(previous.request_id) : Promise.resolve(undefined); ocelRequest.current?.abort(); ocelRequest.current = null; setMining(false); return {previous, rollback};};
  const handBackLiveSource = (previousSource: string | null | undefined, rollback: Promise<LiveSourceRollback>) => void liveSourceHandback.current.handback(previousSource, rollback, sourceId => {if (sourceRequest.current) return; liveSource.current = sourceId; setLiveSourceId(sourceId);}, () => {if (!sourceRequest.current) previousLogClosed.current();});
  // A cancelled load leaves the previous analysis on screen; the backend restores its session, so it is live again.
  // That holds even once the response was written: the backend keeps the previous session until this page
  // acknowledges the applied response (acknowledgeMiningRequest), sends a request on the new source, or its
  // rollback window (60 s) ends.
  // Only a cancel that stopped a mine the backend was running (canceled: true) leaves a mine stopping; a newer load
  // waits for it itself (waitForCanceledMine), so a cancel that settles after one began changes nothing.
  const cancelSourceLoad = () => {compareNext.current = false; openNext.current = null; setReopening(false); const epoch = loadEpoch.current, {previous, rollback} = abortSourceLoad(); handBackLiveSource(previous?.previousSource, rollback); void rollback.then(outcome => {if (outcome?.confirmed && outcome.canceled !== false && epoch === loadEpoch.current) setStoppingMine(true);});};
  // A failed load: roll the backend back in case it published the session before the response failed to arrive,
  // or the response arrived but could not be applied (it was never acknowledged).
  const failSourceLoad = (pending: {request_id: string; posted: boolean; previousSource: string | null} | null) => {if (pending) handBackLiveSource(pending.previousSource, pending.posted ? sendCancel(pending.request_id) : Promise.resolve(undefined));};
  const beginSourceLoad = () => {setOwnedExactInspection(false); liveSourceHandback.current.supersede(); const previousSource = sourceRequest.current ? sourceRequest.current.previousSource : liveSource.current; abortSourceLoad(); clearSourceCaches(); liveSource.current = null; setLiveSourceId(null); const ticket = sourceGate.current.issue(), controller = new AbortController(); sourceRequest.current = {controller, request_id: ticket.request_id, posted: false, previousSource}; loadEpoch.current += 1; setStoppingMine(false); setMiningRequestId(null); setMining(true); setError(null); return {ticket, controller, cancelsSettled: cancelBarrier.current};};
  useEffect(() => () => {sourceGate.current.invalidate(); const pending = sourceRequest.current; pending?.controller.abort(); if (pending?.posted) void cancelMiningRequest(pending.request_id); ocelRequest.current?.abort();}, []);
  // A run on the imported model is stale once another model has been imported, even though its source is unchanged.
  const importedModelGuard = (miner: string | undefined) => {const generation = importedModelGeneration.current; return () => {if (miner === "imported" && generation !== importedModelGeneration.current) throw new Error("The imported model changed while this request was pending; run it again.");};};

  useEffect(() => {
    document.fonts.ready.then(() => setFontsReady(true));
  }, []);

  // Returns a model's alignments: embedded (CLI exports), cached, or fetched
  // from the backend (server mines defer it). Stable except across data loads.
  const requestAlignment = useCallback(
    async (minerId: string, options: AlignmentOptions = {}, signal?: AbortSignal, progressId?: string): Promise<Alignments> => {
      const effective = { ...DEFAULT_ALIGNMENT_OPTIONS, ...options };
      const cacheKey = `${resultCacheScope()}|${minerId}|${JSON.stringify(effective)}`;
      const embedded = data?.conformance?.[minerId]?.alignments;
      const isDefault =
        effective.variant === DEFAULT_ALIGNMENT_OPTIONS.variant &&
        effective.cost_profile === DEFAULT_ALIGNMENT_OPTIONS.cost_profile &&
        Object.keys(effective).length === 2;
      if (embedded && isDefault) return embedded;
      const cached = alignCache.current[cacheKey];
      if (cached) return cached;
      const generation = cacheGeneration.current, sourceId = liveSource.current;
    assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
      const sameModel = importedModelGuard(minerId);
      // The backend, like the reference, has no time limit by default; the app
      // gives an unset global timeout its own budget so a hard model cannot hang the view.
      // A case that needs more search states than the limit is set aside
      // instead of leaving every other case unaligned (the result lists it).
      const result = await alignModel(minerId, withAlignmentTimeBudget({ ...options, skip_unaligned: true, by_reference: true, ...(progressId ? { progress_id: progressId } : {}) }), signal); assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current); sameModel();
      // A search a time limit stopped may finish on another try (on a less
      // loaded machine, say), so it is not cached and reopening the view asks
      // again. Older servers do not say which bound
      // stopped an exhausted search; those are not cached either.
      if (!(!result.computed && result.exhausted && result.time_limit_reached !== false))
        alignCache.current = { ...alignCache.current, [cacheKey]: result };
      return result;
    },
    [data],
  );

  // Decision mining for a model, fetched on demand and cached like alignments.
  const requestDecisions = useCallback(async (minerId: string, options: DecisionMiningOptions = {}): Promise<Decisions> => {
    const cacheKey = `${resultCacheScope()}|${minerId}|${JSON.stringify(options)}`;
    const cached = decideCache.current[cacheKey];
    if (cached) return cached;
    const generation = cacheGeneration.current, sourceId = liveSource.current;
    assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    const sameModel = importedModelGuard(minerId); const result = await decideModel(minerId, options); assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current); sameModel();
    decideCache.current = { ...decideCache.current, [cacheKey]: result };
    return result;
  }, []);

  const requestDfg = useCallback(async (options: DfgAlignmentOptions = {}) => {
    const key = resultCacheScope() + '|' + JSON.stringify(options);
    if (dfgCache.current[key]) return dfgCache.current[key];
    const generation = cacheGeneration.current, sourceId = liveSource.current;
    assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    const result = await alignDfg(options); assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    dfgCache.current = { ...dfgCache.current, [key]: result };
    return result;
  }, []);
  const requestEditDistance = useCallback(async (reference: File, options: EditDistanceOptions = {}) => {
    const key = `${resultCacheScope()}|${reference.name}|${reference.size}|${reference.lastModified}|${JSON.stringify(options)}`;
    if (editCache.current[key]) return editCache.current[key];
    const generation = cacheGeneration.current, sourceId = liveSource.current;
    assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    const result = await alignEditDistance(reference, options); assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    editCache.current = { ...editCache.current, [key]: result };
    return result;
  }, []);
  const requestEvaluation = useCallback(async (miner: string, options: EvaluationOptions = {}) => {
    const key = `${resultCacheScope()}|${miner}|${evaluationQuery(options)}`;
    const cached = evaluationCache.current[key];
    if (cached) return cached;
    const generation = cacheGeneration.current, sourceId = liveSource.current;
    assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    const sameModel = importedModelGuard(miner); const result = await evaluateModel(miner, options); assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current); sameModel();
    evaluationCache.current = { ...evaluationCache.current, [key]: result };
    return result;
  }, []);
  const requestPetriAnalysis = useCallback(async (options: PetriAnalysisOptions = {}): Promise<PetriAnalysisResult> => {
    const key = resultCacheScope() + '|' + petriAnalysisQuery(options);
    const cached = petriAnalysisCache.current[key];
    if (cached) return cached;
    const generation = cacheGeneration.current, sourceId = liveSource.current;
    assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    const sameModel = importedModelGuard(options.miner); const result = await analyzePetriModel(options); assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current); sameModel();
    petriAnalysisCache.current = { ...petriAnalysisCache.current, [key]: result };
    return result;
  }, []);
  const requestEmd = useCallback(async (reference: File, options: EmdOptions = {}) => {
    const key = `${resultCacheScope()}|${reference.name}|${reference.size}|${reference.lastModified}|${emdQuery(options)}`;
    const cached = emdCache.current[key];
    if (cached) return cached;
    const generation = cacheGeneration.current, sourceId = liveSource.current;
    assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    const result = await evaluateEmd(reference, options); assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    emdCache.current = { ...emdCache.current, [key]: result };
    return result;
  }, []);
  const requestConceptDriftCached = useCallback(async (options: ConceptDriftOptions = {}): Promise<ConceptDriftResult> => {
    const key = resultCacheScope() + '|' + conceptDriftQuery(options);
    const cached = conceptDriftCache.current[key];
    if (cached) return cached;
    const generation = cacheGeneration.current, sourceId = liveSource.current;
    assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    const result = await requestConceptDrift(options); assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    if (generation !== cacheGeneration.current) throw new Error("analysis changed while concept-drift request was pending");
    conceptDriftCache.current = { ...conceptDriftCache.current, [key]: result };
    return result;
  }, []);
  const requestProcessTree = useCallback(async (options: ProcessTreeAlignmentOptions = {}) => {
    const key = resultCacheScope() + '|' + processTreeAlignmentQuery(options);
    if (processTreeCache.current[key]) return processTreeCache.current[key];
    const generation = cacheGeneration.current, sourceId = liveSource.current;
    assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    const result = await alignProcessTree(options); assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    processTreeCache.current = { ...processTreeCache.current, [key]: result };
    return result;
  }, []);
  const requestDecomposed = useCallback(async (miner: string, options: DecomposedAlignmentOptions = {}) => {
    const key = `${resultCacheScope()}|${miner}|${decomposedAlignmentQuery(options)}`;
    if (decomposedCache.current[key]) return decomposedCache.current[key];
    const generation = cacheGeneration.current, sourceId = liveSource.current;
    assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    const sameModel = importedModelGuard(miner); const result = await alignDecomposed(miner, options); assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current); sameModel(); decomposedCache.current = { ...decomposedCache.current, [key]: result }; return result;
  }, []);
  const requestPetriAnti = useCallback(async (miner: string, options: PetriAntiAlignmentOptions = {}) => {
    const key = `${resultCacheScope()}|${miner}|${petriAntiAlignmentQuery(options)}`;
    if (petriAntiCache.current[key]) return petriAntiCache.current[key];
    const generation = cacheGeneration.current, sourceId = liveSource.current;
    assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    const sameModel = importedModelGuard(miner); const result = await alignPetriAnti(miner, options); assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current); sameModel(); petriAntiCache.current = { ...petriAntiCache.current, [key]: result }; return result;
  }, []);
  const requestPetriMulti = useCallback(async (miner: string, options: PetriMultiAlignmentOptions = {}) => {
    const key = `${resultCacheScope()}|${miner}|${petriMultiAlignmentQuery(options)}`;
    if (petriMultiCache.current[key]) return petriMultiCache.current[key];
    const generation = cacheGeneration.current, sourceId = liveSource.current;
    assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    const sameModel = importedModelGuard(miner); const result = await alignPetriMulti(miner, options); assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current); sameModel(); petriMultiCache.current = { ...petriMultiCache.current, [key]: result }; return result;
  }, []);
  const requestReduction = useCallback(async (traceIndex: number, options: ProcessTreeReductionOptions = {}) => {
    const key = `${resultCacheScope()}|${traceIndex}|${processTreeReductionQuery(options)}`;
    if (reductionCache.current[key]) return reductionCache.current[key];
    const generation = cacheGeneration.current, sourceId = liveSource.current;
    assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current);
    const result = await reduceProcessTree(traceIndex, options); assertMiningSourceBinding(sourceId, liveSource.current, generation, cacheGeneration.current); reductionCache.current = { ...reductionCache.current, [key]: result }; return result;
  }, []);

  // Checks an uploaded PNML or BPMN model against the mined log. A new upload
  // replaces the server's cached "imported" net, so its stale alignments and
  // decisions are dropped.
  const requestModelCheck = useCallback(async (file: File, sourceId?: string, activityKey?: string, inferLegacyBoundaries?: boolean) => {
    const generation = cacheGeneration.current, expectedSource = sourceId ?? liveSource.current;
    assertMiningSourceBinding(expectedSource, liveSource.current, generation, cacheGeneration.current);
    const result = await checkModel(file, {sourceId: expectedSource ?? undefined,activityKey,pnmlInferLegacyBoundaries:inferLegacyBoundaries});
    assertMiningSourceBinding(expectedSource, liveSource.current, generation, cacheGeneration.current);
    if (generation !== cacheGeneration.current)
      throw new Error("The active analysis changed during model checking; choose the model again.");
    importedModelGeneration.current += 1;
    alignCache.current = Object.fromEntries(
      Object.entries(alignCache.current).filter(([key]) => !key.includes("|imported|")),
    );
    decideCache.current = Object.fromEntries(
      Object.entries(decideCache.current).filter(([key]) => !key.includes("|imported|")),
    );
    decomposedCache.current = Object.fromEntries(Object.entries(decomposedCache.current).filter(([key]) => !key.includes("|imported|")));
    petriAntiCache.current = Object.fromEntries(Object.entries(petriAntiCache.current).filter(([key]) => !key.includes("|imported|")));
    petriMultiCache.current = Object.fromEntries(Object.entries(petriMultiCache.current).filter(([key]) => !key.includes("|imported|")));
    evaluationCache.current = Object.fromEntries(Object.entries(evaluationCache.current).filter(([key]) => !key.includes("|imported|")));
    petriAnalysisCache.current = {};
    return result;
  }, []);

  const openData = (parsed: MineraExport) => {
    cacheGeneration.current += 1;
    forgetViews(); setData(parsed);
    setOcelResult(null);
    setOcelFile(null);
    setOcelDataset(null);
    alignCache.current = {};
    decideCache.current = {};
    dfgCache.current = {};
    editCache.current = {};
    processTreeCache.current = {};
    decomposedCache.current = {};
    petriAntiCache.current = {};
    petriMultiCache.current = {};
    reductionCache.current = {};
    evaluationCache.current = {};
    petriAnalysisCache.current = {};
    emdCache.current = {};
    conceptDriftCache.current = {};
    setSelectedVariant(null);
    setPathDetail(null); setActivityDetail(null);
    setError(null);
    // The text-times notice re-opens the log as CSV and keeps its view.
    setTab(reopenTab.current ?? initialTab(parsed));
    reopenTab.current = null;
  };

  // Object-centric uploads stay available so the graph projection can be
  // switched without asking the user to upload the same file again.
  const changeOcelModel = useCallback((options: OcelDiscoveryOptions) => {
    if (!ocelFile) return;
    const {ticket, controller} = beginSourceLoad();
    ocelRequest.current = controller;
    setMining(true);
    requestOcelDiscovery(ocelFile, { ...options, summary: true, changing_values: true, under_way: true }, controller.signal)
      .then((result) => {
        if (ocelRequest.current !== controller || !sourceGate.current.accepts(ticket, controller.signal)) return;
        cacheGeneration.current += 1;
        setOcelResult(result);
        setError(null);
      })
      .catch((cause: Error) => {
        if (ocelRequest.current === controller && !controller.signal.aborted) setError(`Could not discover ${options.variant}: ${cause.message}`);
      })
      .finally(() => { if (sourceRequest.current?.controller === controller) {sourceRequest.current = null; ocelRequest.current = null; setMining(false);} });
  }, [ocelFile]);

  // Round LM-C27: an archive or folder of several logs, none clearly the log: one button per log, asked before anything opens.
  const offerLogChoice = (choice: LogChoiceError) => {setError(null); setLogChoice(choice);};
  // Round LM-C27: a folder picked with the folder picker opens by the rules of a dropped one.
  const openFolder = (files: File[]) => {
    if (!files.length) return;
    try {loadFile(pickedFolderLogFile(files));}
    catch (cause) {if (cause instanceof LogChoiceError) offerLogChoice(cause); else setError(`Could not open the folder: ${cause instanceof Error ? cause.message : String(cause)}`);}
  };
  const loadFile = (picked: File, xesActivityAttribute?: string, xesOptions?: CsvOptions, miningOptions?: MineOptions, columnsAs?: string) => {
    reopenTab.current = null;
    // The next log needs the room.
    forgetViews();
    // Round LM-C7: "Open 40% of the cases" passes the whole log here once more, to be sampled before the open.
    const sampling = pendingSample.current?.whole === picked ? pendingSample.current : null;
    pendingSample.current = null;
    // Round LM-C31: "Open with these columns" passes the whole table here once more, to be written with them.
    const narrowing = !sampling && pendingColumns.current?.whole === picked ? pendingColumns.current : null;
    pendingColumns.current = null;
    setOwnColumnsChoice(null);
    setSampleOffer(null);
    const fromObjectType = objectTypeOpen.current?.log === picked ? objectTypeOpen.current : null;
    objectTypeOpen.current = null;
    setObjectTypeParent(fromObjectType ? { file: fromObjectType.parent, name: fromObjectType.parentName, type: fromObjectType.type, ...(fromObjectType.then ? { then: fromObjectType.then } : {}) } : null);
    // Another open replaces a pending restore of the last log.
    if (!restoreLoad.current) { restoring.current = null; restoredCompare.current = null; }
    restoreLoad.current = false;
    const restored = restoring.current;
    setTool(null);
    setColumnChoice(null);
    setLogChoice(null);
    setPendingSourceFile(picked);
    const several = standInFiles(picked);
    setMiningLabel(several ? `Opening ${several.length} files as one log…` : narrowing ? `Opening ${shownLogName(picked.name)} with ${narrowing.keep.length} of its columns…` : sampling ? sampling.kind === "recent" ? `Opening the most recent cases of ${picked.name}…` : `Opening ${Math.round(sampling.share * 100)}% of the cases of ${picked.name}…` : `Opening ${picked.name}…`);
    const {ticket, controller, cancelsSettled} = beginSourceLoad();
    const accepts = () => sourceRequest.current?.controller === controller && sourceGate.current.accepts(ticket, controller.signal);
    let csvHeader: string | null = null, usedDelimiter: string | undefined;
    // The file as opened (decompressed, re-encoded as UTF-8): Source inspector gets this one after a column error.
    let opened: File = picked;
    // Round LM-C91: the file as picked, where its starts and ends were read together as it opened.
    let asPicked: File | null = null;
    // The file and options of the upload, for a sample of its cases should the backend refuse it for its size.
    let posted: {file: File; options: MineOptions} | null = null, sampled: File | null = null, narrowed: File | null = null;
    setInspectableFile(null);
    (async () => {
      // pm4py's OCEL XML/SQLite files are told apart and gzip CSV is
      // decompressed first, so neither reaches the CSV/XES path.
      // Round LM-C9: several files become one log first; from here on that log is the file picked.
      if (several) {
        // Round LM-C372: a saved analysis among them is no table. With this month's export, it opens and the export after it, to be
        // set up the same way; analyses of one log that several people worked on are put together.
        const {analyses, others} = await analysesAmong(several, controller.signal);
        if (!accepts()) return;
        const latest = analyses.at(-1);
        if (latest && !addedToOpen(picked) && analyses.every((analysis) => sameLog(analysis, latest))) {
          const notedHere = caseNotesOf(latest.dataset).size > 0, earlier = analyses.slice(0, -1);
          const before = earlier.map((analysis) => takeNotes(analysis));
          const record = await keptAnalysis(latest);
          if (!accepts()) return;
          openNext.current = others.length > 1 ? combinedStandIn(others) : others[0] ?? null;
          openAnalysis(latest, record, {earlier, noted: notedHere, settled: before.flatMap(({settled}) => settled), given: before.reduce((sum, {given}) => sum + given.length, 0)});
          return;
        }
        // Round LM-C373: the shares of several colleagues come back together.
        if (analyses.length && !others.length && !addedToOpen(picked) && await partsBack(analyses, accepts)) return;
        picked = opened = await combinedLogFile(analyses.length ? [...others, ...analyses.map(analysisLogFile)] : several, controller.signal);
        if (!accepts()) return;
        for (const analysis of analyses) takeNotes(analysis, shownLogName(picked.name));
        setPendingSourceFile(picked);
      } else if (isZipName(picked.name) && !sampling) {
        // Round LM-C73: an analysis saved as a file opens with everything set up on its log.
        const analysis = /\.zip$/i.test(picked.name) ? await readAnalysisFile(picked, controller.signal) : null;
        if (!accepts()) return;
        // Round LM-C372: chosen on Compare it is a log to set beside the open one, read with its own columns.
        if (analysis && compareNext.current) { loadFile(logOfAnalysis(analysis), analysis.xesActivityAttribute, analysis.xesOptions, analysis.miningOptions); return; }
        if (analysis) {
          if (await partsBack([analysis], accepts)) return;
          const record = await keptAnalysis(analysis);
          if (accepts()) openAnalysis(analysis, record);
          return;
        }
        // Round LM-C26: a zip archive opens the log inside it; parts of one export open as one log.
        const files = await archiveLogFiles(picked, controller.signal);
        if (!accepts()) return;
        picked = opened = files.length > 1 ? await combinedLogFile(files, controller.signal) : files[0];
        if (!accepts()) return;
        setPendingSourceFile(picked);
      }
      // Round LM-C76: the sheet, table or list chosen in the last file named like this one, where it has that one, too.
      const part = sampling || narrowing || filePick(picked) ? undefined : pickBefore(picked.name);
      const openedPart = part && await openedWithPart(picked, part, controller.signal);
      if (!accepts()) return;
      if (openedPart) picked = fileWithPick(picked, part);
      // Round MO: a log the backend wrote and still has needs no look through its text (a second for 200 MB).
      const written = keptUpload(picked) !== undefined;
      let file = opened = openedPart ? openedPart : sampling
        ? sampled = await sampledLogFile(picked, sampling.options, sampling.share, sampling.estimate, sampling.kind, sampling.frame)
        : narrowing ? narrowed = await narrowedLogFile(picked, narrowing.delimiter, narrowing.keep, narrowing.estimate, {...xesOptions, xesActivityAttribute, ...narrowing.options} as Record<string, unknown>)
        : written ? picked : await openableLogFile(picked, controller.signal);
      if (!accepts()) return;
      // Round LM-C148: cases without a name get one.
      if (!sampling && !narrowing && !written) file = opened = await xesWithCaseNames(file) ?? file;
      if (!accepts()) return;
      // Round LM-C81: an XES log's own words for a step's start and end ("started", "completed").
      if (!sampling && !narrowing && !written) file = opened = await xesWithStepWords(file);
      if (!accepts()) return;
      // Round LM-C92: an XES log's steps told by their start, pauses and end are read as one step each, as a table's are.
      if (!restored && !sampling && !narrowing && !written && !openedPart && !xesActivityAttribute && !keepsEveryEvent(picked) && !stepsReadTogether(picked)) {
        // Round LM-C189: and events that all have one name, by the state each of them went to.
        const together = await xesWithStatusSteps(file, picked) ?? await xesWithLivedSteps(file, picked);
        if (!accepts()) return;
        if (together) { asPicked = picked; picked = file = opened = keepLeftOutColumns(file, together); }
      }
      // Minera JSON exports open directly; object-centric JSON is discovered
      // through the local backend, and other files are mined as event logs.
      // CSV and TSV uploads take their delimiter from the header line (comma, semicolon, tab or pipe).
      // The first data rows confirm a delimiter other than the name's default when the header alone is ambiguous.
      // A .txt export (Excel's "Unicode Text", database dumps) is a table too, unless it holds XML.
      // Round OD: rows of the table that was open are read as it was, without looking through them again.
      const tableRows = holdsTableRows(picked);
      const textSample = /\.txt$/i.test(file.name) ? await file.slice(0, 1 << 16).text() : null;
      // Round OI: an object-centric CSV is no table of cases.
      let sample = isObjectCentricFile(file) ? null : textSample !== null ? /^\s*</.test(textSample) ? null : textSample : isDelimitedTextName(file.name) && !tableRows ? await file.slice(0, 1 << 16).text() : null;
      // Round LM-C234: DATEV's first line is about the file, and says the year of every date in it.
      const bookings = sample === null || written ? null : await readApart.current.once(file, fileOfDatev, sample, file.size > 1 << 16);
      if (!accepts()) return;
      if (bookings) {
        file = opened = keepLeftOutColumns(file, bookings);
        sample = await file.slice(0, 1 << 16).text();
        if (!accepts()) return;
      }
      // Round LM-C119: a sheet laid out for people and saved as text: remarks beside its table, a block for each case.
      const laidOut = sample === null || written || miningOptions?.miningInputFormat === "table" ? null : await fileOfTablesApart(file, sample) ?? await fileOfSheetTable(file, sample, file.size > 1 << 16);
      if (!accepts()) return;
      if (laidOut) {
        file = opened = keepLeftOutColumns(file, laidOut);
        sample = await file.slice(0, 1 << 16).text();
        if (!accepts()) return;
      }
      // Round LM-C5: a title or "generated on" line above the header (report exports) is left out, so the header
      // names the columns. Round LM-C6: so is a row of group titles over the names (two header rows).
      const preamble = sample === null ? null : await readApart.current.once(file, withoutPreamble, sample, file.size > 1 << 16);
      if (preamble) {
        file = opened = keepLeftOutColumns(file, preamble.file);
        markHeading(file, preamble.skipped);
        sample = await file.slice(0, 1 << 16).text();
        if (!accepts()) return;
      }
      // Round LM-C125: so are the lines under the table: a sum, a count of its rows, "End of report".
      const closed = sample === null || written ? null : await readApart.current.once(file, withoutClosing, sample, file.size > 1 << 16), closing = [...closingOf(file), ...closed?.lines ?? []];
      if (!accepts()) return;
      if (closed) {
        file = opened = keepLeftOutColumns(file, closed.file);
        if (preamble) markHeading(file, preamble.skipped);
        sample = await file.slice(0, 1 << 16).text();
        if (!accepts()) return;
      }
      // Round LM-C72: a table that starts with its first event, no column names above it, has its columns numbered.
      const numbered = sample === null || miningOptions?.miningInputFormat === "table" ? null : await readApart.current.once(file, withNumberedColumns, sample, file.size > 1 << 16);
      if (numbered) {
        file = opened = keepLeftOutColumns(file, numbered);
        sample = await file.slice(0, 1 << 16).text();
        if (!accepts()) return;
      }
      // Round LM-C86: rows broken by a comma or a line break in a text without quotes, and other ways of writing a table.
      const rejoined = sample === null || miningOptions?.miningInputFormat === "table" ? null : await readApart.current.once(file, fileMended, sample, file.size > 1 << 16);
      if (!accepts()) return;
      if (rejoined) {
        file = opened = keepLeftOutColumns(file, rejoined);
        sample = await file.slice(0, 1 << 16).text();
        if (!accepts()) return;
      }
      // Round LM-C63: a case written on the first of its rows only is read on all of them.
      const filledDown = sample === null || miningOptions?.miningInputFormat === "table" ? null : await readApart.current.once(file, fileWithFilledDown, sample, file.size > 1 << 16);
      if (!accepts()) return;
      if (filledDown) {
        file = opened = keepLeftOutColumns(file, filledDown);
        sample = await file.slice(0, 1 << 16).text();
        if (!accepts()) return;
      }
      // Round LM-C82: "Step 1, Date 1, Step 2, Date 2" on one row are events of their own.
      const steps = sample === null || miningOptions?.miningInputFormat === "table" ? null : await readApart.current.once(file, fileWithNumberedSteps, sample, file.size > 1 << 16)
        // Round LM-C90: a column for each day or week, a whole way in one cell, a case in each column.
        ?? await readApart.current.once(file, fileWithStepsDown, sample, file.size > 1 << 16)
        // Round LM-C310: how long until each thing happened, and whether it did, a row for each patient.
        ?? await readApart.current.once(file, fileWithStepsUntil, sample, file.size > 1 << 16);
      if (!accepts()) return;
      if (steps) {
        file = opened = keepLeftOutColumns(file, steps);
        sample = await file.slice(0, 1 << 16).text();
        if (!accepts()) return;
      }
      // Round LM-C89: the fields of a record kept as JSON in a cell ("AuditData", "payload") are columns of their own, and
      // steps told in sentences ("Posted invoice INV-482 …") are read without the values that change in them.
      // Round LM-C104: a log's own download has the columns made of others already; its values are read as in any table, as
      // the file it came from can have the same column names.
      const downloaded = sample !== null && isDownload(csvHeaderNames(csvHeaderLine(sample) ?? "", ","));
      // Round LM-C228: a log read out of a program's tables has its steps; its texts are what the issues are about.
      const addColumns = downloaded || (workbookNote(file) ?? combinedLogOf(file))?.program ? [] : [fileWithoutPlatformLines, fileWithJsonCells, fileWithWrittenChanges, fileWithTrips, fileWithBookings, fileWithKindTimes, fileWithKindCodes, fileWithBedMoves, fileWithoutStepsNotDone, fileWithCodeWords, fileWithLimitsKept, fileWithConversations, fileWithStepTexts, fileWithVersionsApart, fileWithRunNumbers, fileWithWholeNames, fileWithMailDomains, fileWithCodeGroups, fileWithPathParts, fileWithSalesLines, fileWithBlankStepsNamed];
      for (const read of [...(downloaded ? [] : [fileWithOutline, fileWithStatusesSet]), fileWithPlainNames, fileWithoutUnknownMarks, fileWithPlainDigits, ...(downloaded ? [] : [fileWithDelayedClocks, fileWithTimeRanges, fileWithSignedDates]), fileWithOldDates, fileWithHandTimes, ...(downloaded ? [] : [fileWithStepClocks]), ...addColumns, fileWithDateParts, fileWithDayClocks, ...(downloaded ? [] : [fileWithDayRuns]), fileWithClockTimes, fileWithRelativeTimes, ...(downloaded ? [] : [fileWithRowZones])]) {
        const apart = sample === null || miningOptions?.miningInputFormat === "table" ? null : await readApart.current.once(file, read, sample, file.size > 1 << 16);
        if (!accepts()) return;
        if (!apart) continue;
        file = opened = keepLeftOutColumns(file, apart);
        sample = await file.slice(0, 1 << 16).text();
        if (!accepts()) return;
      }
      // Round LM-C60: columns of one name (Jira's "Labels, Labels, Labels") are read as one, their values joined.
      const repeated = sample === null ? null : await readApart.current.once(file, fileWithRepeatedColumnsJoined, sample, file.size > 1 << 16);
      if (!accepts()) return;
      if (repeated) {
        file = opened = keepLeftOutColumns(file, repeated.file);
        sample = await file.slice(0, 1 << 16).text();
        if (!accepts()) return;
      }
      // Round LM-C148: and what is left of one name, or has none, gets one of its own, so that each column can be picked.
      const apartNames = sample === null || miningOptions?.miningInputFormat === "table" ? null : await readApart.current.once(file, fileWithNamesApart, sample, file.size > 1 << 16);
      if (!accepts()) return;
      if (apartNames) {
        file = opened = keepLeftOutColumns(file, apartNames);
        sample = await file.slice(0, 1 << 16).text();
        if (!accepts()) return;
      }
      // Round LM-C64: amounts written for people ("$1,234.50", "1.234,50-", "11 kg") are read as numbers.
      const amounts = sample === null || miningOptions?.miningInputFormat === "table" ? null : await readApart.current.once(file, fileWithPlainAmounts, sample, file.size > 1 << 16);
      if (!accepts()) return;
      if (amounts) {
        file = opened = keepLeftOutColumns(file, amounts);
        sample = await file.slice(0, 1 << 16).text();
        if (!accepts()) return;
      }
      // Round MZ: the columns are chosen, so these readings are not needed again.
      if (miningOptions?.caseColumn) readApart.current.forget();
      csvHeader = tableRows ? csvHeaderLine(await file.slice(0, 1 << 16).text()) : sample === null ? null : csvHeaderLine(sample);
      if (!accepts()) return;
      let options: MineOptions = {...xesOptions, delimiter: sample === null || csvHeader === null ? delimiterForFile(file.name) : delimiterForHeader(file.name, csvHeader, csvDataRows(sample, file.size > 1 << 16)), xesActivityAttribute, ...miningOptions};
      usedDelimiter = options.delimiter;
      // Columns named the way pm4py, Disco or ProM export them open without a trip to Source inspector.
      if (csvHeader !== null && !tableRows && options.miningInputFormat !== "table" && !options.caseColumn && !options.activityColumn && !options.timestampColumn) {
        // Round LM-C76: a table with the columns of one whose columns were chosen by hand is read as that one was; steps
        // put together from several columns are put together again by the picker, which opens the log by itself.
        const names = csvHeaderNames(csvHeader, usedDelimiter ?? ","), before = compareNext.current || ownColumnCount(picked) !== undefined || ownColumnCount(file) !== undefined ? null : columnsChosenBefore(names);
        // Round LM-C112: the rows of cases that come back, where the file starts with the first steps of many.
        const guessRows = await rowsToGuessBy(file, names, csvDataRows(sample ?? "", file.size > 1 << 16, FIRST_ROWS).map(row => csvHeaderNames(row, usedDelimiter ?? ",")), usedDelimiter ?? ",");
        if (!accepts()) return;
        // Round LM-C370: a log of R's bupaR says itself which column is which.
        const said = before || compareNext.current ? undefined : rolesOfFile(file);
        if (said && Object.values(said).every(name => !name || names.includes(name))) {
          const roles = Object.fromEntries(Object.entries(said).filter(([, name]) => name)) as MineOptions;
          options = {...options, ...roles};
          miningOptions = {...miningOptions, ...roles};
        } else if (before && !before.chosen.made) {
          const roles = Object.fromEntries(Object.entries(before.chosen.roles).filter(([, name]) => name)) as MineOptions;
          columnsAs = before.log;
          options = {...options, ...roles};
          miningOptions = {...miningOptions, ...roles};
        } else if (before || !programLogNote(file) && !hl7Note(file) && (stepTexts(file) !== undefined || runColumn(file) !== undefined || csvNeedsColumnChoice(names, guessRows))) {
          // Nothing was posted, so the backend still holds the analysis already open: it stays live while the
          // columns are chosen.
          const pending = sourceRequest.current;
          if (pending?.controller === controller) {
            sourceRequest.current = null;
            setMining(false);
            if (pending.previousSource) {liveSource.current = pending.previousSource; setLiveSourceId(pending.previousSource);}
          }
          setPendingSourceFile(null);
          setError(null);
          // Round LM-C29: columns added from a case or customer table play no role unless picked.
          const own = ownColumnCount(picked) ?? ownColumnCount(file);
          // Round LM-C67: a log to compare with this one starts from this one's columns, where it has them all.
          const like = compareNext.current && source?.options ? Object.fromEntries((["caseColumn", "activityColumn", "timestampColumn", "resourceColumn", "lifecycleColumn"] as const).flatMap(role => source.options![role] ? [[role, source.options![role]!]] : [])) as Partial<Record<CsvPickerRole, string>> : null;
          const header = csvHeaderNames(csvHeader, usedDelimiter ?? ",");
          if (like) Object.assign(like, rolesInFile(like, header, !!jsonTableNote(file)));
          const alike = own === undefined && !!like?.caseColumn && !!like.activityColumn && !!like.timestampColumn && Object.values(like).every(name => header.includes(name));
          const initial = own === undefined ? alike ? like! : undefined : ownColumnRoles(csvHeaderNames(csvHeader, usedDelimiter ?? ","), csvDataRows(sample ?? "", file.size > 1 << 16, 200).map(row => csvHeaderNames(row, usedDelimiter ?? ",")), own, fileCaseColumn(file));
          const made = before?.chosen.made;
          setColumnChoice({picked, file, xesActivityAttribute, xesOptions, miningOptions, skippedLines: preamble?.skipped, closing, groupTitles: preamble?.groups ? {groups: preamble.groups, renamed: preamble.renamed ?? []} : undefined, repeated: repeated?.joined, initial, alike,
            ...(before && made ? {initial: before.chosen.roles, ...madeColumns(made), before: before.log, auto: before.certain} : {})});
          return;
        } else {
          const suggested = suggestCsvColumns(names), resourceColumn = options.resourceColumn ? null : resourceBeside(names, guessRows, suggested);
          options = {...options, ...suggested, ...(resourceColumn ? {resourceColumn} : {})};
        }
        // A lifecycle column under another name (Lebenszyklus, Event type) is found by its start/complete values.
        if (!options.lifecycleColumn && !before) {
          const taken = new Set([options.caseColumn, options.activityColumn, options.timestampColumn, options.resourceColumn, "case_id", "activity", "timestamp", "resource", "case:concept:name", "concept:name", "time:timestamp", "org:resource"].filter((name): name is string => !!name));
          const lifecycle = guessLifecycleColumn(names, csvDataRows(sample ?? "", file.size > 1 << 16, 200).map(row => csvHeaderNames(row, usedDelimiter ?? ",")), taken, options.caseColumn ?? ["case_id", "case:concept:name"].find(name => names.includes(name)));
          if (lifecycle) options = {...options, lifecycleColumn: lifecycle};
        }
      }
      if (csvHeader !== null && sample !== null) {
        const table = await readiedTable({file, picked, options, miningOptions, header: csvHeader, sample, delimiter: usedDelimiter ?? ",", joinSteps: !restored && !sampling && !narrowing}, accepts);
        if (!table || !accepts()) return;
        ({file, options, miningOptions} = table);
        opened = file;
        if (table.asPicked) {asPicked = table.asPicked; picked = table.picked;}
      }
      if ((isObjectCentricFile(file) || isJsonExport(file.name)) && options.miningInputFormat !== "table") {
        const classified: MiningJsonClassification = isObjectCentricFile(file) ? {kind: "ocel"} : classifyMiningJson(activeMiningSourceText(await file.arrayBuffer()));
        if (!accepts()) return;
        if (classified.kind === "offline") {
          setExactInspection(null);
          setSource(null);
          setSourceOutcome(null);
          setPendingSourceFile(null);
          nameOwners(null); openData(classified.data);
          forgetTabLog();
          return;
        } else if (classified.kind === "ocel") {
          ocelRequest.current = controller;
          // Round LM-C312: and as ocpa and the first draft of the standard write it.
          const {log, answer: result} = await askedOfOcel(file, (log) => requestOcelDiscovery(log, { variant: "ocdfg", summary: true, changing_values: true, under_way: true }, controller.signal), controller.signal);
          if (!accepts()) return;
          cacheGeneration.current += 1;
          setData(null);
          setExactInspection(null);
          setOcelResult(result);
          setOcelFile(log);
          setOcelDataset(sourceDisplayName(file));
          setSource(null);
          setSourceOutcome(null);
          setPendingSourceFile(null);
          setFiltersActive(false); setAppliedFilters(null);
          setError(null);
          forgetTabLog();
          return;
        } else {
          options = {...options, ...miningSourceOptions(suggestMiningSourceForm(classified.table)), ...miningOptions, miningInputFormat: "table"};
        }
      }
        options.miningRequestId = ticket.request_id;
        // Only a load that reaches POST /api/mine has progress to poll (not OCEL discovery).
        if (accepts()) setMiningRequestId(ticket.request_id);
        // Round NU: worked out while the log is read; what goes wrong with it is told where it is waited for.
        const hash = miningSourceHash(file);
        void Promise.allSettled([hash]);
        await cancelsSettled;
        if (!accepts()) return;
        posted = {file, options};
        // Posted (so a cancel names it) only once the upload leaves, after any wait for a canceled mine.
        // Round LM-C86: a row further down that had a value too many (above, only the table's start is looked at) is mended.
        const result = await orMended(mineActiveDataset(file, {...options, waitForCanceledMine: true, onPosting: () => {if (sourceRequest.current?.controller === controller) sourceRequest.current.posted = true;}}, controller.signal), file, accepts, controller.signal);
        if (!accepts()) return;
        setExactInspection(exactFilterRun(result) ?? null); setOwnedExactInspection(false); if(exactFilterRun(result))setPreviousExactSuccess(exactFilterRun(result)!);
        const drawn = logSampleOf(sampled), whole = sampled ? drawn?.whole : asPicked ?? picked, joined = combinedLogOf(whole), fewer = narrowedLogOf(narrowed ?? whole), archive = archiveNote(asPicked ?? picked), workbook = sampled || narrowed ? workbookNote(whole) : undefined;
        const made = restored?.made ?? [stepsReadTogether(picked)?.text, rowZonesText(picked), archive && archiveNoteText(archive), workbook && workbookNoteText(workbook), joined && combinedNotice(joined, fewer?.left), joined?.kind === "lines" && programLogNote(file) && programLogNoteText(programLogNote(file)!), joined?.kind === "messages" && hl7Note(file) && hl7NoteText(hl7Note(file)!), mendedNote(asPicked ?? picked) && mendedText(mendedNote(asPicked ?? picked)!), closingText(closing, !!joined || (workbook?.opened.length ?? 0) > 1), fewer && narrowedNotice(fewer, shownLogName(sourceDisplayName(fewer.whole))), drawn && sampleNotice(drawn)].filter((note): note is string => !!note);
        const sha256 = await hash;
        if (!accepts()) return;
        const descriptor = miningSourceDescriptor(file, sha256, options, result), analysis = activeDatasetAnalysis(result), noZone = await fileNamesNoZone(file, options);
        // Round LM-C76: what the log's setup is remembered by: the columns as picked, before any steps were put together.
        const joinedFrom = joinedFileChoice(picked)?.file, header = joinedFrom ? csvHeaderLine(await joinedFrom.slice(0, 1 << 16).text()) : csvHeader;
        const columns = restored ? null : header ? csvHeaderNames(header, usedDelimiter ?? ",") : analysis ? attributeNames(analysis) : null;
        // Round LM-C299: before anything is worked out from its cases, which of them have steps in the file that nobody has done yet.
        const untimed = analysis?.trace_summary?.untimed_rows, spanNow = analysis ? logSpan(analysis) : null, clockNow = analysis ? dataClock(analysis) : undefined;
        const stillOpen = untimed && !untimed.events && untimed.missing > 0 && spanNow && clockNow ? await stillOpenIn(file, options.delimiter ?? ",", options, clockNow, spanNow[1]) : !spanNow ? null : /\.xes(\.gz)?$/i.test(file.name)
          ? await statedOpenInXes(file, [...analysis?.case_attributes ?? [], ...analysis?.event_attributes ?? []].map(({ key }) => key), xesActivityAttribute ?? "concept:name", spanNow[1])
          : await watchedIn(file, options.delimiter ?? ",", options, spanNow[1])
          // Round LM-C357: nor is any over in a file of the open ones alone.
          ?? await openListIn(file, options.delimiter ?? ",", options, spanNow[1], analysis?.activities ?? []);
        if (!accepts()) return;
        const chosen = chosenColumns(miningOptions, joinedFileChoice(picked));
        rememberUnnamedZone(descriptor.source_id, noZone);
        liveSource.current = descriptor.source_id; showPageLog(descriptor.source_id, analysis?.trace_summary?.run_id);
        setLiveSourceId(descriptor.source_id);
        clearSourceCaches();
        showStillOpen(stillOpen);
        nameOwners(options.resourceColumn, [...analysis?.event_attributes ?? [], ...analysis?.case_attributes ?? []].map(({ key }) => key));
        setSource({
          ...descriptor,
          delimiter: options.delimiter,
          xesActivityAttribute,
          xesOptions,
          activities: analysis?.activities.map((a) => a.name) ?? [],
          // Busiest first: a long list shows them before "Show all".
          resources: analysis?.resources?.resources.map((r, index) => ({r, index})).sort((a, b) => b.r.event_count - a.r.event_count || a.index - b.index).map(({r}) => r.name) ?? [],
          lifecycles: analysis ? logLifecycles(analysis) : [],
          attributes: analysis?.event_attributes ?? [],
          caseAttributes: analysis?.case_attributes ?? [],
          totalCases: analysis?.trace_count,
          baseline: analysis ? kpiBaseline(analysis) : undefined,
          span: analysis ? logSpan(analysis) : null,
          clock: analysis ? dataClock(analysis) : undefined,
          untimedRows: analysis?.trace_summary?.untimed_rows,
          incompleteRows: analysis?.trace_summary?.incomplete_rows,
          closing: closing.length ? closing : undefined,
          sample: drawn,
          combined: joined,
          narrowed: fewer,
          picked,
          made,
          reopened: !!restored,
          kept: sampled ?? narrowed ?? picked,
          openOptions: miningOptions,
          columns, chosen, columnsAs,
        });
        setSourceOutcome(isActiveSourceMining(result) ? result : null);
        setPendingSourceFile(null);
        // Round LM-C14: the filters on the log open until now are offered on this one (not on a restore, which applies its own).
        // An offer not taken up nor dismissed on the log before stays for the next one.
        // Round LM-C76: before them, what was set up on the latest log of the same columns and steps, whenever that was.
        // Round LM-C104: the download of a filtered log has been through its filters: only the targets and the comparison are offered on it.
        setCarriedFilters(restored ? null : tableRows ? withoutFilters(analysis && columns ? carriedSetup(shownLogName(file.name), columns, analysis.activities.map((a) => a.name)) : null) : withoutOwnFilters(shownLogName(file.name), (analysis && columns && !compareNext.current ? carriedSetup(shownLogName(file.name), columns, analysis.activities.map((a) => a.name)) : null)
          ?? (source && appliedFilters && (hasActiveFilters(appliedFilters) || hasActiveMinerOptions(appliedFilters))
          ? {from: source.file.name, filters: appliedFilters} : carriedFilters)));
        setFiltersActive(false); setAppliedFilters(null);
        setSourceLoadSerial(serial => serial + 1); setFilterSeed(seed => ({serial: seed.serial, removedLifecycles: []}));
        if (analysis) openData(analysis); else {setData(null); setOcelResult(null); setOcelFile(null); setOcelDataset(null); setTool("active-source"); setError(null);}
        // A sample is kept as itself: the whole log would be refused again on a reload.
        if (analysis) rememberLastLog(restored, sampled ?? narrowed ?? picked, xesActivityAttribute, xesOptions, miningOptions, made); else forgetTabLog();
        // Applied: the backend may now release the previous session it kept for a cancel.
        void acknowledgeMiningRequest(ticket.request_id);
    })()
      // Round LM-C170: an XES file that stops in the middle is told so, not by the line at which the reader gave up.
      .catch(async (cause: Error) => { throw posted && /not well-formed/.test(cause.message) && await xmlCutOff(posted.file) ? new Error(CUT_OFF) : await openingFailure(cause, picked); })
      .catch((cause: Error) => {
        if (accepts() && cause instanceof LogChoiceError) {failSourceLoad(sourceRequest.current); offerLogChoice(cause); return;}
        if (accepts() && cause instanceof MendedTable) {failSourceLoad(sourceRequest.current); loadFile(keepLeftOutColumns(opened, cause.file), xesActivityAttribute, xesOptions, miningOptions, columnsAs); return;}
        // Round LM-C76: a table that does not open with the columns chosen before is asked about the next time.
        if (accepts() && columnsAs !== undefined && !(cause instanceof MineLimitError)) forgetChosenColumns(columnsAs);
        if (accepts()) {if (cause instanceof OwnedExactFilterResult) {setExactInspection(cause.run);setOwnedExactInspection(true);clearSourceCaches();} else failSourceLoad(sourceRequest.current); const message = tooManyValuesMessage(columnNotFoundMessage(cause.message, csvHeader, usedDelimiter), usedDelimiter); const shown = cause instanceof ChangedFileError ? message : `Could not load ${picked.name}: ${message}`; setError(shown); if (message !== cause.message && !TOO_MANY_VALUES.test(cause.message)) setInspectableFile(opened);
          // Round LM-C7: too large for the backend: offer the share of the cases that fits.
          const upload = posted;
          if (cause instanceof MineLimitError && upload && upload.options.miningInputFormat !== "table" && samplesLog(upload.file.name)) {
            const estimate: MineLimitEstimate = {events: cause.estimatedEvents, bytes: cause.estimatedBytes, budgetBytes: cause.memoryBudgetBytes, maxEvents: cause.maxMineEvents, limit: cause.limit};
            const share = sampleShare(estimate);
            // Round PF: in plain words where parts of it are offered; what the offers open is held against the message that stands there.
            let told = shown;
            const {miningRequestId: _request, ...options} = upload.options;
            // Round LM-C8: beside a spread of the cases, the most recent ones (when the log has times to tell them by).
            const offer = (kind: SampleKind) => ({label: sampleOfferLabel(estimate, share ?? 0, kind), open: () => {
              pendingSample.current = {whole: upload.file, share: share ?? 0, estimate, options, kind};
              setError(null);
              loadFile(upload.file, xesActivityAttribute, xesOptions, options);
            }});
            // Round LM-C10: or the cases started in a time frame the user picks.
            const frame = {label: "Choose a time frame…", open: () => setFrameChoice({error: told, whole: upload.file, share: share ?? 0, estimate, options, xesActivityAttribute, xesOptions})};
            // Round LM-C31: a wide table keeps the columns that fit (all its cases and events). Round LM-C32: so does a
            // log joined from an event table and the tables beside it (LM-C30 chose only the added columns, by a
            // rougher plan): the event table's own columns and the added ones are chosen together.
            const wide = estimate.limit !== "max_mine_events" && !logSampleOf(upload.file);
            // Refused again with fewer columns: chosen again from the whole table, by the whole table's refusal.
            const table = narrowedLogOf(upload.file), whole = table?.whole ?? upload.file;
            const joined = !!combinedLogOf(whole)?.lookups?.added.length;
            const own = wide && (table || joined || isXesName(upload.file.name) || (csvHeader !== null && csvHeaderNames(csvHeader, usedDelimiter ?? ",").length >= 6))
              ? [{label: "Choose the columns…", open: () => setOwnColumnsChoice({whole, delimiter: upload.options.delimiter ?? ",", estimate: table?.estimate ?? estimate, error: told, kept: table?.kept, xesActivityAttribute, xesOptions, options})}] : [];
            if (share !== null) told = tooLargeWords(picked.name, estimate, own.length > 0) ?? shown;
            setError(told);
            if (share !== null) setSampleOffer({error: told, offers: [...own, ...(estimate.events ? [offer("spread"), offer("recent"), frame] : [offer("spread"), offer("recent")])]});
          } else if (sampling?.kind === "recent") {
            // The most recent cases could not be told apart (no readable times): the spread of the cases still opens.
            setSampleOffer({error: shown, offers: [{label: sampleOfferLabel(sampling.estimate, sampling.share), open: () => {
              pendingSample.current = {...sampling, kind: "spread"};
              setError(null);
              loadFile(picked, xesActivityAttribute, xesOptions, miningOptions);
            }}]});
          }}
      })
      .finally(() => {if (sourceRequest.current?.controller === controller) {sourceRequest.current = null; ocelRequest.current = null; setMining(false);}});
  };

  // Round OD: cases of the open log as a log of their own: a table's come as its rows, read with the same columns.
  const openCases = (file: File) => {
    if (!source || !holdsTableRows(file)) { loadFile(file); return; }
    const {zones} = keptZones(source.file);
    if (zones) rememberZones(file, zones);
    keepRowOrder(source.file, file);
    loadFile(file, source.xesActivityAttribute, source.xesOptions, sourceImportOptions(source.options));
  };

  // Keeps the log just opened for a reload (a restored one is kept already).
  const lastLogLoads = useRef(0);
  const forgetTabLog = () => { lastLogLoads.current += 1; setLastLogSaved(null); markTabLog(null); };
  const rememberLastLog = (restored: LastLog | null, file: File, xesActivityAttribute?: string, xesOptions?: CsvOptions, miningOptions?: MineOptions, made?: string[]) => {
    setReopenable(null);
    // Until this log is kept, a reload shows the start page (not the log it replaced).
    forgetTabLog();
    const store = lastLogStore.current, load = ++lastLogLoads.current;
    // Round LM-C372: a browser that keeps nothing opens a saved analysis with its filters, too.
    if (!store) { if (restored) setLastLogSaved(restored.id); return; }
    if (restored) { markTabLog(restored.id); setLastLogSaved(restored.id); return; }
    void saveLastLog(store, { file, xesActivityAttribute, xesOptions, miningOptions, pick: filePick(file), made, ...keptApart(file), ...keptTable(file), ...keptZones(file) }).then((id) => {
      if (!id || load !== lastLogLoads.current) return;
      markTabLog(id);
      setLastLogSaved(id);
    });
  };
  // Opens the kept log again, on the view it showed; its filters follow once it is open.
  const keptLogFile = (record: Pick<LastLog, "file" | "pick" | "apart" | "zones" | "table">) => {
    // Round LM-C79: a log whose steps were read together goes back to every event after a reload, too.
    if (record.apart) keepStepsTogether(record.file, {apart: fileWithPick(record.apart.file, record.apart.pick), text: record.apart.text, back: record.apart.back, pause: record.apart.pause, roles: record.apart.roles});
    const file = fileWithPick(record.file, record.pick);
    if (record.zones) rememberZones(file, record.zones);
    if (record.table) rememberJoinedFile(file, {...record.table.chosen.made, file: record.table.file, roles: record.table.chosen.roles});
    return file;
  };
  const restoreLastLog = (record: LastLog) => {
    restoring.current = record;
    restoreLoad.current = true;
    const file = keptLogFile(record);
    restoredCompare.current = record.compare ?? null;
    loadFile(file, record.xesActivityAttribute, record.xesOptions, record.miningOptions);
    const route = record.route ? parseRoute(record.route) : null;
    if (route?.kind === "view") reopenTab.current = route.id as Tab;
  };
  // Round LM-C73: a saved analysis is kept as a log opened before is, then opened as one.
  const restoredCompare = useRef<CompareChoice | null>(null);
  const casesFirst = useRef(false), [casesListed, setCasesListed] = useState(0);
  const keptAnalysis = async (analysis: Analysis): Promise<LastLog> => {
    const store = lastLogStore.current, id = store ? await saveLastLog(store, analysis) : null;
    if (store && id) await saveLastLogState(store, { id, filters: analysis.filters, route: analysis.route, compare: analysis.compare });
    return analysisLog(analysis, id ?? UNKEPT_LOG);
  };
  /** Round LM-C372: its notes with those written here: what came of both, and whether the file was saved here. */
  const takeNotes = (analysis: Analysis, log = analysis.dataset) => {
    const lineage = analysis.lineage ?? [], seen = seenHere(log, lineage), none = new Map();
    const merged = withHandedNotes({notes: caseNotesOf(log), marks: noteMarksOf(log)}, {notes: analysis.notes ?? none, marks: analysis.noteMarks ?? none}, {...seen, by: analysis.by ?? "", me: myName()});
    if (analysis.notes?.size) setCaseNotes(log, merged.notes, merged.marks);
    const {cases, settled, given} = mergedReview(reviewOf(log), analysis.review ?? new Map());
    if (analysis.review?.size) setReview(log, cases);
    keepOpenedFile(log, lineage);
    return {...merged, own: seen.own, settled, given};
  };
  /**
   * Round LM-C373: analyses of some cases of a log that was saved from here: what was noted on them goes into the whole log,
   * which is open or is opened again. False where that log is not here: the part then opens as a log of its own.
   */
  const partsBack = async (parts: readonly Analysis[], accepts: () => boolean): Promise<boolean> => {
    const whole = parts[0].partOf?.log;
    if (!whole || compareNext.current || !parts.every(({partOf: of, lineage = []}) => { const {own, until} = of?.log === whole ? seenHere(whole, lineage) : {own: true, until: null}; return !own && until !== null; })) return false;
    const openNow = source && data && shownLogName(data.dataset) === whole, store = lastLogStore.current;
    let record: LastLog | null = null;
    if (!openNow && store) {
      const last = await readLastLog(store), earlier = last && shownLogName(last.file.name) === whole ? null : (await readEarlierLogs(store)).find(({name}) => shownLogName(name) === whole);
      record = earlier ? await takeEarlierLog(store, earlier.id) : last && shownLogName(last.file.name) === whole ? last : null;
    }
    if (!accepts() || !openNow && !record) return false;
    const had = caseNotesOf(whole).size > 0 || reviewOf(whole).size > 0, sorted = [...parts].sort((a, b) => (a.savedAt ?? 0) - (b.savedAt ?? 0)), latest = sorted.at(-1)!, signed = ({by = ""}: Analysis) => by === myName() ? "" : by;
    const came = sorted.map((part) => takeNotes(part, whole)), all = (of: (each: (typeof came)[number]) => readonly string[]) => [...new Set(came.flatMap(of))];
    tellHanded({log: whole, own: false, at: latest.savedAt ?? null, by: signed(latest), message: latest.message ?? "", taken: all(({taken}) => taken), both: all(({both}) => both), lost: null, had, settled: all(({settled}) => settled), given: all(({given}) => given).length,
      ...(parts.length > 1 ? {with: sorted.slice(0, -1).map((part) => ({by: signed(part), at: part.savedAt ?? null, message: part.message ?? ""}))} : {}), part: {log: whole, cases: latest.partOf!.held, of: latest.partOf!.cases, back: true}});
    if (record) restoreLastLog({...record, route: "#/view/log"});
    else { failSourceLoad(sourceRequest.current); setPendingSourceFile(null); selectView("log"); }
    return true;
  };
  const logOfAnalysis = (analysis: Analysis) => {
    if (analysis.targets.length && !caseTargetsOf(analysis.dataset).length) setCaseTargets(analysis.dataset, analysis.targets);
    if (analysis.columns) keepLogSetup({log: analysis.dataset, columns: analysis.columns, steps: analysis.steps ?? [], chosen: analysis.chosen, filters: analysis.filters, compare: analysis.compare});
    return keptLogFile(analysis);
  };
  const openAnalysis = (analysis: Analysis, record: LastLog, among?: {earlier: readonly Analysis[]; noted: boolean; settled: readonly string[]; given: number}) => {
    const log = analysis.dataset, base = exportBaseName(log, false), had = among?.noted ?? (caseNotesOf(log).size > 0 || reviewOf(log).size > 0), signed = (name?: string) => name && name !== myName() ? name : "";
    // Round LM-C372: what was set up here on the same log is told, not written over without a word.
    const lost = gaveWay({targets: caseTargetsOf(log), rules: caseRulesOf(log), tables: ownTablesOf(log), remedies: remediesOf(log), phases: phasesOf(log), ends: endMarksOf(log), systems: systemMarksOf(log), ...(reportWords(base) ? {report: reportWords(base)!} : {})}, analysis);
    const {own, taken, both, settled, given} = takeNotes(analysis), part = analysis.partOf, earlier = among?.earlier ?? [], others = earlier.length ? [...noteMarksOf(log)].filter(([, {by}]) => by !== undefined).map(([id]) => id) : taken;
    tellHanded({log, own, at: analysis.savedAt ?? null, by: signed(analysis.by), message: analysis.message ?? "", taken: others, both, lost, had, settled: own ? [] : [...new Set([...among?.settled ?? [], ...settled])], given: own ? 0 : given.length + (among?.given ?? 0), ...(part ? {part: {log: part.log, cases: part.held, of: part.cases}} : {}), ...(earlier.length ? {with: earlier.map((other) => ({by: signed(other.by), at: other.savedAt ?? null, message: other.message ?? ""}))} : {})});
    if (part) { keepPartOf(log, part); if (analysis.columns && analysis.miningOptions) keepDownload(log, analysis.columns, Object.fromEntries(Object.entries(analysis.miningOptions).filter(([role, name]) => /Column$/.test(role) && typeof name === "string"))); }
    if (analysis.targets.length) setCaseTargets(log, analysis.targets);
    if (analysis.rules?.length) setCaseRules(log, analysis.rules);
    if (analysis.tables?.length) setOwnTables(log, analysis.tables);
    if (analysis.remedies?.length) setRemedies(log, analysis.remedies);
    if (analysis.phases?.length) setPhases(log, analysis.phases);
    if (analysis.systems && Object.keys(analysis.systems).length) setSystemMarks(log, analysis.systems);
    if (analysis.ends?.length) setEndMarks(log, analysis.ends);
    if (analysis.workingHours) setWorkingHours(analysis.workingHours);
    if (analysis.calendar) keepWorkCalendar(analysis.calendar);
    if (analysis.report) keepReportWords(base, analysis.report);
    if (analysis.unusual) setHeld(log, analysis.unusual);
    // Round LM-C76: the next export of the process is offered this one's setup, on this computer too.
    if (analysis.columns) keepLogSetup({log, columns: analysis.columns, steps: analysis.steps ?? [], chosen: analysis.chosen, filters: analysis.filters, compare: analysis.compare});
    // Where another export opens after it, its filters are for that one: its cases are all wanted, to be compared with.
    casesFirst.current = true;
    restoreLastLog({...record, compare: analysis.compare, ...(openNext.current ? {filters: null} : {})});
  };
  /** Round LM-C372: back to what was set up here before a colleague's file of the log was opened. */
  const takeBack = () => {
    const lost = handed?.lost;
    if (!lost || !handed) return;
    const {log} = handed;
    if (lost.targets) setCaseTargets(log, lost.targets);
    if (lost.rules) setCaseRules(log, lost.rules);
    if (lost.tables) setOwnTables(log, lost.tables);
    if (lost.remedies) setRemedies(log, lost.remedies);
    if (lost.phases) setPhases(log, lost.phases);
    if (lost.ends) setEndMarks(log, lost.ends);
    if (lost.systems) setSystemMarks(log, lost.systems);
    if (lost.report) { keepReportWords(exportBaseName(log, false), lost.report); setReportSerial((serial) => serial + 1); }
    tellHanded({...handed, lost: null});
  };
  const [savingAnalysis, setSavingAnalysis] = useState(false);
  const [askSave, setAskSave] = useState(false);
  const saveAnalysis = async (name: string, message: string, part: boolean | string = false) => {
    if (!source?.kept || !data || savingAnalysis) return;
    const dataset = shownLogName(data.dataset), base = exportBaseName(data.dataset, false);
    setAskSave(false); setSavingAnalysis(true);
    keepMyName(name);
    try {
      const known = partOf(dataset), setup: Analysis = {
        file: source.kept, xesActivityAttribute: source.xesActivityAttribute, xesOptions: source.xesOptions, miningOptions: source.openOptions,
        filters: appliedFilters, route: routeTarget || null, dataset, targets: caseTargetsOf(dataset), rules: caseRulesOf(dataset), tables: ownTablesOf(dataset), remedies: remediesOf(dataset), phases: phasesOf(dataset), systems: systemMarksOf(dataset), ends: endMarksOf(dataset), notes: caseNotesOf(dataset), noteMarks: noteMarksOf(dataset), review: reviewOf(dataset), ...(known ? {partOf: known} : {}), by: myName(), message: message.trim(), steps: source.activities, lineage: savedNow(dataset), workingHours: workingHours(), calendar: shownCalendar(), compare: compareChoice().by === CELL ? null : compareChoice(), report: reportWords(base), unusual: heldBeside(dataset, source.totalCases ?? data.trace_count), pick: filePick(source.kept), made: source.made, ...keptApart(source.kept), ...keptTable(source.kept), ...keptZones(source.kept),
        ...setupColumns(dataset),
      };
      if (!part) { downloadBlob(await analysisBlob(setup), analysisFileName(base)); return; }
      await loadTraces(data);
      const load = traceLoad(data), given = reviewOf(dataset), traces = typeof part === "string" ? loadedTraces(load).filter(({case_id}) => given.get(case_id)?.who === part) : loadedTraces(load);
      if (load.status !== "ready" || !traces.length) throw new Error("the cases could not be loaded. Try it again.");
      const own = partName(known?.log ?? dataset, traces.length), cut = await partLog(data, traces, own, exportNames), {file: _whole, ...rest} = setup;
      downloadBlob(await analysisBlob({...partSetup(rest, {ids: new Set(traces.map(({case_id}) => case_id)), people: peopleIn(data), steps: data.activities.map(({name: step}) => step), name: own, partOf: {log: known?.log ?? dataset, cases: known?.cases ?? source.totalCases ?? traces.length, held: traces.length}}), ...cut}), analysisFileName(exportBaseName(own, false)));
    } catch (cause) {
      setError(`Could not save the analysis: ${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setSavingAnalysis(false);
    }
  };
  const forgetReopenable = () => {
    if (reopenable) { forgetLogSetup(shownLogName(reopenable.file.name)); forgetHeld(reopenable.file.name); forgetFiles(shownLogName(reopenable.file.name)); setCaseNotes(shownLogName(reopenable.file.name), new Map()); setReview(shownLogName(reopenable.file.name), new Map()); }
    setReopenable(null);
    if (lastLogStore.current) void forgetLastLog(lastLogStore.current);
  };
  // Round LM-C72: the logs opened before the last one.
  const reopenEarlier = (id: string) => {
    const store = lastLogStore.current;
    if (store) void takeEarlierLog(store, id).then((record) => { if (record) restoreLastLog(record); else { setError("That log is no longer kept in this browser. Open its file again."); void readEarlierLogs(store).then(setEarlierLogs); } });
  };
  const forgetEarlier = (id: string) => {
    const forgotten = earlierLogs.find((log) => log.id === id);
    if (forgotten) { forgetLogSetup(shownLogName(forgotten.name)); forgetHeld(forgotten.name); forgetFiles(shownLogName(forgotten.name)); setCaseNotes(shownLogName(forgotten.name), new Map()); setReview(shownLogName(forgotten.name), new Map()); }
    setEarlierLogs((logs) => logs.filter((log) => log.id !== id));
    if (lastLogStore.current) void forgetEarlierLog(lastLogStore.current, id);
  };
  // On start: a reload of a tab that had a log open opens it again; otherwise
  // the start page offers the last log. A #/tool link opens only that tool.
  useEffect(() => {
    const store = lastLogStore.current;
    if (!store) { setReopening(false); return; }
    let live = true;
    const linkedTool = initialToolFromHash(window.location.hash) !== null;
    // Round LM-C298: a second tab, or a bookmark, has the log in its address.
    const linked = tabLogId() ? null : addressedLog(window.location), wantedLog = tabLogId() ?? linked?.id ?? null;
    const offered = async () => {
      // Another tab may have opened a log since: this tab's is among the earlier ones then.
      const own = wantedLog, earlier = await readEarlierLogs(store);
      const record = own && !linkedTool && earlier.some((log) => log.id === own) ? await takeEarlierLog(store, own) : await readLastLog(store);
      if (live) setEarlierLogs(await readEarlierLogs(store));
      return record;
    };
    void offered().then((record) => {
      if (live && record?.id !== wantedLog) setReopening(false);
      if (live && linked && record?.id !== linked.id) setError("This address is of a log that is no longer kept in this browser. Open its file again.");
      if (!live || !record) return;
      // Offered on the start page too, should the reopen fail.
      setReopenable(record);
      if (wantedLog === record.id && !linkedTool && !sourceRequest.current && !liveSource.current) restoreLastLog(linked ? { ...record, route: linked.route } : record);
    });
    return () => { live = false; };
    // Once, on start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A restored log re-applies the filters it had once it is open.
  // Until then (restoring set) the kept filters and view are not overwritten.
  useEffect(() => {
    const pending = restoring.current;
    if (!pending || !source || !data || mining || lastLogSaved !== pending.id) return;
    // Round LM-C372: an analysis from elsewhere: all its cases are listed once before its filters leave some out, or the next export has nothing to be compared with.
    if (casesFirst.current && pending.filters && data.event_count <= CASES_FIRST_EVENTS && !wholeFlatCases(wholeId)) {
      const timer = setTimeout(() => { casesFirst.current = false; setCasesListed((count) => count + 1); }, CASES_FIRST_MS);
      return () => clearTimeout(timer);
    }
    casesFirst.current = false;
    if (pending.filters && (hasActiveFilters(pending.filters) || hasActiveMinerOptions(pending.filters))) {
      restoring.current = {...pending, filters: null};
      // The Filters form starts from them, so Apply there keeps them.
      const filters = pending.filters;
      seedForm(filters);
      applyFilters(filters);
      return;
    }
    restoring.current = null;
    // applyFilters reads this render's source.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceLoadSerial, lastLogSaved, source, data, mining, casesListed]);

  // A start/complete log offers one event per step; the Filters bar is
  // re-seeded so its lifecycle chips show what the notice applied.
  const stepsState = source ? lifecycleStepsState(source.lifecycles, appliedFilters) : null;
  // Round LM-C78: a table's step written as two rows, or named as two ("Triage started", "Triage completed"), is read as
  // one with its start beside it: the map counts it once, and Timing still knows how long it takes.
  const canReadTogether = source?.picked && !source.sample && isDelimitedTextName(source.file.name);
  const canReadXesTogether = source?.picked && !source.sample && !source.narrowed && !source.xesActivityAttribute && /\.xes(\.gz)?$/i.test(source.file.name);
  const readXesRewritten = async (rewrite: (file: File, apart: File) => Promise<File>) => {
    const open = source, tab = shownTab;
    if (!open?.picked) return;
    const file = keepLeftOutColumns(open.file, await rewrite(open.file, open.picked));
    if (liveSource.current !== open.source_id) return;
    loadFile(file, undefined, open.xesOptions, open.openOptions);
    reopenTab.current = tab;
  };
  const readStepsTogether = async (steps?: ReadonlyMap<string, readonly [string, string]>) => {
    const open = source, tab = shownTab;
    if (!open?.picked) return;
    if (canReadXesTogether) { await readXesRewritten(async (file, apart) => steps ? xesWithStepsTogether(file, steps, apart) : await xesWithLivedSteps(file, apart, true) ?? file); return; }
    const delimiter = open.options?.delimiter ?? ",", names = csvHeaderNames(csvHeaderLine(await open.file.slice(0, 1 << 16).text()), delimiter), roles = logColumnRoles(names, open.options);
    const {caseColumn: id, activityColumn: step, timestampColumn: time, lifecycleColumn: lifecycle, resourceColumn} = roles;
    if (!id || !step || !time || (!steps && !lifecycle)) return;
    const lived = lifecycle && !steps && wholeLifecycle(open.lifecycles) ? await fileWithLivedSteps(open.file, delimiter, {id, step, time, lifecycle}, open.picked) : null;
    const file = keepLeftOutColumns(open.file, lived ?? await fileWithStepsTogether(open.file, delimiter, {id, step, time, ...(steps ? {steps} : {lifecycle})}, open.picked));
    if (liveSource.current !== open.source_id) return;
    loadFile(file, undefined, undefined, {...Object.fromEntries(Object.entries(open.openOptions ?? {}).filter(([key]) => key !== "lifecycleColumn")), caseColumn: id, activityColumn: step, timestampColumn: time, ...(resourceColumn ? {resourceColumn} : {})});
    reopenTab.current = tab;
  };
  // Round LM-C79: rows an export holds twice, read once; cases whose ids differ in spelling, read as one.
  const readRewritten = async (rewrite: (file: File, delimiter: string, caseColumn: string, apart: File, roles: {activityColumn?: string; timestampColumn?: string}) => Promise<File>) => {
    const open = source, tab = shownTab;
    if (!open?.picked) return;
    const delimiter = open.options?.delimiter ?? ",", names = csvHeaderNames(csvHeaderLine(await open.file.slice(0, 1 << 16).text()), delimiter), roles = logColumnRoles(names, open.options);
    if (!roles.caseColumn) return;
    const file = keepLeftOutColumns(open.file, await rewrite(open.file, delimiter, roles.caseColumn, open.picked, roles));
    if (liveSource.current !== open.source_id) return;
    loadFile(file, undefined, undefined, {...(open.openOptions ?? {}), ...Object.fromEntries(Object.entries(roles).filter(([, name]) => name))});
    reopenTab.current = tab;
  };
  const applyStepFilters = (merge: boolean) => {
    if (!source) return;
    // Round LM-C92: with the pauses and what came before the start, and for XES logs too.
    const moments = source.lifecycles.map(stepMoment);
    if (merge && (canReadTogether || canReadXesTogether) && moments.includes("start") && !moments.includes(null)) { void readStepsTogether(); return; }
    const filters: FilterOptions & MinerOptions = {...(merge ? oneEventPerStepFilters(source.lifecycles) ?? {} : {}), ...(appliedFilters?.addedColumns?.length ? {addedColumns: appliedFilters.addedColumns} : {})};
    seedForm(filters);
    applyFilters(filters);
  };
  // Round LM-C5: periods picked on the Work over time chart become the
  // Filters panel's time frame (the other applied filters stay).
  const keepPeriod = (timeFrom: string, timeTo: string, timeMode: TimeFilterMode) => {
    if (!source) return;
    const filters: FilterOptions & MinerOptions = {...(appliedFilters ?? {}), timeFrom, timeTo, timeMode};
    seedForm(filters);
    applyFilters(filters);
  };
  // Round LM-C235: columns of the reader's own (added-columns.ts), added to the log beside the filters. `form`: the one being changed, or none for a new one.
  const [columnForm, setColumnForm] = useState<{ column?: AddedColumn; suggested?: AddedColumn } | null>(null);
  useEffect(() => setColumnForm(null), [sourceLoadSerial]);
  const addedColumns = appliedFilters?.addedColumns ?? NO_COLUMNS, addedStats = useAddedColumnStats(data && source ? appliedFilters : null, cacheGeneration.current);
  const caseColumns = useMemo(() => source && addedStats.length ? [...source.caseAttributes, ...asCaseAttributes(addedStats)] : source?.caseAttributes ?? [], [source?.caseAttributes, addedStats]);
  const stepColumns = useMemo(() => source && addedStats.length ? [...source.attributes, ...asEventAttributes(addedStats)] : source?.attributes ?? [], [source?.attributes, addedStats]);
  const ownColumnNames = useMemo(() => source ? [...source.attributes.map(({ key }) => key), ...source.caseAttributes.map(({ key }) => `case:${key}`)] : [], [source?.attributes, source?.caseAttributes]);
  const putColumn = (column: AddedColumn, before?: AddedColumn) => {
    setColumnForm(null);
    const filters = appliedFilters ?? {};
    if (before) columnRenamed(before.name, column.name);
    putFilters(before ? withColumnChanged(filters, before.name, column).filters : { ...filters, addedColumns: [...addedColumns, column] });
  };
  const listNameTaken = useCallback((name: string, made: readonly AddedColumn[]) => nameTaken(name, ownColumnNames, [...addedColumns, ...made]) !== null, [ownColumnNames, addedColumns]);
  const columnActions = useMemo(() => source && data ? { columns: addedColumns, busy: mining, onForm: (column?: AddedColumn, suggested?: AddedColumn) => setColumnForm({ column, suggested }), onRemove: (column: AddedColumn) => putFilters(withColumnChanged(appliedFilters ?? {}, column.name, null).filters) } : null, [source, data, appliedFilters, mining]); // eslint-disable-line react-hooks/exhaustive-deps
  // Round LM-C73: the filters set on a step, person or value follow its new name.
  const ownNames = () => ({activities: filterActivities, resources: source?.resources ?? []});
  const withRenames = (renames: Pick<FilterOptions, "renameActivities" | "renameResources" | "renameValues">): FilterOptions & MinerOptions => filtersWithRenames(appliedFilters ?? {}, renames, ownNames()).filters;
  // Round LM-C43: steps written in more than one way, merged under the name used most (the Filters form shows the merge).
  const mergeSteps = (groups: LookalikeSteps[]) => {
    if (!source) return;
    const filters: FilterOptions & MinerOptions = withRenames({renameActivities: mergeLookalikes(appliedFilters?.renameActivities, filterActivities, groups)});
    seedForm(filters);
    applyFilters(filters);
  };
  // Round LM-C43: a step named anew on the Process map or Timing, or merged into another.
  const renameStep = (name: string, to: string) => {
    if (!source) return;
    const filters = withRenames({renameActivities: renameShownStep(appliedFilters?.renameActivities, filterActivities, name, to)});
    seedForm(filters);
    applyFilters(filters);
  };
  // Round LM-C44: resources written in more than one way ("Huber", "huber", "Huber, Anna" beside "Anna Huber"), the same way.
  const mergeResources = (groups: LookalikeSteps[]) => {
    if (!source) return;
    const filters: FilterOptions & MinerOptions = withRenames({renameResources: mergeLookalikes(appliedFilters?.renameResources, source.resources, groups)});
    seedForm(filters);
    applyFilters(filters);
  };
  // Round LM-C44: one resource named anew from the Resources view, or merged into another ("Schulz" into "Anna Schulz").
  const renameResource = (name: string, to: string) => {
    if (!source) return;
    const filters: FilterOptions & MinerOptions = withRenames({renameResources: renameShownStep(appliedFilters?.renameResources, source.resources, name, to)});
    seedForm(filters);
    applyFilters(filters);
  };
  // Round LM-C235: the words of an added column are its own to change; what it took from another column is named anew there.
  const renamedInColumn = (key: string, named: (value: string) => string, inSource: (key: string) => void): boolean => {
    const column = addedColumns.find(({ name }) => name === key);
    if (!column) return false;
    if (column.kind === "rules") putColumn({ ...column, rules: column.rules!.map((rule) => ({ ...rule, value: named(rule.value) })), ...(column.otherwise ? { otherwise: named(column.otherwise) } : {}) }, column);
    else if (column.key) inSource(column.key.replace(/^case:(?=.)/, ""));
    return true;
  };
  // Round LM-C45: another column's values written in more than one way ("Nord", "nord"), merged from Cases by attribute.
  const mergeValues = (key: string, groups: LookalikeSteps[]) => {
    if (renamedInColumn(key, (value) => { const group = groups.find(({ names }) => names.includes(value)); return group ? group.target : value; }, (from) => mergeValues(from, groups))) return;
    if (key === OWNER_KEY) { mergeResources(groups); return; }
    if (!source) return;
    const filters: FilterOptions & MinerOptions = withRenames({renameValues: mergeLookalikeValues(appliedFilters?.renameValues, key, groups)});
    seedForm(filters);
    applyFilters(filters);
  };
  // Round LM-C45: one value named anew from Cases by attribute, or merged into another ("N" into "Nord").
  const renameValue = (key: string, value: string, to: string) => {
    if (renamedInColumn(key, (own) => own === value ? to : own, (from) => renameValue(from, value, to))) return;
    if (key === OWNER_KEY) { renameResource(value, to); return; }
    if (!source) return;
    const filters: FilterOptions & MinerOptions = withRenames({renameValues: renameShownValue(appliedFilters?.renameValues, key, value, to)});
    seedForm(filters);
    applyFilters(filters);
  };
  // A log whose transitions are statuses (BPIC 2013) offers steps named by
  // activity and status instead.
  const statusState = source && !stepsState ? lifecycleStatusState(source.lifecycles, appliedFilters) : null;
  const applyStatusNames = (named: boolean) => {
    if (!source) return;
    setFilterSeed(seed => ({serial: seed.serial + 1, removedLifecycles: [], activityWithLifecycle: named}));
    applyFilters({...(named ? {activityWithLifecycle: true} : {}), ...(addedColumns.length ? {addedColumns: [...addedColumns]} : {})});
  };
  // With steps named by status, the Filters bar offers those names (the
  // log's own activities would match no event).
  // Round LM-C43: the names before any rename (the renamed ones offered as their old names too).
  const filterActivities = source && appliedFilters?.activityWithLifecycle && data
    ? [...new Set([...data.activities.map(a => a.name), ...(appliedFilters.removeActivities ?? []), ...(appliedFilters.renameActivities ?? []).map(([from]) => from)])]
    : source?.activities ?? [];

  const loadSample = () => {
    // The CSV mines like an upload, so filters, exports and every view work on it.
    loadSampleFile("sample_event_log.csv", "text/csv");
  };

  const loadOcelSample = () => {
    loadSampleFile("sample-shop.json", "application/json");
  };

  // Round LM-C351: a log with something wrong in it, so that the first one opened has something to say
  // (scripts/make-start-samples.py makes it and the shop's).
  const loadClaimsSample = () => {
    // Its columns are known: a sample that asks about them first is no quick look.
    loadSampleFile("sample-claims.csv", "text/csv", { caseColumn: "Claim", activityColumn: "Step", timestampColumn: "Time", resourceColumn: "Done by" });
  };
  const loadSampleFile = (name: string, type: string, columns?: MineOptions) => {setMiningLabel("Opening the sample…"); const {ticket, controller} = beginSourceLoad(); backendFetch(`${import.meta.env.BASE_URL}${name}`, {signal: controller.signal}).then(response => {if (!response.ok) throw new Error("sample not found"); return response.arrayBuffer();}).then(bytes => {if (sourceGate.current.accepts(ticket, controller.signal)) loadFile(new File([bytes], name, {type}), undefined, undefined, columns);}).catch(cause => {if (sourceGate.current.accepts(ticket, controller.signal)) setError(`Could not load ${name}: ${cause instanceof Error ? cause.message : String(cause)}`);}).finally(() => {if (sourceRequest.current?.controller === controller) {sourceRequest.current = null; setMining(false);}});};

  // Re-mines the original upload with the given filters and miner settings,
  // keeping the active tab. Always mines from source.file so nothing compounds.
  // Round LM-C41: the case duration bounds count from each case's first step start on a log with a start column, as
  // Timing's bands and the Event log measure it (the column read once per log, from the cases shown, loaded if need be).
  // Round LM-C42: a path's wait bounds likewise count to the next step's start.
  const durationStarts = useRef(new Map<string, DurationStartColumn | null>());
  const historyLog = source ? `${source.sha256}\u0000${source.file.name}\u0000${sourceLoadSerial}` : "";
  const sourceId = source ? `${source.sha256}\u0000${source.file.name}\u0000${JSON.stringify(sourceImportOptions(source.options))}` : "";
  const readDurationStart = (id: string, shown: MineraExport) => loadTraces(shown).then(() => {
    const traces = loadedTraces(traceLoad(shown));
    const column = durationStartColumn(traces);
    if (traces.length) durationStarts.current.set(id, column);
    return column;
  }, () => null);
  // Round LM-C298: the filters being applied, for the browser's history (filter-entries.ts).
  const askedFilters = useRef<(FilterOptions & MinerOptions) | null>(null);
  const applyFilters = (filters: FilterOptions & MinerOptions, step?: "undo" | "redo") => {
    if (!source) return;
    askedFilters.current = filters;
    const known = durationStarts.current.get(sourceId);
    if (!needsStartColumn(filters) || known !== undefined || !data) {
      applyFiltersNow(withDurationStart(filters, known ?? null), step);
      return;
    }
    // Stop, or another log opened meanwhile, invalidates the ticket.
    const ticket = sourceGate.current.issue();
    setMining(true); setError(null);
    setMiningLabel(`Reading when each step started in ${shownLogName(source.file.name)}…`);
    readDurationStart(sourceId, data).then((column) => { if (sourceGate.current.accepts(ticket)) applyFiltersNow(withDurationStart(filters, column), step); });
  };
  // Round LM-C233: what the Filters panel asks for, counted as it would be applied.
  const countFilters = async (filters: FilterOptions & MinerOptions, signal: AbortSignal) => {
    const followed = formFiltersFollowing(filters, appliedFilters ?? {}, ownNames());
    const known = durationStarts.current.get(sourceId);
    const column = !needsStartColumn(followed) ? null : known !== undefined ? known : data ? await readDurationStart(sourceId, data) : null;
    return signal.aborted ? null : countFiltered(withDurationStart(followed, column), signal);
  };
  const applyFiltersNow = (filters: FilterOptions & MinerOptions, step?: "undo" | "redo") => {
    if (!source) return;
    const before = appliedFilters ?? {}, log = historyLog;
    setMiningLabel(`Applying the new settings to ${shownLogName(source.file.name)}…`);
    // Only the import settings carry over; filters and miner settings come
    // entirely from this request, so Reset ({}) really clears them.
    const original = source, {ticket, controller, cancelsSettled} = beginSourceLoad(), options: MineOptions = {...sourceImportOptions(original.options), ...filters, miningRequestId: ticket.request_id};
    setMiningRequestId(ticket.request_id);
    const accepts = () => sourceGate.current.accepts(ticket, controller.signal) && sourceRequest.current?.controller === controller;
    cancelsSettled
      .then(() => {
        if (!accepts()) return null;
        return mineActiveDataset(original.file, {...options, waitForCanceledMine: true, onPosting: () => {if (sourceRequest.current?.controller === controller) sourceRequest.current.posted = true;}}, controller.signal);
      })
      .then((result) => {
        if (result === null || !accepts()) return;
        setExactInspection(exactFilterRun(result) ?? null); setOwnedExactInspection(false); if(exactFilterRun(result))setPreviousExactSuccess(exactFilterRun(result)!);
        const descriptor = miningSourceDescriptor(original.file, original.sha256, options, result), answer = activeDatasetAnalysis(result);
        // Round LM-C163: the same file, whatever is kept of it.
        rememberUnnamedZone(descriptor.source_id, zoneUnnamed(original.source_id));
        // Round NN: filters shown before (undone, or taken off again) show the view of then, with all that is known of its cases.
        leaveView(log, before, data);
        const analysis = answer && !isActiveSourceMining(result) ? viewAgain(log, filters, answer) : answer;
        liveSource.current = descriptor.source_id; setLiveSourceId(descriptor.source_id); showPageLog(descriptor.source_id, analysis?.trace_summary?.run_id);
        setSource({...original, ...descriptor}); setSourceOutcome(isActiveSourceMining(result) ? result : null);
        setFiltersActive(hasActiveFilters(filters) || hasActiveMinerOptions(filters)); setAppliedFilters(filters); setCarriedFilters(null);
        // Round LM-C109: the rules and targets set on a step follow its new name, as the filters do.
        if (JSON.stringify(before.renameActivities ?? []) !== JSON.stringify(filters.renameActivities ?? [])) {
          const name = shownLogName(original.file.name), follow = (step: string) => followedName(step, before.renameActivities, filters.renameActivities, original.activities);
          const rules = caseRulesOf(name), targets = caseTargetsOf(name), ruled = followRules(rules, follow), held = followTargets(targets, follow);
          if (ruled !== rules) setCaseRules(name, ruled);
          if (held !== targets) setCaseTargets(name, held);
          const tables = ownTablesOf(name), led = followTables(tables, follow);
          if (led !== tables) setOwnTables(name, led);
          const remedies = remediesOf(name), meant = followRemedies(remedies, follow);
          if (meant !== remedies) setRemedies(name, meant);
          const phases = phasesOf(name), phased = followPhases(phases, follow);
          if (phased !== phases) setPhases(name, phased);
          const ends = endMarksOf(name), named = followEndMarks(ends, follow);
          if (named !== ends) setEndMarks(name, named);
        }
        // Round LM-C236: what is set by a column of the reader's own follows its name too.
        const columnsNamed = renamedColumns(before.addedColumns, filters.addedColumns);
        if (columnsNamed.size) {
          const name = shownLogName(original.file.name), tables = ownTablesOf(name), led = tablesWithColumns(tables, columnsNamed), last = lastTable(name);
          if (led !== tables) setOwnTables(name, led);
          if (last) keepLastTable(name, tablesWithColumns([last], columnsNamed)[0]);
          setCompareChoice(choiceWithColumns(compareChoice(), columnsNamed));
          followAmountPicks((picks) => amountPicksWithColumns(picks, columnsNamed));
        }
        setFilterHistory(history => filtersApplied(history, log, before, filters, step));
        clearSourceCaches(); setData(analysis); if (!analysis) setTool("active-source");
        // The re-mine replaced the server session, so cached on-demand
        // results belong to the previous analysis.
        alignCache.current = {};
        decideCache.current = {};
        dfgCache.current = {};
        editCache.current = {};
        processTreeCache.current = {};
        decomposedCache.current = {};
        petriAntiCache.current = {};
        petriMultiCache.current = {};
        reductionCache.current = {};
        evaluationCache.current = {};
        petriAnalysisCache.current = {};
        emdCache.current = {};
        conceptDriftCache.current = {};
        setSelectedVariant(null);
        setPathDetail(null); setActivityDetail(null);
        setError(null);
        void acknowledgeMiningRequest(ticket.request_id);
      })
      .catch((cause: Error) => {if (sourceGate.current.accepts(ticket, controller.signal)) {if (cause instanceof OwnedExactFilterResult) {setExactInspection(cause.run);setOwnedExactInspection(true);clearSourceCaches();} else if (sourceRequest.current?.controller === controller) failSourceLoad(sourceRequest.current); setError(`Could not filter ${original.file.name}: ${cause.message}`);}})
      .finally(() => {if (sourceRequest.current?.controller === controller) {sourceRequest.current = null; setMining(false);}});
  };
  // Round LM-C148: a log the server let go (it was started again, or large logs were opened in other tabs) is opened
  // again as it was, once the page is looked at. Two tabs that keep pushing each other out are left alone.
  const reopened = useRef(0), goneLog = useRef<() => void>(() => {});
  goneLog.current = () => {
    if (!source || !data || mining || document.visibilityState === "hidden" || Date.now() - reopened.current < 30_000) return;
    reopened.current = Date.now();
    applyFilters(appliedFilters ?? {});
    setMiningLabel(`Opening ${shownLogName(source.file.name)} again: the server had let it go…`);
  };
  useEffect(() => {
    let waiting = false;
    const look = () => { if (waiting && document.visibilityState !== "hidden") { waiting = false; goneLog.current(); } };
    onPageLogGone(() => { waiting = true; look(); });
    document.addEventListener("visibilitychange", look);
    return () => { onPageLogGone(null); document.removeEventListener("visibilitychange", look); };
  }, []);
  // Round LM-C72: one filter taken off, or the last change undone or done again.
  const putFilters = (filters: FilterOptions & MinerOptions, step?: "undo" | "redo") => { seedForm(filters); applyFilters(filters, step); };
  const ownHistory = filterHistory.log === historyLog ? filterHistory : NO_HISTORY;
  const undoTo = ownHistory.past.at(-1), redoTo = ownHistory.future.at(-1);
  const stepFilters = useRef<(step: "undo" | "redo") => boolean>(() => false);
  stepFilters.current = (step) => {
    const to = step === "undo" ? undoTo : redoTo;
    if (!to || mining || tool !== null) return false;
    // Round LM-C298: the change undone is the page before in the browser's history, so Back does not bring the filter up again.
    if (step === "undo" && entryOf(window.history.state)?.changed && filtersAt(window.history.state, sourceId)) { stayPut(); window.history.back(); return true; }
    putFilters(to, step);
    return true;
  };
  const turnToEntry = useRef<(state: unknown) => void>(() => {});
  turnToEntry.current = (state) => {
    const at = filtersAt(state, sourceId);
    if (!at || !data || restoring.current || parseRoute(window.location.hash).kind !== "view" || sameOptions(at, askedFilters.current ?? appliedFilters ?? {})) return;
    putFilters(at, undoTo && sameOptions(at, undoTo) ? "undo" : redoTo && sameOptions(at, redoTo) ? "redo" : undefined);
  };
  useEffect(() => {
    const onBack = (event: PopStateEvent) => turnToEntry.current(event.state);
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || pasteIntoField(event.target)) return;
      const key = event.key.toLowerCase(), step = key === "z" ? event.shiftKey ? "redo" : "undo" : key === "y" && !event.shiftKey ? "redo" : null;
      if (step && stepFilters.current(step)) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Round LM-C15: keep or leave out the cases of a value in "Cases by attribute"; LM-C24: also cases by id from Timing.
  const filterAttribute = (request: BreakdownFilterRequest) => { const {filters} = breakdownFilters(appliedFilters, request); seedForm(filters); applyFilters(filters); };
  // Round LM-C55: the Event log's search kept or left out as the filters it reads as ("Category: VPN", "Duration > 10d").
  const applySearchFilters = (filters: FilterOptions & MinerOptions) => { seedForm(filters); applyFilters(filters); };
  // Round LM-C24/C25: keep or leave out cases by id (the cases that stop early, those with a value on a path), the filter saying it in words.
  const filterCases = (ids: string[], keep: boolean, text: string) => filterAttribute({ key: "", level: "case", keep, row: { label: text, value: "", picked: { ids, text }, cases: ids.length, events: 0, median: null, mean: null } });
  // Round LM-C237: the phases of the open log; the filters and own columns that ask about one follow it when it is changed.
  const phasedLog = data ? shownLogName(data.dataset) : "", logPhases = usePhases(phasedLog), [mapOf, setMapOf] = useState<MapOf>("steps");
  const changePhases = (phases: readonly Phase[], renamed: ReadonlyMap<string, string>) => {
    putPhases(phasedLog, phases, renamed);
    const before = appliedFilters ?? {}, followed = filtersWithPhases(before, phases, renamed);
    if (source && followed !== before) putFilters(followed);
  };
  const addCondition = (condition: CaseCondition) => putFilters(withCondition(appliedFilters ?? {}, condition));
  // Round LM-C241: the steps of a row of a table (a person, a team, a value of a column) by themselves.
  const filterSteps = (steps: StepsWith, keep: boolean) => putFilters(withStepsOnly(appliedFilters ?? {}, steps, keep));
  // Round LM-C211: every case up to the end of the work, without the rating or survey that comes after it.
  const dropSteps = (names: readonly string[]) => {
    const {keepActivities, removeActivities = [], ...others} = appliedFilters ?? {};
    putFilters({...others, ...(keepActivities ? {keepActivities: keepActivities.filter((name) => !names.includes(name))} : {}), removeActivities: [...new Set([...removeActivities, ...names])]});
  };
  // Round ON: where a log has too many different steps for a model.
  const countOnce = source && source.lifecycles.length < 2 && !appliedFilters?.consecutiveGrouping ? () => putFilters({...(appliedFilters ?? {}), consecutiveGrouping: "first"}) : undefined;
  const keepCommonSteps = source && data ? { keep: (count: number) => putFilters({...(appliedFilters ?? {}), maxActivities: count, topActivitiesAttributeKey: undefined}), drop: dropSteps, once: countOnce, since: (day: string) => compareSince(day), busy: mining } : null;
  // Round LM-C45: the cases a resource worked on, kept or left out from its row on the Resources view: through the
  // attribute filter on the resource (beside other resources kept there), or by id when that filter holds another column.
  const keepResource = (name: string, keep: boolean) => {
    if (!source || !data) return;
    const direct = resourceCaseFilters(appliedFilters, name, keep);
    if (direct) {
      const filters: FilterOptions & MinerOptions = {...(appliedFilters ?? {}), ...direct};
      seedForm(filters);
      applyFilters(filters);
      return;
    }
    keepCasesWhere((trace) => trace.events.some((event) => event.resource === name), keep, `cases “${name}” worked on`);
  };
  // Round LM-C45/C47: the cases that pass a test on their events, kept or left out by id (the test read on the loaded cases).
  const keepCasesWhere = (test: (trace: Trace) => boolean, keep: boolean, text: string) => {
    if (!source || !data) return;
    const shown = data, ticket = sourceGate.current.issue();
    setMining(true); setError(null);
    setMiningLabel(`Finding the ${text}…`);
    loadTraces(shown).then(() => {
      if (!sourceGate.current.accepts(ticket)) return;
      const ids = loadedTraces(traceLoad(shown)).filter(test).map((trace) => trace.case_id);
      filterCases(ids, keep, text);
    }, (cause: unknown) => {
      if (!sourceGate.current.accepts(ticket)) return;
      setMining(false);
      setError(`Could not read the cases of ${shownLogName(source.file.name)}: ${cause instanceof Error ? cause.message : String(cause)}`);
    });
  };

  // Round LM-C46: the cases where work went from one resource to another, kept or left out from a handover's row.
  const keepHandover = (from: string, to: string, keep: boolean) => {
    if (!source) return;
    const filters: FilterOptions & MinerOptions = {...(appliedFilters ?? {}), ...handoverCaseFilters(appliedFilters, from, to, keep)};
    seedForm(filters);
    applyFilters(filters);
  };

  // Round LM-C47: the cases a tie of the social network stands for: a handover (as a handover row keeps them), or two
  // people who both worked on the case (by id).
  const keepNetworkTie = (kind: NetworkTieCases, from: string, to: string, keep: boolean) => {
    if (kind === "handover") { keepHandover(from, to, keep); return; }
    keepCasesWhere((trace) => trace.events.some((event) => event.resource === from) && trace.events.some((event) => event.resource === to), keep, networkTieText(kind, from, to));
  };

  useEffect(() => {
    let depth = 0;
    const enter = (event: DragEvent) => {
      event.preventDefault();
      if (++depth === 1) setDragging(true);
    };
    const over = (event: DragEvent) => event.preventDefault();
    const leave = (event: DragEvent) => {
      event.preventDefault();
      if (--depth === 0) setDragging(false);
    };
    const drop = (event: DragEvent) => {
      event.preventDefault();
      depth = 0;
      setDragging(false);
      // Round LM-C9: several files dropped together open as one log. Round LM-C26: so do the exports in a dropped folder.
      const files = Array.from(event.dataTransfer?.files ?? []);
      const entries = droppedEntries(event.dataTransfer);
      if (!entries?.some(entry => entry.isDirectory)) {
        const file = files.length > 1 ? combinedStandIn(files) : files[0];
        if (file) loadFile(file);
        return;
      }
      const folder = entries.find(entry => entry.isDirectory)!.name;
      droppedLogFile(entries, files).then(file => { if (file) loadFile(file); },
        cause => cause instanceof LogChoiceError ? offerLogChoice(cause) : setError(`Could not open the folder ${folder}: ${cause instanceof Error ? cause.message : String(cause)}`));
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);

  // Round LM-C72: rows copied in a spreadsheet open when they are pasted on the start page.
  const pasteLog = (file: File | null) => { if (file) loadFile(file); else setError(PASTE_HELP); };
  const pasteOpens = useRef<(file: File | null) => void>(() => undefined);
  pasteOpens.current = pasteLog;
  const onStartPage = !data && !ocelResult && !source && tool === null && !mining;
  useEffect(() => {
    if (!onStartPage) return;
    const paste = (event: ClipboardEvent) => {
      if (pasteIntoField(event.target)) return;
      event.preventDefault();
      pasteOpens.current(pastedFile(event.clipboardData));
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [onStartPage]);

  // The diagrams are laid out on demand, by the view that shows them, and kept for
  // this analysis: a view that shows none of them never pays for their layout. fontsReady
  // starts them over once the display fonts are available, so node boxes are sized
  // against the real text metrics.
  // Round NC: a big log opens before its models; what shows them waits for them.
  const models = useModels(data, sourceAvailable && !mining, modelsAfter);
  /** Round QK: what the report checks the cases with, once the models are there. */
  const reportChecks = useMemo(() => source && models.status === "ready" ? { onCheckModel: (file: File) => requestModelCheck(file), onRequestAlignment: requestAlignment } : null, [source, models.status, requestModelCheck, requestAlignment]);
  const mapAcross = useMapAcross();
  const layouts = useMemo(
    () => (data ? modelLayouts(data) : null),
    [data, fontsReady],
  );

  // Whether the log has any timestamped events to plot. Built once per load so
  // the Dotted Chart tab only appears when it would have something to show.
  // Decided from the trace summary when the cases are loaded on demand, and
  // again once they load: none of them may parse in this browser.
  const hasTimestamps = useHasTimestamps(data);
  const hasDottedChart = useMemo(
    () => Boolean(
      data && (
        hasTimestamps ||
        data.performance_spectrum || data.batch_discovery
      ),
    ),
    [data, hasTimestamps],
  );
  // Cases loaded on demand belong to the analysis on screen only.
  useEffect(() => { retainTraces(data); }, [data]);

  // The paths the Process map draws: the chosen detail, plus the route of a picked variant.
  const activityDetail = chosenActivityDetail ?? (data ? defaultActivityDetail(data) : 100);
  const mapActivities = useMemo(() => data ? activitiesAtDetail(data, activityDetail) : null, [data, activityDetail]);
  // A picked variant runs through the shown activities only, as its cases do on a map with hidden activities.
  const focusOnMap = useWorkOnMap(data, mapFocus, mapActivities?.hidden);
  const selection = useMemo(
    () =>
      data && selectedVariant !== null && data.variants[selectedVariant]
        ? variantHighlight(variantStepsOnMap(wayOfVariant(data, selectedVariant), mapActivities?.hidden), variantStepsOnMap(data.variants[selectedVariant].activities, mapActivities?.hidden))
        : focusOnMap.work?.events ? { nodes: focusOnMap.work.nodes, edges: focusOnMap.work.edges } : null,
    [data, selectedVariant, mapActivities, focusOnMap.work],
  );
  const mapDetail = pathDetail ?? (mapActivities ? defaultPathDetail(mapActivities.data) : 100);
  const mapDetails = useMemo<MapDetailsSource | undefined>(() => data && mapActivities ? {
    activity: (id) => activityDetails(mapActivities.data, id, mapActivities.hidden),
    path: (from, to) => pathDetails(mapActivities.data, data, from, to, mapActivities.hidden),
    onFilter: source ? (request) => request.kind === "cases" ? filterCases(request.ids, request.keep, request.text) : filterFromMap(request) : undefined,
    busy: mining,
    // Round LM-C25: the cases, loaded on a click, say why a path waits and how the cases ending at a step end.
    cases: { data, logSpan: watched, hidden: mapActivities.hidden },
    stepNames: data.activities.map((activity) => activity.name),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  } : undefined, [data, mapActivities, Boolean(source), mining, source?.span]);
  const mapPaths = useMemo(() => mapActivities ? pathsAtDetail(mapActivities.data, mapDetail, selection?.edges) : null, [mapActivities, mapDetail, selection]);
  // Round LM-C9: the performance view in working hours (the cases load only when that is asked for).
  const [mapMode, setMapMode] = useState<MapMode>("frequency");
  const mapWorking = useMapWorking(data, mapActivities?.hidden, mapMode === "performance");
  // Round LM-C95: and the map by what the cases are worth.
  const mapAmount = useMapAmount(data, mapActivities?.hidden, mapMode === "amount");

  const renderActiveSource = () => <main className="layout-log active-mining-source-workspace">{error&&<div className="error-banner" role="alert">{error}</div>}{exactInspection&&<details><summary>Latest complete exact native result and request</summary><ExactFilterInspection run={exactInspection}/></details>}<ActiveMiningSource source={source} initialFile={pendingSourceFile} data={data} outcome={sourceOutcome} available={sourceAvailable} mining={mining} onOpen={(file,options)=>{loadFile(file,undefined,undefined,options);setTool("active-source");}} onOpenLog={(file,options)=>loadFile(file,undefined,undefined,options)} onCancel={cancelSourceLoad}/>{source&&<QueryWorkspace key={cacheGeneration.current} data={data} sourceId={source.source_id} dataset={source.file.name} sourceOptions={{miningInputShape:source.shape,miningSelectors:source.selectors}} available={sourceAvailable} mining={mining} onOpenFiltered={(file,options)=>loadFile(file,undefined,undefined,options)}/>}</main>;
  const closeTool = () => setTool(null);
  const openTool = (id: ToolId) => { setTool(id); setSidebarOpen(false); setExportOpen(false); window.scrollTo?.(0, 0); };
  // "Simulate this model" on Model files and the soundness check: Monte Carlo opens with that model.
  const [simulationModel, setSimulationModel] = useState<File | null>(null);
  const simulateModel = (pnml: File) => { setSimulationModel(pnml); openTool("monte-carlo"); };
  // "Check another log against these rules" on a Declare model: the Declare check opens with them.
  const [declareModel, setDeclareModel] = useState<File | null>(null);
  const checkDeclare = (model: File) => { setDeclareModel(model); openTool("declare"); };
  // A reference tool's everyday shortcut: open the chosen log (unless it is
  // the open one), hand the optional model to Conformance and show the view
  // that answers the question. A new log applies once it has opened.
  const [shortcut, setShortcut] = useState<{ generation: number; model: File | null; tab: Tab; miner?: { group: string; variant: string }; method?: string } | null>(null);
  // Round RD: the way of checking a tool is about, for Conformance to open with.
  const [methodPreset, setMethodPreset] = useState<{ generation: number; method: string } | null>(null);
  const [modelPreset, setModelPreset] = useState<{ generation: number; miner: { group: string; variant: string } } | null>(null);
  const applyShortcut = async (route: { model: File | null; tab: Tab; miner?: { group: string; variant: string }; method?: string }) => {
    const generation = cacheGeneration.current;
    if (route.model) {
      try {
        const schema = await requestLogQuerySchema();
        if (generation !== cacheGeneration.current) return;
        setDiscoveryModelDraft({ generation, file: route.model, sourceId: schema.source_id, inferLegacyBoundaries: false, method: route.method });
      } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    }
    setMethodPreset(route.method && !route.model ? { generation, method: route.method } : null);
    setModelPreset(route.miner ? { generation, miner: route.miner } : null);
    selectView(route.tab);
  };
  const openShortcut = (tab: Tab, preset: { miner?: { group: string; variant: string }; method?: string } = {}) => (log: File | null, model: File | null, way?: string) => {
    const route = { model, tab, ...preset, ...(way ? { miner: DISCOVERY_WAYS[way] } : {}) };
    if (log) { setShortcut({ generation: cacheGeneration.current, ...route }); loadFile(log); }
    else void applyShortcut(route);
  };
  useEffect(() => {
    if (!shortcut || mining || !data || cacheGeneration.current === shortcut.generation) return;
    setShortcut(null);
    if (sourceAvailable) void applyShortcut(shortcut);
  }, [shortcut, mining, data, sourceAvailable]);
  useEffect(() => { if (error) setShortcut(null); }, [error]);
  const selectView = (view: Tab) => { setTool(null); setOwnedExactInspection(false); setTab(view); setSidebarOpen(false); setExportOpen(false); window.scrollTo?.(0, 0); };
  // Round LM-C314: a line of an object-centric log led to one type's log: its view, or only the cases the line is about.
  useEffect(() => {
    const then = objectTypeParent?.then;
    if (!then || !source || !data || mining) return;
    setObjectTypeParent({ ...objectTypeParent, then: undefined });
    if (then.at && VIEWS.some(({ id }) => id === then.at!.view)) { selectView(then.at.view as Tab); if (then.at.part) openAtPart(then.at.part); }
    if (then.filters) putFilters(then.filters);
  }, [objectTypeParent, source, data, mining]); // eslint-disable-line react-hooks/exhaustive-deps
  const openCase: OpenCase | null = data ? (id, from) => { setCaseRequest({ id, from, serial: ++caseSerial.current }); selectView("log"); } : null;
  // Round QO: the case whose like are looked for.
  const [alikeTo, setAlikeTo] = useState<string | null>(null), showAlike = data ? (id: string) => { setAlikeTo(id); selectView("embeddings"); } : null;
  const showOnChart: ShowCaseOnChart | null = data ? (id) => { setChartCase({ id, serial: ++caseSerial.current }); selectView("dotted"); } : null;
  // A mark names a case of the log that was open: another log lets it go.
  // Round LM-C67: a log opened from the Compare view to be compared with the one before it comes back there.
  const compareNext = useRef(false), comparedFrom = useRef<string | null>(null);
  useEffect(() => {
    setChartCase(null); setAlikeTo(null); setSplitRequest(null); setMapFocus(null);
    const compare = compareNext.current && source !== null;
    const saved = restoredCompare.current;
    restoredCompare.current = null;
    setCompareChoice(compare ? { ...NO_CHOICE, by: LOGS } : saved ?? NO_CHOICE);
    // Round LM-C68: and its cases are held to the same target.
    if (compare && comparedFrom.current) { carryCaseTargets(comparedFrom.current, shownLogName(source.file.name)); carryCaseRules(comparedFrom.current, shownLogName(source.file.name)); carrySystemMarks(comparedFrom.current, shownLogName(source.file.name)); carryEndSteps(comparedFrom.current, shownLogName(source.file.name)); }
    compareNext.current = false;
    if (compare) selectView("compare");
  }, [source?.file]);
  useEffect(() => { if (error) { compareNext.current = false; openNext.current = null; } }, [error]);
  // Round LM-C372: the export picked together with a saved analysis, once that one is open and its cases are known to compare with.
  const openNext = useRef<File | null>(null);
  useEffect(() => {
    const next = openNext.current;
    if (!next || !source || !data || mining || restoring.current || !wholeFlatCases(wholeId)) return;
    openNext.current = null;
    loadFile(next);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  // Round LM-C66: a value against the other cases, asked for from Cases by attribute; the filtered cases against the rest, from the filters' summary.
  const compareValue = (level: "case" | "event", key: string, value: string) => { setCompareChoice({ by: level === "event" && key === OWNER_KEY ? "resource" : `${level}:${key}`, a: value, b: OTHERS, since: null }); selectView("compare"); };
  /** Round LM-C103: the cases started from a day on beside those before it. */
  const compareSince = (day: string) => { setCompareChoice({ ...NO_CHOICE, by: "start", a: "since", b: "before", since: day }); selectView("compare"); };
  // Round LM-C69: the months side by side, asked for where Timing says since when cases take longer.
  const compareMonths = () => { setCompareChoice({ ...NO_CHOICE, by: "start", a: EVERY }); selectView("compare"); };
  // Its two groups under "How long they take" (case-groups.ts).
  const compareLate = (target: string) => { const own = target === "0" ? "" : target; setCompareChoice({ ...NO_CHOICE, by: "duration", a: `over${own}`, b: `within${own}` }); selectView("compare"); };
  const comparesOther = (name: string) => source !== null && name !== shownLogName(source.file.name) && !source.combined?.files.some((part) => shownLogName(part.name) === name) && otherLogs(wholeId).some((log) => log.name === name);
  const comparesCarried = (carried: CarriedFilters) => comparesOther(carried.from);
  const [newerHeld, setNewerHeld] = useState(0);
  // Round LM-C153: the exports opened before that can be put together with this one, by name.
  const [filesBefore, setFilesBefore] = useState<ReadonlyMap<string, File>>(new Map());
  useEffect(() => {
    let live = true;
    if (lastLogStore.current && lastLogSaved) void keptExports(lastLogStore.current).then((files) => { if (live) setFilesBefore(files); });
    return () => { live = false; };
  }, [lastLogSaved]);
  // Round QO: the open log and files picked beside it, read together as the start page reads them.
  const addFiles = (files: File[]) => { if (source) loadFile(exportsTogether(fileBefore({ file: source.kept ?? source.file, ...keptApart(source.kept ?? source.file), ...keptTable(source.kept ?? source.file) }), files)); };
  const openTogether = (names: readonly string[]) => {
    const others = source && !source.sample && !source.narrowed ? exportsBeside(names, filesBefore, wholeId, source.combined) : null;
    return others && source ? () => loadFile(exportsTogether(fileBefore({ file: source.kept ?? source.file, ...keptApart(source.kept ?? source.file), ...keptTable(source.kept ?? source.file) }), others)) : undefined;
  };
  // Round QU: whoever opened a later export of a process asks first which of its cases are not as they used to be. That page
  // stands on the earlier log, five clicks away: the earlier log opens again with it, or, where that is the open one, the page alone.
  const holdBeside = (name: string, later: "open" | "other" | null) => {
    const store = lastLogStore.current;
    if (!source || !store || !later || !comparesOther(name) || !filesBefore.has(name) || source.sample || source.narrowed) return undefined;
    const own = shownLogName(source.file.name);
    if (later === "other") return { later: name, earlier: own, go: () => { holdNewer(filesBefore.get(name)!, own); setNewerHeld((held) => held + 1); selectView("transformation"); } };
    return { later: own, earlier: name, go: () => void readEarlierLogs(store).then(async (logs) => {
      const kept = logs.find((log) => shownLogName(log.name) === name), record = kept ? await takeEarlierLog(store, kept.id) : null;
      if (!record) { setError(`${name} is no longer kept in this browser. Open its file again.`); return; }
      holdNewer(source.file, name);
      restoreLastLog({ ...record, route: "#/view/transformation" });
    }) };
  };
  /** Round LM-C110: the cases that break a rule beside those that keep it. */
  const compareRule = (rule: CaseRule) => { setCompareChoice({ ...NO_CHOICE, by: RULES, a: brokenGroup(rule), b: keptGroup(rule) }); selectView("compare"); };
  /** Round LM-C112: the cases without a person beside those with one; or those that needed one for a single step beside those that needed none. */
  const compareHands = (group: string) => { setCompareChoice({ ...NO_CHOICE, by: HANDS, a: group, b: group === NO_PERSON ? "people" : NO_PERSON }); selectView("compare"); };
  /** Round LM-C231: the cases of a cell of a table of one's own beside all the others. */
  const compareCell = (cell: PickedCell) => { pickCell(shownLogName(data!.dataset), cell); setCompareChoice({ ...NO_CHOICE, by: CELL, a: CELL }); selectView("compare"); };
  const compareFiltered = () => { setCompareChoice({ ...NO_CHOICE, by: "filter" }); selectView("compare"); };
  const handed = useHanded(source ? shownLogName(source.file.name) : null), [reportSerial, setReportSerial] = useState(0);
  // Round LM-C76: how this log is set up now, for the next export of the process.
  const comparedNow = useCompareChoice();
  useEffect(() => {
    if (!source || mining || restoring.current || openNext.current) return;
    keepLogSetup({log: shownLogName(source.file.name), columns: source.columns ?? null, steps: source.activities, chosen: source.chosen, pick: source.picked && filePick(source.picked), filters: appliedFilters, compare: comparedNow});
  }, [source, appliedFilters, comparedNow, mining]);
  // Round LM-C77: the title typed for the report on the export before this one.
  const titleBefore = useMemo(() => {
    const name = source && shownLogName(source.file.name);
    if (!name || tab !== "report") return null;
    for (const log of logsLike({columns: source.columns ?? setupColumns(name)?.columns ?? [], steps: source.activities}, name)) {
      const title = reportWords(exportBaseName(log, false))?.title?.trim();
      // Round LM-C372: October's title with November in it, by the month the log is filtered to or ends in.
      if (title) { const frame = appliedFilters?.timeFrom && /^in \D+\d{4}$/.test(timeFrameWords(appliedFilters.timeFrom, appliedFilters.timeTo) ?? "") ? wallInputText(appliedFilters.timeTo!) : null, month = frame ?? (source.span && clockDay(source.clock ?? UTC_CLOCK, source.span[1])); return {log, title: month ? titleOfMonth(title, month) : title}; }
    }
    return null;
  }, [source, tab, appliedFilters]);
  // Its cases are kept beside its file, and those of the earlier exports the browser still has come back to be compared.
  const [casesKept, setCasesKept] = useState(0), [earlierCases, setEarlierCases] = useState(0);
  useEffect(() => {
    const store = lastLogStore.current, own = lastLogSaved && otherLogs(undefined).find((log) => log.id === wholeId && !log.filtered);
    if (!store || !own || !source || filtersActive) return undefined;
    let live = true;
    const like = new Set(logsLike({columns: source.columns ?? setupColumns(own.name)?.columns ?? [], steps: source.activities}, own.name));
    // Round LM-C77: compared with another log before the page was reloaded, it may be with one of other columns.
    const any = compareChoice().by === LOGS;
    void saveLogCases(store, lastLogSaved, own).then(() => like.size || any ? readLogCases(store, lastLogSaved, (name) => any || like.has(shownLogName(name))) : []).then((logs) => {
      if (live && logs.filter(keepEarlierLog).length) setEarlierCases((count) => count + 1);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per log kept
  }, [lastLogSaved, casesKept]);
  // Names the log as opened (the file and how it was read): what is kept of it for its filtered views goes by it.
  const wholeId = useMemo(() => source ? `${source.sha256}\u0000${source.file.name}\u0000${JSON.stringify(sourceImportOptions(source.options))}` : undefined, [source]);
  useEffect(() => showWorkCalendar(wholeId), [wholeId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the logs held beside each other change with casesKept and earlierCases
  const carriedLater = useMemo(() => carriedFilters ? laterExport(carriedFilters.from, wholeId) : null, [carriedFilters, wholeId, casesKept, earlierCases]);
  const showOverTime = (level: WorkSplitRequest["level"], key: string, value?: string) => { setSplitRequest({ level: level === "event" && key === OWNER_KEY ? "resource" : level, key: key === OWNER_KEY ? "" : key, value, serial: ++caseSerial.current }); selectView("dotted"); };
  // Round LM-C52: a person's or group's work on the Process map (a picked variant gives way to it).
  const showOnMap = (who: MapWho, value: string) => { setSelectedVariant(null); setMapFocus({ who, value, serial: ++caseSerial.current }); selectView("dfg"); };
  const keepMapFocus = (focus: MapFocusRequest, keep: boolean) => {
    if (focus.who.kind === "resource") { keepResource(focus.value, keep); return; }
    const work = focusOnMap.work, key = focus.who.key;
    if (!work) return;
    filterAttribute({ key, level: "event", keep, row: { label: focus.value, value: focus.value, cases: work.cases, events: work.events, median: null, mean: null }, shown: focusOnMap.traces });
  };
  // The backend let the log that was open go to make room for the one that
  // failed or was canceled: back to the start page, which offers it again.
  const previousLogClosed = useRef(() => {});
  previousLogClosed.current = () => {
    const shown = error;
    goHome();
    setError(`${shown ? `${shown} ` : ""}The log that was open before was closed to make room for the new one; open it again from here.`);
  };
  const goHome = () => {
    setTool(null);
    setSidebarOpen(false);
    setExportOpen(false);
    setOwnedExactInspection(false);
    abortSourceLoad();
    liveSourceHandback.current.supersede();
    setExactInspection(null);
    liveSource.current = null; setLiveSourceId(null); setSourceOutcome(null); setPendingSourceFile(null);
    cacheGeneration.current += 1;
    forgetViews(); setData(null);
    setOcelResult(null);
    setOcelFile(null);
    setOcelDataset(null);
    setError(null);
    setSource(null);
    setFiltersActive(false); setAppliedFilters(null);
    conceptDriftCache.current = {};
    // Closed on purpose: a reload shows the start page, which offers the log again.
    restoring.current = null; setLastLogSaved(null); markTabLog(null);
    if (lastLogStore.current) { void readLastLog(lastLogStore.current).then(setReopenable); void readEarlierLogs(lastLogStore.current).then(setEarlierLogs); }
  };
  // Open data is lost by going to the start page, so that asks first (in the app, not with window.confirm).
  const hasOpenData = Boolean(data || ocelResult || source);
  const requestHome = () => { setSidebarOpen(false); setPaletteOpen(false); if (hasOpenData) setConfirmHome(true); else goHome(); };

  // ⌘K / Ctrl+K opens the palette from anywhere.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setPaletteOpen((open) => !open); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Round LM-C297: rows without a time that nobody has done though their day has passed; LM-C298: for the report as well.
  const rowsLeftOut = useLeftOutRows({ untimed: source?.untimedRows, file: source?.file, delimiter: source?.delimiter ?? ",", roles: source?.options ?? {}, clock: source?.clock, end: (source?.nearSpan ?? source?.span)?.[1] });
  // Round LM-C294: filters that leave no case are no empty file, and the views stay where they were.
  const emptied = Boolean(data && source && appliedFilters && data.event_count === 0 && (source.totalCases ?? 0) > 0);
  const [partRequest, setPartRequest] = useState<{ part: FilterPart; serial: number } | null>(null);
  // Round LM-C381: before the views below are drawn. What was typed on the report is read anew with each view.
  speakOf(data ? exportNames?.case_id : undefined, data ? reportWords(exportBaseName(data.dataset, false))?.caseName : undefined, () => data ? [...data.activities.map(({name}) => name), ...(data.resources?.resources ?? []).map(({name}) => name), ...(sourceHeader ?? [])] : []);
  const filteredShown = data && source && appliedFilters && filtersActive && !emptied ? { short: source.totalCases !== undefined && data.trace_count < source.totalCases ? inCaseWords(`${data.trace_count.toLocaleString("en-US")} of ${source.totalCases.toLocaleString("en-US")} cases`) : "Filtered",
    words: describeFilters(appliedFilters).join(" · ") || "Miner settings", busy: mining, onUndo: undoTo ? () => { stepFilters.current("undo"); } : undefined } : undefined;
  const views = data
    ? VIEWS.filter((view) => {
        if (view.id === "log" || view.id === "report" || view.id === "compare" || view.id === "tables" || view.id === "improve" || view.id === "rules") return emptied || traceFacts(data).hasCases;
        if (view.id === "dotted") return emptied || hasDottedChart;
        if (view.id === "conformance") return emptied || Boolean(data.conformance || data.models_pending);
        if (view.id === "resources") return Boolean(source || (data.resources && data.resources.resources.length > 0));
        return true;
      })
    : [];
  const shownTab = displayedTab(tab, views.map((item) => item.id));
  // Round OP: these hold each step beside each other one.
  const crowded = ["timing", "resources", "rules", "compare", "improve"].includes(shownTab) && data !== null && tooManySteps(data);
  const comparingLogs = shownTab === "compare" && comparedNow.by === LOGS;

  // Hash routing: every change of tool or view is a history entry, so Back and Forward stay inside the app.
  const routeTarget = routeHash(routeFor({ tool, view: data ? shownTab : null, hasLog: Boolean(data), hasOtherData: Boolean(ocelResult || source) }));
  const routeSynced = useRef(false);
  useEffect(() => { if (reopening && (data || error)) setReopening(false); }, [reopening, data, error]);
  useEffect(() => {
    if (reopening && !data) return;
    if (sameHash(window.location.hash, routeTarget)) { routeSynced.current = true; return; }
    const url = routeTarget || window.location.pathname + window.location.search;
    // The first sync replaces the entry (a reload of a view link with no data lands on the start page).
    const asked = askedFilters.current, filters = source && data ? filterEntry(sourceId, asked ?? appliedFilters ?? {}, asked ? { asked: true } : {}) : null;
    if (routeSynced.current) window.history.pushState(filters && { filters }, "", url); else window.history.replaceState(window.history.state, "", url);
    routeSynced.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeTarget, reopening]);
  useLogAddress(reopening && !data ? undefined : data && lastLogSaved && lastLogSaved !== UNKEPT_LOG ? lastLogSaved : null, routeTarget);
  // Round LM-C298: and so is every change of the filters.
  const filtersSeen = useRef<unknown>(undefined);
  useEffect(() => {
    if (mining || !source || !data || restoring.current || tool !== null) return;
    const applied = appliedFilters ?? {}, changed = filtersSeen.current !== undefined && filtersSeen.current !== appliedFilters;
    askedFilters.current = null; filtersSeen.current = appliedFilters;
    const state = window.history.state as object | null, step = entryStep(state, sourceId, applied, changed);
    if (step === "push") window.history.pushState({ down: Math.round(window.scrollY), filters: filterEntry(sourceId, applied, { changed: true }) }, "", window.location.href);
    else if (step === "replace") window.history.replaceState({ ...state, filters: filterEntry(sourceId, applied, entryOf(state)?.changed && !changed ? { changed: true } : {}) }, "", window.location.href);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mining, appliedFilters, sourceId, routeTarget, data]);
  const routeState = useRef({ hasOpenData, hasLog: Boolean(data), views: views.map((item) => item.id), target: routeTarget });
  routeState.current = { hasOpenData, hasLog: Boolean(data), views: views.map((item) => item.id), target: routeTarget };
  useEffect(() => {
    const onRoute = () => {
      const route = parseRoute(window.location.hash), current = routeState.current;
      // "#/view/map" is shown as the address of the Process map.
      if (route.kind !== "home" && !sameHash(window.location.hash, routeHash(route))) window.history.replaceState(window.history.state, "", routeHash(route));
      // Any route change answers a pending "close the open data?" question; only the start page asks it again.
      setPaletteOpen(false); setSidebarOpen(false); setExportOpen(false); setConfirmHome(false);
      if (route.kind === "tool") { setTool(route.id); return; }
      if (route.kind === "view" && current.hasLog) { setTool(null); setOwnedExactInspection(false); if (current.views.includes(route.id)) setTab(route.id); return; }
      if (route.kind === "workspace" && current.hasOpenData) { setTool(null); return; }
      // Round LM-C175: an address of no page leaves things as they are and gets the shown page's address back; it asked whether to close the open log.
      if (current.hasOpenData && unknownRoute(window.location.hash)) { window.history.replaceState(window.history.state, "", current.target || window.location.pathname + window.location.search); return; }
      // The start page (or a view link without data): leaving open data asks first.
      if (current.hasOpenData) { setConfirmHome(true); return; }
      setTool(null);
      if (!sameHash(window.location.hash, "")) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    };
    window.addEventListener("hashchange", onRoute);
    return () => window.removeEventListener("hashchange", onRoute);
  }, []);
  // Closing the tab or reloading drops the open data, so the browser asks first while there is some.
  // Round LM-C118: before a view works anything out from its cases.
  showEndMarksOf(data ? shownLogName(data.dataset) : "");
  const openMarks = useShownEndMarks();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the logs held beside each other change with casesKept and earlierCases, what is said by hand of this one with openMarks
  const carriedGone = useMemo(() => carriedFilters && carriedLater === "open" ? goneSince(otherLogs(wholeId).find((log) => log.name === carriedFilters.from && !log.filtered), wholeFlatCases(wholeId)?.ids) : null, [carriedFilters, carriedLater, wholeId, casesKept, earlierCases, openMarks]);
  useMemo(() => showTimeColumns(timeColumnsOf(data ? appliedFilters?.addedColumns : undefined)), [data, appliedFilters?.addedColumns]);
  // Round LM-C348: whether cases are left out, among which there may be earlier ones of the same customer.
  // Round LM-C350: or a file that holds the cases some filters kept (FilteredFileNotice): "13% are not the first with their Patient No" was told of 70 of 1,500.
  const shownFile = data && source ? shownLogName(source.file.name) : null, shownCases = data && source ? source.totalCases ?? data.trace_count : 0;
  const partOfFile = useMemo(() => shownFile !== null && filteredFileOf(shownFile, shownCases) !== null, [shownFile, shownCases]);
  showCasesOf(data && wholeId !== undefined ? `${wholeId}\u0000${JSON.stringify(appliedFilters?.renameValues ?? null)}` : undefined, partShown || partOfFile);
  // A log kept for the reload (last-log.ts) opens again, so it needs no warning.
  const reloadKeepsData = Boolean(data && lastLogSaved && lastLogSaved !== UNKEPT_LOG && !ocelResult);
  useEffect(() => {
    if (!hasOpenData || reloadKeepsData) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasOpenData, reloadKeepsData]);
  // The open log's filters and view, kept with it for the next reload.
  useEffect(() => {
    const store = lastLogStore.current;
    if (!store || !lastLogSaved || !data || mining || restoring.current || openNext.current) return;
    void saveLastLogState(store, { id: lastLogSaved, filters: appliedFilters, route: routeTarget || null, compare: comparedNow });
  }, [lastLogSaved, data, mining, appliedFilters, routeTarget, comparedNow]);
  const datasetCard: SidebarDataset | null = data
    ? { kind: "Event log", name: shownLogName(data.dataset), detail: `${inCaseWords(countLabel(data.trace_count, "case"))} · ${countLabel(data.event_count, "event")}`,
        ...(objectTypeParent ? { from: { label: `Cases are the ${objectTypeParent.type} objects of ${objectTypeParent.name}.`, back: "Back to the object-centric log", onBack: () => loadFile(objectTypeParent.file) } } : {}) }
    : ocelResult
      ? { kind: "Object-centric log", name: ocelDataset ?? "object-centric log" }
      : source
        ? { kind: "Event source", name: source.file.name, detail: mining ? "Mining…" : "Not mined yet" }
        : null;
  const exportDataset = data?.dataset ?? ocelDataset ?? source?.file.name ?? "Independent workspace";
  const commands = paletteCommands({
    views,
    onSelectView: selectView,
    onOpenTool: openTool,
    extra: [
      ...(data || ocelResult ? [] : [
        { id: "action:claims-sample", title: "Open the sample of insurance claims", section: "Samples", detail: "900 claims of a year, with delays and objections to find.", run: loadClaimsSample },
        { id: "action:ocel-sample", title: "Open the object-centric sample", section: "Samples", detail: "A web shop's orders, items and packages.", run: loadOcelSample },
        { id: "action:sample", title: "Open the order-to-cash sample", section: "Samples", detail: "320 orders with only a case, a step, a time and a department.", run: loadSample },
      ]),
      ...(source && data && !mining && !tool ? [{ id: "action:add-column", title: "Add a column", section: "Navigate" as const, detail: "Late or not, a margin, a group, the time between two steps: worked out for every case.", run: () => setColumnForm({}) },
        { id: "action:case-list", title: "Keep the cases of a list", section: "Navigate" as const, detail: "Case numbers out of Excel, a mail or a file: keep them, leave them out or compare them; or draw some cases at random.", keywords: "paste filter ids numbers audit sample random selection", run: () => setCaseList({}) }] : []),
    ],
    // Last, so an empty query never preselects it; with data open it asks before closing anything.
    trailing: [
      { id: "action:home", title: "Go to start", section: "Navigate", detail: hasOpenData ? "Close the open data and return to the start page (asks first)." : "Return to the start page.", run: requestHome },
    ],
  });
  // Round LM-C374: words that name a step and a column are a table asked for.
  const tableCommand = (query: string) => {
    const words = query.trim();
    if (!data || mining || words.split(/\s+/).length < 2) return null;
    // Round LM-C375: or which cases are meant ("plumbing in Elm Park, longer than 30 days"). "By region" and "how many" ask for a table first.
    const cases = { id: "action:ask-cases", title: `Find the cases “${words}”`, section: "Log · Event log", detail: "By the steps, columns, values, times and people the words name.", run: () => { askCases(shownLogName(data.dataset), words); selectView("log"); } };
    const table = { id: "action:ask-table", title: `Show a table of “${query.trim()}”`, section: "Log · Tables", detail: "Counted from the steps, columns and values the words name.", run: () => { askTables(shownLogName(data.dataset), query.trim()); selectView("tables"); } };
    return asksForTable(words) ? [table, cases] : [cases, table];
  };
  const palette = paletteOpen && <CommandPalette commands={commands} ask={data ? tableCommand : undefined} onClose={() => setPaletteOpen(false)} />;
  const homeConfirmation = confirmHome && (
    <ConfirmDialog
      title="Close the open data?"
      message={`Going to the start page closes ${shownLogName(data?.dataset ?? ocelDataset ?? source?.file.name ?? "the open data")} and discards its results in this tab. The original file is not changed.`}
      confirmLabel="Close and go to start"
      cancelLabel="Keep working"
      onConfirm={() => { setConfirmHome(false); goHome(); }}
      onCancel={() => {
        setConfirmHome(false);
        if (!sameHash(window.location.hash, "")) return;
        // Back (or a link) reached the start page while data is open. Step forward again to the entry the
        // user came from, which keeps the rest of the Forward history; when there is none (a typed "#"),
        // the start-page entry is rewritten to the page still shown.
        const shown = routeTarget || window.location.pathname + window.location.search;
        window.history.forward();
        window.setTimeout(() => { if (sameHash(window.location.hash, "")) window.history.replaceState(window.history.state, "", shown); }, 250);
      }}
    />
  );
  const dropveil = (
    <div className={dragging ? "dropveil active" : "dropveil"}>
      <div className="dropveil-card">Drop an event source, Minera export or OCEL file</div>
    </div>
  );
  const exportToggle = (
    <button className={exportOpen ? "btn-ghost active" : "btn-ghost"} aria-expanded={exportOpen} onClick={() => setExportOpen((open) => !open)}>
      Export or explain
    </button>
  );
  const shell = (header: ReactNode, content: ReactNode, workspace?: { title: string; active: boolean; onSelect: () => void }, kind: "tool" | "workspace" = "workspace") => (
    <div className="shell">
      <button type="button" className="skip-link" onClick={focusTitle}>Skip to the page</button>
      <Sidebar
        dataset={datasetCard}
        views={views}
        activeView={shownTab}
        onSelectView={selectView}
        workspace={workspace}
        activeTool={tool}
        onOpenTool={openTool}
        onHome={requestHome}
        onOpenFile={loadFile}
        onOpenPalette={() => setPaletteOpen(true)}
        mining={mining}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />
      {sidebarOpen && <div className="sidebar-veil" onClick={() => setSidebarOpen(false)} />}
      <div className="shell-main" data-view={kind}>
        {datasetCard && <div className="print-head"><strong>{datasetCard.name}</strong>{datasetCard.detail ? ` · ${datasetCard.detail}` : ""}{filteredShown && <p>{filteredShown.short}: {filteredShown.words}</p>}</div>}
        <div className="mobile-bar">
          <button className="mobile-menu" onClick={() => setSidebarOpen(true)} aria-label="Open navigation">☰</button>
          <span className="brand-name">Minera</span>
          <button className="mobile-menu" onClick={() => setPaletteOpen(true)} aria-label="Search views and tools">⌕</button>
        </div>
        {/* A render error in the view or tool stays inside it: App keeps the open data, and another route clears it. */}
        <ErrorBoundary scope="view" resetKey={routeTarget}>
          <KeepCommonStepsContext.Provider value={keepCommonSteps}><OpenCaseContext.Provider value={openCase}>
            <ShowCaseOnChartContext.Provider value={showOnChart}><CasesLikeContext.Provider value={showAlike}>
              <AddedColumnsContext.Provider value={columnActions}><CaseLead data={data}>
                {header}
                {content}
              </CaseLead></AddedColumnsContext.Provider>
            </CasesLikeContext.Provider></ShowCaseOnChartContext.Provider>
          </OpenCaseContext.Provider></KeepCommonStepsContext.Provider>
        </ErrorBoundary>
      </div>
      {palette}
      <PanelPicture key={routeTarget} busy={mining} />
      {homeConfirmation}
      {columnForm && source && <AddColumnForm key={columnForm.column?.name ?? columnForm.suggested?.name ?? ""} column={columnForm.column} suggested={columnForm.suggested} filters={appliedFilters ?? {}} activities={filterActivities}
        attributes={source.attributes} caseAttributes={source.caseAttributes} stats={addedStats} resources={source.resources} phases={logPhases}
        withStarts={async (filters) => { const known = durationStarts.current.get(sourceId); return withDurationStart(filters, !needsStartColumn(filters) ? null : known !== undefined ? known : data ? await readDurationStart(sourceId, data) : null); }}
        onDone={(column) => putColumn(column, columnForm.column)} onCancel={() => setColumnForm(null)} />}
      {askSave && source?.kept && data && <SaveAnalysisDialog people={reviewProgress(loadedTraces(traceLoad(data)).map(({case_id}) => case_id), reviewOf(shownLogName(data.dataset)))?.shares.filter(({who, cases}) => who && cases < data.trace_count)} name={myName()} file={analysisFileName(exportBaseName(data.dataset, false))} cases={data.trace_count} allCases={filtersActive ? source.totalCases ?? null : null} partFile={analysisFileName(exportBaseName(partName(partOf(shownLogName(data.dataset))?.log ?? shownLogName(data.dataset), data.trace_count), false))} notes={caseNotesOf(shownLogName(data.dataset)).size} onSave={(name, message, part) => void saveAnalysis(name, message, part)} onCancel={() => setAskSave(false)} />}
      {caseList && source && data && !tool && <CaseListDialog data={data} text={caseList.text} whole={partShown ? wholeFlatCases(wholeId)?.ids ?? null : null} busy={mining}
        onFilter={({ target, values }, ids, keep, words) => { setCaseList(null); if (target.kind === "case") filterCases(ids, keep, words); else putFilters(withValues(appliedFilters ?? {}, { key: target.key }, values, keep)); }}
        onCompare={(ids, words) => { setCaseList(null); compareCell({ ids, words, by: [], from: "a list" }); }}
        onDraw={(ids, words) => { setCaseList(null); filterCases(ids, true, words); }}
        onAddColumns={(columns) => putFilters({ ...appliedFilters, addedColumns: [...addedColumns, ...columns] })} taken={listNameTaken} onWhole={() => putFilters(carriedWithoutFilters(appliedFilters ?? {}))} onCancel={() => setCaseList(null)} />}
      {dropveil}
    </div>
  );
  // Round MW: what a big table's picker had read ahead (readAhead below) is let go with the picker. Above the returns
  // that follow, as every hook: behind them, a tool opened beside a log closed the log (round MY).
  const aheadSerial = useRef(0);
  useEffect(() => {
    if (columnChoice && !mining) return;
    aheadSerial.current += 1;
    if (!mining) void dropMineAhead();
  }, [columnChoice, mining]);
  // Round LM-C256: whoever goes by the keyboard is left where the page says what came of the last press.
  const openName = data || ocelResult ? shownLogName(data?.dataset ?? ocelDataset ?? source?.file.name ?? "The log") : "";
  useScrollBack();
  usePrintPage();
  usePageTitle({ log: datasetCard?.name ?? null, view: tool ? toolById(tool).title : data ? viewById(shownTab).title : null, busy: mining ? miningLabel : null });
  usePageFocus({ log: data ? historyLog || data.dataset : ocelResult ? `ocel\u0000${ocelDataset}` : null, view: tool ? `tool:${tool}` : data ? `view:${shownTab}` : ocelResult || source ? "view" : "",
    cases: data?.trace_count ?? 0, events: data?.event_count ?? 0, total: source?.totalCases ?? null, name: openName, busy: mining, asking: Boolean(data && columnChoice) });
  const ocelWorkspace = !data && ocelResult ? { title: "Object-centric workspace", active: tool === null, onSelect: closeTool } : undefined;

  if (tool) {
    const spec = toolById(tool);
    const content = (() => {
      switch (tool) {
        case "saved-structures": return <main className="layout-log"><SavedStructuralWorkspace/></main>;
        case "prompt-chat": return <main className="layout-log"><PromptChat mining={mining} dataset="Plain prompt"/></main>;
        case "log-query": return <main className="layout-log"><OriginalLogQueryWorkspace onOpenLog={(file,activityKey)=>{setTool(null);loadFile(file,activityKey);}}/></main>;
        case "labels": return <main className="layout-log"><OriginalLabelSplittingWorkspace/></main>;
        case "features": return <main className="layout-log"><OriginalFeaturesWorkspace/></main>;
        case "oc-playout": return <main className="layout-log original-oc-playout-workspace"><OriginalObjectCentricPlayoutWorkspace onOpenOcel={loadFile}/></main>;
        case "petri-analysis": return <main className="layout-log original-petri-analysis-workspace"><ModelExchangeWorkspace purpose="soundness" onSimulate={simulateModel}/><Advanced title="Reference API: Petri net analysis" hint="Marking equations, workflow-net checks and soundness on an exact net JSON, call by call"><OriginalPetriAnalysisWorkspace standalone/></Advanced></main>;
        case "anonymization": return <main className="layout-log original-anonymization-workspace"><OriginalAnonymizationWorkspace standalone/></main>;
        case "clustering": return <main className="layout-log original-clustering-workspace"><OriginalClusteringWorkspace standalone/></main>;
        case "organizational": return <main className="layout-log original-organizational-workspace"><ToolShortcut title="Who works with whom" file={source?.file??null} action="Open in Resources" onOpen={openShortcut("resources")}>Minera shows who performs the work, how cases are handed from one person to the next, and the handover network with its strongest ties first. Roles and resource profiles are folded below it.</ToolShortcut><Advanced title="Reference API: Social networks and roles" hint="Every organizational mining call on an independent log, with every native option"><OriginalOrganizationalWorkspace standalone/></Advanced></main>;
        case "temporal": return <main className="layout-log original-temporal-workspace"><ToolShortcut title="Average time between steps" file={source?.file??null} action="Open in Behavior" onOpen={openShortcut("behavior")}>Minera measures the average time between every two steps of a case and how much it varies, then lists the cases whose timing is unusually long or short.</ToolShortcut><Advanced title="Reference API: Temporal profiles" hint="Discover, check, parse and serialize profiles on independent inputs, call by call"><OriginalTemporalWorkspace standalone/></Advanced></main>;
        case "timing": return <main className="layout-log original-timing-workspace"><OriginalTimingWorkspace standalone/></main>;
        case "time-analysis": return <main className="layout-log original-time-analysis-workspace"><OriginalTimeAnalysisWorkspace standalone/></main>;
        case "quality": return <main className="layout-log original-quality-workspace"><ToolShortcut title="How well a model fits a log" file={source?.file??null} model="optional" action="Open in Conformance" onOpen={openShortcut("conformance")}>Conformance replays or aligns the log on your model (or one Minera discovers) and scores fitness and precision; generalization and simplicity are under More conformance tools there.</ToolShortcut><Advanced title="Reference API: Model quality" hint="Each evaluator and overload on independent inputs, with every native option"><OriginalQualityWorkspace standalone/></Advanced></main>;
        case "root-cause": return <main className="layout-log original-root-cause-workspace"><ToolShortcut title="Why cases do not fit" file={source?.file??null} model="optional" action="Open in Conformance" onOpen={openShortcut("conformance",{method:"token-replay"})}>Token replay in Conformance finds the cases that do not fit your model (or one Minera discovers) and which case attributes and durations go with them, under Replay root-cause diagnostics.</ToolShortcut><Advanced title="Reference API: Root cause analysis" hint="Cohort encoding, cohort logs and classifier fitting, call by call"><OriginalRootCauseWorkspace standalone/></Advanced></main>;
        case "ilp-genetic": return <main className="layout-log original-discovery-workspace"><OriginalDiscoveryWorkspace standalone/></main>;
        case "bose": return <main className="layout-log original-bose-workspace"><OriginalBoseWorkspace standalone/></main>;
        case "edit-distance": return <main className="layout-log original-edit-distance-workspace"><OriginalEditDistanceWorkspace standalone/></main>;
        case "emd": return <main className="layout-log original-emd-workspace"><OriginalEmdWorkspace/></main>;
        case "embedding-filter": return <main className="layout-log original-embedding-filter-workspace"><OriginalEmbeddingFilterWorkspace file={source?.file??null} source={source} onOpenLog={loadFile}/></main>;
        case "genetic-matrix": return <main className="layout-log original-genetic-matrix-workspace"><OriginalGeneticMatrixWorkspace/></main>;
        case "footprints": return <main className="layout-log original-footprints-workspace"><ToolShortcut title="Compare which steps follow which" file={source?.file??null} model="optional" action="Compare them" onOpen={openShortcut("conformance",{method:"footprints"})}>Minera compares which steps directly follow each other in the log and in your model (or one it discovers), and lists the pairs that differ. It works on unsound models too.</ToolShortcut><Advanced title="Reference API: Footprints" hint="Compare, measure, diagnose and project footprints given as data, call by call"><OriginalFootprintsWorkspace file={source?.file??null} source={source} onOpenLog={loadFile}/></Advanced></main>;
        case "log-skeleton": return <main className="layout-log original-log-skeleton-workspace"><ToolShortcut title="Rules every case keeps" file={source?.file??null} action="Open the log skeleton" onOpen={openShortcut("model",{miner:{group:"log_skeleton",variant:"classic"}})}>Process models discovers the log skeleton of the log: which steps always occur together, which always come before or after another, which never meet, and how often each occurs, then checks every case against it.</ToolShortcut><Advanced title="Reference API: Log skeleton checks" hint="Check words, traces, sources or variants against a skeleton given as JSON"><OriginalLogSkeletonWorkspace file={source?.file??null} source={source} onOpenLog={loadFile}/></Advanced></main>;
        case "declare": return <main className="layout-log original-declare-workspace"><DeclareCheck key={declareModel?.name??""} initialModel={declareModel} file={source?.file??null} source={source}/><Advanced title="Reference API: Declare models" hint="Check words, traces or sources and play models out, with every native option"><OriginalDeclareWorkspace file={source?.file??null} source={source} onOpenLog={loadFile}/></Advanced></main>;
        case "decisions": return <main className="layout-log original-decision-workspace"><ToolShortcut title="What decides each choice" file={source?.file??null} model="optional" action="Show the decisions" onOpen={openShortcut("conformance",{method:"decisions"})}>At every point where the model branches, Minera learns which case and event attributes lead to each branch ("amount ≤ 1000 → Approve") and how accurate the rule is.</ToolShortcut><Advanced title="Reference API: Decision mining" hint="Decision trees, encoded tables and data Petri nets from a PNML file, with every native option"><OriginalDecisionWorkspace file={source?.file??null} source={source}/></Advanced></main>;
        case "playout": return <main className="layout-log playout-workspace"><PlayoutWorkspace file={source?.file??null} source={source} onOpenLog={loadFile}/></main>;
        case "monte-carlo": return <main className="layout-log monte-carlo-workspace"><MonteCarloWorkspace key={simulationModel?.name??""} initialModel={simulationModel} file={source?.file??null} source={source} onOpenLog={loadFile}/></main>;
        case "model-conversion": return <main className="layout-log model-conversion-workspace"><ModelConversionWorkspace/></main>;
        case "anti-multi": return <main className="layout-log petri-anti-multi-workspace"><PetriAntiMultiWorkspace file={source?.file??null} source={source}/></main>;
        case "tree-alignment": return <main className="layout-log process-tree-alignment-workspace"><ProcessTreeAlignmentWorkspace file={source?.file??null} source={source}/></main>;
        case "inductive-inputs": return <main className="layout-log inductive-input-workspace"><ToolShortcut title="Find a model every case can finish" file={source?.file??null} ways={INDUCTIVE_WAYS} action="Show the model" onOpen={openShortcut("model")}>The Inductive Miner splits the log into sequences, choices, loops and parallel steps. The model has no dead ends, whatever the log looks like.</ToolShortcut><Advanced title="All discovery settings" hint="Weighted variants, typed tables and counted graphs as input, with every option of the miner"><InductiveInputWorkspace file={source?.file??null} source={source}/></Advanced></main>;
        case "graph-alignment": return <main className="layout-log graph-alignment-workspace"><GraphAlignmentWorkspace file={source?.file??null} source={source}/></main>;
        case "workflow-inputs": return <main className="layout-log workflow-input-workspace"><ToolShortcut title="Find the process in a log" file={source?.file??null} ways={WORKFLOW_WAYS} action="Show the model" onOpen={openShortcut("model")}>Minera draws the steps of the log and what leads to what, as a model you can check, simulate and save.</ToolShortcut><Advanced title="All discovery settings" hint="Event streams, typed tables and counted graphs as input, with every option of the miners"><WorkflowInputWorkspace file={source?.file??null} source={source}/></Advanced></main>;
        case "petri-alignment": return <main className="layout-log"><ToolShortcut title="Where cases leave the model" file={source?.file??null} model="optional" without="the ways most cases take" action="Check the cases" onOpen={openShortcut("conformance",{method:"alignments"})}>For every case Minera finds the closest way through your model and says which steps the case left out and which it did besides.</ToolShortcut><Advanced title="All alignment settings" hint="PNML models with costs of your own, other searches, column settings and every table"><PetriAlignmentWorkspace file={source?.file??null} source={source}/></Advanced></main>;
        case "token-replay": return <main className="layout-log"><ToolShortcut title="Follow the cases through a model" file={source?.file??null} model="optional" without="the ways most cases take" action="Replay the cases" onOpen={openShortcut("conformance",{method:"token-replay"})}>Minera goes through your model with every case and shows which steps came before the model allowed them, and what was still open at the end.</ToolShortcut><Advanced title="All replay settings" hint="PNML models, replay backwards, hidden steps, column settings and every table"><TokenReplayWorkspace file={source?.file??null} source={source}/></Advanced></main>;
        case "ocel-io": return <main className="layout-log"><OcelIoWorkspace file={ocelFile} busy={mining} onOpen={loadFile}/></main>;
        case "acquisition": return <main className="layout-log"><SourceAcquisitionWorkspace busy={mining} onOpen={loadFile}/></main>;
        case "model-exchange": return <main className="layout-log"><ModelExchangeWorkspace available={sourceAvailable} busy={mining} onSimulate={simulateModel} onUseModel={(file,sourceId,activityKey,inferLegacyBoundaries,process)=>{setDiscoveryModelDraft({generation:cacheGeneration.current,file,sourceId,activityKey,inferLegacyBoundaries,process});setTool(null);setTab("conformance");}}/></main>;
        case "process-cube": return <main className="layout-log"><ProcessCubeWorkspace busy={mining} available={sourceAvailable} dataset={data?.dataset??source?.file.name} data={data}/></main>;
        case "tree-generation": return <main className="layout-log"><TreeGenerationWorkspace onOpenLog={loadFile} sourceAvailable={sourceAvailable} onUseModel={async file=>{const generation=cacheGeneration.current;const schema=await requestLogQuerySchema();if(generation!==cacheGeneration.current)throw new Error("The active log changed; check this model again.");setDiscoveryModelDraft({generation,file,sourceId:schema.source_id,inferLegacyBoundaries:false});setTool(null);setTab("conformance");}}/></main>;
        case "streaming": return <main className="layout-log"><StreamingWorkspace file={source?.file??null} sourceFormat={source?.format} busy={mining} data={data??undefined} onOpen={loadFile}/></main>;
        case "related-logs": return <main className="layout-log"><RelatedLogsWorkspace file={source?.file??null} sourceFormat={source?.format} available={sourceAvailable} mining={mining} dataset={data?.dataset??source?.file.name} onOpen={loadFile}/></main>;
        default: { const unknown: never = tool; throw new Error(`no view for tool ${String(unknown)}`); }
        case "active-source": return renderActiveSource();
      }
    })();
    return shell(
      <>
        <PageHeader eyebrow={toolGroup(spec.group).title} title={spec.title} summary={spec.summary} actions={exportToggle} />
        {exportOpen && <VisualizationExplain dataset={exportDataset} busy={mining} />}
      </>,
      content,
      ocelWorkspace,
      "tool",
    );
  }
  if (exactInspection && ownedExactInspection) return shell(
    <PageHeader eyebrow="Filter result" title="Exact native operation" summary="The complete native result and diagnostics of the last exact filter." actions={<button className="btn-ghost" onClick={() => setOwnedExactInspection(false)}>Back to the log</button>} />,
    <main className="layout-log"><ExactFilterInspection run={exactInspection}/>{previousExactSuccess&&previousExactSuccess!==exactInspection&&<details><summary>Earlier returned exact native result</summary><ExactFilterInspection run={previousExactSuccess}/></details>}</main>,
  );
  if (!data && source) {
    const spec = toolById("active-source");
    return shell(<PageHeader eyebrow={toolGroup(spec.group).title} title={spec.title} summary={spec.summary} />, renderActiveSource());
  }
  if (!data && ocelResult) {
    return shell(
      <>
        <PageHeader eyebrow="Object-centric log" title={ocelDataset ?? "Object-centric log"} summary="What each kind of object goes through, where objects wait for each other, and what stands out." actions={exportToggle} />
        {error && <div className="error-banner" role="alert">{error}</div>}
        {ocelResultHasNoObjects(ocelResult.result) && <div className="empty-state" role="status"><strong>This object-centric log has no objects.</strong> Object-centric models are built from the objects each event refers to, so there is nothing to discover. Check that the file lists its objects and that each event's relationships name them.</div>}
        {exportOpen && <VisualizationExplain key={cacheGeneration.current+":"+ocelResult.variant} dataset={ocelDataset??"object-centric log"} busy={mining} onUse={draft=>{setVisualizationDraft({generation:cacheGeneration.current,draft});setExportOpen(false);}} />}
      </>,
      <main className="layout-log">
        <OcelWorkspaceHub
          result={ocelResult}
          file={ocelFile}
          busy={mining}
          onDiscover={changeOcelModel}
          name={ocelDataset ?? undefined}
          question={<PromptChat key={cacheGeneration.current+":"+(visualizationDraft?.generation===cacheGeneration.current?visualizationDraft.draft.id:"")} mining={mining} available={ocelFile!==null} ocelFile={ocelFile} dataset={ocelDataset??undefined} visualization={visualizationDraft?.generation===cacheGeneration.current?visualizationDraft.draft:null} />}
          asking={visualizationDraft?.generation===cacheGeneration.current?visualizationDraft.draft.id:null}
          onOpen={loadFile}
          onOpenObjectType={(log, type, then) => {
            if (!ocelFile) return;
            // Round RH: beside the same objects of another log, which are kept by now.
            if (then?.beside) { compareNext.current = true; comparedFrom.current = null; }
            objectTypeOpen.current = { log, parent: ocelFile, parentName: ocelDataset ?? ocelFile.name, type, ...(then ? { then } : {}) };
            loadFile(log);
          }}
        />
      </main>,
      ocelWorkspace,
    );
  }
  const chosenFrame = frameChoice && frameChoice.error === error && !mining ? frameChoice : null;
  const ownColumnsChooser = (choice: NonNullable<typeof ownColumnsChoice>) => <OwnColumnsChooser key={choice.error ?? "notice"} file={choice.whole} name={shownLogName(sourceDisplayName(choice.whole))}
    delimiter={choice.delimiter} options={choice.options as Record<string, unknown>} estimate={choice.estimate} kept={choice.kept} lookups={combinedLogOf(choice.whole)?.lookups}
    events={choice.estimate ? undefined : data?.event_count}
    onCancel={() => setOwnColumnsChoice(null)}
    onOpen={(keep, whole) => {
      // Round LM-C33: with none left out the table opens as it is (it was written again with all its columns, "Left out: .").
      pendingColumns.current = whole ? null : {whole: choice.whole, delimiter: choice.delimiter, keep, estimate: choice.estimate, options: choice.options};
      if (whole) setOwnColumnsChoice(null);
      setError(null); loadFile(choice.whole, choice.xesActivityAttribute, choice.xesOptions, choice.options);
    }} />;
  const sampleButton = sampleOffer && sampleOffer.error === error && !mining ? <>{sampleOffer.offers.map(offer => <Fragment key={offer.label}> <button className="btn-ghost landing-inspect" onClick={offer.open}>{offer.label}</button></Fragment>)}
    {chosenFrame && <SampleFrameChooser key={chosenFrame.whole.name} file={logSampleOf(chosenFrame.whole)?.whole ?? chosenFrame.whole} options={chosenFrame.options} budgetEvents={Math.round((chosenFrame.estimate.events ?? 0) * chosenFrame.share)}
      onCancel={() => setFrameChoice(null)}
      onOpen={frame => { const chosen = chosenFrame; pendingSample.current = {whole: chosen.whole, share: chosen.share, estimate: chosen.estimate, options: chosen.options, kind: "frame", frame}; setFrameChoice(null); setError(null); loadFile(chosen.whole, chosen.xesActivityAttribute, chosen.xesOptions, chosen.options); }} />}
    {ownColumnsChoice && ownColumnsChoice.error === error && ownColumnsChooser(ownColumnsChoice)}</> : null;
  const logChoicePicker = logChoice && !mining ? (
    <div className="lifecycle-steps-notice log-choice" role="group" aria-label="Which log to open">
      <p>{logChoice.message}</p>
      <div className="query-actions">{logChoice.options.map(option => (
        <button key={option.label} type="button" className="lifecycle-steps-action" onClick={() => loadFile(option.file())}>{option.label}</button>
      ))}<button type="button" className="btn-ghost" onClick={() => setLogChoice(null)}>Cancel</button></div>
    </div>
  ) : null;
  // Round MW: a big table is read and mined while its columns are being checked, as "Open" would (see loadFile): the
  // backend keeps the log aside, and the open that asks for the same one finds it done or under way.
  const readAhead = async (choice: NonNullable<typeof columnChoice>, prepare: () => Promise<PreparedTable>) => {
    const serial = ++aheadSerial.current, live = () => aheadSerial.current === serial;
    try {
      const {file, options: columns} = await prepare(), sample = await file.slice(0, 1 << 16).text(), header = csvHeaderLine(sample);
      if (header === null || !live()) return;
      const miningOptions = {...choice.miningOptions, ...columns};
      const options: MineOptions = {...choice.xesOptions, delimiter: delimiterForHeader(file.name, header, csvDataRows(sample, file.size > 1 << 16)), xesActivityAttribute: choice.xesActivityAttribute, ...miningOptions};
      const table = await readyTableAhead({file, picked: file === choice.file ? choice.picked : file, options, miningOptions, header, sample, delimiter: options.delimiter ?? ",", joinSteps: true}, live);
      if (table && live()) await startMineAhead(table.file, table.options);
    } catch {/* the open meets it itself, and says so */}
  };
  const columnPicker = columnChoice && !mining ? <CsvColumnPicker onAhead={prepare => void readAhead(columnChoice, prepare)} key={`${columnChoice.picked.name}:${columnChoice.again === true}`} before={columnChoice.before} auto={columnChoice.auto} file={columnChoice.file} disabled={mining} onCancel={() => {compareNext.current = false; setColumnChoice(null);}} onReadAs={file => loadFile(file)} onOpen={(opened, columns) => {const chosen = columnChoice; loadFile(opened === chosen.file ? chosen.picked : opened, chosen.xesActivityAttribute, chosen.xesOptions, {...chosen.miningOptions, ...columns}, chosen.auto ? chosen.before : undefined); if (chosen.tab) reopenTab.current = chosen.tab;}} guessed asBefore={columnChoice.alike} again={columnChoice.again === true} skippedLines={columnChoice.skippedLines} closing={columnChoice.closing} groupTitles={columnChoice.groupTitles} repeated={columnChoice.repeated} initial={columnChoice.initial} initialJoin={columnChoice.initialJoin} initialSteps={columnChoice.initialSteps} initialStepBy={columnChoice.initialStepBy} initialStepsApart={columnChoice.initialStepsApart} initialNamesTogether={columnChoice.initialNamesTogether} initialTook={columnChoice.initialTook} initialStatuses={columnChoice.initialStatuses} initialPause={columnChoice.initialPause} initialCaseWith={columnChoice.initialCaseWith} /> : logChoicePicker;
  // Round LM-C12: the open table's columns chosen again (a wrong guess, or the times in another column), starting
  // from the columns it was read with; the picked file opens again with the new ones.
  // Round LM-C94: with `split`, only the pause that starts a new case is another one, and the log opens without asking.
  const chooseColumnsAgain = (initial: Partial<Record<CsvPickerRole, string>>, split?: {pause: number | undefined}, caseWith?: string[]) => {
    if (!source?.picked) return;
    const roles = new Set<string>(CSV_PICKER_ROLES.map(role => role.key));
    const kept = Object.fromEntries(Object.entries(source.openOptions ?? {}).filter(([key]) => !roles.has(key))) as MineOptions;
    // Round LM-C58: a file whose activity was joined in the browser (a change history read for one field) goes back
    // to the file as picked, so every field and column is offered again, starting from the choices it was opened with.
    const joined = joinedFileChoice(source.picked);
    if (joined) {
      const roles = Object.fromEntries(Object.entries(joined.roles).filter(([, value]) => value)) as Partial<Record<CsvPickerRole, string>>;
      if (split && split.pause === undefined && roles.resourceColumn === roles.caseColumn) delete roles.resourceColumn;
      setColumnChoice({picked: joined.file, file: joined.file, xesActivityAttribute: source.xesActivityAttribute, xesOptions: source.xesOptions, miningOptions: kept, again: true, initial: roles, ...madeColumns(joined), ...(split ? {initialPause: split.pause, auto: true, tab: shownTab} : {}), ...(caseWith ? {initialCaseWith: caseWith, auto: true, tab: shownTab} : {})});
      return;
    }
    setColumnChoice({picked: source.picked, file: source.file, xesActivityAttribute: source.xesActivityAttribute, xesOptions: source.xesOptions, miningOptions: kept, again: true, initial, ...(split ? {initialPause: split.pause, auto: true, tab: shownTab} : {})});
  };
  /** An XES log's cases split at another pause: always from the file as it was before. */
  const splitXesAt = (pause: number | undefined) => {
    const read = stepsReadTogether(source?.picked);
    if (read?.pause === undefined) return;
    if (pause === undefined) { loadFile(keepEveryEvent(read.apart), undefined, source?.xesOptions, source?.openOptions); return; }
    const start = findStartSource(data ? loadedTraces(traceLoad(data)) : []);
    void readXesRewritten(async () => xesWithPauses(await openableLogFile(read.apart), pause, start, read.apart));
  };
  /** Round LM-C149: a new case starts with each round of steps, of the file's cases or those made of pauses. */
  const splitAtRounds = async (step: string) => {
    const open = source, tab = shownTab;
    if (!open?.picked) return;
    if (canReadXesTogether) {
      const read = stepsReadTogether(open.picked);
      await readXesRewritten(async (file, apart) => read?.pause === undefined ? xesWithRounds(file, step, apart) : xesWithRounds(await openableLogFile(read.apart), step, read.apart));
      return;
    }
    const delimiter = open.options?.delimiter ?? ",", names = csvHeaderNames(csvHeaderLine(await open.file.slice(0, 1 << 16).text()), delimiter), roles = logColumnRoles(names, open.options), joined = joinedFileChoice(open.picked);
    const {caseColumn: id, activityColumn, timestampColumn: time} = roles;
    if (!id || !activityColumn || !time) return;
    const columns = {id, step: activityColumn, time, ...(joined?.visits ? {made: {of: joined.roles.caseColumn === WHOLE_TABLE ? null : caseReadFrom(joined) ?? null}} : {})};
    const chosen = Object.fromEntries(Object.entries(roles).filter(([, name]) => name)) as Record<string, string>;
    const rounds = await fileWithRounds(open.file, delimiter, columns, step, open.picked, chosen);
    if (liveSource.current !== open.source_id) return;
    const by = chosen.resourceColumn ?? roundsBy(columns);
    loadFile(keepLeftOutColumns(open.file, rounds.file), undefined, undefined, {...(open.openOptions ?? {}), ...chosen, caseColumn: rounds.column, ...(by ? {resourceColumn: by} : {})});
    reopenTab.current = tab;
  };
  /** Round LM-C80: the open table read again with another column as its case or step. */
  const readColumnAs = (role: "case" | "step", column: string) => {
    if (!source?.picked) return;
    const roles = logColumnRoles(sourceHeader ?? [], source.options), key: CsvPickerRole = role === "case" ? "caseColumn" : "activityColumn";
    // A column that was the resource (or another role) before plays its new one only.
    const chosen = Object.fromEntries(Object.entries({...roles, [key]: column}).filter(([name, value]) => value && (name === key || value !== column))) as MineOptions, tab = shownTab;
    loadFile(source.picked, source.xesActivityAttribute, source.xesOptions, {...Object.fromEntries(Object.entries(source.openOptions ?? {}).filter(([, value]) => value !== column)), ...chosen});
    reopenTab.current = tab;
  };
  if (!data || !layouts) {
    return (
      <>
        <Landing
          onOpenFile={loadFile}
          onOpenFolder={openFolder}
          onPasteText={(text) => pasteLog(pastedLogFile(text))}
          onLoadSample={loadSample}
          onLoadOcelSample={loadOcelSample}
          onLoadClaimsSample={loadClaimsSample}
          onOpenTool={openTool}
          onOpenPalette={() => setPaletteOpen(true)}
          error={error}
          onOpenInInspector={inspectableFile && error?.endsWith("Choose the columns in Source inspector.") ? () => {const file = inspectableFile; setInspectableFile(null); setError(null); setPendingSourceFile(file); setTool("active-source");} : undefined}
          errorAction={sampleButton}
          mining={mining}
          miningLabel={miningLabel}
          onCancel={cancelSourceLoad}
          progress={miningProgress}
          stopping={stoppingMine}
          columnPicker={columnPicker}
          reopen={reopenable && !mining ? { name: shownLogName(reopenable.file.name), detail: `${fileSizeText(reopenable.file.size)} · opened ${savedAgo(reopenable.savedAt)}`, onReopen: () => restoreLastLog(reopenable), onForget: forgetReopenable } : undefined}
          earlier={mining ? [] : earlierLogs.map((log) => ({ id: log.id, name: shownLogName(log.name), detail: `${fileSizeText(log.size)} · opened ${savedAgo(log.savedAt)}` }))}
          onReopenEarlier={reopenEarlier}
          onForgetEarlier={forgetEarlier}
        />
        {palette}
        {dropveil}
      </>
    );
  }
  // The body, header and sidebar all follow the view actually shown: a re-mine
  // (applyFilters keeps the tab) can remove the view that was selected.
  const view = viewById(shownTab);
  // Round LM-C13: the statistics tables' workbooks are named after the log ("orders - filtered - variants.xlsx").
  const tableFileBase = exportBaseName(data.dataset, filtersActive);
  // Round QJ, QK: what can be done with cases that Conformance and Behavior found. Another part of the log is analysed anew, and what was found is gone: the cases kept are shown.
  const foundLog = { logSpan: watched, busy: mining, fileBase: tableFileBase, onCompareCases: compareCell,
    onFilterCases: source ? (ids: string[], keep: boolean, text: string) => { filterCases(ids, keep, text); selectView("log"); } : undefined };
  const askModel = shownTab === "llm" && <AskModel key={cacheGeneration.current+":"+(visualizationDraft?.generation===cacheGeneration.current?visualizationDraft.draft.id:"")} data={data} mining={mining} available={sourceAvailable} onOpenFiltered={loadFile} visualization={visualizationDraft?.generation===cacheGeneration.current?visualizationDraft.draft:null} />;
  const exportable = shownTab!=="llm"&&shownTab!=="query"&&shownTab!=="embeddings"&&shownTab!=="anonymization"&&shownTab!=="report";
  return shell(
    <>
      <PageHeader
        eyebrow={VIEW_GROUPS.find((group) => group.id === view.group)?.title}
        title={view.title}
        summary={view.summary}
        actions={<>
          {source?.kept && <button className="btn-ghost" disabled={mining || savingAnalysis} onClick={() => setAskSave(true)}
            title="One file with the log, its columns, filters, renames, targets, rules and your report's notes. Opened in Minera, here or by a colleague, it shows the log as you left it; with filters on you can choose whether it holds the whole log or only the cases shown">{savingAnalysis ? "Saving…" : "Save analysis"}</button>}
          {exportable && !emptied && exportToggle}
        </>}
      />
      <PageSections key={shownTab} filtered={filteredShown} />
      {/* Round PG: stays in view as what is under way does: a filter clicked further down the page failed without a word. */}
      {error && <div className="error-banner page-error" role="alert"><div>{error}{sampleButton}</div><button type="button" className="btn-ghost" onClick={() => setError(null)}>Close</button></div>}
      {columnPicker}
      {(mining || stoppingMine) && <MiningStatusBar label={mining ? miningLabel : null} progress={mining ? miningProgress : null} onCancel={mining ? cancelSourceLoad : undefined} />}
      {data.event_count === 0 && !emptied && <div className="empty-state" role="status"><strong>No events were read from {shownLogName(data.dataset)}.</strong> Check that the file is not empty and that its header row names the case, activity and timestamp columns (for example <code>case_id</code>, <code>activity</code>, <code>timestamp</code>), then open it again.</div>}
      {exportable && !emptied && exportOpen && <VisualizationExplain key={cacheGeneration.current+":"+shownTab} dataset={data.dataset} busy={mining} wholeLog onUse={draft=>{setVisualizationDraft({generation:cacheGeneration.current,draft});setTab("llm");setExportOpen(false);}} />}
      {!emptied && (shownTab === "log" || shownTab === "dotted" || shownTab === "dfg") && <Kpis data={data} baseline={source?.baseline} filtered={Boolean(source && appliedFilters)} logSpan={source?.nearSpan ?? source?.span} watched={watched} wholeId={wholeId} compact={shownTab !== "log"} />}
      {source && !mining && handed && <AnalysisNotice handed={handed} onShow={(ids, words) => { filterCases(ids, true, words); selectView("log"); }} onTakeBack={takeBack} onClose={() => tellHanded(null)} />}
      {source && !mining && !filtersActive && <FilteredFileNotice key={wholeId} name={shownLogName(source.file.name)} cases={data.trace_count} />}
      {source && !mining && carriedFilters && !filtersActive && (hasSomethingCarried(carriedFilters) || comparesCarried(carriedFilters) && !comparingLogs) && (
        <CarriedFiltersNotice carried={carriedFilters} dataset={shownLogName(source.file.name)} activities={source.activities} resources={source.resources} columns={ownColumnNames} span={source.span} clock={source.clock} caseIds={wholeFlatCases(wholeId)?.ids}
          gone={carriedGone} held={heldBeside(data.dataset, data.trace_count)} onKeep={() => { const held = heldBeside(data.dataset, data.trace_count); if (held) filterCases([...held.ids], true, `cases unusual beside ${held.against}`); }}
          onHold={holdBeside(carriedFilters.from, carriedLater)}
          onCompare={comparesCarried(carriedFilters) && !comparingLogs ? () => { setCompareChoice({ ...NO_CHOICE, by: LOGS }); selectView("compare"); } : undefined}
          onTogether={comparesCarried(carriedFilters) && !(source && holdsTableRows(source.file)) ? openTogether([carriedFilters.from]) : undefined}
          onApply={(filters) => {
            const setup = carriedFilters.setup;
            if (setup?.targets.length) setCaseTargets(shownLogName(data.dataset), setup.targets);
            if (setup?.rules?.length) setCaseRules(shownLogName(data.dataset), setup.rules);
            if (setup?.tables?.length) setOwnTables(shownLogName(data.dataset), setup.tables);
            if (setup?.remedies?.length) setRemedies(shownLogName(data.dataset), setup.remedies);
            if (setup?.phases?.length) setPhases(shownLogName(data.dataset), setup.phases);
            carrySystemMarks(carriedFilters.from, shownLogName(data.dataset)); carryEndMarks(carriedFilters.from, shownLogName(data.dataset)); carryCaseNotes(carriedFilters.from, shownLogName(data.dataset)); carryReview(carriedFilters.from, shownLogName(data.dataset));
            if (setup?.compare) setCompareChoice(setup.compare);
            if (!hasActiveFilters(filters) && !hasActiveMinerOptions(filters)) { setCarriedFilters(null); return; }
            seedForm(filters); applyFilters(filters); }}
          brought={carriedFilters.setup?.remedies?.length ? <CarriedRemedies data={data} remedies={carriedFilters.setup.remedies} filtered={partShown} wholeId={wholeId} /> : undefined}
          onDismiss={() => setCarriedFilters(null)} />
      )}
      {source && !mining && stepsState && ["log", "dfg", "model", "conformance", "behavior", "timing"].includes(shownTab) && <LifecycleStepsNotice state={stepsState} timing={shownTab === "timing"} lifecycles={source.lifecycles} onApply={applyStepFilters} />}
      {source && !mining && statusState && ["log", "dfg", "model", "conformance", "behavior", "timing"].includes(shownTab) && <LifecycleStatusNotice state={statusState} lifecycles={source.lifecycles} activities={statusState === "merged" && data ? data.activities.map(a => a.name) : source.activities} onApply={applyStatusNames} />}
      {source && !mining && shownTab === "log" && <ReadingNotes key={`notes${cacheGeneration.current}`}>
        {leftOutColumns(source.file).length > 0 && (
          <div className="lifecycle-steps-notice" role="status">
            <p>{leftOutText(source.file)}</p>
          </div>
        )}
        <TextEncodingNotice file={source.file} onOpen={file => loadFile(file)} />
        {mendedNote(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{mendedText(mendedNote(source.file)!)}</p></div>
        )}
        {readAmounts(source.file).length > 0 && (
          <div className="lifecycle-steps-notice" role="status"><p>{amountsText(readAmounts(source.file))}</p></div>
        )}
        {[sheetLayoutText(source.file), signedDatesText(source.file), handTimesText(source.file), stepClocksText(source.file), dayRunsText(source.file)].filter(Boolean).map(text => (
          <div key={text} className="lifecycle-steps-notice" role="status"><p>{text}</p></div>
        ))}
        {filledDownColumns(source.file).length > 0 && (
          <div className="lifecycle-steps-notice" role="status"><p>{filledDownText(filledDownColumns(source.file))}</p></div>
        )}
        {runNumbersText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{runNumbersText(source.file)}</p></div>
        )}
        {clockTimesText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{clockTimesText(source.file)}</p></div>
        )}
        {writtenChangesText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{writtenChangesText(source.file)}</p></div>
        )}
        {relativeTimesText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{relativeTimesText(source.file)}</p></div>
        )}
        {datePartsText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{datePartsText(source.file)}</p></div>
        )}
        {(datevText(source.file) ?? outlineText(source.file) ?? statusRowsText(source.file) ?? splitNamesText(source.file)) && (
          <div className="lifecycle-steps-notice" role="status"><p>{datevText(source.file) ?? outlineText(source.file) ?? statusRowsText(source.file) ?? splitNamesText(source.file)}</p></div>
        )}
        {dittosText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{dittosText(source.file)}</p></div>
        )}
        {plainDigitsText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{plainDigitsText(source.file)}</p></div>
        )}
        {versionsText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{versionsText(source.file)}</p></div>
        )}
        {delayedClocksText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{delayedClocksText(source.file)}</p></div>
        )}
        {timeRangesText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{timeRangesText(source.file)}</p></div>
        )}
        {blankStepsText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{blankStepsText(source.file)}</p></div>
        )}
        {repliesText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{repliesText(source.file)}</p></div>
        )}
        {(tripsText(source.file) ?? bookingsText(source.file) ?? kindTimesText(source.file) ?? kindCodesText(source.file) ?? bedMovesText(source.file) ?? codeWordsText(source.file) ?? limitsText(source.file)) && (
          <div className="lifecycle-steps-notice" role="status"><p>{tripsText(source.file) ?? bookingsText(source.file) ?? kindTimesText(source.file) ?? kindCodesText(source.file) ?? bedMovesText(source.file) ?? codeWordsText(source.file) ?? limitsText(source.file)}</p></div>
        )}
        {platformLinesText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{platformLinesText(source.file)}</p></div>
        )}
        {notDoneText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{notDoneText(source.file)}</p></div>
        )}
        {salesLinesText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{salesLinesText(source.file)}</p></div>
        )}
        {codeGroupsText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{codeGroupsText(source.file)}</p></div>
        )}
        {pathPartsText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{pathPartsText(source.file)}</p></div>
        )}
        {mailDomainsText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{mailDomainsText(source.file)}</p></div>
        )}
        {oldDatesText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{oldDatesText(source.file)}</p></div>
        )}
        {dayClocksText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{dayClocksText(source.file)}</p></div>
        )}
        {unknownMarksText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{unknownMarksText(source.file)}</p></div>
        )}
        {jsonCellsText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{jsonCellsText(source.file)}</p></div>
        )}
        {stepTexts(source.file) && source.options?.activityColumn === stepTexts(source.file)!.column && (
          <div className="lifecycle-steps-notice" role="status"><p>{stepTextsText(source.file)}</p></div>
        )}
        {numberedStepsText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{numberedStepsText(source.file)}</p></div>
        )}
        {openEndsText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{openEndsText(source.file)}</p></div>
        )}
        {firstStagesText(source.file) && (
          <div className="lifecycle-steps-notice" role="status"><p>{firstStagesText(source.file)}</p></div>
        )}
        {(stepsAcrossText(source.file) ?? stepsUntilText(source.file)) && (
          <div className="lifecycle-steps-notice" role="status"><p>{stepsAcrossText(source.file) ?? stepsUntilText(source.file)}</p></div>
        )}
        {hl7Note(source.file) && <div className="lifecycle-steps-notice" role="status"><p>{hl7NoteText(hl7Note(source.file)!)}</p></div>}
        {xesStepWordsText(source.file) && <div className="lifecycle-steps-notice" role="status"><p>{xesStepWordsText(source.file)}</p></div>}
        {source.reopened && source.made?.filter(note => note !== stepsReadTogether(source.picked)?.text && note !== rowZonesText(source.file) && !SAMPLED_NOTE.test(note)).map(note => (
          // Round LM-C75: the notes on a log joined, sampled or narrowed before a reload (or in the analysis opened).
          <div key={note} className="lifecycle-steps-notice made-log-notice" role="status"><LongNote text={note} /></div>
        ))}
      </ReadingNotes>}
      {/* That it is not the whole log stays in view. */}
      {source && !mining && shownTab === "log" && source.reopened && source.made?.filter(note => SAMPLED_NOTE.test(note)).map(note => <div key={note} className="lifecycle-steps-notice made-log-notice" role="status"><LongNote text={note} /></div>)}
      {source && !mining && hasNoTimes(source.file, source.options?.timestampColumn) && ["log", "timing", "compare", "tables", "improve", "dotted", "report", "batches"].includes(shownTab) && (
        <div className="lifecycle-steps-notice" role="status"><p>{rowOrderText(source.file)}</p></div>
      )}
      {source && !mining && shownTab === "log" && <ShortenedIdsNotice file={source.file} caseColumn={source.options?.caseColumn} activityColumn={source.options?.activityColumn} />}
      {/* Round LM-C107: which number of the dates is read as the day, where the file does not say. */}
      {source && !mining && !filtersActive && canReadTogether && shownTab === "log" && dateOrderText(source.file) && (
        <div className="lifecycle-steps-notice" role="status">
          <p>{dateOrderText(source.file)}</p>
          <button type="button" className="lifecycle-steps-action" onClick={() => { void readRewritten((file, delimiter, _column, apart) => fileWithDatesTurned(file, delimiter, apart)); }}>Read the {dateOrderOf(source.file)!.dayFirst ? "month" : "day"} first</button>
        </div>
      )}
      {/* Round LM-C160: the times of a table that names a time zone in each row, on those clocks or as they are written. */}
      {source && !mining && shownTab === "log" && rowZonesText(source.file) && (
        <div className="lifecycle-steps-notice" role="status">
          <p>{rowZonesText(source.file)}</p>
          {!filtersActive && canReadTogether && rowZonesOf(source.file)!.times.some(({time}) => sourceHeader?.includes(time)) && <button type="button" className="lifecycle-steps-action" onClick={() => { void readRewritten((file, delimiter) => fileWithRowZonesTurned(file, delimiter)); }}>{rowZonesOf(source.file)!.applied ? "Read the times as written" : "Use each row's time zone"}</button>}
        </div>
      )}
      {source && !mining && shownTab === "log" && workbookNote(source.file) && (() => {
        // Round LM-C12: which sheets of a workbook opened, and the others one click away.
        const note = workbookNote(source.file)!;
        const choices = [
          // Round LM-C229: the purchases beside the sales of a program's tables.
          ...(note.program?.also ?? []).slice(0, 6).map(({kind, many}) => ({name: processPick(kind), label: `Open the ${many} instead`})),
          ...(note.fileCases || !note.program && note.opened.length > 12 ? [] : note.opened.length > 1 ? (note.program?.main ?? note.opened).map(name => ({name, label: `Open only “${name}”`})) : note.lookups ? [{name: note.opened[0], label: `Open “${note.opened[0]}” without the added columns`}] : []),
          // Round LM-C228: of a program's hundred tables those with its history are what may be wanted by itself.
          ...(note.program ? [] : note.others.slice(0, 6)).map(other => ({name: other.name, label: `Open “${other.name}” instead`}))];
        return (
          <div className="lifecycle-steps-notice workbook-sheets-notice" role="status">
            <LongNote text={workbookNoteText(note)} />
            {choices.length > 0 && <div className="query-actions">{choices.map(choice => (
              <button key={choice.label} type="button" className="lifecycle-steps-action" onClick={() => loadFile(workbookSheetFile(note.workbook, choice.name))}>{choice.label}</button>
            ))}</div>}
          </div>
        );
      })()}
      {source && !mining && shownTab === "log" && programLogNote(source.file) && (() => {
        // Round LM-C79: what a program's log was read as, and the other ids its lines could be put together by.
        const note = programLogNote(source.file)!;
        return (
          <div className="lifecycle-steps-notice program-log-notice" role="status">
            <p>{programLogNoteText(note)}</p>
            {note.others.length > 0 && <div className="query-actions">{note.others.map(by => (
              <button key={by ?? ""} type="button" className="lifecycle-steps-action" onClick={() => loadFile(programLogBy(note.source, by))}>{by === null ? "Read as visits instead" : `One case per “${caseWord(by)}” instead`}</button>
            ))}</div>}
          </div>
        );
      })()}
      {source && !mining && shownTab === "log" && jsonTableNote(source.file) && (
        // Round LM-C28: where in a JSON file the events were, and its other lists of records.
        <div className="lifecycle-steps-notice json-table-notice" role="status">
          <LongNote text={jsonTableNoteText(jsonTableNote(source.file)!)} />
          {jsonTableNote(source.file)!.feed?.plain !== undefined && <div className="query-actions">
            <button type="button" className="lifecycle-steps-action" onClick={() => loadFile(jsonPickFile(jsonTableNote(source.file)!.source, jsonTableNote(source.file)!.feed!.plain!))}>Open it as a plain table instead</button>
          </div>}
          {(jsonTableNote(source.file)!.others.length > 0 || (jsonTableNote(source.file)!.lookups && jsonTableNote(source.file)!.path)) && <div className="query-actions">
            {/* Round LM-C30: the events list on its own, without the fields the other lists added. */}
            {jsonTableNote(source.file)!.lookups && jsonTableNote(source.file)!.path && (
              <button type="button" className="lifecycle-steps-action" onClick={() => loadFile(jsonPickFile(jsonTableNote(source.file)!.source, jsonTableNote(source.file)!.path!))}>Open “{jsonTableNote(source.file)!.path}” without the added columns</button>
            )}
            {jsonTableNote(source.file)!.others.slice(0, 4).map(other => (
            <button key={other.path} type="button" className="lifecycle-steps-action" onClick={() => loadFile(jsonPickFile(jsonTableNote(source.file)!.source, other.path))}>Open “{other.path}” instead</button>
          ))}</div>}
        </div>
      )}
      {source && !mining && shownTab === "log" && archiveNote(source.picked) && (() => {
        // Round LM-C26: which log of a zip archive opened, and its other logs one click away.
        const note = archiveNote(source.picked)!;
        const choices = note.others.slice(0, 6).map(other => ({paths: [other.path], label: `Open “${other.path.slice(other.path.lastIndexOf("/") + 1)}” instead`}));
        if (note.joinable) choices.push({paths: [note.opened, ...note.others.map(other => other.path)], label: `Open all ${note.others.length + 1} as one log`});
        return (
          <div className="lifecycle-steps-notice archive-logs-notice" role="status">
            <p>{archiveNoteText(note)}</p>
            {choices.length > 0 && <div className="query-actions">{choices.map(choice => (
              <button key={choice.label} type="button" className="lifecycle-steps-action" onClick={() => loadFile(archivePickFile(note.archive, choice.paths))}>{choice.label}</button>
            ))}</div>}
          </div>
        );
      })()}
      {source && !mining && shownTab === "log" && source.combined && (
        <div className="lifecycle-steps-notice combined-log-notice" role="status">
          <LongNote text={combinedNotice(source.combined, source.narrowed?.left)} />
          {/* Round LM-C30: the event table on its own, as a workbook's events sheet could already open. */}
          {source.combined.lookups?.added.length && source.combined.eventFiles?.length ? <div className="query-actions">
            {/* Round LM-C30: or with only some of the columns (round LM-C32: its own and the added ones, as a wide table's). */}
            {!source.narrowed && source.picked ? (
              <button type="button" className="lifecycle-steps-action" onClick={() => setOwnColumnsChoice({whole: source.picked!, delimiter: source.delimiter ?? ",", xesActivityAttribute: source.xesActivityAttribute, xesOptions: source.xesOptions, options: sourceImportOptions(source.options ?? {})})}>Choose the columns…</button>
            ) : null}
            <button type="button" className="lifecycle-steps-action" onClick={() => { const file = eventsOnlyFile(source.combined!); if (file) loadFile(file, source.xesActivityAttribute, source.xesOptions, source.openOptions); }}>
              Open {source.combined.eventFiles.length > 1 ? `the ${source.combined.eventFiles.length} parts of “${source.combined.lookups.events}”` : `“${source.combined.lookups.events}”`} without the added columns
            </button>
          </div> : null}
          {source.combined.given && source.combined.program?.also?.length ? <div className="query-actions">{source.combined.program.also.slice(0, 6).map(({kind, many}) => (
            <button key={kind} type="button" className="lifecycle-steps-action" onClick={() => loadFile(processFiles(source.combined!, kind))}>Open the {many} instead</button>
          ))}</div> : null}
          {ownColumnsChoice && !ownColumnsChoice.error && !source.narrowed && ownColumnsChoice.whole === source.picked && ownColumnsChooser(ownColumnsChoice)}
        </div>
      )}
      {source && !mining && shownTab === "log" && source.narrowed && (
        // Round LM-C31: a wide table opened with some of its columns, and the columns chosen again.
        <div className="lifecycle-steps-notice narrowed-log-notice" role="status">
          <p>{narrowedNotice(source.narrowed, shownLogName(sourceDisplayName(source.narrowed.whole)))}</p>
          <div className="query-actions">
            <button type="button" className="lifecycle-steps-action" onClick={() => setOwnColumnsChoice({whole: source.narrowed!.whole, delimiter: source.narrowed!.delimiter, estimate: source.narrowed!.estimate, kept: source.narrowed!.kept, xesActivityAttribute: source.xesActivityAttribute, xesOptions: source.xesOptions, options: source.openOptions ?? {}})}>Choose the columns…</button>
          </div>
          {ownColumnsChoice && !ownColumnsChoice.error && ownColumnsChoice.whole === source.narrowed.whole && ownColumnsChooser(ownColumnsChoice)}
        </div>
      )}
      {source && !mining && shownTab === "log" && source.sample && (
        <div className="lifecycle-steps-notice" role="status"><p>{sampleNotice(source.sample)}</p></div>
      )}
      {source && !mining && shownTab === "log" && source.closing && (
        <div className="lifecycle-steps-notice" role="status"><p>{closingText(source.closing, !!source.combined || (workbookNote(source.file)?.opened.length ?? 0) > 1)}</p></div>
      )}
      {source && !mining && shownTab === "log" && incompleteRowsText(source.incompleteRows) && (
        <div className="lifecycle-steps-notice" role="status"><p>{incompleteRowsText(source.incompleteRows, source.options?.caseColumn, source.options?.activityColumn)}</p></div>
      )}
      {source && !mining && shownTab === "log" && source.untimedRows && (
        <UntimedRowsNotice untimed={source.untimedRows} left={rowsLeftOut} onFilterCases={filterCases} />
      )}
      {source && !mining && !columnChoice && shownTab === "log" && source.picked && !source.sample && <LogColumnsLine file={source.file} before={source.columnsAs} options={source.options} onChange={(roles) => chooseColumnsAgain(roles)} filtered={filtersActive} onPause={(pause) => chooseColumnsAgain({}, {pause})} onRounds={(step) => { void splitAtRounds(step); }} data={data} steps={joinedFileChoice(source.picked)?.steps} stepBy={joinedFileChoice(source.picked)?.stepBy} stepResource={joinedFileChoice(source.picked)?.roles.resourceColumn} stepsApart={joinedFileChoice(source.picked)?.stepsApart} choice={joinedFileChoice(source.picked)}
        onChooseKept={!source.narrowed && !source.combined?.lookups?.added.length ? () => setOwnColumnsChoice({whole: source.file, delimiter: source.delimiter ?? ",", xesActivityAttribute: source.xesActivityAttribute, xesOptions: source.xesOptions, options: sourceImportOptions(source.options ?? {})}) : undefined} />}
      {source && !mining && !columnChoice && shownTab === "log" && <AddedColumnsLine />}
      {/* Round LM-C32: the columns of a wide table that opened, chosen (it opens and filters faster with fewer). */}
      {source && !mining && shownTab === "log" && ownColumnsChoice && !ownColumnsChoice.error && !source.narrowed && !source.combined?.lookups?.added.length && ownColumnsChoice.whole === source.file && ownColumnsChooser(ownColumnsChoice)}
      {source && !mining && shownTab === "log" && stepsReadTogether(source.picked) && (
        <StepsApartNotice text={stepsReadTogether(source.picked)!.text} back={stepsReadTogether(source.picked)!.back} onApart={() => {const read = stepsReadTogether(source.picked)!; loadFile(keepEveryEvent(read.apart), undefined, undefined, read.roles);}}>
          {data && stepsReadTogether(source.picked)!.pause !== undefined && <PauseSelect key={stepsReadTogether(source.picked)!.pause} data={data} pause={stepsReadTogether(source.picked)!.pause!} of={undefined} filtered={filtersActive} onApply={splitXesAt} onRounds={(step) => { void splitAtRounds(step); }} />}
        </StepsApartNotice>
      )}
      {source && !mining && !columnChoice && !filtersActive && (canReadTogether && !joinedFileChoice(source.picked)?.steps && !joinedFileChoice(source.picked)?.statuses && !hasNoTimes(source.file, source.options?.timestampColumn) || canReadXesTogether) && ["log", "dfg"].includes(shownTab) && (
        <BurstsNotice key={`bursts${cacheGeneration.current}`} data={data} split={!!joinedFileChoice(source.picked)?.visits || stepsReadTogether(source.picked)?.pause !== undefined} onRounds={(step) => { void splitAtRounds(step); }} log={shownLogName(source.file.name)} of={canReadTogether && !joinedFileChoice(source.picked)?.visits ? logColumnRoles(sourceHeader ?? [], source.options).caseColumn || undefined : undefined}
          onApply={(pause) => { if (canReadXesTogether) void readXesRewritten((file, apart) => xesWithPauses(file, pause, findStartSource(loadedTraces(traceLoad(data))), apart)); else chooseColumnsAgain(logColumnRoles(sourceHeader ?? [], source.options), {pause}); }} />
      )}
      {source && !mining && !filtersActive && (canReadTogether && !source.lifecycles.length || canReadXesTogether && source.lifecycles.every(name => /^complete$/i.test(name.trim()))) && ["log", "dfg", "timing"].includes(shownTab) && (
        <StepsTogetherNotice key={`steps${cacheGeneration.current}`} data={data} onApply={(steps) => { void readStepsTogether(steps); }} />
      )}
      {source && !mining && !filtersActive && canReadTogether && ["log", "dfg"].includes(shownTab) && (
        <IdSpellingsNotice key={`ids${cacheGeneration.current}`} data={data} onApply={(spellings) => { void readRewritten((file, delimiter, column, apart) => fileWithIdsAlike(file, delimiter, column, spellings, apart)); }} />
      )}
      {source && !mining && !columnChoice && !filtersActive && (canReadTogether && !joinedFileChoice(source.picked)?.steps && !joinedFileChoice(source.picked)?.statuses && !joinedFileChoice(source.picked)?.visits && !hasNoTimes(source.file, source.options?.timestampColumn) || canReadXesTogether) && ["log", "dfg", "timing"].includes(shownTab) && (
        <IdsAgainNotice key={`again${cacheGeneration.current}`} data={data} log={shownLogName(source.file.name)} onApply={({ rule }) => {
          if (canReadXesTogether) void readXesRewritten((file, apart) => xesWithIdsApart(file, rule, loadedTraces(traceLoad(data)).map(({case_id}) => case_id), apart));
          else void readRewritten((file, delimiter, id, apart, {activityColumn: step, timestampColumn: time}) => step && time ? fileWithIdsApart(file, delimiter, {id, step, time}, rule, apart) : Promise.resolve(file));
        }} />
      )}
      {source && !mining && !columnChoice && !filtersActive && (canReadTogether && mayHoldParts(joinedFileChoice(source.picked)) || canReadXesTogether) && ["log", "dfg", "timing"].includes(shownTab) && (
        <CasePartsNotice key={`parts${cacheGeneration.current}`} data={data} log={shownLogName(source.file.name)} onApply={({ column }) => {
          // Round LM-C304: a kitchen's checks, a row for each dish with its times beside it: "Ordered" of all of them is one step of the check, so the table is read again with the dish.
          if (joinedFileChoice(source.picked)?.steps) chooseColumnsAgain({}, undefined, [column]);
          else if (canReadXesTogether) void readXesRewritten((file, apart) => xesWithPartsApart(file, column, apart));
          else void readRewritten((file, delimiter, id, apart) => fileWithPartsApart(file, delimiter, id, column, apart));
        }} />
      )}
      {source && !mining && !columnChoice && !filtersActive && (canReadTogether && !joinedFileChoice(source.picked)?.steps || canReadXesTogether) && ["log", "dfg"].includes(shownTab) && (
        <StepDetailsNotice key={`details${cacheGeneration.current}`} data={data} log={shownLogName(source.file.name)} onApply={(found) => {
          if (canReadXesTogether) void readXesRewritten((file, apart) => xesWithStepDetails(file, found, apart));
          else void readRewritten((file, delimiter, _column, apart, {activityColumn}) => activityColumn ? fileWithStepDetails(file, delimiter, activityColumn, found, apart) : Promise.resolve(file));
        }} />
      )}
      {source && !mining && !columnChoice && !filtersActive && canReadTogether && !joinedFileChoice(source.picked) && ["log", "dfg"].includes(shownTab) && (
        <WrongColumnsNotice key={`columns${cacheGeneration.current}`} data={data} columns={sourceHeader ?? []} onRead={readColumnAs} onChoose={() => chooseColumnsAgain(logColumnRoles(sourceHeader ?? [], source.options))} />
      )}
      {source && !mining && !filtersActive && canReadTogether && (sourceHeader ?? []).some((name) => name === STRUCK || name === HIDDEN) && ["log", "dfg"].includes(shownTab) && (
        <RowLooksNotice key={`looks${cacheGeneration.current}`} data={data} onApply={(column) => { void readRewritten((file, delimiter, _column, apart) => fileWithoutLook(file, delimiter, column, apart)); }} />
      )}
      {source && !mining && !filtersActive && canReadTogether && ["log", "dfg"].includes(shownTab) && (
        <DoubledRowsNotice key={`rows${cacheGeneration.current}`} data={data} file={source.file} lines={source.lifecycles.length > 1 || hasNoTimes(source.file, source.options?.timestampColumn) ? null : {delimiter: source.options?.delimiter ?? ",", roles: logColumnRoles(sourceHeader ?? [], source.options)}}
          onApply={() => { void readRewritten((file, _delimiter, _column, apart) => fileWithRowsOnce(file, apart)); }} onTogether={() => { void readRewritten((file, delimiter, _column, apart, roles) => fileWithStepLinesTogether(file, delimiter, roles, apart)); }} />
      )}
      {source && !mining && !filtersActive && canReadTogether && source.lifecycles.length < 2 && !hasNoTimes(source.file, source.options?.timestampColumn) && ["log", "dfg", "timing"].includes(shownTab) && (
        <WorkedSpellsNotice key={`spells${cacheGeneration.current}`} data={data} onApply={({ begun, again }) => { void readRewritten((file, delimiter, _column, apart, roles) => fileWithSpellsTogether(file, delimiter, roles, begun, apart, !again)); }} />
      )}
      {source && !mining && !filtersActive && canReadTogether && !hasNoTimes(source.file, source.options?.timestampColumn) && ["log", "dfg", "timing"].includes(shownTab) && (
        <SnapshotsNotice key={`states${cacheGeneration.current}`} data={data} step={logColumnRoles(sourceHeader ?? [], source.options).activityColumn} onApply={() => { void readRewritten((file, delimiter, column, apart, roles) => fileWithChangesOnly(file, delimiter, {id: column, step: roles.activityColumn ?? "", time: roles.timestampColumn ?? ""}, apart)); }} />
      )}
      {source && !mining && !filtersActive && (canReadTogether && !hasNoTimes(source.file, source.options?.timestampColumn) || canReadXesTogether) && ["log", "dfg"].includes(shownTab) && (
        <UsualOrderNotice key={`order${cacheGeneration.current}`} data={data} onApply={() => { if (canReadXesTogether) void readXesRewritten(xesInUsualOrder); else void readRewritten((file, delimiter, column, apart, roles) => fileInUsualOrder(file, delimiter, {id: column, step: roles.activityColumn ?? "", time: roles.timestampColumn ?? ""}, apart)); }} />
      )}
      {source && !mining && ["log", "dotted", "dfg", "timing"].includes(shownTab) && <TextTimesNotice key={cacheGeneration.current} data={data} column={source.options?.timestampColumn} onChooseColumns={source.picked && !source.sample ? () => chooseColumnsAgain({}) : undefined} onOpen={(file, columns) => { loadFile(file, undefined, columns); reopenTab.current = shownTab; }} />}
      {exactInspection&&<details className="exact-result"><summary>Latest complete exact native result and request</summary><ExactFilterInspection run={exactInspection}/></details>}
      {source && wholeId && !filtersActive && !mining && <KeepWholeCases data={data} wholeId={wholeId} onKept={() => { setCasesKept((count) => count + 1); setCasesListed((count) => count + 1); }} />}
      {source && (
        <Filters
          key={`${sourceLoadSerial}:${filterSeed.serial}`}
          view={shownTab}
          initialRemovedLifecycles={filterSeed.removedLifecycles}
          initialActivityWithLifecycle={filterSeed.activityWithLifecycle}
          initialFilters={filterSeed.filters}
          initialPending={filterSeed.pending}
          draft={formDraft}
          activities={filterActivities}
          resources={source.resources}
          lifecycles={source.lifecycles}
          attributes={stepColumns}
          caseAttributes={caseColumns}
          data={data}
          phases={logPhases}
          active={filtersActive}
          mining={mining}
          onApply={(filters) => applyFilters(formFiltersFollowing(filters, appliedFilters ?? {}, ownNames()))}
          onCount={countFilters}
          onExactEdit={cancelSourceLoad}
          summary={source.totalCases !== undefined && data && appliedFilters
            ? {shown: data.trace_count, total: source.totalCases, phrases: describeFilters(appliedFilters), parts: filterParts(appliedFilters, ownNames())} : undefined}
          onPut={putFilters}
          onCaseList={() => setCaseList({})}
          partRequest={partRequest}
          undoTo={undoTo} redoTo={redoTo} onStep={(step) => stepFilters.current(step)}
          onCompare={traceFacts(data).hasCases ? compareFiltered : undefined}
          variantRequest={variantRequest}
          mapFilterRequest={mapFilterRequest}
          clock={source.clock ?? dataClock(data)}
          span={source.span ?? logSpan(data)}
          startColumn={likelyStartColumn(source.attributes)}
          barExtra={<SavedFilters dataset={shownLogName(source.file.name)} applied={appliedFilters ?? null} activities={source.activities} resources={source.resources} columns={ownColumnNames} span={source.span} caseIds={wholeFlatCases(wholeId)?.ids}
            mining={mining} onApply={(filters) => { seedForm(filters); applyFilters(filters); }} />}
        />
      )}
    </>,
    emptied && source ? <NoCasesLeft parts={filterParts(appliedFilters ?? {}, ownNames())} total={source.totalCases ?? 0} busy={mining} onPut={putFilters} onChange={(part) => setPartRequest((last) => ({ part, serial: (last?.serial ?? 0) + 1 }))}
      onCount={(filters, signal) => countFilters(filters, signal).then((counted) => counted?.whole?.cases ?? null)}
      onUndo={undoTo ? () => { stepFilters.current("undo"); } : undefined} onClear={() => putFilters(carriedWithoutFilters(appliedFilters ?? {}))} /> :
    <LogShownContext.Provider value={{ data, filters: filterWords, allCases: partShown ? source?.totalCases ?? data.trace_count : null }}>
      {shownTab === "log" && (
        <main className="layout-log">
          <EventLogView data={data} available={sourceAvailable} filtered={filtersActive} part={partShown} filterWords={filterWords} busy={mining} fileBase={tableFileBase} logSpan={watched} stoppedFiltered={stoppedCasesFiltered(appliedFilters)} allCases={partShown ? source?.totalCases ?? data.trace_count : null}
            onKeepPeriod={source ? keepPeriod : undefined} onNearSpan={(nearSpan) => setSource((current) => current && current.nearSpan?.[0] !== nearSpan[0] ? { ...current, nearSpan } : current)}
            wholeId={wholeId}
            onDropSteps={source ? dropSteps : undefined} onFilterSteps={source ? filterSteps : undefined} onFilterAttribute={source ? filterAttribute : undefined} onMergeSteps={source ? mergeSteps : undefined} onMergeResources={source ? mergeResources : undefined} onMergeValues={source ? mergeValues : undefined} onRenameValue={source ? renameValue : undefined}
            caseRequest={caseRequest} onCaseShown={() => setCaseRequest(null)} onShowOverTime={showOverTime} onCompare={compareValue} columnNames={exportNames}
            appliedFilters={appliedFilters} onApplyFilters={source ? applySearchFilters : undefined} onCaseList={source ? (text) => setCaseList({ text }) : undefined} />
        </main>
      )}
      {shownTab === "conformance" && models.status !== "ready" && <main className="layout-log"><ModelsPending data={data} /></main>}
      {shownTab === "model" && (
        <main className="layout-log">
          <ProcessModel
            onOpenPlayout={loadFile}
            key={cacheGeneration.current}
            data={data}
            layouts={layouts}
            canExportPnml={sourceAvailable}
            playoutSourceId={sourceAvailable && source ? source.source_id : undefined}
            mining={mining}
            onUseModel={(file,sourceId,activityKey)=>{setDiscoveryModelDraft({generation:cacheGeneration.current,file,sourceId,activityKey});setTab("conformance");}}
            onCheckDeclare={checkDeclare}
            initialMiner={modelPreset?.generation===cacheGeneration.current?modelPreset.miner:undefined}
          />
        </main>
      )}
      {shownTab === "dotted" && (
        <main className="layout-log">
          <WorkOverTimeView data={data} logSpan={watched} onKeep={source ? keepPeriod : undefined} onFilter={source ? filterAttribute : undefined} onKeepResource={source ? keepResource : undefined}
            onMergeSteps={source ? mergeSteps : undefined} onMergeResources={source ? mergeResources : undefined} onMergeValues={source ? mergeValues : undefined} busy={mining} splitRequest={splitRequest} />
          <DottedChartView data={data} onKeep={source ? keepPeriod : undefined} onFilter={source ? filterAttribute : undefined} onKeepResource={source ? keepResource : undefined} busy={mining}
            marked={chartCase} onClearMark={() => setChartCase(null)} />
          <PerformanceSpectrumView data={data} />
          <Batches data={data} sourceId={sourceAvailable ? source?.source_id : undefined} wanted={source !== null && batchesFor === source.sha256} onFind={() => setBatchesFor(source?.sha256 ?? null)} busy={mining} />
        </main>
      )}
      {crowded && <main className="layout-log"><section className="panel reveal"><TooManySteps data={data} /></section></main>}
      {shownTab === "report" && (
        <main className="layout-log">
          {/* Round LM-C65: the map as the Process map view draws it now. */}
          <ReportView key={`${cacheGeneration.current}:${reportSerial}`} data={data} rowsOverdue={rowsLeftOut.overdue} layout={layouts.processMap(mapPaths && mapPaths.shown.size < mapPaths.total ? mapPaths.shown : undefined, activityDetail, mapAcross)}
            viewNote={reportMapNote(mapPaths, mapActivities, data.activities)} fonts={fontsReady} filters={filterWords} allCases={partShown ? source?.totalCases ?? data.trace_count : null}
            logSpan={watched} stoppedFiltered={stoppedCasesFiltered(appliedFilters)} onKeepPeriod={source ? keepPeriod : undefined} onKeepCases={source ? filterCases : undefined} busy={mining} filtered={partShown} wholeId={wholeId} titleBefore={titleBefore} onShowTables={() => selectView("tables")} onShowRemedies={() => selectView("improve")} checks={reportChecks} caseColumn={exportNames?.case_id} />
        </main>
      )}
      {shownTab === "rules" && !crowded && (
        <main className="layout-log">
          <RulesView key={cacheGeneration.current} data={data} logSpan={watched} busy={mining} onFilterCases={source ? filterCases : undefined} fileBase={tableFileBase} onCompare={compareRule} />
        </main>
      )}
      {shownTab === "compare" && !crowded && (
        <main className="layout-log">
          <CompareView key={cacheGeneration.current} data={data} filtered={filtersActive} part={partShown} filterWords={filterWords} wholeId={wholeId} busy={mining} onFilterCases={source ? filterCases : undefined} onShowReport={() => selectView("report")}
            onOpenOther={source ? (file) => { compareNext.current = true; comparedFrom.current = shownLogName(data.dataset); loadFile(file); } : undefined} onTogether={source ? openTogether : undefined} onHold={source ? holdBeside : undefined} />
        </main>
      )}
      {shownTab === "tables" && (
        <main className="layout-log">
          <TablesView key={cacheGeneration.current} data={data} filtered={partShown} wholeId={wholeId} names={exportNames} busy={mining} onFilterCases={source ? filterCases : undefined} onCompareCases={compareCell} onShowReport={() => selectView("report")} />
        </main>
      )}
      {shownTab === "improve" && !crowded && (
        <main className="layout-log">
          <RemediesView key={cacheGeneration.current} data={data} filtered={partShown} wholeId={wholeId} busy={mining} fileBase={tableFileBase} onFilterCases={source ? filterCases : undefined} onShowReport={() => selectView("report")} />
        </main>
      )}
      {shownTab === "timing" && !crowded && <TimingDiscovery key={cacheGeneration.current} onShorter={(from, to) => { askRemedy(shownLogName(data.dataset), from, to); selectView("improve"); }} filters={filterWords} onPhases={changePhases} onCondition={source ? addCondition : undefined} data={data} available={sourceAvailable} mining={mining} onFilter={source ? (request) => request.kind === "cases" ? filterCases(request.ids, request.keep, request.text) : filterFromMap(request) : undefined} onMergeSteps={source ? mergeSteps : undefined} fileBase={tableFileBase}
        logSpan={watched} filtered={partShown} wholeId={wholeId} stoppedFiltered={stoppedCasesFiltered(appliedFilters)} onFilterCases={source ? filterCases : undefined} onShowMonths={compareMonths} onCompareSince={compareSince} onCompareLate={compareLate} onDropSteps={source ? dropSteps : undefined} onTable={(show) => { keepLastTable(shownLogName(data.dataset), { rows: "started:month", columns: null, show }); selectView("tables"); }} onAgeTable={(rows, columns, show = "cases") => { keepLastTable(shownLogName(data.dataset), { rows, columns, show }); selectView("tables"); }}/>}
      {shownTab === "behavior" && <BehaviorAnalysis key={cacheGeneration.current} data={data} available={sourceAvailable} mining={mining} log={foundLog}/>}
      {shownTab === "conformance" && models.status === "ready" && (
        <main className="layout-log">
          <Conformance
            onOpenSimulation={loadFile}
            data={data}
            onRequestAlignment={requestAlignment}
            onRequestDecisions={source ? requestDecisions : undefined}
            onCheckModel={requestModelCheck}
            initialModel={discoveryModelDraft?.generation===cacheGeneration.current?discoveryModelDraft:null}
            onInitialModelConsumed={file=>setDiscoveryModelDraft(current=>current?.file===file?null:current)}
            initialMethod={methodPreset?.generation===cacheGeneration.current?methodPreset.method:null}
            onInitialMethodConsumed={()=>setMethodPreset(null)}
            onRequestDfg={requestDfg}
            onRequestEditDistance={requestEditDistance}
            onRequestProcessTree={requestProcessTree}
            onRequestDecomposed={requestDecomposed}
            onRequestPetriAnti={requestPetriAnti}
            onRequestPetriMulti={requestPetriMulti}
            onRequestReduction={requestReduction}
            onRequestEvaluation={requestEvaluation}
            onRequestPetriAnalysis={requestPetriAnalysis}
            onRequestEmd={requestEmd}
            onRequestConceptDrift={requestConceptDriftCached}
            playoutSourceId={sourceAvailable && source ? source.source_id : undefined}
            checkedLog={{ ...foundLog, onCompareMonths: compareMonths }}
          />
        </main>
      )}
      {shownTab === "resources" && !crowded && (
        <main className="layout-log">
          <Resources key={cacheGeneration.current} onFilterSteps={source ? filterSteps : undefined} data={data} available={sourceAvailable} mining={mining} fileBase={tableFileBase} onMergeResources={source ? mergeResources : undefined} onRenameResource={source ? renameResource : undefined} onKeepResource={source ? keepResource : undefined} onKeepHandover={source ? keepHandover : undefined} keptHandovers={appliedFilters?.keepHandovers} onKeepTie={source ? keepNetworkTie : undefined} onFilterGroup={source ? filterAttribute : undefined} onKeepCases={source ? keepCasesWhere : undefined}
            onShowOnMap={showOnMap} onShowOverTime={showOverTime} logSpan={watched} onFilterCases={source ? filterCases : undefined} onCompareHands={compareHands} onChooseColumns={source?.picked && sourceHeader && !source.sample ? () => chooseColumnsAgain(logColumnRoles(sourceHeader, source.options)) : undefined} />
        </main>
      )}
      {shownTab === "embeddings" && (
        <main className="layout-log">
          <section className="panel reveal"><div className="panel-head"><h2>Cases like one of them</h2><span className="panel-meta">The same steps in the same order</span></div>
            <CasesLike key={`${cacheGeneration.current}:${alikeTo ?? ""}`} data={data} asked={alikeTo} logEnd={watched?.[1] ?? null} onFilterCases={source ? filterCases : undefined} busy={mining} />
          </section>
          <EmbeddingSearch key={cacheGeneration.current} data={data} available={sourceAvailable} mining={mining} />
        </main>
      )}
      {shownTab === "llm" && <main className="layout-log">
        {/* Round RF: a picture of a view to ask about goes by the page with every setting, as that one takes images. */}
        {visualizationDraft?.generation === cacheGeneration.current ? askModel : <>
          <AskLog key={cacheGeneration.current} data={data} filters={filterWords} allCases={partShown ? source?.totalCases ?? data.trace_count : null} filtered={partShown} wholeId={wholeId} logSpan={watched} stoppedFiltered={stoppedCasesFiltered(appliedFilters)} rowsOverdue={rowsLeftOut.overdue} names={exportNames} busy={mining} />
          <Advanced title="With every setting" hint="What the model is told word by word, pictures, tokens and temperature; groups of cases and guesses by a model">{askModel}</Advanced>
        </>}
      </main>}
      {shownTab === "query" && <main className="layout-log"><QueryWorkspace key={cacheGeneration.current} data={data} sourceId={source?.source_id} sourceOptions={source ? {miningInputShape:source.shape,miningSelectors:source.selectors} : undefined} available={sourceAvailable} mining={mining} onKeepCases={source ? (ids,words)=>filterCases(ids,true,words) : undefined} onOpenFiltered={(file,options)=>options?loadFile(file,undefined,undefined,options):openCases(file)} /></main>}
      {shownTab === "anonymization" && <main className="layout-log"><AnonymizationWorkspace key={cacheGeneration.current} data={data} available={sourceAvailable} mining={mining} onOpenReleased={loadFile} columnNames={exportNames} /></main>}
      {shownTab === "clustering" && <main className="layout-log"><ClusteringWorkspace key={cacheGeneration.current} data={data} available={sourceAvailable} mining={mining} onOpenCluster={openCases} onCompareCases={compareCell} onFilterCases={source ? (ids, keep, text) => { filterCases(ids, keep, text); selectView("log"); } : undefined} /></main>}
      {shownTab === "transformation" && <main className="layout-log"><TransformationHub key={`${cacheGeneration.current}:${newerHeld}`} onOpenFile={(file) => loadFile(file)} columns={source?.options} onShowTables={() => selectView("tables")} onAddFiles={source ? addFiles : undefined} data={data} available={sourceAvailable} file={source?.file??null} sourceFormat={source?.format} mining={mining} onOpenTransformed={(file,attribute,options)=>holdsTableRows(file)?openCases(file):loadFile(file,attribute,options)} onUseModel={(file,sourceId,activityKey,inferLegacyBoundaries)=>{setDiscoveryModelDraft({generation:cacheGeneration.current,file,sourceId,activityKey,inferLegacyBoundaries});setTab("conformance");}} /></main>}
      {shownTab === "dfg" && mapOf !== "phases" && <MainStepsOffer data={data} />}
      {shownTab === "dfg" && (
        <main className="layout">
          {mapOf === "phases" ? <PhaseMap key={cacheGeneration.current} data={data} logEnd={watched?.[1] ?? null} controls={<MapOfSwitch of={mapOf} onChange={setMapOf} />} onPhases={changePhases}
            onCondition={source ? addCondition : undefined} onFilterCases={source ? filterCases : undefined} busy={mining} /> : <><ProcessMap
            controls={logPhases.length > 0 || data.activities.length > FEWEST_STEPS ? <MapOfSwitch of={mapOf} onChange={setMapOf} /> : undefined}
            layout={layouts.processMap(mapPaths && mapPaths.shown.size < mapPaths.total ? mapPaths.shown : undefined, activityDetail, mapAcross)}
            onTurn={setMapAcross}
            onWidth={setMapWidth}
            threshold={1}
            maxEdgeCount={maxEdgeCount(data)}
            onThresholdChange={() => {}}
            paths={mapPaths ? {percent: mapDetail, shown: mapPaths.shown.size, total: mapPaths.total, onChange: setPathDetail} : undefined}
            activities={mapActivities && mapActivities.total > 2 ? {percent: activityDetail, shown: mapActivities.shown, total: mapActivities.total, onChange: (percent) => {setActivityDetail(percent); setPathDetail(null);},
              leftOff: chosenActivityDetail === null ? rareStepsNote(data, mapActivities) : null} : undefined}
            selection={selection}
            focus={mapFocus && selectedVariant === null ? {
              counts: focusOnMap.work ? new Map(focusOnMap.work.steps.map((step) => [step.activity, step.events])) : null,
              edgeCounts: focusOnMap.work?.edgeCounts ?? null,
              edgeWaits: focusOnMap.work?.edgeWaits ?? null,
              note: <MapWorkNote focus={mapFocus} work={focusOnMap.work} load={focusOnMap.load} stepNames={data.activities.map((activity) => activity.name)} busy={mining}
                onKeep={source ? (keep) => keepMapFocus(mapFocus, keep) : undefined} onClear={() => setMapFocus(null)} />,
            } : undefined}
            details={mapDetails}
            caseDuration={data.performance?.case_duration}
            caseArrival={data.performance?.case_arrival}
            working={mapWorking}
            amount={mapAmount}
            onModeChange={setMapMode}
          />
          <div className="variants-side">
            <VariantList data={data} selected={selectedVariant} onSelect={(variant) => { setSelectedVariant(variant); if (variant !== null) setMapFocus(null); }} onFilter={source ? filterVariant : undefined}
              onCountOnce={countOnce} busy={mining} fileBase={tableFileBase} />
          </div></>}
          <ActivityTable data={data} fileBase={tableFileBase} workingWaits={mapWorking?.allWaits}
            waitUnit={mapWorking?.starts ? `${mapWorking.measure ? "working hours" : "hours"}, to the next step's start` : undefined} />
          <DfgVariants data={data} />
          <CorrelationMining data={data} />
          <EventuallyFollows data={data} />
          <Advanced className="dfg-discovery-section" title="Count the map another way" hint="How often, how long and how surely one step follows another, with your own settings"><DfgDiscovery key={cacheGeneration.current} data={data} available={sourceAvailable} mining={mining}/></Advanced>
          <Advanced className="dfg-dataframe-section" title="The map as a table" hint="Which steps follow each other, come in no order or overlap, with all settings"><DfgDataframe key={cacheGeneration.current} available={sourceAvailable} mining={mining} /></Advanced>
        </main>
      )}
    </LogShownContext.Provider>,
  );
}
