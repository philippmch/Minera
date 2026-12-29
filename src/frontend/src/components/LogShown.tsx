import { createContext } from "react";
import type { LogShown } from "../workbook-cover";

/** Round LM-C293: the log on the screen with its filters, for what is downloaded from any of its views to say; null on a tool's page, whose figures may be another file's. */
export const LogShownContext = createContext<LogShown | null>(null);
