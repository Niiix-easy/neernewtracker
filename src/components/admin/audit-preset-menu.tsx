import { useCallback, useEffect, useState } from "react";
import { Bookmark, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  listPresets,
  savePreset,
  deletePreset,
  type AuditPreset,
} from "@/lib/audit-sensitive-presets";

export type AuditPresetMenuProps = {
  currentSearch: Record<string, unknown>;
  onLoad: (preset: AuditPreset) => void;
};

export function AuditPresetMenu({ currentSearch, onLoad }: AuditPresetMenuProps) {
  const [presets, setPresets] = useState<AuditPreset[]>([]);
  const refresh = useCallback(() => setPresets(listPresets()), []);
  useEffect(() => { refresh(); }, [refresh]);

  const handleSave = useCallback(() => {
    const name = window.prompt("Nome do preset:");
    if (!name) return;
    try {
      const p = savePreset(name, currentSearch);
      toast.success(`Preset "${p.name}" salvo`);
      refresh();
    } catch (e) {
      toast.error("Falha ao salvar preset", { description: (e as Error).message });
    }
  }, [currentSearch, refresh]);

  const handleDelete = useCallback((id: string, name: string) => {
    deletePreset(id);
    toast.success(`Preset "${name}" removido`);
    refresh();
  }, [refresh]);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" data-testid="audit-preset-menu">
          <Bookmark className="h-4 w-4 mr-2" /> Presets
          <span
            className="ml-1 text-xs opacity-60"
            data-testid="audit-preset-count"
          >
            ({presets.length})
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Presets salvos</DropdownMenuLabel>
        <DropdownMenuItem
          onSelect={(e) => { e.preventDefault(); handleSave(); }}
          data-testid="audit-preset-save"
        >
          <Save className="h-4 w-4 mr-2" /> Salvar preset atual
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {presets.length === 0 ? (
          <DropdownMenuItem disabled data-testid="audit-preset-empty">
            Nenhum preset salvo
          </DropdownMenuItem>
        ) : (
          presets.map((p) => (
            <div key={p.id} className="flex items-center gap-1 px-1">
              <DropdownMenuItem
                className="flex-1"
                onSelect={(e) => { e.preventDefault(); onLoad(p); }}
                data-testid={`audit-preset-item-${p.id}`}
                data-name={p.name}
              >
                <span className="truncate">{p.name}</span>
              </DropdownMenuItem>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => handleDelete(p.id, p.name)}
                data-testid={`audit-preset-delete-${p.id}`}
                aria-label={`Excluir preset ${p.name}`}
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </div>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
