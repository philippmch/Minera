// The registry of standalone tools and of the views inside an open log. The
// landing page, the sidebar and the command palette all render from these
// lists, so adding a tool means adding one entry here and one render case in
// App.tsx.

import type { Tab } from "./app-logic";

export type ToolGroupId =
  | "data"
  | "discover"
  | "conformance"
  | "models"
  | "simulate"
  | "time"
  | "organization"
  | "privacy"
  | "assist";

export interface ToolGroup {
  id: ToolGroupId;
  title: string;
  blurb: string;
}

export const TOOL_GROUPS: readonly ToolGroup[] = [
  { id: "data", title: "Data and sources", blurb: "Import, acquire, query and reshape event data." },
  { id: "discover", title: "Discovery", blurb: "Discover process models from supplied inputs." },
  { id: "conformance", title: "Conformance", blurb: "Replay, align and score logs against models." },
  { id: "models", title: "Models", blurb: "Open, convert and analyse process models." },
  { id: "simulate", title: "Simulation", blurb: "Play out models and generate synthetic logs." },
  { id: "time", title: "Performance and time", blurb: "Timing, temporal profiles and concept drift." },
  { id: "organization", title: "Organization and decisions", blurb: "Resources, decisions, root causes and clusters." },
  { id: "privacy", title: "Privacy", blurb: "Anonymize logs before sharing them." },
  { id: "assist", title: "Assistant", blurb: "Ask a language model about your process." },
];

export type ToolId =
  | "active-source"
  | "ocel-io"
  | "acquisition"
  | "related-logs"
  | "streaming"
  | "process-cube"
  | "log-query"
  | "features"
  | "labels"
  | "embedding-filter"
  | "saved-structures"
  | "workflow-inputs"
  | "inductive-inputs"
  | "ilp-genetic"
  | "genetic-matrix"
  | "tree-generation"
  | "token-replay"
  | "petri-alignment"
  | "graph-alignment"
  | "tree-alignment"
  | "anti-multi"
  | "edit-distance"
  | "declare"
  | "log-skeleton"
  | "footprints"
  | "quality"
  | "emd"
  | "model-exchange"
  | "model-conversion"
  | "petri-analysis"
  | "monte-carlo"
  | "playout"
  | "oc-playout"
  | "timing"
  | "time-analysis"
  | "temporal"
  | "bose"
  | "organizational"
  | "decisions"
  | "root-cause"
  | "clustering"
  | "anonymization"
  | "prompt-chat";

export interface ToolSpec {
  id: ToolId;
  group: ToolGroupId;
  title: string;
  summary: string;
  /**
   * A workbench that mirrors one reference API call by call, with raw option
   * objects. Listed apart from the everyday tools under "Reference API".
   */
  reference?: boolean;
  /** Extra words the search matches besides the title and summary. */
  keywords?: string;
}

export const TOOLS: readonly ToolSpec[] = [
  { id: "active-source", group: "data", title: "Source inspector", reference: true, summary: "Open a CSV, XES, table or JSON source, choose its columns and mining options, and inspect what the core reads.", keywords: "native mining source import columns" },
  { id: "ocel-io", group: "data", title: "Object-centric files", summary: "Turn an object-centric log (OCEL) into JSON, XML, SQLite or CSV files.", keywords: "ocel2 import and export convert" },
  { id: "acquisition", group: "data", title: "Read a log out of a program", summary: "Events from browser history, GitHub issues, Outlook, SAP, Camunda and Windows event logs.", keywords: "connector extractor acquire source data git" },
  { id: "related-logs", group: "data", title: "Relate logs", summary: "Link events by a shared value, find what two logs do at the same time, and join logs of related cases.", keywords: "interleavings merge dataframe" },
  { id: "streaming", group: "data", title: "Event streams", summary: "Go through events one by one, as if they were arriving, and see which steps are unusual.", keywords: "live online reader declare monitor" },
  { id: "process-cube", group: "data", title: "Process cubes", summary: "Cases by two things at once, such as start month and channel, with an average in each cell.", keywords: "dimensions slice dice" },
  { id: "log-query", group: "data", reference: true, title: "SQL and log queries", summary: "Run native SQL and queries over logs and tables, then open the result as a new log.", keywords: "sql filter table dataframe" },
  { id: "features", group: "data", reference: true, title: "Log features", summary: "Extract event, case or temporal features from a log.", keywords: "machine learning vectors" },
  { id: "labels", group: "data", reference: true, title: "Label splitting", summary: "Split activity labels by the context they occur in.", keywords: "relabel refine" },
  { id: "embedding-filter", group: "data", reference: true, title: "Embeddings and filters", summary: "Filter logs with the native filters, or embed logs and literal text.", keywords: "vector embedding" },
  { id: "saved-structures", group: "data", reference: true, title: "Saved structures", summary: "Convert a saved trie, or query a saved list of intervals.", keywords: "trie interval tree" },

  { id: "workflow-inputs", group: "discover", title: "Workflow discovery", summary: "Find the process in a log with the Heuristic or the Alpha Miner.", keywords: "alpha heuristics miner" },
  { id: "inductive-inputs", group: "discover", title: "Inductive discovery", summary: "Find a model of sequences, choices, loops and parallel steps in a log that every case can finish.", keywords: "inductive miner imf imd tree" },
  { id: "ilp-genetic", group: "discover", reference: true, title: "ILP and genetic mining", summary: "Run the ILP and genetic miners on a supplied log and inspect every step.", keywords: "integer linear programming evolutionary" },
  { id: "genetic-matrix", group: "discover", reference: true, title: "Causal matrix to Petri net", summary: "Convert a genetic causal matrix into a workflow net.", keywords: "genetic matrix" },
  { id: "tree-generation", group: "discover", title: "Generate process trees", summary: "Make up random processes and logs of them, to test or to teach with.", keywords: "synthetic random tree" },

  { id: "token-replay", group: "conformance", title: "Token replay", summary: "Follow every case through a model and see which steps came before the model allowed them.", keywords: "fitness pnml bpmn missing remaining tokens" },
  { id: "petri-alignment", group: "conformance", title: "Petri net alignment", summary: "Find for every case the closest way through a model: which steps it left out and which it added.", keywords: "optimal alignment pnml" },
  { id: "graph-alignment", group: "conformance", reference: true, title: "DFG and graph alignment", summary: "Align traces against a directly-follows graph or a PNML model.", keywords: "dfg alignment" },
  { id: "tree-alignment", group: "conformance", reference: true, title: "Process tree alignment", summary: "Align traces against a process tree with the search, DP or MILP variants.", keywords: "tree alignment milp" },
  { id: "anti-multi", group: "conformance", reference: true, title: "Anti- and multi-alignment", summary: "Compare a set of traces with a PNML model through anti- and multi-alignments.", keywords: "anti-alignment multi-alignment" },
  { id: "edit-distance", group: "conformance", reference: true, title: "Edit-distance alignment", summary: "Align or project event sequences against each other by edit distance.", keywords: "levenshtein" },
  { id: "declare", group: "conformance", title: "Declare rules check", summary: "Check a log against Declare rules discovered in Process models and see which rules break most often.", keywords: "declare constraints ltl declarative playout" },
  { id: "log-skeleton", group: "conformance", reference: true, title: "Log skeleton checks", summary: "Check a log against a log skeleton and diagnose the results.", keywords: "constraints" },
  { id: "footprints", group: "conformance", reference: true, title: "Footprints comparison", summary: "Compare log and model footprints and inspect the conformance metrics.", keywords: "footprint matrix" },
  { id: "quality", group: "conformance", reference: true, title: "Model quality", summary: "Score fitness, precision, generalization and simplicity of a model against a log.", keywords: "evaluation metrics" },
  { id: "emd", group: "conformance", reference: true, title: "Stochastic language distance", summary: "Compare two weighted stochastic languages with the earth mover's distance.", keywords: "emd stochastic" },

  { id: "model-exchange", group: "models", title: "Model files", summary: "Open BPMN, PNML, PTML and DFG files and drawings from draw.io, Visio, PowerPoint and Mermaid, look at them, save them in another format and check your log against them.", keywords: "import export bpmn pnml drawio visio vsdx powerpoint mermaid drawing flowchart" },
  { id: "model-conversion", group: "models", title: "Convert and reduce models", summary: "Turn a model into a process tree, a POWL model or a simpler Petri net.", keywords: "conversion reduction" },
  { id: "petri-analysis", group: "models", title: "Soundness check", summary: "Check whether a PNML, BPMN or PTML model is sound: every case can finish, cleanly, with every step possible.", keywords: "petri net analysis soundness workflow net reachability deadlock woflan" },

  { id: "monte-carlo", group: "simulate", title: "Monte Carlo simulation", summary: "Simulate a PNML, BPMN or PTML model with timing learned from a log or fixed durations, and open the simulated log.", keywords: "simulation stochastic bpmn" },
  { id: "playout", group: "simulate", title: "Model playout", summary: "Make an event log out of a model: cases at random, or every way through it once.", keywords: "synthetic log generate" },
  { id: "oc-playout", group: "simulate", reference: true, title: "Object-centric playout", summary: "Play out an object-centric Petri net or causal net into an object-centric log.", keywords: "ocpn ocel" },

  { id: "timing", group: "time", reference: true, title: "Performance spectra and batches", summary: "Compute performance spectra and detect batches in a supplied log.", keywords: "spectrum batch" },
  { id: "time-analysis", group: "time", reference: true, title: "Case and service times", summary: "Measure passed, service, cycle and case times.", keywords: "duration lead time" },
  { id: "temporal", group: "time", reference: true, title: "Temporal profiles", summary: "Build temporal profiles and check a log against them.", keywords: "temporal profile deviation" },
  { id: "bose", group: "time", reference: true, title: "Concept drift", summary: "Detect concept drift with the Bose method and inspect its statistics.", keywords: "bose drift change point" },

  { id: "organizational", group: "organization", reference: true, title: "Social networks and roles", summary: "Discover handover networks, roles and resource profiles.", keywords: "sna resources handover working together" },
  { id: "decisions", group: "organization", reference: true, title: "Decision mining", summary: "Learn the decision rules behind the choices in a PNML model.", keywords: "decision tree guards" },
  { id: "root-cause", group: "organization", reference: true, title: "Root cause analysis", summary: "Compare two cohorts of cases and find the attributes that separate them.", keywords: "cohort" },
  { id: "clustering", group: "organization", reference: true, title: "Trace clustering", summary: "Cluster the cases of a log and inspect each cluster.", keywords: "cluster" },

  { id: "anonymization", group: "privacy", reference: true, title: "Anonymization", summary: "Anonymize a log or release differentially private trace-variant queries.", keywords: "privacy sacofa pripel differential" },

  { id: "prompt-chat", group: "assist", title: "Ask a model", summary: "Send a prompt to a language model without opening a dataset.", keywords: "llm chat openai anthropic" },
];

const toolIndex = new Map(TOOLS.map((tool) => [tool.id, tool]));

export function toolById(id: ToolId): ToolSpec {
  const tool = toolIndex.get(id);
  if (!tool) throw new Error(`unknown tool ${id}`);
  return tool;
}

export function toolGroup(id: ToolGroupId): ToolGroup {
  return TOOL_GROUPS.find((group) => group.id === id)!;
}

function normalize(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
}

/** Whether every word of the query appears in the item's searchable text. */
export function matchesQuery(query: string, ...fields: (string | undefined)[]): boolean {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = normalize(fields.filter(Boolean).join(" "));
  return words.every((word) => haystack.includes(word));
}

export function searchTools(query: string, tools: readonly ToolSpec[] = TOOLS): ToolSpec[] {
  return tools.filter((tool) => matchesQuery(query, tool.title, tool.summary, tool.keywords, toolGroup(tool.group).title));
}

export const EVERYDAY_TOOLS: readonly ToolSpec[] = TOOLS.filter((tool) => !tool.reference);
export const REFERENCE_TOOLS: readonly ToolSpec[] = TOOLS.filter((tool) => tool.reference);

export function groupTools(tools: readonly ToolSpec[] = TOOLS): { group: ToolGroup; tools: ToolSpec[] }[] {
  return TOOL_GROUPS.map((group) => ({ group, tools: tools.filter((tool) => tool.group === group.id) })).filter((entry) => entry.tools.length > 0);
}

// Views of an open event log, grouped the way the sidebar lists them.

export type ViewGroupId = "overview" | "discover" | "check" | "analyze" | "prepare" | "assist";

export interface ViewSpec {
  id: Tab;
  group: ViewGroupId;
  title: string;
  summary: string;
}

export const VIEW_GROUPS: readonly { id: ViewGroupId; title: string }[] = [
  { id: "overview", title: "Overview" },
  { id: "discover", title: "Discover" },
  { id: "check", title: "Check" },
  { id: "analyze", title: "Analyze" },
  { id: "prepare", title: "Prepare" },
  { id: "assist", title: "Assist" },
];

export const VIEWS: readonly ViewSpec[] = [
  { id: "log", group: "overview", title: "Event log", summary: "Every case and event in the log, with exports." },
  { id: "dotted", group: "overview", title: "Timeline", summary: "How much work there was in each week, every step as a dot in time, and work done in batches." },
  { id: "report", group: "overview", title: "Report", summary: "The main findings on one page, to print, save as PDF or open in Word." },
  { id: "dfg", group: "discover", title: "Process map", summary: "How cases go from step to step (the directly-follows graph), their paths and how often each step is done." },
  { id: "model", group: "discover", title: "Process models", summary: "The process as a model: a flow diagram, Petri net, process tree, POWL or Declare." },
  { id: "timing", group: "discover", title: "Timing", summary: "How long cases take, where they wait, and what changed since when." },
  { id: "behavior", group: "discover", title: "Behavior", summary: "Cases that take far longer between two steps than the others, and average times." },
  { id: "conformance", group: "check", title: "Conformance", summary: "Which cases do what a model of the process says, and what the others do instead." },
  { id: "rules", group: "check", title: "Rules", summary: "What every case should keep to, and the cases that do not: paid before approved, entered and approved by one person, the same invoice twice." },
  { id: "compare", group: "analyze", title: "Compare", summary: "Groups of cases, or two logs, side by side: how long they take, where the difference comes from, what each does." },
  { id: "tables", group: "analyze", title: "Tables", summary: "Your own tables: cases, or their steps, by any two things at once, such as month and region, with their number, times, amounts or shares." },
  { id: "improve", group: "analyze", title: "What would help", summary: "What it would bring if a wait were shorter, or a step not done over again: how much sooner cases would be over, and how many more in time." },
  { id: "resources", group: "analyze", title: "Resources", summary: "Who does which steps, how fast, and who hands work to whom: people, roles and social networks." },
  { id: "clustering", group: "analyze", title: "Clustering", summary: "Groups of similar cases, and what sets each group apart." },
  { id: "embeddings", group: "analyze", title: "Similar cases", summary: "The cases most like one you pick: how long they took, how they ended, what came next. And a search by words." },
  { id: "query", group: "prepare", title: "Query and filter", summary: "Ready questions about the log, cases picked by what they do, and SQL for everything else." },
  { id: "transformation", group: "prepare", title: "Transform", summary: "Tables for statistics and forecasts, new logs made out of this one, and files of other programs." },
  { id: "anonymization", group: "prepare", title: "Anonymize", summary: "A copy of the log for somebody outside: names replaced, times moved, a key that leads back." },
  { id: "llm", group: "assist", title: "Ask a model", summary: "A question about this log, for ChatGPT, Claude or another assistant, with what Minera found in it." },
];

export function viewById(id: Tab): ViewSpec {
  return VIEWS.find((view) => view.id === id)!;
}
