import { useEffect, useRef, useState } from "react";
import { keepTemplate, keptTemplates, openOffice, TEMPLATE_FILES, type TemplateKind, type Templates } from "../office-template";
import { slideDesign } from "../slide-design";

const WRITES: Record<TemplateKind, string> = { pptx: "PowerPoint", docx: "Word" };

/** Round LM-C243: the PowerPoint and Word templates the report is written in, kept in this browser for every log. */
export function useReportTemplates(): [Templates, (templates: Templates) => void] {
  const [templates, setTemplates] = useState<Templates>({});
  useEffect(() => { let here = true; void keptTemplates().then((kept) => { if (here) setTemplates(kept); }); return () => { here = false; }; }, []);
  return [templates, setTemplates];
}

export function ReportTemplates({ templates, onChange }: { templates: Templates; onChange: (templates: Templates) => void }) {
  const input = useRef<HTMLInputElement | null>(null);
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const chosen = (["docx", "pptx"] as const).filter((kind) => templates[kind]);
  const choose = async (files: readonly File[]) => {
    setState({ busy: true });
    try {
      for (const file of files) {
        const office = await openOffice(file);
        if (office.kind === "pptx") await slideDesign(office);
        onChange(await keepTemplate(office.kind, file));
      }
      setState({});
    } catch (cause) {
      setState({ error: cause instanceof Error ? cause.message : String(cause) });
    }
  };
  return (
    <div className="report-templates">
      <input ref={input} type="file" accept={TEMPLATE_FILES} multiple hidden aria-label="PowerPoint or Word template" onChange={(event) => { const files = [...event.target.files ?? []]; event.target.value = ""; if (files.length) void choose(files); }} />
      {chosen.map((kind) => (
        <span key={kind} className="report-template">{WRITES[kind]} in the design of <b title={templates[kind]!.name}>{templates[kind]!.name}</b>{" "}
          <button type="button" className="link-button" aria-label={`Do not use ${templates[kind]!.name} any more`} onClick={() => { setState({}); void keepTemplate(kind, null).then(onChange); }}>Remove</button></span>
      ))}
      <button type="button" className="link-button" disabled={state.busy} onClick={() => input.current?.click()} title="Its logo, colours, fonts and page are used; the text and slides in it are left out. The file stays in this browser.">
        {state.busy ? "Reading the template…" : chosen.length === 2 ? "Choose other templates…" : chosen.length ? `Choose a template for ${WRITES[chosen[0] === "docx" ? "pptx" : "docx"]} too…` : "Use your own Word or PowerPoint template…"}
      </button>
      {state.error && <p className="pnml-error" role="alert">{state.error}</p>}
    </div>
  );
}
