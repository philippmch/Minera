import type { ReactNode } from "react";

/**
 * Round LM-C191: a note about the log in one line, with all there is to say of it behind it. Of six public logs four opened on
 * two or three boxes of five lines each ("14 cases were probably still running when the log ends (2012-01-23 15:42 +01:00):
 * they stopped at a step most cases go on from, …"), and what stands out in the log began below the screen.
 * `short`: what it is and what it does to the figures; `actions`: what most will do about it, in view beside it; `further`: the
 * other things that can be done, below the text.
 */
export function FoldingNote({ short, actions, further, children, label, role = "note", className = "", open = false }: {
  short: ReactNode; actions?: ReactNode; further?: ReactNode; children: ReactNode; label?: string; role?: "note" | "status"; className?: string; /** Unfolded, where it stands behind a line already. */ open?: boolean;
}) {
  return (
    <div className={`lifecycle-steps-notice folding-note ${className}`.trimEnd()} role={role} aria-label={label}>
      <details open={open}>
        <summary><span className="folding-note-short">{short}</span><span className="folding-note-toggle" aria-hidden="true" /></summary>
        <p>{children}</p>
        {further && <span className="carried-filters-actions">{further}</span>}
      </details>
      {actions && <span className="carried-filters-actions">{actions}</span>}
    </div>
  );
}
