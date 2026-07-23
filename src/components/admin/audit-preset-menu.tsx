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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  const [saveOpen, setSaveOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);

  const refresh = useCallback(() => setPresets(listPresets()), []);
  useEffect(() => { refresh(); }, [refresh]);

  const openSaveDialog = useCallback(() => {
    const suggested = `Preset ${new Date().toLocaleString("pt-BR", {
      day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
    })}`;
    setNameDraft(suggested);
    setSaveError(null);
    setSaveOpen(true);
  }, []);

  const confirmSave = useCallback(() => {
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setSaveError("Nome é obrigatório");
      return;
    }
    if (presets.some((p) => p.name === trimmed)) {
      setSaveError("Já existe um preset com esse nome");
      return;
    }
    try {
      const p = savePreset(trimmed, currentSearch);
      toast.success(`Preset "${p.name}" salvo`);
      setSaveOpen(false);
      setNameDraft("");
      refresh();
    } catch (e) {
      setSaveError((e as Error).message);
    }
  }, [nameDraft, currentSearch, presets, refresh]);

  const handleDelete = useCallback((id: string, name: string) => {
    deletePreset(id);
    toast.success(`Preset "${name}" removido`);
    refresh();
  }, [refresh]);

  return (
    <>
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
            onSelect={(e) => { e.preventDefault(); openSaveDialog(); }}
            data-testid="audit-preset-save"
          >
            <Save className="h-4 w-4 mr-2" /> Salvar preset atual…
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

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent
          data-testid="audit-preset-save-dialog"
          aria-describedby="audit-preset-save-desc"
        >
          <DialogHeader>
            <DialogTitle>Salvar preset</DialogTitle>
            <DialogDescription id="audit-preset-save-desc">
              Dê um nome ao preset para reencontrá-lo depois. Os filtros,
              ordenação, escopo e paginação atuais serão preservados.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="audit-preset-name">Nome do preset</Label>
            <Input
              id="audit-preset-name"
              value={nameDraft}
              onChange={(e) => { setNameDraft(e.target.value); setSaveError(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); confirmSave(); } }}
              autoFocus
              maxLength={60}
              data-testid="audit-preset-save-name-input"
              placeholder="Ex.: falhas de export por rate-limit"
              aria-required="true"
              aria-invalid={saveError ? "true" : "false"}
              aria-describedby={saveError ? "audit-preset-save-error-msg" : "audit-preset-save-desc"}
            />
            {saveError ? (
              <p
                id="audit-preset-save-error-msg"
                data-testid="audit-preset-save-error"
                role="alert"
                aria-live="assertive"
                className="text-xs text-destructive"
              >
                {saveError}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setSaveOpen(false)}
              data-testid="audit-preset-save-cancel"
            >
              Cancelar
            </Button>
            <Button
              onClick={confirmSave}
              data-testid="audit-preset-save-confirm"
              disabled={!nameDraft.trim()}
            >
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
