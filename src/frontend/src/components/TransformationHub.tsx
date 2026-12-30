import { useEffect, useState } from "react";
import { type MineraExport } from "../types";
import type { TransformationMethod } from "../transformation-workspace";
import type { PreparationTask } from "../preparation-workspace";
import { TransformationWorkspace } from "./TransformationWorkspace";
import { PreparationWorkspace } from "./PreparationWorkspace";
import { StructuralWorkspace, type StructuralTask } from "./StructuralWorkspace";
import { RelatedLogsWorkspace } from "./RelatedLogsWorkspace";
import { StreamingWorkspace } from "./StreamingWorkspace";
import { ModelExchangeWorkspace } from "./ModelExchangeWorkspace";
import { ProcessCubeWorkspace } from "./ProcessCubeWorkspace";
import { type CsvOptions } from "../api";
import { SourceAcquisitionWorkspace } from "./SourceAcquisitionWorkspace";
import { openAtPart } from "./PageSections";
import { AnotherFile } from "./AnotherFile";
import { forgetNewerEvents, hasNewerEvents, NewerEvents, newerEventsAsked, newerEventsOpened } from "./NewerEvents";
import { shownLogName } from "../opened-log-file";
import type { StreamTask } from "../stream-tasks";
import type { RelatedForm } from "../related-logs";

type Workspace = "transformation" | "preparation" | "structural" | "related" | "streaming" | "models" | "cube" | "tables" | "together" | "newer" | "acquisition";
interface Aim { title: string; line: string; opens: Workspace; method?: TransformationMethod; prepare?: PreparationTask; look?: StructuralTask; stream?: StreamTask; relate?: RelatedForm["method"] }
/** Round QO: what is asked for by the name of a method, with every setting it has; below the aims, folded. */
export const WITH_EVERY_SETTING: readonly Aim[] = [
  { title: "Every conversion of the log", line: "Event streams, graphs, tables, all prefixes, cases before several steps, choice of attributes.", opens: "preparation", prepare: "other" },
  { title: "Case paths as a prefix tree", line: "The prefix trie, its Petri net and the waits as intervals.", opens: "structural", look: "other" },
  { title: "Event streams with every method", line: "Streaming discovery and conformance, live server sessions, readers.", opens: "streaming", stream: "other" },
  { title: "Two logs by a table of pairs", line: "Merged, or compared in time, where a file pairs their case IDs.", opens: "related", relate: "merge" },
  { title: "Process cube", line: "Cases by two columns of numbers or values, each part mined on its own.", opens: "cube" },
];
/**
 * Round QN: Transform opened on "Extract event, case or temporal feature matrices", with seven more names like "Relate logs & events"
 * above it. It asks now what somebody wants to have in the end; each answer opens the workspace that makes it, set to it.
 */
export const AIMS: readonly { title: string; aims: readonly Aim[] }[] = [
  { title: "A table made of the log", aims: [
    { title: "Numbers for statistics or a forecast", line: "One row a case, with 1 or 0 for every step and value. For R, Python or Excel.", opens: "transformation", method: "features" },
    { title: "What comes next in each case", line: "For every event the next step, the time to it or the time left: what a forecast is trained on.", opens: "transformation", method: "targets" },
    { title: "The events with all their columns", line: "One row an event, with the columns of its case beside it.", opens: "preparation", prepare: "table" },
    { title: "One figure by two columns", line: "Such as the average duration by month and region; a click shows the cases behind it.", opens: "tables" },
  ] },
  { title: "Another log made of this one", aims: [
    { title: "One part to learn from, one to test with", line: "Splits the cases at random, 80 to 20 or as you like.", opens: "preparation", prepare: "split" },
    { title: "The cases up to a step", line: "What was known of each case before “Approved”, say.", opens: "preparation", prepare: "until" },
    { title: "The beginnings of every case", line: "Its first step, its first two, its first three: for a forecast of cases still running.", opens: "preparation", prepare: "prefixes" },
    { title: "One case for each path", line: "A small log with every way the cases go.", opens: "preparation", prepare: "variants" },
    { title: "Steps of one name told apart", line: "A “Check” at the start and one before the payment get names of their own.", opens: "transformation", method: "labels" },
    { title: "This log and another file as one", line: "Orders and their invoices, or January and February: joined by the number they share.", opens: "together" },
  ] },
  { title: "Another look at the cases", aims: [
    { title: "How cases unfold from the start", line: "Where their ways part, how many go each way and where they end.", opens: "structural", look: "paths" },
    { title: "Which cases waited, and when", line: "How many stood between two steps at any time, and which ones.", opens: "structural", look: "waiting" },
    { title: "Which event refers to which", line: "An invoice that names an order: which steps lead to which across cases, by a number they share.", opens: "related", relate: "links" },
    { title: "Newer events against this log", line: "Last week’s export, say: which of its cases do what this log never does or go against its rules and targets, and what now takes longer.", opens: "newer" },
    { title: "Steps that took far longer than usual", line: "Goes through the events one by one, of this log or of newer ones, and says of which case and step.", opens: "streaming", stream: "slow" },
  ] },
  { title: "Files of other programs", aims: [
    { title: "Open a model", line: "BPMN from Camunda or Signavio, PNML and others: draw it, convert it, check this log against it.", opens: "models" },
    { title: "Read a log out of a program", line: "Browser history, GitHub issues, Windows events, SAP, Camunda, Outlook.", opens: "acquisition" },
  ] },
];

export function TransformationHub({data,available,mining,file=null,sourceFormat,columns,onOpenTransformed,onUseModel,initialAim=null,onAddFiles,onOpenFile,onShowTables}:{/** Opens a file as the start page does. */onOpenFile?:(file:File)=>void;/** Opens the log and these files as one. */onAddFiles?:(files:File[])=>void;/** Opens the view with tables of the cases by any two things. */onShowTables?:()=>void;data:MineraExport;sourceFormat?:"auto"|"table";/** The columns the open log was read by. */columns?:CsvOptions|null;available:boolean;mining:boolean;file?:File|null;/** Opens on one of them, by its title. */initialAim?:string|null;onOpenTransformed:(file:File,activityAttribute:string,importOptions?:CsvOptions)=>void;onUseModel?:(file:File,sourceId:string,activityKey?:string,inferLegacyBoundaries?:boolean)=>void}) {
  const all=[...AIMS.flatMap(({aims})=>aims),...WITH_EVERY_SETTING];
  const [aim,setAim]=useState<Aim|null>(()=>all.find(({title,opens})=>initialAim?title===initialAim:opens==="newer"&&(newerEventsAsked(data.dataset)||hasNewerEvents(data)))??null);
  useEffect(newerEventsOpened,[]);
  const [cubeFile,setCubeFile]=useState<File|null>(null);
  const choose=(next:Aim|null)=>{if(next?.opens==="tables"&&onShowTables){onShowTables();return;}setCubeFile(null);if(!next)forgetNewerEvents(data);setAim(next);window.scrollTo({top:0});};
  if(!aim)return <section className="panel transformation-hub" aria-label="What do you want to make?">
    <div className="panel-head"><h2>What do you want to make?</h2></div>
    <p className="query-intro">To read the cases in Excel, one row each with how long they took, use <a href="#/view/log" onClick={event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey)openAtPart("Cases");}}>the list of cases on the Event log</a>.</p>
    {AIMS.map(({title,aims})=><section key={title} className="transformation-aims" aria-label={title}><h3>{title}</h3><div className="landing-sample-grid">
      {aims.map(own=><button key={own.title} type="button" className="tool-card" onClick={()=>choose(own)}><span className="tool-card-title">{own.title}</span><span className="tool-card-summary">{own.line}</span></button>)}
    </div></section>)}
    <details className="transformation-aims"><summary>Methods by their names, with every setting</summary><div className="landing-sample-grid">
      {WITH_EVERY_SETTING.map(own=><button key={own.title} type="button" className="tool-card" onClick={()=>choose(own)}><span className="tool-card-title">{own.title}</span><span className="tool-card-summary">{own.line}</span></button>)}
    </div></details>
  </section>;
  return <><div className="transformation-back"><button type="button" className="btn-ghost" onClick={()=>choose(null)}>‹ Everything you can make</button></div>
    {aim.opens==="transformation"?<TransformationWorkspace key={aim.title} heading={aim.title} initialMethod={aim.method} data={data} available={available} mining={mining} onOpenTransformed={onOpenTransformed} onUseCube={file=>{setCubeFile(file);setAim(all.find(({opens})=>opens==="cube")!);}}/>
    :aim.opens==="preparation"?<PreparationWorkspace key={aim.title} heading={aim.prepare==="other"?undefined:aim.title} initialTask={aim.prepare} data={data} available={available} mining={mining} onOpenPrepared={onOpenTransformed}/>
    :aim.opens==="structural"?<StructuralWorkspace key={aim.title} heading={aim.look==="other"?undefined:aim.title} initialTask={aim.look} data={data} available={available} mining={mining} onUseModel={onUseModel}/>
    :aim.opens==="related"?<RelatedLogsWorkspace key={aim.title} heading={aim.relate==="links"?aim.title:undefined} initialMethod={aim.relate} file={file} sourceFormat={sourceFormat} available={available} mining={mining} dataset={data.dataset} onOpen={onOpenTransformed}/>
    :aim.opens==="streaming"?<StreamingWorkspace key={aim.title} heading={aim.stream==="other"?undefined:aim.title} initialTask={aim.stream} columns={columns} file={file} sourceFormat={sourceFormat} busy={mining} data={data} onOpen={onOpenTransformed}/>
    :aim.opens==="together"?<AnotherFile dataset={shownLogName(data.dataset)} busy={mining} onAdd={onAddFiles}/>
    :aim.opens==="newer"?<NewerEvents data={data} columns={columns} busy={mining} onAdd={onAddFiles} onOpen={onOpenFile}/>
    :aim.opens==="cube"||aim.opens==="tables"?<ProcessCubeWorkspace initialFile={cubeFile} busy={mining} available={available} dataset={data.dataset} data={data}/>
    :aim.opens==="acquisition"?<SourceAcquisitionWorkspace busy={mining} onOpen={file=>onOpenTransformed(file,"concept:name")}/>
    :<ModelExchangeWorkspace available={available} busy={mining} onUseModel={onUseModel}/>}
  </>;
}
