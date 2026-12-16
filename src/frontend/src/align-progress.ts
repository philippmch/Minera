import { useEffect, useState } from "react";
import { backendFetch } from "./backend-fetch";
import { formatElapsed } from "./mine-progress";

/**
 * Progress of a running alignment request (GET /api/align-progress), polled
 * while the Alignments view waits. The request names itself with a
 * progress_id the view makes; the backend answers from its own record, so a
 * poll is answered at once while the search runs.
 */
export interface AlignProgress {
  running: boolean;
  /** Cases whose path has been aligned or set aside; null while the model is still being prepared. */
  casesSettled?: number | null;
  casesTotal?: number | null;
  elapsedSeconds?: number;
}

/** How often the Alignments view asks for progress. */
export const ALIGN_PROGRESS_INTERVAL_MS = 1000;

const count = (value: unknown) =>
  value === null ? null : typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;

/** The ALIGN_PROGRESS answer as an AlignProgress, or null for anything else. */
export function parseAlignProgress(value: unknown): AlignProgress | null {
  if (value === null || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (body.family !== "ALIGN_PROGRESS" || typeof body.running !== "boolean") return null;
  if (!body.running) return { running: false };
  const settled = count(body.cases_settled), total = count(body.cases_total);
  const elapsed = typeof body.elapsed_seconds === "number" && Number.isFinite(body.elapsed_seconds) && body.elapsed_seconds >= 0
    ? body.elapsed_seconds : undefined;
  return {
    running: true,
    ...(settled !== undefined ? { casesSettled: settled } : {}),
    ...(total !== undefined ? { casesTotal: total } : {}),
    ...(elapsed !== undefined ? { elapsedSeconds: elapsed } : {}),
  };
}

/** One poll; null when the backend cannot say (an older backend, a network failure). */
export async function fetchAlignProgress(progressId: string, signal?: AbortSignal): Promise<AlignProgress | null> {
  try {
    const response = await backendFetch(`/api/align-progress?progress_id=${encodeURIComponent(progressId)}`, { signal, cache: "no-store" });
    if (!response.ok) return null;
    return parseAlignProgress(await response.json());
  } catch {
    return null;
  }
}

const number = (value: number) => value.toLocaleString("en-US");

/**
 * The line under "Computing optimal alignments", e.g. "664 of 1,020 cases
 * checked · 0:34"; null while there is nothing to show (no answer yet, an
 * older backend, or the request has ended).
 */
export function alignProgressText(progress: AlignProgress | null): string | null {
  if (!progress?.running) return null;
  const elapsed = progress.elapsedSeconds !== undefined ? ` · ${formatElapsed(progress.elapsedSeconds)}` : "";
  const settled = progress.casesSettled, total = progress.casesTotal;
  if (settled === null || settled === undefined || total === null || total === undefined)
    return `Preparing the model${elapsed}`;
  if (total > 0 && settled >= total) return `All ${number(total)} cases done; measuring precision${elapsed}`;
  return `${number(settled)} of ${number(total)} ${total === 1 ? "case" : "cases"} checked${elapsed}`;
}

/**
 * Polls the progress of the request named `progressId` while `active`;
 * null before the first answer and after the request ends.
 */
export function useAlignProgress(progressId: string | null, active: boolean): AlignProgress | null {
  const [progress, setProgress] = useState<AlignProgress | null>(null);
  useEffect(() => {
    setProgress(null);
    if (!progressId || !active) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const next = await fetchAlignProgress(progressId, controller.signal);
      if (controller.signal.aborted) return;
      setProgress(next);
      timer = setTimeout(() => void poll(), ALIGN_PROGRESS_INTERVAL_MS);
    };
    timer = setTimeout(() => void poll(), ALIGN_PROGRESS_INTERVAL_MS);
    return () => {
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [progressId, active]);
  return progress;
}
