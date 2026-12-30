import { useEffect, useMemo, useRef, useState } from "react";
import { readStored, removeStored, writeStored } from "../storage";
import { downloadQueryBlob } from "../log-query";
import { ocelPreparedCsv } from "../ocel-preparation";
import { nativeJson } from "../native-json";
import { cellText } from "../transformation-workspace";
import {
  STREAMING_METHODS, defaultStreaming, requestStreamingWorkflow, streamingGraph, streamingMapData,
  type StreamingForm, type StreamingRun,
} from "../streaming-workspace";
import { ModelGraph } from "./ModelGraph";
import { ProcessMap } from "./ProcessMap";
import { computeLayout } from "../layout";
import { type MineraExport } from "../types";
import { DeclareStreamModelFields } from "./DeclareStreamModelFields";
import { DeclareStreamChart } from "./DeclareStreamChart";
import { LiveStreamingInspection } from "./LiveStreamingInspection";
import { ReaderStreamWorkspace } from "./ReaderStreamWorkspace";
import { type CsvOptions } from "../api";
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader, suggestCsvColumns } from "../app-logic";
import { guessCsvRoles } from "../csv-column-guess";
import { logFootprintFields, openLogEventCsv, streamingKpis } from "../stream-open-log";
import { loadModels } from "../pending-models";
import { STREAM_TASKS, streamTask, streamTaskForm, slowSteps, orderBreaks, unfitCases, type StreamTask } from "../stream-tasks";
import { waitText } from "../case-paths";
import { LIVE_XES_VARIANTS, defaultLiveImport, createLiveSession, getLiveSession, appendLiveSession, actLiveSession, listLiveSessions, formFromLive, importsFromLive, releaseLiveSessionQuietly, type LiveRun, type LiveSnapshot, type LiveAction, type LiveImportForm } from "../live-stream-workspace";

export function StreamingWorkspace({ file = null, sourceFormat, busy = false, data, onOpen, initialTask = "slow", heading, columns }: { /** The columns the open log was read by. */ columns?: Pick<CsvOptions, "caseColumn" | "activityColumn" | "timestampColumn"> | null; /** What was chosen on the page before, which is not asked again (round QO). */ heading?: string; file?: File | null; sourceFormat?:"auto"|"table"; busy?: boolean; data?:MineraExport;onOpen?:(file:File,activityAttribute:string,importOptions?:CsvOptions)=>void;initialTask?:StreamTask }) {
  const [form, setForm] = useState(defaultStreaming);
  // Round KS: the group opens on everyday questions; "other" is the full form.
  const [task,setTask]=useState<StreamTask>(initialTask);
  const [zeta,setZeta]=useState(3);
  const [skipped,setSkipped]=useState<string[]>([]);
  const [taskPage,setTaskPage]=useState(0);
  const [mode,setMode]=useState<"fresh"|"live"|"reader">("fresh");
  const [imports,setImports]=useState(defaultLiveImport);
  const [liveRun,setLiveRun]=useState<LiveRun|null>(null);
  const [sessions,setSessions]=useState<LiveSnapshot[]>([]);
  const [connectionId,setConnectionId]=useState(()=>readStored("minera.liveStreamSession")??"");
  const [batchFormat,setBatchFormat]=useState<"csv"|"xes">("csv");
  const [waitForBatch,setWaitForBatch]=useState(true);
  const [log, setLog] = useState<File | null>(null);
  const [model, setModel] = useState<File | null>(null);
  const [run, setRun] = useState<StreamingRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [selection, setSelection] = useState("");
  const [page, setPage] = useState(0);
  const [selectedNode, setSelectedNode] = useState<string>();
  const request = useRef<AbortController | null>(null);
  const cancel = () => { request.current?.abort(); request.current = null; setPending(false); };
  // Leaving the workspace keeps the live session running (the remembered id
  // reconnects to it; the server frees an idle one after its idle expiry).
  // Replacing it, with "Release and start a separate session" or a new
  // session, releases the open one.
  const heldLive = useRef<LiveRun | null>(null);
  heldLive.current = liveRun && !liveRun.result.released ? liveRun : null;
  useEffect(() => () => request.current?.abort(), []);
  const change = <K extends keyof StreamingForm>(key: K, value: StreamingForm[K]) => {
    setForm(previous => ({ ...previous, [key]: value })); setRun(null); setError(null);
  };
  const upload = (role: "log" | "model", value: File | null) => {
    // Choosing the model keeps a running load of the open log going.
    if (role === "log" || !pending) cancel();
    setRun(null); setError(null);
    if (role === "log") {setLog(value);setBatchFormat(/\.xes(?:\.gz)?$/i.test(value?.name??"")?"xes":"csv");} else setModel(value);
    // Round KJ: pm4py, Disco or ProM headers ("case:concept:name", "Case ID", ...) fill the blank column fields, as on the start page.
    if (role === "log" && value && /\.csv$/i.test(value.name)) void value.slice(0, 1 << 16).text().then(sample => {
      const header = csvHeaderLine(sample), cut = delimiterForHeader(value.name, header) ?? ",", names = csvHeaderNames(header, cut);
      // Round QO: a newer export of the same system has the columns the open log was read by; else its values tell which is which.
      const same = columns?.caseColumn && columns.activityColumn && [columns.caseColumn, columns.activityColumn, columns.timestampColumn].every(name => !name || names.includes(name));
      const suggested = same ? { ...columns } : { ...guessCsvRoles(names, csvDataRows(sample, value.size > sample.length).map(row => csvHeaderNames(row, cut))), ...suggestCsvColumns(names) };
      // The streaming adapter reads `activity` and `timestamp` only; pm4py's XES-style names need naming.
      if (!suggested.activityColumn && !names.includes("activity") && names.includes("concept:name")) suggested.activityColumn = "concept:name";
      if (!suggested.timestampColumn && !names.includes("timestamp") && names.includes("time:timestamp")) suggested.timestampColumn = "time:timestamp";
      setForm(previous => ({...previous, caseColumn: previous.caseColumn || suggested.caseColumn || "", activityColumn: previous.activityColumn || suggested.activityColumn || "", timestampColumn: previous.timestampColumn || suggested.timestampColumn || ""}));
    }).catch(() => undefined);
  };
  // Any open log (XES too) replays as a CSV of its events in time order.
  const loadOpenLog = async () => {
    cancel(); const controller = new AbortController(); request.current = controller; setPending(true); setError(null); setRun(null);
    try {
      const csv = await openLogEventCsv(controller.signal);
      if (request.current === controller && !controller.signal.aborted) {
        setLog(csv); setBatchFormat("csv");
        setForm(previous => ({ ...previous, caseColumn: "", activityColumn: "", timestampColumn: "", ...(data && previous.activities === defaultStreaming().activities ? logFootprintFields(data) : {}) }));
      }
    } catch (cause) { if (request.current === controller && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { if (request.current === controller) { request.current = null; setPending(false); } }
  };
  const remember=(id:string)=>{setConnectionId(id);writeStored("minera.liveStreamSession",id);};
  const liveOperation=async(operation:(signal:AbortSignal)=>Promise<LiveRun>)=>{
    cancel();const controller=new AbortController();request.current=controller;setPending(true);setError(null);
    try{const next=await operation(controller.signal);if(request.current===controller&&!controller.signal.aborted){setLiveRun(next);remember(next.result.session_id);setForm(formFromLive(next.result));setImports(importsFromLive(next.result));}}
    catch(cause){if(request.current===controller&&!controller.signal.aborted)setError(cause instanceof Error?cause.message:String(cause));}
    finally{if(request.current===controller){request.current=null;setPending(false);}}
  };
  // The id is remembered only once the backend created the session (liveOperation does it), so a failed create
  // never leaves a dead session id to reconnect to.
  const create=()=>{if(heldLive.current){releaseLiveSessionQuietly(heldLive.current);heldLive.current=null;}const id=crypto.randomUUID();void liveOperation(signal=>createLiveSession(form,imports,id,model,signal));};
  const connect=(id:string)=>{if(id)void liveOperation(signal=>getLiveSession(id,signal));};
  const list=async()=>{cancel();const controller=new AbortController();request.current=controller;setPending(true);setError(null);try{const next=await listLiveSessions(controller.signal);if(request.current===controller&&!controller.signal.aborted)setSessions(next);}catch(cause){if(request.current===controller&&!controller.signal.aborted)setError(cause instanceof Error?cause.message:String(cause));}finally{if(request.current===controller){request.current=null;setPending(false);}}};
  const append=()=>{if(liveRun&&log){const batchId=crypto.randomUUID();void liveOperation(signal=>appendLiveSession(liveRun,log,batchFormat,batchId,waitForBatch,signal));}};
  const liveAction=(action:LiveAction,caseId:string)=>{if(liveRun)void liveOperation(signal=>actLiveSession(liveRun,action,caseId,signal));};
  const importField=<K extends keyof LiveImportForm>(key:K,value:LiveImportForm[K])=>setImports(old=>({...old,[key]:value}));
  const execute = async () => {
    if (!log) return;
    cancel(); const controller = new AbortController(); request.current = controller;
    setPending(true); setError(null);
    try {
      let runForm = form;
      if (task !== "other") {
        if (!data) throw new Error("Open a log first: the checks compare the events with it.");
        // Round NC: the usual times between steps come with a big log's models.
        if (task === "slow") await loadModels(data);
        const setup = streamTaskForm(task, data, zeta);
        runForm = { ...setup.form, caseColumn: form.caseColumn, activityColumn: form.activityColumn, timestampColumn: form.timestampColumn, startColumn: form.startColumn };
        setForm(runForm); setSkipped(setup.skipped); setTaskPage(0);
      }
      const next = await requestStreamingWorkflow(runForm, log, model, controller.signal);
      if (request.current === controller && !controller.signal.aborted) {
        setRun(next); setSelection(Object.keys(next.tables)[0]); setPage(0); setSelectedNode(undefined);
      }
    } catch (cause) {
      if (request.current === controller && !controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (request.current === controller) { request.current = null; setPending(false); }
    }
  };
  const selected = run?.tables[selection];
  const graph = run && streamingGraph(run.result);
  const mapData = useMemo(() => run ? streamingMapData(run.result) : undefined, [run]);
  const mapLayout = useMemo(() => mapData ? computeLayout(mapData as MineraExport) : null, [mapData]);
  const [threshold, setThreshold] = useState(1);
  const declareModel=run?.result.family==="STREAMING_DECLARE"?run.result.model:null;
  const scalar = (key: "caseColumn" | "activityColumn" | "timestampColumn" | "startColumn" | "zeta" | "maxInvisible", label: string) =>
    <label className="filters-field" key={key}><span>{label} (leave empty for the default)</span>
      <input value={form[key]} onChange={event => change(key, event.target.value)} /></label>;
  const jsonField = (key: "activities" | "starts" | "ends" | "sequence" | "parallel" | "profile", label: string, help: string) =>
    <label className="filters-field" key={key}><span>{label}</span>
      <textarea rows={3} value={form[key]} onChange={event => change(key, event.target.value)} /><small>{help}</small></label>;
  const chooseTask=(next:StreamTask)=>{cancel();setTask(next);setRun(null);setError(null);setMode("fresh");if(next==="other")setForm(defaultStreaming());};
  const taskChooser=<label className="filters-field"><span>What do you want to do?</span><select aria-label="What do you want to do?" disabled={busy||pending} value={task} onChange={event=>chooseTask(event.target.value as StreamTask)}>{STREAM_TASKS.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>;
  const slow=run&&task==="slow"?slowSteps(run.result,data??{activities:[],temporal_profile:[]}):null;
  const order=run&&task==="order"?orderBreaks(run.result):null;
  const unfit=run&&task==="model"?unfitCases(run.result):null;
  const page25=<T,>(rows:T[])=>rows.slice(taskPage*25,taskPage*25+25);
  const pager=(count:number,label:string)=>count>25&&<div className="query-actions"><button className="btn-ghost" disabled={!taskPage} onClick={()=>setTaskPage(p=>p-1)}>Previous {label}</button><span>{taskPage*25+1}–{Math.min(count,taskPage*25+25)} of {count.toLocaleString("en-US")}</span><button className="btn-ghost" disabled={(taskPage+1)*25>=count} onClick={()=>setTaskPage(p=>p+1)}>Next {label}</button></div>;
  const caseCount=(n:number)=>`${n.toLocaleString("en-US")} ${n===1?"case":"cases"}`;
  // Round QO: the open log never does what it never does: that is asked of newer events alone.
  const own=data&&task!=="order";
  if(task!=="other")return <>
    <section className="panel streaming-workspace">
      <div className="panel-head"><h2>{heading??"Replay event streams"}</h2><span className="panel-meta">Events checked one by one, as they arrive</span></div>
      {!heading&&taskChooser}<p className="query-intro">{streamTask(task).blurb}</p>
      <div className="query-options stream-task-source">
        <div><span className="filters-field-label">Events to replay</span><div className="query-actions">{own&&<button className={log?"btn-ghost":"btn-open"} disabled={busy||pending} onClick={()=>void loadOpenLog()}>Use the open log ({data.dataset})</button>}<label className="btn-ghost stream-file"><input type="file" accept=".csv,text/csv" aria-label="A CSV file of new events" disabled={busy||pending} onChange={event=>upload("log",event.target.files?.[0]??null)}/>Choose a CSV of new events</label></div><small>{log?`Replaying ${log.name}`:"A CSV with a case column, an activity column and a timestamp column (headers like case_id, activity, timestamp or the start page's)."}</small></div>
        {task==="slow"&&<label className="filters-field"><span>Flag a step when its time is more than</span><select value={zeta} onChange={event=>setZeta(Number(event.target.value))}><option value={2}>2 times the usual spread from its average</option><option value={3}>3 times the usual spread</option><option value={6}>6 times the usual spread, as pm4py does</option></select></label>}
        {task==="model"&&<label className="filters-field"><span>Process model (PNML)</span><input type="file" accept=".pnml,.xml,application/xml" aria-label="Streaming PNML model" disabled={busy||pending} onChange={event=>upload("model",event.target.files?.[0]??null)}/><small>{model?.name??"A Petri net with one start and one end place, for example one downloaded from Process models."}</small></label>}
      </div>
      <button className="btn-open" disabled={busy||pending||!log||(task==="model"&&!model)} onClick={()=>void execute()}>{streamTask(task).action}</button>
      {pending&&<p role="status">Replaying… <button className="btn-ghost" onClick={cancel}>Cancel</button></p>}
      {error&&<div className="error-banner" role="alert">{error}</div>}
    </section>
    {run&&<section className="panel streaming-inspection stream-task-result" aria-label="Stream check result">
      {Number(run.result.input.parsed_events)>0&&Number(run.result.family==="STREAMING_DFG"?run.result.events:run.result.total_events_processed)===0?<p className="error-banner" role="note">None of the {String(run.result.input.parsed_events)} events was read: the file has no case or activity column the stream knows. Use headers case_id, activity and timestamp, or choose "Something else" to name the columns.</p>:<>
      {slow&&<><div className="panel-head"><h2>Steps far from their usual time</h2><span className="panel-meta">{(run.result.family==="STREAMING_TEMPORAL"?run.result.total_events_processed:0).toLocaleString("en-US")} events replayed</span></div><p role="status">{slow.length?<><strong>{new Set(slow.map(row=>row.caseId)).size.toLocaleString("en-US")}</strong> of {caseCount(Object.keys(run.result.family==="STREAMING_TEMPORAL"?run.result.cases:{}).length)} had a step more than {zeta} times the usual spread away from its usual time ({slow.length.toLocaleString("en-US")} {slow.length===1?"flag":"flags"}).</>:<>No step was more than {zeta} times the usual spread away from its usual time.</>}</p>{skipped.length>0&&<p className="model-empty">Not checked (the stream cannot read names with a comma, "-&gt;" or ":"): {skipped.slice(0,5).join(", ")}{skipped.length>5?` and ${skipped.length-5} more`:""}.</p>}
        {slow.length>0&&<div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Case</th><th>Step</th><th>Took</th><th>Usually</th><th>Off by</th></tr></thead><tbody>{page25(slow).map((row,i)=><tr key={taskPage*25+i}><td>{row.caseId}</td><td>{row.from} → {row.to}</td><td>{waitText(row.took)}</td><td>{row.usual===null?"–":`${waitText(row.usual)} ± ${waitText(row.spread??0)}`}</td><td>{row.distance.toFixed(1)} times the spread, {row.faster?"faster":"slower"}</td></tr>)}</tbody></table></div>}{pager(slow.length,"flags")}</>}
      {order&&<><div className="panel-head"><h2>Cases that left the usual order</h2><span className="panel-meta">{run.result.family==="STREAMING_FOOTPRINTS"?run.result.total_events_processed.toLocaleString("en-US"):0} events replayed</span></div><p role="status">{order.broken.length?<><strong>{order.broken.length.toLocaleString("en-US")}</strong> of {caseCount(order.cases)} did something the open log never does (an unknown activity, an unusual next step, or an unusual start or end).</>:<>All {caseCount(order.cases)} followed orders seen in the open log.</>}</p>{skipped.length>0&&<p className="model-empty">Activities the stream cannot read (a comma or "-&gt;" in the name) count as unknown: {skipped.slice(0,5).join(", ")}{skipped.length>5?` and ${skipped.length-5} more`:""}.</p>}
        {order.broken.length>0&&<div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Case</th><th>Events</th><th>Unusual steps</th><th>Ended where cases usually end</th><th>First activity</th><th>Last activity</th></tr></thead><tbody>{page25(order.broken).map(row=><tr key={row.caseId}><td>{row.caseId}</td><td>{row.events}</td><td>{row.deviations}</td><td>{row.endsWell===null?"–":row.endsWell?"yes":"no"}</td><td>{row.first}</td><td>{row.last}</td></tr>)}</tbody></table></div>}{pager(order.broken.length,"cases")}</>}
      {unfit&&<><div className="panel-head"><h2>Cases that do not fit the model</h2><span className="panel-meta">{model?.name}</span></div><p role="status">{unfit.unfit.length?<><strong>{unfit.unfit.length.toLocaleString("en-US")}</strong> of {caseCount(unfit.cases)} do not fit the model.</>:<>All {caseCount(unfit.cases)} fit the model.</>}</p>
        {unfit.unfit.length>0&&<div className="query-table-wrap"><table className="activity-table"><thead><tr><th>Case</th><th>Missing tokens</th><th>Tokens left over</th></tr></thead><tbody>{page25(unfit.unfit).map(row=><tr key={row.caseId}><td>{row.caseId}</td><td>{row.missing}</td><td>{row.remaining}</td></tr>)}</tbody></table></div>}{pager(unfit.unfit.length,"cases")}</>}
      {task==="watch"&&streamingKpis(run.result as unknown as { family: string } & Record<string, unknown>).length>0&&<><div className="panel-head"><h2>What the stream built</h2></div><div className="kpis">{streamingKpis(run.result as unknown as { family: string } & Record<string, unknown>).map(kpi=><div className="kpi" key={kpi.label}><div className="kpi-value">{kpi.value.toLocaleString("en-US")}</div><div className="kpi-label">{kpi.label}</div></div>)}</div></>}
      </>}
    </section>}
    {run&&task==="watch"&&mapLayout&&mapData&&<div className="streaming-map"><ProcessMap layout={mapLayout} threshold={threshold} maxEdgeCount={mapData.edges.reduce((max: number, edge: { count: number }) => Math.max(max, edge.count), 1)} onThresholdChange={setThreshold} selection={null} /></div>}
    {run&&selected&&<section className="panel streaming-inspection"><details><summary>All streaming tables and downloads</summary><div className="query-actions"><button className="btn-ghost" onClick={() => downloadQueryBlob(new Blob([run.raw], { type: "application/json" }), "minera-streaming-data.json")}>Download native streaming data</button><button className="btn-ghost" onClick={() => downloadQueryBlob(ocelPreparedCsv(selected), "minera-streaming-" + selection + ".csv")}>Download this table as CSV</button></div><div className="query-actions">{Object.entries(run.tables).map(([name, table]) => <button key={name} className={name === selection ? "btn-open" : "btn-ghost"} onClick={() => { setSelection(name); setPage(0); }}>{name} · {table.count} rows</button>)}</div><div className="query-table-wrap"><table className="activity-table"><thead><tr>{selected.columns.map((column, i) => <th key={i}>{column}</th>)}</tr></thead><tbody>{Array.from({ length: Math.max(0, Math.min(25, selected.count - page * 25)) }, (_, i) => <tr key={i}>{selected.rowAt(page * 25 + i).map((value, k) => <td key={k}>{cellText(value)}</td>)}</tr>)}</tbody></table></div>{selected.count > 25 && <div className="query-actions"><button className="btn-ghost" disabled={!page} onClick={() => setPage(value => value - 1)}>Previous streaming rows</button><span>Rows {page * 25 + 1}–{Math.min(selected.count, page * 25 + 25)} / {selected.count}</span><button className="btn-ghost" disabled={(page + 1) * 25 >= selected.count} onClick={() => setPage(value => value + 1)}>Next streaming rows</button></div>}</details></section>}
  </>;
  if(mode==="reader")return <><section className="panel">{taskChooser}<label className="filters-field"><span>Streaming execution</span><select disabled={busy} value={mode} onChange={event=>setMode(event.target.value as typeof mode)}><option value="fresh">Fresh file replay</option><option value="live">Persistent server session</option><option value="reader">Native event and trace readers</option></select></label></section><ReaderStreamWorkspace file={file} busy={busy} onOpen={onOpen}/></>;
  return <>
    <section className="panel streaming-workspace">
      <div className="panel-head"><h2>Replay event streams</h2><span className="panel-meta">{mode==="live"?"Server monitor sessions":"Independent event uploads"}</span></div>
      {taskChooser}
      {sourceFormat==="table"&&<p>The active native table remains available in source inspection. Streaming batch uploads here require original CSV or XES files.</p>}<p>{mode==="fresh"?"Replay an uploaded event sequence through a fresh native streaming monitor. Inspect open-case prefixes, or finalize footprint and token-replay cases at the end of the file.":"Keep a native monitor in the server, queue uploads, then start and append more batches. Inspect state, detach or reattach the observer, reset cases and finalize conformance."}</p>
      <label className="filters-field streaming-mode"><span>Streaming execution</span><select disabled={busy||pending} value={mode} onChange={event=>{cancel();setMode(event.target.value as typeof mode);setError(null);if(event.target.value==="live"&&liveRun){setForm(formFromLive(liveRun.result));setImports(importsFromLive(liveRun.result));}}}><option value="fresh">Fresh file replay</option><option value="live">Persistent server session</option><option value="reader">Native event and trace readers</option></select></label>
      {mode==="live"&&<div className="query-options live-connections"><label className="filters-field"><span>Server stream session ID</span><input disabled={busy||pending} value={connectionId} onChange={event=>setConnectionId(event.target.value)}/></label><button className="btn-ghost" disabled={busy||pending||!connectionId} onClick={()=>connect(connectionId)}>Connect or refresh session</button><button className="btn-ghost" disabled={busy||pending} onClick={()=>void list()}>List server stream sessions</button>{sessions.map(s=><button className="btn-ghost" disabled={busy||pending} key={s.session_id} onClick={()=>connect(s.session_id)}>Connect {s.method} · {s.session_id} · {s.state}</button>)}</div>}
      <fieldset className="query-fields" disabled={busy || pending || mode==="live"&&!!liveRun&&!liveRun.result.released}>
        <div className="query-options">
          <label className="filters-field"><span>Streaming method</span><select value={form.method} onChange={event => change("method", event.target.value as StreamingForm["method"])}>
            {STREAMING_METHODS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          <label className="filters-field"><span>Event replay order</span><select value={form.order} onChange={event => change("order", event.target.value as StreamingForm["order"])}>
            <option value="input">CSV input order</option><option value="imported">Case-grouped importer order</option>
          </select></label>
          {mode==="fresh"&&<label className="filters-field"><span>{form.method==="declare"?"Declare event upload":"Streaming event CSV"}</span><input type="file" accept={form.method==="declare"?".csv,.xes,.xes.gz,text/csv,application/xml,application/gzip":".csv,text/csv"} aria-label={form.method==="declare"?"Declare event upload":"Streaming event CSV"} onChange={event => upload("log", event.target.files?.[0] ?? null)} />
            <small>{log?.name ?? "Columns: case_id, activity; timestamp optional except temporal checks."}</small></label>
          }
        </div>
        {mode==="fresh"&&sourceFormat!=="table"&&file && /\.csv$/i.test(file.name) && <button className="btn-ghost" onClick={() => upload("log", file)}>Use current original CSV for streaming</button>}
        {mode==="fresh"&&data&&!(sourceFormat!=="table"&&file&&/\.csv$/i.test(file.name))&&form.method!=="declare"&&<button className="btn-ghost" onClick={() => void loadOpenLog()}>Use the open log ({data.dataset})</button>}
        {sourceFormat==="table"&&<p>The active native table remains available in source inspection. Streaming batch uploads here require original CSV or XES files.</p>}<p>{mode==="fresh"?"CSV input order preserves parsed event arrival order across cases. Importer order groups cases and sorts their events by timestamps when available. Each run starts empty; it does not append to the preceding result. Original uploads are independent of current workspace filters.":"Arrival order applies within each batch, and batches continue the same native monitor. Importer order groups/sorts each upload separately. Configuration is fixed when a session is created; start a separate session to change it."}</p>
        <div className="query-options">{scalar("caseColumn", "Case column")}{scalar("activityColumn", "Activity column")}</div>
        {form.method==="declare"&&<><DeclareStreamModelFields file={model} data={data} onFile={value=>upload("model",value)}/><div className="query-options">{scalar("timestampColumn","Declare timestamp column")}</div></>}
        {form.method === "footprints" && <>
          <div className="query-options">
            {jsonField("activities", "Footprint activities JSON", 'Nonempty list, for example ["A","B","C"].')}
            {jsonField("starts", "Footprint start activities JSON", "Empty text omits the start constraint; otherwise supply a nonempty list.")}
            {jsonField("ends", "Footprint end activities JSON", "Empty text omits the end constraint; checked when cases are finalized.")}
            {jsonField("sequence", "Footprint sequence pairs JSON", 'Pairs such as [["A","B"]]. Empty text or [] omits pairs.')}
            {jsonField("parallel", "Footprint parallel pairs JSON", "Pairs of activities permitted in parallel. Empty text or [] omits pairs.")}
          </div>
          <p>The native query syntax excludes commas and arrows inside footprint activity names.</p>
        </>}
        {form.method === "temporal" && <>
          {jsonField("profile", "Temporal profile JSON", 'Tuples [source, target, mean seconds, standard deviation seconds], for example [["A","B",5,1]].')}
          <div className="query-options">{scalar("timestampColumn", "Completion timestamp column")}{scalar("startColumn", "Start timestamp column")}{scalar("zeta", "Zeta")}</div>
          <p>The native monitor checks eligible earlier/later pairs on arrival. Invalid or missing timestamps can be skipped; compare parsed and processed counts. Its profile query syntax excludes commas, arrows and colons inside activity names.</p>
        </>}
        {form.method === "tbr" && <>
          <div className="query-options">
            <label className="filters-field"><span>Streaming PNML model</span><input type="file" accept=".pnml,.xml,application/xml" aria-label="Streaming PNML model" onChange={event => upload("model", event.target.files?.[0] ?? null)} /><small>{mode==="live"&&liveRun?.result.method==="tbr" ? liveRun.result.sources.find(source=>source.source_id==="model")?.name??"Native session model" : model?.name ?? "Choose a PNML workflow net with single source/sink markings."}</small></label>
            <label className="filters-field"><span>Token replay variant</span><select value={form.variant} onChange={event => change("variant", event.target.value as StreamingForm["variant"])}><option value="forward">Forward</option><option value="backwards">Backwards</option></select></label>
            {scalar("maxInvisible", "Invisible search limit")}
          </div>
          <label className="query-check"><input type="checkbox" checked={form.stopImmediately} onChange={event => change("stopImmediately", event.target.checked)} />Stop accepting events for an unfit case</label>
          <p>Silent-transition search is bounded. Marking vectors use the native parsed place order; the original PNML is recorded with the result.</p>
        </>}
        {mode==="fresh"&&(form.method === "footprints" || form.method === "tbr") &&
          <label className="query-check"><input type="checkbox" checked={form.finalize} onChange={event => change("finalize", event.target.checked)} />Finalize all cases after replay</label>}
        {mode==="fresh"?<button className="btn-open" disabled={!log || ((form.method === "tbr"||form.method==="declare") && !model)} onClick={() => void execute()}>Run streaming workflow</button>:<>
          <details><summary>Live CSV and XES import settings</summary><div className="query-options">
            <label className="filters-field"><span>Live CSV delimiter</span><select value={imports.delimiter} onChange={event=>importField("delimiter",event.target.value)}><option value=",">Comma</option><option value=";">Semicolon</option><option value={"\t"}>Tab</option><option value="|">Pipe</option></select></label>
            <label className="query-check"><input type="checkbox" checked={imports.trim} onChange={event=>importField("trim",event.target.checked)}/>Trim CSV fields</label><label className="query-check"><input type="checkbox" checked={imports.header} onChange={event=>importField("header",event.target.checked)}/>CSV has header</label><label className="query-check"><input type="checkbox" checked={imports.caseAliases} onChange={event=>importField("caseAliases",event.target.checked)}/>Allow CSV case-ID aliases</label>
            {([['resource','Live CSV resource column'],['lifecycle','Live CSV lifecycle column']] as const).map(([key,label])=><label className="filters-field" key={key}><span>{label} (leave empty for the default)</span><input value={imports[key]} onChange={event=>importField(key,event.target.value)}/></label>)}
            <label className="filters-field"><span>Live XES parser</span><select value={imports.xesVariant} onChange={event=>importField("xesVariant",event.target.value as LiveImportForm["xesVariant"])}>{LIVE_XES_VARIANTS.map(variant=><option value={variant} key={variant}>{variant}</option>)}</select></label>
            {([['xesCase','Live XES case attribute'],['xesActivity','Live XES activity attribute'],['xesTimestamp','Live XES timestamp attribute'],['xesResource','Live XES resource attribute'],['xesLifecycle','Live XES lifecycle attribute']] as const).map(([key,label])=><label className="filters-field" key={key}><span>{label}</span><input value={imports[key]} onChange={event=>importField(key,event.target.value)}/></label>)}
          </div></details><button className="btn-open" disabled={(form.method==="tbr"||form.method==="declare")&&!model} onClick={create}>Create server stream session</button>
        </>}
      </fieldset>
      {mode==="live"&&liveRun&&<fieldset className="query-fields" disabled={busy||pending||!!liveRun.result.released||liveRun.result.state==="FINISHED"}><div className="query-options"><label className="filters-field"><span>Live event batch</span><input aria-label="Live event batch" type="file" accept=".csv,.tsv,.xes,.xes.gz,.gz,text/csv,application/xml,application/gzip" onChange={event=>upload("log",event.target.files?.[0]??null)}/><small>{log?.name??"Upload a complete CSV or XES batch, with its header or XML log wrapper."}</small></label><label className="filters-field"><span>Live batch format</span><select value={batchFormat} onChange={event=>setBatchFormat(event.target.value as typeof batchFormat)}><option value="csv">CSV</option><option value="xes">XES (including gzip)</option></select></label><label className="query-check"><input type="checkbox" checked={waitForBatch} onChange={event=>setWaitForBatch(event.target.checked)}/>Wait for the batch to drain when active</label></div>{file&&sourceFormat!=="table"&&<button className="btn-ghost" onClick={()=>upload("log",file)}>Use current original file as live batch</button>}<button className="btn-open" disabled={!log} onClick={append}>{liveRun.result.state==="INACTIVE"?"Queue event batch":"Append event batch"}</button><p>Each click appends a new batch, including repeated files. A stale revision or repeated batch receipt is rejected. After an interrupted request, refresh the session to see whether it committed before sending it again.</p></fieldset>}
      {pending && <p role="status">{mode==="fresh"?"Replaying…":"Updating live session…"} <button className="btn-ghost" onClick={cancel}>{mode==="fresh"?"Cancel streaming workflow":"Cancel live request"}</button></p>}
      {error && <div className="error-banner" role="alert">{error}</div>}
    </section>
    {mode==="live"&&liveRun&&<LiveStreamingInspection run={liveRun} pending={pending||busy} onAction={liveAction} onDisconnect={()=>{cancel();if(heldLive.current){releaseLiveSessionQuietly(heldLive.current);removeStored("minera.liveStreamSession");setConnectionId("");}setLiveRun(null);setError(null);}} onError={setError}/>}
    {mode==="fresh"&&run && selected && <section className="panel streaming-inspection">
      <div className="panel-head"><h2>Streaming result</h2><span className="panel-meta">{STREAMING_METHODS.find(([id]) => id === run.method)?.[1] ?? run.method}</span></div>
      {streamingKpis(run.result as unknown as { family: string } & Record<string, unknown>).length > 0 && <div className="kpis">{streamingKpis(run.result as unknown as { family: string } & Record<string, unknown>).map(kpi => <div className="kpi" key={kpi.label}><div className="kpi-value">{kpi.value.toLocaleString("en-US")}</div><div className="kpi-label">{kpi.label}</div></div>)}</div>}
      <p>Parsed events: {run.result.input.parsed_events} · Processed events: {run.result.family === "STREAMING_DFG" ? run.result.events : run.result.total_events_processed} · Order: {run.result.input.event_order}</p>
      {Number(run.result.input.parsed_events) > 0 && Number(run.result.family === "STREAMING_DFG" ? run.result.events : run.result.total_events_processed) === 0 && <p className="error-banner" role="note">None of the {String(run.result.input.parsed_events)} parsed events was processed: the stream found no case or activity in them. Name the case and activity columns of this file above and run again.</p>}
    </section>}
    {mode==="fresh"&&mapLayout&&mapData ? <div className="streaming-map"><ProcessMap layout={mapLayout} threshold={threshold} maxEdgeCount={mapData.edges.reduce((max: number, edge: { count: number }) => Math.max(max, edge.count), 1)} onThresholdChange={setThreshold} selection={null} /></div>
      : mode==="fresh"&&graph && <ModelGraph graph={graph} title="Streaming directly-follows graph" selected={selectedNode} onSelect={setSelectedNode} />}
    {mode==="fresh"&&run?.result.family==="STREAMING_DECLARE"&&<DeclareStreamChart key={run.sources.map(s=>s.sha256).join()} result={run.result}/>}
    {mode==="fresh"&&run && selected && <section className="panel streaming-inspection"><details><summary>All streaming tables and downloads</summary>
      <div className="query-actions">
        <button className="btn-ghost" onClick={() => downloadQueryBlob(new Blob([run.raw], { type: "application/json" }), "minera-streaming-data.json")}>Download native streaming data</button>
        <button className="btn-ghost" onClick={() => downloadQueryBlob(new Blob([run.report_json], { type: "application/json" }), "minera-streaming-report.json")}>Download streaming report</button>
        {declareModel&&<button className="btn-ghost" onClick={()=>downloadQueryBlob(new Blob([nativeJson(declareModel)],{type:"application/json"}),"minera-declare-model.json")}>Download native Declare model</button>}
        <button className="btn-ghost" onClick={() => downloadQueryBlob(ocelPreparedCsv(selected), "minera-streaming-" + selection + ".csv")}>Download complete streaming CSV</button>
      </div>
      {run.result.prefix && <p>Prefix diagnostics precede final checks. Finalized cases are removed from open_cases; their separate termination results remain available.</p>}
      <div className="query-actions">{Object.entries(run.tables).map(([name, table]) =>
        <button key={name} className={name === selection ? "btn-open" : "btn-ghost"} onClick={() => { setSelection(name); setPage(0); }}>{name} · {table.count} rows</button>)}</div>
      <div className="query-table-wrap"><table className="activity-table"><thead><tr>{selected.columns.map((column, i) => <th key={i}>{column}</th>)}</tr></thead>
        <tbody>{Array.from({ length: Math.max(0, Math.min(25, selected.count - page * 25)) }, (_, i) => <tr key={i}>{selected.rowAt(page * 25 + i).map((value, k) => <td key={k}>{cellText(value)}</td>)}</tr>)}</tbody></table></div>
      {!selected.count && <p>No native rows in this category. The complete CSV retains its column schema.</p>}
      {selected.count > 25 && <div className="query-actions"><button className="btn-ghost" disabled={!page} onClick={() => setPage(value => value - 1)}>Previous streaming rows</button><span>Rows {page * 25 + 1}–{Math.min(selected.count, page * 25 + 25)} / {selected.count}</span><button className="btn-ghost" disabled={(page + 1) * 25 >= selected.count} onClick={() => setPage(value => value + 1)}>Next streaming rows</button></div>}
      <details><summary>Streaming request and source bindings</summary><pre>{JSON.stringify({ query: run.query, sources: run.sources }, null, 2)}</pre></details>
      <details><summary>Complete native streaming response</summary><pre>{nativeJson(run.result, 2)}</pre></details>
    </details></section>}
  </>;
}
