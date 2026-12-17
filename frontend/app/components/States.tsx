import type { ReactNode } from "react";
import { errorBox, secondaryButton } from "./ui";

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line px-6 py-14 text-center">
      <p className="font-semibold text-text">{title}</p>
      {hint && <p className="mt-1 text-sm text-muted">{hint}</p>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className={`${errorBox} flex items-center justify-between gap-4`}>
      <span>{message}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className={`${secondaryButton} py-1.5`}>
          Retry
        </button>
      )}
    </div>
  );
}
