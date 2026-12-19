// Registry of discovery miners shown in the "Mine a Process Model" and
// "Conformance" tabs. Grouped by miner family so new miners (and new variants
// of an existing family) can be added without touching the UI: append to
// MINER_GROUPS and, for a genuinely new output artifact, teach ProcessModel
// how to render it. An artifact the backend does not yet produce falls back to
// an honest "not available yet" placeholder.

export type ModelArtifact =
  | "process-tree"
  | "petri-net"
  | "dependency-graph"
  | "powl"
  | "log-skeleton"
  | "declare"
  | "footprints"
  | "transition-system";

export interface MinerVariant {
  id: string;
  name: string;
  description: string;
  /** Which model representation this variant produces. */
  artifact: ModelArtifact;
}

export interface MinerGroup {
  id: string;
  name: string;
  /** One-line summary shown on the algorithm-selection card. */
  tagline: string;
  variants: MinerVariant[];
}

export const MINER_GROUPS: MinerGroup[] = [
  {
    id: "inductive",
    name: "Inductive Miner",
    tagline:
      "Log, infrequent and directly-follows discovery with configurable source and cut controls.",
    variants: [
      {
        id: "basic",
        name: "IM · log recursion",
        description:
          "Recursively cuts the directly-follows graph into exclusive-choice, " +
          "sequence, parallel and loop operators, yielding a block-structured " +
          "process tree that is always sound and perfectly fits the log.",
        artifact: "process-tree",
      },
      {id:"imf",name:"IMf · infrequent",description:"Like IM, but leaves out rare paths first (paths rarer than a fifth of the most frequent one, by default), so a few odd cases do not make the model a tangle. The model no longer fits every case.",artifact:"process-tree"},
      {id:"dfg",name:"IMd · DFG recursion",description:"Cuts the directly-follows graph instead of the cases: fastest on very large logs, at the price of a looser model.",artifact:"process-tree"},
    ],
  },
  {
    id: "alpha",
    name: "Alpha Miner",
    tagline:
      "The classic algorithm: derives a Petri net from directly-follows relations.",
    variants: [
      {
        id: "classic", name: "Classic",
        description: "The original Alpha algorithm: a Petri net from which activity follows which. Simple and fast, but it breaks on loops of one or two steps and on noise.",
        artifact: "petri-net",
      },
      {
        id: "plus",
        name: "Alpha+",
        description:
          "Infers ordering, causality, parallelism and choice from the " +
          "directly-follows relations and assembles them into a Petri net. " +
          "The + variant also handles the classic algorithm's short-loop " +
          "blind spots: directly repeating activities become self loops, and " +
          "two alternating activities become a loop instead of being mistaken " +
          "for concurrency. Foundational, but sensitive to noise and " +
          "incomplete logs.",
        artifact: "petri-net",
      },
    ],
  },
  {
    id: "heuristic",
    name: "Heuristic Miner",
    tagline:
      "Noise-tolerant: keeps only the dependencies frequent and reliable enough to trust.",
    variants: [
      {
        id: "plusplus", name: "Heuristics++",
        description: "The newer Heuristic Miner: also reads start and end times, so overlapping steps show as parallel, and can show durations on the graph.",
        artifact: "dependency-graph",
      },
      {
        id: "classic",
        name: "Classic",
        description:
          "Scores each ordering with a dependency measure that weighs how often " +
          "one activity follows another against how often it precedes it, then " +
          "keeps only edges above the dependency and frequency thresholds — " +
          "filtering the infrequent paths that mislead the Alpha Miner. An AND " +
          "measure decides per split and join which branches run in parallel " +
          "and which are exclusive, and conformance checks respect those " +
          "semantics.",
        artifact: "dependency-graph",
      },
    ],
  },
  {
    id: "powl",
    name: "POWL",
    tagline:
      "Partially ordered workflow languages: expressive choices, loops and concurrency with frequencies.",
    variants: [
      {
        id: "configured",
        name: "Maximal",
        description:
          "Groups the activities into the largest blocks it can order, so steps that happen in any order stay side by side. The usual choice.",
        artifact: "powl",
      },
      {id:"tree",name:"Tree",description:"A POWL model built like the Inductive Miner's process tree: sequences, choices, loops and parallel blocks only.",artifact:"powl"},
      {id:"brute_force",name:"Brute force",description:"Tries every way of grouping the activities. Only for logs with a handful of activities: beyond about ten it has too many to try.",artifact:"powl"},
      {id:"dynamic_clustering",name:"Dynamic clustering (frequency)",description:"Groups activities that usually happen together, weighing each path by how often it occurs.",artifact:"powl"},
      {id:"dynamic_clustering_plain",name:"Dynamic clustering (unweighted)",description:"Groups activities that happen together, counting every distinct path once however often it occurs.",artifact:"powl"},
    ],
  },
  {
    id: "log_skeleton",
    name: "Log Skeleton",
    tagline:
      "Constraint-based discovery: equivalence, ordering, co-occurrence and activity frequencies.",
    variants: [
      {
        id: "classic",
        name: "Classic",
        description:
          "Mine a compact set of behavioral constraints from the event log and inspect their trace-level deviations.",
        artifact: "log-skeleton",
      },
    ],
  },
  {
    id: "declare",
    name: "Declare",
    tagline:
      "Declarative constraints: discover and inspect unary and binary templates with support and confidence.",
    variants: [
      {
        id: "classic",
        name: "Classic",
        description:
          "Mine all eighteen classic Declare template families, with optional activity/template filters and ratio thresholds.",
        artifact: "declare",
      },
    ],
  },
  {
    id: "footprints",
    name: "Footprints",
    tagline:
      "Aggregate process footprints across logs, graphs, trees, nets, and POWL models.",
    variants: [
      {
        id: "configured",
        name: "Configured discovery",
        description:
          "Run selected native footprint variants and comparisons with independent source and marking controls.",
        artifact: "footprints",
      },
    ],
  },
];

MINER_GROUPS.push({
  id:"transition_system",name:"Transition System",
  tagline:"Inspect activity-context states, transitions and native traversal counts.",
  variants:[{id:"configured",name:"Configured discovery",description:"Discover sequence, set or multiset states with independent direction, window and traversal controls.",artifact:"transition-system"}],
});

MINER_GROUPS.push(
  {id:"ilp",name:"ILP Miner",tagline:"Finds the places a Petri net needs by solving a linear program per pair of steps: precise, but dense on big logs.",variants:[{id:"classic",name:"Classic",description:"Mines a Petri net from the order in which the log's steps follow each other. Most cases run in it without deviation; its settings (noise, start and end names) fold below the model.",artifact:"petri-net"}]},
  {id:"genetic",name:"Genetic Miner",tagline:"Evolves many candidate models and keeps the one that replays the log best. Slow; best on small logs.",variants:[{id:"classic",name:"Classic",description:"Runs a seeded evolution (population and generations adjustable) and shows the winning model as a Petri net.",artifact:"petri-net"}]},
);

export const DEFAULT_GROUP = MINER_GROUPS.find((group) => group.id === "inductive")!;
export const DEFAULT_VARIANT = DEFAULT_GROUP.variants[0];
