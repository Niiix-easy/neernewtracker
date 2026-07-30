/**
 * MÓDULO INDEPENDENTE — controles de paginação e ordenação reutilizáveis.
 * Puramente apresentacional; recebe o resultado de `applyTableView`.
 */
import { ChevronLeft, ChevronRight, ChevronsUpDown, ArrowDown, ArrowUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TableHead } from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  TABLE_PAGE_SIZES,
  rangeLabel,
  type SortDir,
  type TableViewResult,
} from "@/lib/table-view";

export function SortableHead({
  label,
  columnKey,
  sort,
  onSort,
  className,
}: {
  label: string;
  columnKey: string;
  sort: { key: string | null; dir: SortDir };
  onSort: (key: string) => void;
  className?: string;
}) {
  const active = sort.key === columnKey;
  const Icon = !active ? ChevronsUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <TableHead className={className}>
      <button
        type="button"
        onClick={() => onSort(columnKey)}
        aria-label={`Ordenar por ${label}`}
        className="inline-flex items-center gap-1 hover:text-foreground"
      >
        {label}
        <Icon className={`h-3 w-3 ${active ? "opacity-100" : "opacity-40"}`} />
      </button>
    </TableHead>
  );
}

export function TablePager({
  view,
  onPage,
  onPageSize,
}: {
  view: TableViewResult<unknown>;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-muted-foreground">
      <span>{rangeLabel(view)}</span>
      <div className="flex items-center gap-2">
        <Select value={String(view.pageSize)} onValueChange={(v) => onPageSize(Number(v))}>
          <SelectTrigger className="h-8 w-[110px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TABLE_PAGE_SIZES.map((s) => (
              <SelectItem key={s} value={String(s)}>
                {s} por página
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onPage(view.page - 1)}
          disabled={!view.hasPrev}
          aria-label="Página anterior"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </Button>
        <span className="tabular-nums">
          {view.page}/{view.pageCount}
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onPage(view.page + 1)}
          disabled={!view.hasNext}
          aria-label="Próxima página"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}
