import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { useHashHelper } from "./file-hash";
import { useFindingHelpers } from "./finding-help";
import { installScrollableFocus } from "./scrollable-focus";
import { usePackHelper } from "./pack";
import { useHelpers } from "./table-work";
import { useWorkbookHelper } from "./workbook-work";
import { showPageLog } from "./page-log";
import "./fonts.css";
import "./styles.css";
import "./shell.css";
import "./print.css";

installScrollableFocus();
showPageLog(null);
useHelpers(typeof Worker === "undefined" ? null : () => new Worker(new URL("./table-worker.ts", import.meta.url), { type: "module" }));
useFindingHelpers(typeof Worker === "undefined" ? null : () => new Worker(new URL("./finding-worker.ts", import.meta.url), { type: "module" }),
  { cores: navigator.hardwareConcurrency ?? 1, memory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory });
usePackHelper(typeof Worker === "undefined" || (navigator.hardwareConcurrency ?? 1) < 2 ? null : () => new Worker(new URL("./pack-worker.ts", import.meta.url), { type: "module" }));
useWorkbookHelper(typeof Worker === "undefined" || (navigator.hardwareConcurrency ?? 1) < 2 ? null : () => new Worker(new URL("./workbook-worker.ts", import.meta.url), { type: "module" }));
useHashHelper(typeof Worker === "undefined" || (navigator.hardwareConcurrency ?? 1) < 2 ? null : () => new Worker(new URL("./hash-worker.ts", import.meta.url), { type: "module" }));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary scope="app" onReset={() => { window.location.hash = ""; }}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
