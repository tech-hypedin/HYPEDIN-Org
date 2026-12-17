import type { Pagination } from "../lib/types";
import { smallButton } from "./ui";

export default function PaginationBar({ pagination, onPage }: { pagination: Pagination; onPage: (page: number) => void }) {
  if (pagination.totalPages <= 1) return null;
  const { page, totalPages, total } = pagination;

  return (
    <div className="mt-6 flex items-center justify-between text-sm text-muted">
      <span className="tabular">
        Page {page} of {totalPages} • {total} total
      </span>
      <div className="flex gap-2">
        <button type="button" className={smallButton} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          ← Previous
        </button>
        <button type="button" className={smallButton} disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
          Next →
        </button>
      </div>
    </div>
  );
}
