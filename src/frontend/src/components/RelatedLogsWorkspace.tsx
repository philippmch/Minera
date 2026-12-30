import { useEffect, useMemo, useRef, useState } from 'react';
import { type LogQuerySchema, requestLogQuerySchema, downloadQueryBlob } from '../log-query';
import { ocelPreparedCsv } from '../ocel-preparation';
import { nativeJson, nativeCell } from '../native-json';
import { cellText } from '../transformation-workspace';
import { RELATED_FIELDS, LINK_SWITCHES, FORMAT_FIELDS, defaultRelated, requestRelated, linksNotListed, allLinksCsv, FILED_LINKS, relatedGraph, mergedOpening, mergedXesFile, formattingTableFile, isRelatedTypedMerge, relatedTypedTableFile, RELATED_TYPED_TABLE_SLOTS, relatedOpeningActivity, relatedMergedFormatForm, relatedProjectionError, relatedNativeErrorText, type RelatedTableSlot, type RelatedRun, type RelatedForm } from '../related-logs';
import { activityDisplay, gapText, interleavingOverview, linkActivityGraph, linkOverview, relatedErrorText, relatedHeaderNames, suggestRelatedFields, type ActivityPair } from '../related-overview';
import { numberFormat, type LinkAnalysisResult, type TimestampInterleavingsResult } from '../types';
import { ModelGraph } from './ModelGraph';
import { alignRelatedCsvLogs } from '../related-align';
import { guessOpenLogLinkColumns, type LinkColumnGuess } from '../related-link-guess';

const columnName = (name: string) => name === 'case_id' ? 'case ID' : name;

// What each method does, in the words of someone with logs in hand.
const METHODS: { id: RelatedForm['method']; label: string; blurb: string }[] = [
  { id: 'links', label: 'Link events by a shared value', blurb: 'Connects each event of the open log to later events that carry the same value, such as an order or invoice number, and shows which activities lead to which.' },
  { id: 'merge', label: 'Merge two logs by related cases', blurb: 'Joins the events of related cases from two logs into one log you can open, using a table that pairs their case IDs.' },
  { id: 'interleavings', label: 'Compare timing between two related logs', blurb: 'Finds where the events of related cases in two logs alternate in time, using a table that pairs their case IDs.' },
  { id: 'format', label: 'Format an event table (advanced)', blurb: 'Formats an event table saved from a merge (JSON) into an event log table.' },
];

function PairTable({ pairs, caption, unit }: { pairs: ActivityPair[]; caption: string; unit: string }) {
  if (!pairs.length) return null;
  return <div className="query-table-wrap"><table className="activity-table"><caption>{caption}</caption><thead><tr><th>From</th><th>To</th><th>{unit}</th></tr></thead><tbody>
    {pairs.slice(0, 10).map((pair, i) => <tr key={i}><td>{activityDisplay(pair.source)}</td><td>{activityDisplay(pair.target)}</td><td>{numberFormat.format(pair.count)}</td></tr>)}
  </tbody></table></div>;
}

function ColumnSelect({ label, value, columns, empty, onChange }: { label: string; value: string; columns: string[]; empty: string; onChange: (value: string) => void }) {
  return <label className="filters-field"><span>{label}</span><select value={value} onChange={e => onChange(e.target.value)}>
    <option value="">{empty}</option>
    {value && !columns.includes(value) && <option value={value}>{value}</option>}
    {columns.map(column => <option key={column} value={column}>{column}</option>)}
  </select></label>;
}

export function RelatedLogsWorkspace({ file, sourceFormat, available, mining, dataset, onOpen, heading, initialMethod }: { /** What was chosen on the page before, which is not asked again (round QO). */ heading?: string; initialMethod?: RelatedForm["method"]; file: File | null; sourceFormat?: "auto" | "table"; available: boolean; mining: boolean; dataset?: string; onOpen: (file: File, activityAttribute: string) => void }) {
  const [form, setForm] = useState<RelatedForm>(() => ({ ...defaultRelated(), method: initialMethod ?? (available ? 'links' : 'merge'), switches: { link_analysis_keep_first_occurrence: 'true' } }));
  const [schema, setSchema] = useState<LogQuerySchema | null>(null);
  const [left, setLeft] = useState<File | null>(null);
  const [right, setRight] = useState<File | null>(null);
  const [relations, setRelations] = useState<File | null>(null);
  const [formatFile, setFormatFile] = useState<File | null>(null);
  const [run, setRun] = useState<RelatedRun | null>(null);
  const [failure, setFailure] = useState<RelatedRun | null>(null);
  const [pending, setPending] = useState(false);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alignment, setAlignment] = useState<string | null>(null);
  const [selection, setSelection] = useState('summary');
  const [page, setPage] = useState(0);
  const [columnPage, setColumnPage] = useState(0);
  const [selectedNode, setSelectedNode] = useState<string | undefined>();
  const [eventGraph, setEventGraph] = useState(false);
  const [linkGuess, setLinkGuess] = useState<LinkColumnGuess | null>(null), [noLink, setNoLink] = useState(false);
  const request = useRef<AbortController | null>(null);
  const sourceRequest = useRef<AbortController | null>(null);
  const cancel = () => { request.current?.abort(); request.current = null; setPending(false); };
  const refresh = async () => {
    sourceRequest.current?.abort();
    const controller = new AbortController();
    sourceRequest.current = controller;
    try {
      const next = await requestLogQuerySchema(controller.signal, true);
      if (sourceRequest.current === controller && !controller.signal.aborted) { cancel(); setSchema(next); setRun(null); setFailure(null); setError(null); }
    } catch (cause) {
      if (!controller.signal.aborted) { setSchema(null); setError(cause instanceof Error ? cause.message : String(cause)); }
    }
  };
  useEffect(() => {
    cancel(); sourceRequest.current?.abort(); setSchema(null); setRun(null); setFailure(null); setError(null);
    if (available && !mining) void refresh();
    return () => { request.current?.abort(); sourceRequest.current?.abort(); };
  }, [file, available, mining, dataset]);
  // Column names of CSV uploads fill the selectors (pm4py's and other tools' headers).
  useEffect(() => {
    if (form.method !== 'interleavings' && form.method !== 'merge') return;
    let live = true;
    void (async () => {
      const [logHeader, relationHeader] = await Promise.all([relatedHeaderNames(left ?? right), relatedHeaderNames(relations)]);
      if (!live) return;
      setForm(f => {
        const fields = suggestRelatedFields(f, logHeader, relationHeader);
        return JSON.stringify(fields) === JSON.stringify(f.fields) ? f : { ...f, fields };
      });
    })().catch(() => undefined);
    return () => { live = false; };
  }, [left, right, relations, form.method, form.mergeInputFormat]);

  // Link analysis on the open log starts from the columns that link its
  // events (a document number and the column that refers to it), when the
  // person has not chosen any (round KU).
  useEffect(() => {
    setLinkGuess(null); setNoLink(false);
    if (form.method !== 'links' || !schema || form.fields.link_analysis_out_column || form.fields.link_analysis_in_column) return;
    const controller = new AbortController();
    void guessOpenLogLinkColumns(schema, [], controller.signal).then(guess => {
      if (controller.signal.aborted) return;
      // Round QO: without one, every event was linked to the next of its own case, which is no answer to what refers to what.
      if (!guess) { setNoLink(true); return; }
      setLinkGuess(guess);
      setForm(f => f.fields.link_analysis_out_column || f.fields.link_analysis_in_column ? f
        : { ...f, fields: { ...f.fields, link_analysis_out_column: guess.out, link_analysis_in_column: guess.in } });
    }).catch(() => undefined);
    return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schema, form.method]);

  const locked = mining || pending;
  const canRun = form.method === 'links' ? available && !!schema : form.method === 'format' ? !!formatFile : !!left && !!right && !!relations;
  const selected = run?.tables[selection];
  const open = run ? mergedOpening(run) : null;
  const openActivity = run ? relatedOpeningActivity(run) : null;
  const typedRun = run && isRelatedTypedMerge(run.result) ? run.result : null;
  const formatDefaults = run ? relatedMergedFormatForm(run) : null;
  const typedInput = form.method === 'merge' && form.mergeInputFormat === 'event_table_json';
  const firstColumn = columnPage * 8;
  const rows = selected ? Array.from({ length: Math.max(0, Math.min(25, selected.count - page * 25)) }, (_, i) => selected.rowAt(page * 25 + i).slice(firstColumn, firstColumn + 8)) : [];
  const links = run?.method === 'links' ? linkOverview(run.result as unknown as LinkAnalysisResult) : null;
  const interleavings = run?.method === 'interleavings' ? interleavingOverview(run.result as unknown as TimestampInterleavingsResult) : null;
  const activityGraph = useMemo(() => links && links.pairs.length ? linkActivityGraph(links.pairs, 30) : null, [links?.pairs]);
  const graph = useMemo(() => run && eventGraph ? relatedGraph(run) : null, [run, eventGraph]);
  const columns = (schema?.columns ?? []).filter(column => column !== schema?.event_index_column);
  const method = METHODS.find(entry => entry.id === form.method)!;

  const execute = async () => {
    if (locked || !canRun) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true); setError(null); setFailure(null);
    try {
      // Two CSV logs keyed or timed by differently named columns are read alike first (round KT).
      const aligned = await alignRelatedCsvLogs(form, left, right, relations);
      controller.signal.throwIfAborted();
      setAlignment(aligned?.summary ?? null);
      const next = await requestRelated(aligned?.form ?? form, { left: aligned?.left ?? left ?? undefined, right: aligned?.right ?? right ?? undefined, relations: relations ?? undefined, format: formatFile ?? undefined, original: file, schema, dataset }, controller.signal);
      if (request.current === controller && !controller.signal.aborted) {
        if (next.ok) { setRun(next); setSelection(Object.keys(next.tables)[0]); setPage(0); setColumnPage(0); setSelectedNode(undefined); setEventGraph(false); }
        else { setFailure(next); setError(next.error ?? 'Formatting failed.'); }
      }
    } catch (cause) {
      if (request.current === controller && !controller.signal.aborted) setError(relatedErrorText(cause instanceof Error ? cause.message : String(cause), form.method));
    } finally {
      if (request.current === controller) { request.current = null; setPending(false); }
    }
  };
  const downloadLinks = async () => {
    if (!run || writing) return;
    setWriting(true); setError(null);
    try { downloadQueryBlob(await allLinksCsv(run), 'minera-event-links.csv'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setWriting(false); }
  };
  const upload = (change: (file: File | null) => void, value: File | null) => { cancel(); setRun(null); setFailure(null); setError(null); setAlignment(null); change(value); };
  const changeMergeInput = (next: RelatedForm['mergeInputFormat']) => { cancel(); setForm(f => ({ ...f, mergeInputFormat: next })); setLeft(null); setRight(null); setRelations(null); setRun(null); setFailure(null); setError(null); };
  const reuseTyped = (slot: RelatedTableSlot, role: 'left' | 'right' | 'relations') => {
    if (!run) return;
    const chosen = relatedTypedTableFile(run, slot);
    cancel();
    if (form.mergeInputFormat !== 'event_table_json') { setLeft(null); setRight(null); setRelations(null); }
    if (role === 'left') setLeft(chosen); else if (role === 'right') setRight(chosen); else setRelations(chosen);
    setForm(f => ({ ...f, method: 'merge', mergeInputFormat: 'event_table_json' }));
    setRun(null); setFailure(null); setError(null);
  };
  const formatMerged = () => { if (!run) return; const next = relatedMergedFormatForm(run, form); if (!next) return; setFormatFile(formattingTableFile(run)); setForm(next); setRun(null); setError(null); setFailure(null); };
  const setField = (key: string, value: string) => setForm(f => ({ ...f, fields: { ...f.fields, [key]: value } }));
  const fileInput = (label: string, accept: string, value: File | null, change: (file: File | null) => void, hint: string) =>
    <label className="filters-field"><span>{label}</span><input type="file" accept={accept} aria-label={label} onChange={e => { const chosen = e.currentTarget.files?.[0] ?? null; e.currentTarget.value = ''; upload(change, chosen); }} /><small>{value?.name ?? hint}</small></label>;
  const textFields = (keys: readonly (readonly [string, string])[]) => <div className="query-options">{keys.map(([key, label]) => <label className="filters-field" key={key}><span>{label}</span><input value={form.fields[key] ?? ''} placeholder="default" onChange={e => setField(key, e.target.value)} /></label>)}</div>;

  return <>
    <section className="panel related-logs-workspace">
      <div className="panel-head"><h2>{heading ?? 'Relate logs and events'}</h2><span className="panel-meta">{dataset ?? 'Independent source uploads'}</span></div>
      <fieldset className="query-fields" disabled={locked}>
        {!heading && <label className="filters-field"><span>What do you want to do?</span><select value={form.method} onChange={e => { setForm(f => ({ ...f, method: e.target.value as RelatedForm['method'] })); setRun(null); setFailure(null); setError(null); }}>{METHODS.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}</select></label>}
        <p>{method.blurb}</p>
        {form.method === 'links' ? <>
          <p>{schema ? `Open log: ${schema.dataset ?? dataset ?? 'event log'} · ${numberFormat.format(schema.case_count ?? 0)} cases · ${numberFormat.format(schema.event_count)} events` : available ? 'Reading the open log…' : 'Open an event log first; links are found within it.'}</p>
          <div className="query-options">
            <ColumnSelect label="Value of the earlier event" value={form.fields.link_analysis_out_column ?? ''} columns={columns} empty="Case ID (default)" onChange={value => setField('link_analysis_out_column', value)} />
            <ColumnSelect label="Matches the value of the later event" value={form.fields.link_analysis_in_column ?? ''} columns={columns} empty="Case ID (default)" onChange={value => setField('link_analysis_in_column', value)} />
            <label className="filters-field"><span>Link each event to</span><select value={form.switches.link_analysis_keep_first_occurrence ?? 'native'} onChange={e => setForm(f => ({ ...f, switches: { ...f.switches, link_analysis_keep_first_occurrence: e.target.value as 'native' | 'true' | 'false' } }))}><option value="true">The next matching event</option><option value="native">Every matching event, as pm4py does</option><option value="false">Every matching event</option></select></label>
          </div>
          {linkGuess && form.fields.link_analysis_out_column === linkGuess.out && form.fields.link_analysis_in_column === linkGuess.in && <p className="query-intro related-link-guess">Minera picked these columns: {numberFormat.format(linkGuess.references)} events carry a {linkGuess.in} that is another event&apos;s {linkGuess.out}. Change them if you meant other columns.</p>}
          {noLink && !form.fields.link_analysis_out_column && !form.fields.link_analysis_in_column && <p className="preparation-preview" role="note">No column of this log names what another column holds, as an invoice names its order. Choose two columns if you know of some; with the case ID in both, each event leads to the next of its own case.</p>}
          <details><summary>More options</summary>
            <div className="query-options">
              <ColumnSelect label="Order events by" value={form.fields.link_analysis_sorting_column ?? ''} columns={columns} empty="Timestamp (default)" onChange={value => setField('link_analysis_sorting_column', value)} />
              {LINK_SWITCHES.filter(([key]) => key !== 'link_analysis_keep_first_occurrence').map(([key, label]) => <label className="filters-field" key={key}><span>{label}</span><select value={form.switches[key] ?? 'native'} onChange={e => setForm(f => ({ ...f, switches: { ...f.switches, [key]: e.target.value as 'native' | 'true' | 'false' } }))}><option value="native">Default</option><option value="true">On</option><option value="false">Off</option></select></label>)}
            </div>
            {textFields(RELATED_FIELDS.links.filter(([key]) => key === 'link_analysis_index_column' || key === 'link_analysis_max_links'))}
            <p>Without a maximum, all links are counted and the first ones listed. A maximum stops the search with an error when there are more. <button type="button" className="btn-ghost" disabled={!available} onClick={() => void refresh()}>Reload the open log</button></p>
          </details>
        </> : form.method === 'format' ? <>
          {fileInput('Event table JSON', '.json', formatFile, setFormatFile, 'Choose a table saved from a merge, or a complete formatting request.')}
          <label className="query-check"><input type="checkbox" checked={form.uploadedOptions} onChange={e => setForm(f => ({ ...f, uploadedOptions: e.target.checked }))} />Use the options inside the uploaded request</label>
          {!form.uploadedOptions && <><div className="query-options">{FORMAT_FIELDS.map(([key, label]) => <label className="filters-field" key={key}><span>{label}</span><input value={form.format[key]} placeholder="default" onChange={e => setForm(f => ({ ...f, format: { ...f.format, [key]: e.target.value } }))} /></label>)}</div>
            <label className="filters-field"><span>Start timestamp column</span><select value={form.startMode} onChange={e => setForm(f => ({ ...f, startMode: e.target.value as RelatedForm['startMode'] }))}><option value="native">Default</option><option value="disabled">None</option><option value="column">Choose a column</option></select></label>
            {form.startMode === 'column' && <label className="filters-field"><span>Start timestamp column name</span><input value={form.startColumn} onChange={e => setForm(f => ({ ...f, startColumn: e.target.value }))} /></label>}</>}
          <p>Rows missing a selected field can be left out of the formatted table; compare the row counts of the result.</p>
        </> : <>
          {form.method === 'merge' && <label className="filters-field"><span>Input files</span><select value={form.mergeInputFormat} onChange={e => changeMergeInput(e.target.value as RelatedForm['mergeInputFormat'])}><option value="auto">CSV/XES event logs and relation CSV</option><option value="event_table_json">Three native EventTable JSON files</option></select></label>}
          <div className="query-options">
            {fileInput(typedInput ? 'Base native EventTable JSON' : 'Left/base event log', typedInput ? '.json' : '.csv,.tsv,.xes', left, setLeft, typedInput ? 'Choose the complete base table.' : 'The first log (CSV or XES).')}
            {fileInput(typedInput ? 'Incoming native EventTable JSON' : 'Right/incoming event log', typedInput ? '.json' : '.csv,.tsv,.xes', right, setRight, typedInput ? 'Choose the complete incoming table.' : 'The second log (CSV or XES).')}
            {fileInput(typedInput ? 'Relation native EventTable JSON' : 'Case-relation CSV', typedInput ? '.json' : '.csv', relations, setRelations, typedInput ? 'Choose the typed relation table.' : 'Two columns pairing a case ID of the first log with one of the second.')}
          </div>
          {!typedInput && file && sourceFormat !== 'table' && <button type="button" className="btn-ghost" onClick={() => upload(setLeft, file)}>Use the open log as the first log</button>}
          <details><summary>Columns and limits</summary>
            <p>Filled in from the files' headers where they could be recognized; empty fields use the defaults.</p>
            {textFields(RELATED_FIELDS[form.method])}
            {form.method === 'merge' && !typedInput && <label className="query-check"><input type="checkbox" checked={form.emptySuffixes} onChange={e => setForm(f => ({ ...f, emptySuffixes: e.target.checked }))} />Send empty unused suffixes for explicitly selected relation columns</label>}
            {typedInput && <label className="filters-field"><span>Exact selector and suffix values (optional JSON)</span><textarea aria-label="Exact typed merge values" value={form.mergeExactValues} rows={5} onChange={e => setForm(f => ({ ...f, mergeExactValues: e.target.value }))} /><small>Use timestamp_key, case_id_key, left_suffix, right_suffix, relation_left_column or relation_right_column. Each JSON string or native_bytes hex-v1 value replaces its matching text field, including an explicit empty string.</small></label>}
          </details>
        </>}
        <button className="btn-open" disabled={!canRun} onClick={() => void execute()}>{form.method === 'links' ? 'Find links' : form.method === 'merge' ? 'Merge logs' : form.method === 'interleavings' ? 'Find interleavings' : 'Format table'}</button>
      </fieldset>
      {pending && <p role="status">Running… <button className="btn-ghost" onClick={cancel}>Cancel</button></p>}
      {alignment && (run || error) && <p className="related-alignment" role="status">{alignment}</p>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      {failure && <div className="query-actions"><button className="btn-ghost" onClick={() => downloadQueryBlob(new Blob([failure.raw], { type: 'application/json' }), 'failed-format-native.json')}>Download failed format input state</button><button className="btn-ghost" onClick={() => downloadQueryBlob(new Blob([failure.report_json], { type: 'application/json' }), 'failed-format-report.json')}>Download failed format report</button></div>}
      {failure && <details><summary>Failed formatting input</summary><pre>{nativeJson(failure.result.input_after, 2)}</pre></details>}
    </section>

    {links && <section className="panel related-logs-overview">
      <div className="panel-head"><h2>Event links</h2><span className="panel-meta">{links.outColumn === links.inColumn ? `same ${columnName(links.outColumn)}` : `${columnName(links.outColumn)} → ${columnName(links.inColumn)}`}</span></div>
      <div className="kpis">
        <div className="kpi"><div className="kpi-value">{numberFormat.format(links.links)}</div><div className="kpi-label">Links</div></div>
        <div className="kpi"><div className="kpi-value">{numberFormat.format(links.linkedEvents)}</div><div className="kpi-label">of {numberFormat.format(links.events)} events linked</div></div>
        <div className="kpi"><div className="kpi-value">{numberFormat.format(links.cases)}</div><div className="kpi-label">Cases involved</div></div>
        <div className="kpi"><div className="kpi-value">{numberFormat.format(links.crossCase)}</div><div className="kpi-label">Across cases</div></div>
      </div>
      {!links.links && <p>No two events share a value in these columns. Choose other columns, or link every matching event.</p>}
      {run && linksNotListed(run) > 0 && <>
        <p>All links are counted here. The result tables below list the first {numberFormat.format(links.links - linksNotListed(run))} of them{links.links > FILED_LINKS ? `; ${numberFormat.format(links.links)} are too many for one file. Link each event to the next matching event only, or choose a column with more different values.` : '.'}</p>
        {links.links <= FILED_LINKS && <div className="query-actions"><button className="btn-ghost" disabled={writing} onClick={() => void downloadLinks()}>{writing ? 'Writing the links…' : 'Download all links (CSV)'}</button></div>}
      </>}
      <PairTable pairs={links.pairs} caption="Most frequent activity pairs" unit="Links" />
    </section>}
    {activityGraph && <ModelGraph graph={activityGraph} title="Links between activities (30 most frequent pairs)" minimumLabel="Minimum links" />}

    {interleavings && <section className="panel related-logs-overview">
      <div className="panel-head"><h2>Interleavings</h2><span className="panel-meta">{numberFormat.format(interleavings.total)} found</span></div>
      <div className="kpis">
        <div className="kpi"><div className="kpi-value">{numberFormat.format(interleavings.total)}</div><div className="kpi-label">Interleavings</div></div>
        <div className="kpi"><div className="kpi-value">{numberFormat.format(interleavings.leftToRight)}</div><div className="kpi-label">First log → second</div></div>
        <div className="kpi"><div className="kpi-value">{numberFormat.format(interleavings.rightToLeft)}</div><div className="kpi-label">Second log → first</div></div>
        <div className="kpi"><div className="kpi-value">{gapText(interleavings.medianGap)}</div><div className="kpi-label">Median gap</div></div>
      </div>
      {!interleavings.total && <p>The related cases never switch between the two logs. Check that the relation columns pair the right case IDs.</p>}
      {interleavings.atCaseEdges > 0 && <p>Not counted: {numberFormat.format(interleavings.atCaseEdges)} {interleavings.atCaseEdges === 1 ? 'switch' : 'switches'} from the start or to the end of a case (listed in the result tables).</p>}
      <PairTable pairs={interleavings.pairs} caption="Most frequent hand-overs between the logs" unit="Interleavings" />
    </section>}

    {run?.method === 'merge' && <section className="panel related-logs-overview">
      <div className="panel-head"><h2>Merged log</h2><span className="panel-meta">{run.sources.left?.name} + {run.sources.right?.name}</span></div>
      {open ? <>
        <div className="kpis">
          <div className="kpi"><div className="kpi-value">{numberFormat.format(Number(nativeCell(open, 'case_count')))}</div><div className="kpi-label">Cases</div></div>
          <div className="kpi"><div className="kpi-value">{numberFormat.format(Number(nativeCell(open, 'event_count')))}</div><div className="kpi-label">Events</div></div>
          <div className="kpi"><div className="kpi-value">{openActivity ?? '—'}</div><div className="kpi-label">Activity field</div></div>
        </div>
        <div className="query-actions"><button className="btn-open" disabled={locked || !open.event_count || !open.complete_activity_field || openActivity === null} onClick={() => { if (openActivity !== null) onOpen(mergedXesFile(run), openActivity); }}>Open merged event log</button><button className="btn-ghost" onClick={() => downloadQueryBlob(mergedXesFile(run), 'merged-case-relations.xes')}>Download merged XES</button></div>
        {!open.event_count && <p>No events were merged: no case ID in the relation table matched both logs. Check the relation columns under Columns and limits.</p>}
      </> : <p>The merged table could not be turned into an event log: {relatedProjectionError(run)}.</p>}
    </section>}

    {run && selected && <section className="panel related-logs-inspection">
      <details open={run.method === 'format'}>
        <summary>All result tables and downloads</summary>
        <div className="query-actions"><button className="btn-ghost" onClick={() => downloadQueryBlob(new Blob([run.report_json], { type: 'application/json' }), 'minera-related-logs-report.json')}>Download report</button><button className="btn-ghost" onClick={() => downloadQueryBlob(new Blob([run.raw], { type: 'application/json' }), 'minera-related-logs-data.json')}>Download data (JSON)</button><button className="btn-ghost" onClick={() => downloadQueryBlob(ocelPreparedCsv(selected), 'minera-related-' + selection.replaceAll('/', '-') + '.csv')}>Download this table (CSV)</button>{run.method === 'merge' && <>{typedRun && <button className="btn-ghost" onClick={() => downloadQueryBlob(relatedTypedTableFile(run), 'native-merged-full-table.json')}>Download complete native merged table</button>}{run.result.format_table !== null && run.result.format_table !== undefined && <><button className="btn-ghost" onClick={() => downloadQueryBlob(formattingTableFile(run), 'native-merged-table.json')}>Download merge formatting table</button><button className="btn-ghost" disabled={locked || !formatDefaults} onClick={formatMerged}>Format merged table</button></>}</>}{run.method === 'format' && <button className="btn-ghost" onClick={() => downloadQueryBlob(formattingTableFile(run), 'native-formatted-table.json')}>Download formatted table JSON</button>}{run.method === 'links' && <button className="btn-ghost" onClick={() => setEventGraph(v => !v)}>{eventGraph ? 'Hide event-level graph' : 'Show event-level graph'}</button>}</div>
        {typedRun && <details><summary>Retained complete native tables and reuse</summary><p>These files contain complete native tables. Formatting and event-log projections are separate optional results.</p>{RELATED_TYPED_TABLE_SLOTS.map(slot => <div className="query-actions" key={slot}><span>{slot.replaceAll('_', ' ')}</span><button className="btn-ghost" onClick={() => downloadQueryBlob(relatedTypedTableFile(run, slot), 'native-relations-' + slot + '.json')}>Download native table</button>{(['left', 'right', 'relations'] as const).map(role => <button key={role} className="btn-ghost" disabled={locked} onClick={() => reuseTyped(slot, role)}>Use as {role === 'left' ? 'base' : role === 'right' ? 'incoming' : 'relations'}</button>)}</div>)}{run.result.format_table === null && <p>Formatting projection unavailable: {relatedNativeErrorText(run.result.format_table_error)}</p>}{open && openActivity === null && <p>The activity field cannot be represented by the event-log opener. Download the exact XES or reuse the full native table.</p>}</details>}
        <div className="query-actions">{Object.entries(run.tables).map(([key, value]) => <button key={key} className={key === selection ? 'btn-open' : 'btn-ghost'} onClick={() => { setSelection(key); setPage(0); setColumnPage(0); }}>{key} · {value.count} rows</button>)}</div>
        <div className="query-table-wrap"><table className="activity-table"><thead><tr>{selected.columns.slice(firstColumn, firstColumn + 8).map((column, i) => <th key={firstColumn + i}>{column}</th>)}</tr></thead><tbody>{rows.map((row, i) => <tr key={page * 25 + i}>{row.map((value, k) => <td key={firstColumn + k}>{cellText(value)}</td>)}</tr>)}</tbody></table></div>
        {!selected.count && <p>No rows in this table. Its CSV keeps the columns.</p>}
        {selected.count > 25 && <div className="query-actions"><button className="btn-ghost" disabled={!page} onClick={() => setPage(p => p - 1)}>Previous related rows</button><span>Rows {page * 25 + 1}–{Math.min(selected.count, page * 25 + 25)} / {selected.count}</span><button className="btn-ghost" disabled={(page + 1) * 25 >= selected.count} onClick={() => setPage(p => p + 1)}>Next related rows</button></div>}
        {selected.columns.length > 8 && <div className="query-actions"><button className="btn-ghost" disabled={!columnPage} onClick={() => setColumnPage(p => p - 1)}>Previous related columns</button><span>Columns {firstColumn + 1}–{Math.min(selected.columns.length, firstColumn + 8)} / {selected.columns.length}</span><button className="btn-ghost" disabled={firstColumn + 8 >= selected.columns.length} onClick={() => setColumnPage(p => p + 1)}>Next related columns</button></div>}
        <details><summary>Related-log source bindings</summary><pre>{JSON.stringify({ files: run.sources, active_source: run.schema }, null, 2)}</pre></details>
      </details>
    </section>}
    {graph && <><ModelGraph graph={graph} title="Event links" selected={selectedNode} onSelect={setSelectedNode} minimumLabel="Minimum displayed link weight" /><section className="panel related-logs-inspection"><p>The diagram shows a bounded selection of linked events; selecting one brings its neighborhood into view.</p>{selectedNode && <pre>{nativeJson((run!.result.links as Array<{ source: Record<string, unknown>; target: Record<string, unknown> }>).flatMap(l => [l.source, l.target]).find(e => 'event/' + String(e.index) === selectedNode), 2)}</pre>}</section></>}
  </>;
}
