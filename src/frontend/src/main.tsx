import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { installScrollableFocus } from "./scrollable-focus";
import { useHelpers } from "./table-work";
import "./styles.css";
import "./shell.css";

installScrollableFocus();
useHelpers(typeof Worker === "undefined" ? null : () => new Worker(new URL("./table-worker.ts", import.meta.url), { type: "module" }));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary scope="app" onReset={() => { window.location.hash = ""; }}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
