import { useState } from "react";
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

type Workspace = "transformation" | "preparation" | "structural" | "related" | "streaming" | "models" | "cube" | "acquisition";
interface Aim { title: string; line: string; opens: Workspace; method?: TransformationMethod; prepare?: PreparationTask; look?: StructuralTask }
/**
 * Round QN: Transform opened on "Extract event, case or temporal feature matrices", with seven more names like "Relate logs & events"
 * above it. It asks now what somebody wants to have in the end; each answer opens the workspace that makes it, set to it.
 */
export const AIMS: readonly { title: string; aims: readonly Aim[] }[] = [
  { title: "A table made of the log", aims: [
    { title: "Numbers for statistics or a forecast", line: "One row a case, with 1 or 0 for every step and value. For R, Python or Excel.", opens: "transformation", method: "features" },
    { title: "What comes next in each case", line: "For every event the next step, the time to it or the time left: what a forecast is trained on.", opens: "transformation", method: "targets" },
    { title: "The events with all their columns", line: "One row an event, with the columns of its case beside it.", opens: "preparation", prepare: "table" },
    { title: "One figure by two columns", line: "Such as the average duration by month and region; a click shows the cases behind it.", opens: "cube" },
  ] },
  { title: "Another log made of this one", aims: [
    { title: "One part to learn from, one to test with", line: "Splits the cases at random, 80 to 20 or as you like.", opens: "preparation", prepare: "split" },
    { title: "The cases up to a step", line: "What was known of each case before “Approved”, say.", opens: "preparation", prepare: "until" },
    { title: "The beginnings of every case", line: "Its first step, its first two, its first three: for a forecast of cases still running.", opens: "preparation", prepare: "prefixes" },
    { title: "One case for each path", line: "A small log with every way the cases go.", opens: "preparation", prepare: "variants" },
    { title: "Steps of one name told apart", line: "A “Check” at the start and one before the payment get names of their own.", opens: "transformation", method: "labels" },
    { title: "This log and a related one", line: "Orders and their invoices: put together, or linked by a number they share.", opens: "related" },
  ] },
  { title: "Another look at the cases", aims: [
    { title: "How cases unfold from the start", line: "Where their ways part, how many go each way and where they end.", opens: "structural", look: "paths" },
    { title: "Which cases waited, and when", line: "How many stood between two steps at any time, and which ones.", opens: "structural", look: "waiting" },
    { title: "Events as they come in", line: "Plays them one by one and flags steps that are late or out of order.", opens: "streaming" },
  ] },
  { title: "Files of other programs", aims: [
    { title: "Open a model", line: "BPMN from Camunda or Signavio, PNML and others: draw it, convert it, check this log against it.", opens: "models" },
    { title: "Read a log out of a program", line: "Browser history, GitHub issues, Windows events, SAP, Camunda, Outlook.", opens: "acquisition" },
  ] },
];

export function TransformationHub({data,available,mining,file=null,sourceFormat,onOpenTransformed,onUseModel,initialAim=null}:{data:MineraExport;sourceFormat?:"auto"|"table";available:boolean;mining:boolean;file?:File|null;/** Opens on one of them, by its title. */initialAim?:string|null;onOpenTransformed:(file:File,activityAttribute:string,importOptions?:CsvOptions)=>void;onUseModel?:(file:File,sourceId:string,activityKey?:string,inferLegacyBoundaries?:boolean)=>void}) {
  const all=AIMS.flatMap(({aims})=>aims);
  const [aim,setAim]=useState<Aim|null>(()=>all.find(({title})=>title===initialAim)??null);
  const [cubeFile,setCubeFile]=useState<File|null>(null);
  const choose=(next:Aim|null)=>{setCubeFile(null);setAim(next);window.scrollTo({top:0});};
  if(!aim)return <section className="panel transformation-hub" aria-label="What do you want to make?">
    <div className="panel-head"><h2>What do you want to make?</h2></div>
    <p className="query-intro">To read the cases in Excel, one row each with how long they took, use <a href="#/view/log" onClick={event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey)openAtPart("Cases");}}>the list of cases on the Event log</a>.</p>
    {AIMS.map(({title,aims})=><section key={title} className="transformation-aims" aria-label={title}><h3>{title}</h3><div className="landing-sample-grid">
      {aims.map(own=><button key={own.title} type="button" className="tool-card" onClick={()=>choose(own)}><span className="tool-card-title">{own.title}</span><span className="tool-card-summary">{own.line}</span></button>)}
    </div></section>)}
  </section>;
  return <><div className="transformation-back"><button type="button" className="btn-ghost" onClick={()=>choose(null)}>‹ Everything you can make</button></div>
    {aim.opens==="transformation"?<TransformationWorkspace key={aim.title} initialMethod={aim.method} data={data} available={available} mining={mining} onOpenTransformed={onOpenTransformed} onUseCube={file=>{setCubeFile(file);setAim(all.find(({opens})=>opens==="cube")!);}}/>
    :aim.opens==="preparation"?<PreparationWorkspace key={aim.title} initialTask={aim.prepare} data={data} available={available} mining={mining} onOpenPrepared={onOpenTransformed}/>
    :aim.opens==="structural"?<StructuralWorkspace key={aim.title} initialTask={aim.look} data={data} available={available} mining={mining} onUseModel={onUseModel}/>
    :aim.opens==="related"?<RelatedLogsWorkspace file={file} sourceFormat={sourceFormat} available={available} mining={mining} dataset={data.dataset} onOpen={onOpenTransformed}/>
    :aim.opens==="streaming"?<StreamingWorkspace file={file} sourceFormat={sourceFormat} busy={mining} data={data} onOpen={onOpenTransformed}/>
    :aim.opens==="cube"?<ProcessCubeWorkspace initialFile={cubeFile} busy={mining} available={available} dataset={data.dataset} data={data}/>
    :aim.opens==="acquisition"?<SourceAcquisitionWorkspace busy={mining} onOpen={file=>onOpenTransformed(file,"concept:name")}/>
    :<ModelExchangeWorkspace available={available} busy={mining} onUseModel={onUseModel}/>}
  </>;
}
