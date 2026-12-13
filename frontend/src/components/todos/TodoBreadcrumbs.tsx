import { ChevronRight } from "lucide-react";
import type { BreadcrumbItem } from "../../types";
import { CrimsonStar } from "../ui/CrimsonStar";

interface TodoBreadcrumbsProps {
  parentId: number | null;
  breadcrumbs: BreadcrumbItem[];
  onNavigate: (targetParentId: number | null) => void;
}

export function TodoBreadcrumbs({
  parentId,
  breadcrumbs,
  onNavigate,
}: TodoBreadcrumbsProps) {
  return (
    <nav
      aria-label="List navigation"
      className="sefirah-card flex flex-wrap items-center gap-1.5 rounded-2xl px-3.5 py-2.5 text-sm"
    >
      <button
        type="button"
        onClick={() => onNavigate(null)}
        className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
          parentId === null ? "crimson-pill-active" : "crimson-pill"
        }`}
      >
        <CrimsonStar
          size={12}
          variant={parentId === null ? "crimson" : "dim"}
        />
        All Lists
      </button>

      {breadcrumbs.map((crumb, idx) => {
        const isCurrent = idx === breadcrumbs.length - 1;
        return (
          <div key={crumb.id} className="inline-flex items-center gap-1.5">
            <ChevronRight className="h-3.5 w-3.5 text-ink-ash" />
            <button
              type="button"
              onClick={() => onNavigate(crumb.id)}
              className={`max-w-[160px] min-h-9 truncate rounded-full px-3 py-1 text-xs font-medium transition ${
                isCurrent ? "crimson-pill-active" : "crimson-pill"
              }`}
              title={crumb.title}
            >
              <bdi dir="auto" className="bidi-isolate">
                {crumb.title}
              </bdi>
            </button>
          </div>
        );
      })}
    </nav>
  );
}
