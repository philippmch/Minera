import { useState } from "react";
import { type MineraExport, numberFormat } from "../types";
import { SocialNetwork } from "./SocialNetwork";
import { OrganizationalWorkspace } from "./OrganizationalWorkspace";
import { sessionResourceKey } from "../social-network-options";
import { Advanced } from "./ui";
import { TableExport } from "./TableExport";
import { handoverTable, resourceTable } from "../stat-tables";

// Role discovery, resource profiles, local diagnostics and the attribute
// network: every option exposed, so it starts folded below the overview.
function OrganizationalAnalysis({ data, available, mining }: { data: MineraExport; available: boolean; mining: boolean }) {
  return (
    <Advanced className="organizational-workspace" title="Roles, profiles and attribute networks" hint="Role discovery, resource profiles, group diagnostics and attribute networks with every setting">
      <div className="organizational-workspace-body"><OrganizationalWorkspace data={data} available={available} mining={mining} /></div>
    </Advanced>
  );
}

// The organizational perspective: who performs the work, and how cases are
// handed from one resource to the next (the handover-of-work social network).
const SHOWN = 15;

export function Resources({ data, available = false, mining = false, fileBase }: { data: MineraExport; available?: boolean; mining?: boolean; fileBase?: string }) {
  const network = data.resources;
  // Long lists hid the social network below them (receipt.xes: 48 people,
  // 286 handovers): the first rows show, the rest on demand. Work a person
  // passes to themselves is not a handover to anyone, so it is left out
  // unless asked for.
  const [allResources, setAllResources] = useState(false), [allHandovers, setAllHandovers] = useState(false), [withSelf, setWithSelf] = useState(false);
  if (!network || network.resources.length === 0) {
    return (
      <div className="layout-resources"><section className="panel map-panel reveal resources-empty">
        <div className="model-empty">
          No resource information in this log. Add a <code>resource</code> column
          (CSV) or an <code>org:resource</code> attribute (XES) to see who
          performs each activity and how work is handed over.
        </div>
      </section><SocialNetwork available={available} mining={mining} resourceKey={sessionResourceKey(data)} buildOnOpen={false} fileBase={fileBase} /><OrganizationalAnalysis data={data} available={available} mining={mining} /></div>
    );
  }

  const resources = network.resources
    .map((r, id) => ({ ...r, id }))
    .sort((a, b) => b.event_count - a.event_count);
  const maxEvents = resources[0]?.event_count ?? 1;

  const handovers = network.handovers
    .map((h) => ({
      from: network.resources[h.source].name,
      to: network.resources[h.target].name,
      self: h.source === h.target,
      count: h.count,
    }))
    .sort((a, b) => b.count - a.count);
  const selfCount = handovers.filter((h) => h.self).reduce((sum, h) => sum + h.count, 0);
  const shownHandovers = withSelf ? handovers : handovers.filter((h) => !h.self);
  const maxHandover = shownHandovers[0]?.count ?? 1;

  return (
    <div className="layout-resources">
      <section className="panel activities-panel reveal">
        <div className="panel-head">
          <h2>Resources</h2>
          <span className="panel-meta">
            {numberFormat.format(resources.length)} distinct
          </span>
          {fileBase !== undefined && <TableExport file={`${fileBase} - resources`} label="every resource with its events (the workbook also lists the handovers)" tables={() => [resourceTable(data), handoverTable(data, withSelf)]} />}
        </div>
        <table className="activity-table">
          <thead>
            <tr>
              <th>Resource</th>
              <th className="num">Events</th>
              <th className="bar-col"></th>
            </tr>
          </thead>
          <tbody>
            {(allResources ? resources : resources.slice(0, SHOWN)).map((resource) => (
              <tr key={resource.name}>
                <td>{resource.name}</td>
                <td className="num">{numberFormat.format(resource.event_count)}</td>
                <td className="bar-col">
                  <div className="freq-bar">
                    <i
                      style={{
                        width: `${((resource.event_count / maxEvents) * 100).toFixed(1)}%`,
                      }}
                    />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {resources.length > SHOWN && <button className="btn-ghost" onClick={() => setAllResources(!allResources)}>{allResources ? `Show the first ${SHOWN}` : `Show all ${numberFormat.format(resources.length)} resources`}</button>}
      </section>

      <section className="panel activities-panel reveal">
        <div className="panel-head">
          <h2>Handovers of work</h2>
          <span className="panel-meta">
            {numberFormat.format(network.total_handovers - selfCount)} between people{selfCount > 0 ? ` · ${numberFormat.format(selfCount)} to themselves` : ""}
          </span>
          {fileBase !== undefined && shownHandovers.length > 0 && <TableExport file={`${fileBase} - handovers`} label={`every handover${withSelf ? "" : " between people"}`} tables={() => [handoverTable(data, withSelf)]} />}
        </div>
        {selfCount > 0 && <label className="query-check"><input type="checkbox" checked={withSelf} onChange={(event) => setWithSelf(event.target.checked)} /> Include work a resource passes to itself</label>}
        {shownHandovers.length === 0 ? (
          <div className="model-empty">
            No handovers — every case stays with a single resource.
          </div>
        ) : (
          <table className="activity-table">
            <thead>
              <tr>
                <th>From → To</th>
                <th className="num">Count</th>
                <th className="bar-col"></th>
              </tr>
            </thead>
            <tbody>
              {(allHandovers ? shownHandovers : shownHandovers.slice(0, SHOWN)).map((handover) => (
                <tr key={`${handover.from}>${handover.to}`}>
                  <td>
                    {handover.from} <span className="trail-sep">→</span>{" "}
                    {handover.to}
                    {handover.self && <span className="tag">self</span>}
                  </td>
                  <td className="num">{numberFormat.format(handover.count)}</td>
                  <td className="bar-col">
                    <div className="freq-bar">
                      <i
                        style={{
                          width: `${((handover.count / maxHandover) * 100).toFixed(1)}%`,
                        }}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {shownHandovers.length > SHOWN && <button className="btn-ghost" onClick={() => setAllHandovers(!allHandovers)}>{allHandovers ? `Show the first ${SHOWN}` : `Show all ${numberFormat.format(shownHandovers.length)} handovers`}</button>}
      </section>
      <SocialNetwork available={available} mining={mining} resourceKey={sessionResourceKey(data)} fileBase={fileBase} />
      <OrganizationalAnalysis data={data} available={available} mining={mining} />
    </div>
  );
}
