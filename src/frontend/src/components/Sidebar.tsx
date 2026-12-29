import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Tab } from "../app-logic";
import { EVERYDAY_TOOLS, REFERENCE_TOOLS, VIEW_GROUPS, groupTools, searchTools, type ToolId, type ViewSpec } from "../tools";
import { routeHash } from "../routing";
import { BrandMark, FileButton, PaletteShortcut, ThemeToggle } from "./ui";

export interface SidebarDataset {
  kind: string;
  name: string;
  detail?: string;
  /** A log made from another one (one object type of an object-centric log), with the way back to it. */
  from?: { label: string; back: string; onBack: () => void };
}

interface SidebarProps {
  dataset: SidebarDataset | null;
  views?: readonly ViewSpec[];
  activeView?: Tab | null;
  onSelectView?: (view: Tab) => void;
  /** A single workspace entry for data without log views, such as an OCEL log. */
  workspace?: { title: string; active: boolean; onSelect: () => void };
  activeTool: ToolId | null;
  onOpenTool: (tool: ToolId) => void;
  onHome: () => void;
  onOpenFile: (file: File) => void;
  onOpenPalette: () => void;
  mining?: boolean;
  open?: boolean;
  onClose?: () => void;
}

export function Sidebar({ dataset, views, activeView, onSelectView, workspace, activeTool, onOpenTool, onHome, onOpenFile, onOpenPalette, mining = false, open = false, onClose }: SidebarProps) {
  const [query, setQuery] = useState("");
  const groups = useMemo(() => groupTools(searchTools(query, EVERYDAY_TOOLS)), [query]);
  const reference = useMemo(() => groupTools(searchTools(query, REFERENCE_TOOLS)), [query]);
  const searching = query.trim().length > 0;
  const aside = useRef<HTMLElement | null>(null);
  // The drawer (narrow screens): focus moves into it when it opens and back to the menu button when it closes.
  useEffect(() => {
    if (!open) return;
    aside.current?.querySelector<HTMLElement>(".sidebar-close")?.focus();
    return () => {
      const focus = document.activeElement;
      if (!focus || focus === document.body || aside.current?.contains(focus)) document.querySelector<HTMLElement>(".mobile-menu")?.focus();
    };
  }, [open]);
  // The current view or tool stays in sight in a sidebar that scrolls (Ask a model sat under the theme bar).
  useEffect(() => {
    const item = aside.current?.querySelector<HTMLElement>(".sidebar-scroll .sidebar-item.active");
    if (item && typeof item.scrollIntoView === "function") item.scrollIntoView({ block: "nearest" });
  }, [activeView, activeTool]);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!open) return;
    if (event.key === "Escape") { event.preventDefault(); onClose?.(); return; }
    if (event.key !== "Tab") return;
    // Keep Tab inside the open drawer, which covers the page.
    const items = Array.from(aside.current?.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), summary, [tabindex]:not([tabindex='-1'])") ?? []).filter((item) => item.offsetParent !== null || item === document.activeElement);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  return (
    <aside ref={aside} className={open ? "sidebar open" : "sidebar"} aria-label="Navigation" onKeyDown={onKeyDown}>
      <div className="sidebar-head">
        <button className="brand" onClick={onHome} title="Back to start">
          <BrandMark className="brand-mark" />
          <span className="brand-name">Minera</span>
        </button>
        {onClose && <button className="sidebar-close" onClick={onClose} aria-label="Close navigation">×</button>}
      </div>

      <section className="sidebar-dataset" aria-label="Open data">
        <span className="sidebar-label">{dataset ? dataset.kind : "No log open"}</span>
        {dataset && <span className="sidebar-dataset-name" title={dataset.name}>{dataset.name}</span>}
        {dataset?.detail && <span className="sidebar-dataset-detail">{dataset.detail}</span>}
        {dataset?.from && <span className="sidebar-dataset-from">{dataset.from.label} <button className="sidebar-back" disabled={mining} onClick={dataset.from.onBack}>{dataset.from.back}</button></span>}
        <FileButton className="btn-open sidebar-open" disabled={mining} onFile={onOpenFile} several>
          {mining ? "Loading…" : dataset ? "Open another log" : "Open log"}
        </FileButton>
      </section>

      <button className="sidebar-search" onClick={onOpenPalette}>
        <span>Search views and tools</span>
        <PaletteShortcut />
      </button>

      <div className="sidebar-scroll">
        {workspace && (
          <nav className="sidebar-nav" aria-label="Workspace">
            <button className={workspace.active ? "sidebar-item active" : "sidebar-item"} aria-current={workspace.active ? "page" : undefined} onClick={workspace.onSelect}>
              {workspace.title}
            </button>
          </nav>
        )}
        {views && views.length > 0 && (
          <nav className="sidebar-nav" aria-label="Log views">
            {VIEW_GROUPS.map((group) => {
              const items = views.filter((view) => view.group === group.id);
              if (!items.length) return null;
              return (
                <div className="sidebar-group" key={group.id}>
                  <span className="sidebar-label">{group.title}</span>
                  {items.map((view) => (
                    <a
                      key={view.id}
                      href={routeHash({ kind: "view", id: view.id })}
                      className={activeTool === null && activeView === view.id ? "sidebar-item active" : "sidebar-item"}
                      aria-current={activeTool === null && activeView === view.id ? "page" : undefined}
                      onClick={(event) => { if (event.ctrlKey || event.metaKey || event.shiftKey) return; event.preventDefault(); onSelectView?.(view.id); }}
                    >
                      {view.title}
                    </a>
                  ))}
                </div>
              );
            })}
          </nav>
        )}

        <nav className="sidebar-nav sidebar-tools" aria-label="Tools">
          <div className="sidebar-tools-head">
            <span className="sidebar-label">Tools</span>
            <input
              className="sidebar-filter"
              type="search"
              placeholder="Filter tools"
              aria-label="Filter tools"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {groups.map(({ group, tools }) => (
            <details
              className="sidebar-tool-group"
              key={group.id + (searching ? ":search" : "")}
              open={searching || tools.some((tool) => tool.id === activeTool) || undefined}
            >
              <summary>{group.title}<span className="sidebar-count">{tools.length}</span></summary>
              {tools.map((tool) => (
                <button
                  key={tool.id}
                  className={activeTool === tool.id ? "sidebar-item active" : "sidebar-item"}
                  aria-current={activeTool === tool.id ? "page" : undefined}
                  title={tool.summary}
                  onClick={() => onOpenTool(tool.id)}
                >
                  {tool.title}
                </button>
              ))}
            </details>
          ))}
          {reference.length > 0 && (
            <details
              className="sidebar-tool-group sidebar-reference"
              key={searching ? "reference:search" : "reference"}
              open={searching || REFERENCE_TOOLS.some((tool) => tool.id === activeTool) || undefined}
            >
              <summary>Reference API<span className="sidebar-count">{reference.reduce((sum, entry) => sum + entry.tools.length, 0)}</span></summary>
              {reference.map(({ group, tools }) => (
                <div className="sidebar-reference-group" key={group.id}>
                  <span className="sidebar-label">{group.title}</span>
                  {tools.map((tool) => (
                    <button
                      key={tool.id}
                      className={activeTool === tool.id ? "sidebar-item active" : "sidebar-item"}
                      aria-current={activeTool === tool.id ? "page" : undefined}
                      title={tool.summary}
                      onClick={() => onOpenTool(tool.id)}
                    >
                      {tool.title}
                    </button>
                  ))}
                </div>
              ))}
            </details>
          )}
          {!groups.length && !reference.length && <p className="sidebar-empty">No tool matches “{query}”.</p>}
        </nav>
      </div>
      <div className="sidebar-foot">
        <span className="sidebar-label">Theme</span>
        <ThemeToggle />
      </div>
    </aside>
  );
}
