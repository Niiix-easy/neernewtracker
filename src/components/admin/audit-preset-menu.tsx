import { useCallback, useEffect, useRef, useState } from "react";
import { Bookmark, Save, Trash2, Copy, Star, Share2, Upload, Download } from "lucide-react";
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
import { Checkbox } from "@/components/ui/checkbox";
import {
  listPresets,
  savePreset,
  deletePreset,
  deletePresets,
  duplicatePreset,
  toggleFavorite,
  setFavoriteBulk,
  serializePresetsJson,
  importPresetsFromJson,
  buildPresetShareLink,
  parsePresetShareHash,
  importPresetsFromShareLink,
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
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(() => setPresets(listPresets()), []);
  useEffect(() => { refresh(); }, [refresh]);

  // Auto-import from shared link on mount.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash;
    if (!hash.includes("presets=")) return;
    const preview = parsePresetShareHash(hash);
    if (!preview) return;
    if (!window.confirm(`Importar ${preview.presets.length} preset(s) compartilhado(s)?`)) return;
    const result = importPresetsFromShareLink(hash, { rename: true });
    if (result.imported > 0) toast.success(`${result.imported} preset(s) importado(s).`);
    if (result.skipped > 0) toast.warning(`${result.skipped} preset(s) ignorado(s).`);
    for (const err of result.errors) toast.error(err);
    // Limpa o hash para não reimportar em navegações internas.
    history.replaceState(null, "", window.location.pathname + window.location.search);
    refresh();
  }, [refresh]);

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
    if (!trimmed) { setSaveError("Nome é obrigatório"); return; }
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
    setSelected((s) => { const n = new Set(s); n.delete(id); return n; });
    refresh();
  }, [refresh]);

  const handleDuplicate = useCallback((id: string) => {
    try {
      const copy = duplicatePreset(id);
      if (copy) { toast.success(`Duplicado como "${copy.name}"`); refresh(); }
    } catch (e) { toast.error((e as Error).message); }
  }, [refresh]);

  const handleToggleFav = useCallback((id: string) => {
    const now = toggleFavorite(id);
    toast.success(now ? "Marcado como favorito" : "Removido dos favoritos");
    refresh();
  }, [refresh]);

  const toggleSel = (id: string) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const bulkDelete = useCallback(() => {
    if (selected.size === 0) return;
    if (!window.confirm(`Excluir ${selected.size} preset(s)?`)) return;
    const n = deletePresets(Array.from(selected));
    toast.success(`${n} preset(s) removido(s)`);
    setSelected(new Set());
    refresh();
  }, [selected, refresh]);

  const bulkFavorite = useCallback((favorite: boolean) => {
    if (selected.size === 0) return;
    const n = setFavoriteBulk(Array.from(selected), favorite);
    toast.success(`${n} preset(s) ${favorite ? "favoritado(s)" : "desfavoritado(s)"}`);
    refresh();
  }, [selected, refresh]);

  const shareLink = useCallback(() => {
    if (selected.size === 0) return toast.error("Selecione ao menos um preset");
    try {
      const { url, bytes } = buildPresetShareLink(Array.from(selected));
      navigator.clipboard.writeText(url).then(
        () => toast.success(`Link copiado (${bytes} bytes)`),
        () => toast.error("Falha ao copiar — copie manualmente"),
      );
    } catch (e) { toast.error((e as Error).message); }
  }, [selected]);

  const downloadFile = useCallback(() => {
    const ids = selected.size > 0 ? Array.from(selected) : undefined;
    const json = serializePresetsJson(ids);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `presets-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(`Arquivo gerado (${ids?.length ?? presets.length} preset(s))`);
  }, [selected, presets.length]);

  const onFileChosen = useCallback((f: File) => {
    if (f.size > 2 * 1024 * 1024) { toast.error("Arquivo excede 2MB"); return; }
    const reader = new FileReader();
    reader.onload = () => setImportText(String(reader.result ?? ""));
    reader.onerror = () => toast.error("Falha ao ler arquivo");
    reader.readAsText(f);
  }, []);

  const runImport = useCallback(() => {
    const result = importPresetsFromJson(importText, { rename: true });
    if (result.imported > 0) toast.success(`${result.imported} preset(s) importado(s)`);
    if (result.skipped > 0) toast.warning(`${result.skipped} ignorado(s)`);
    for (const err of result.errors) toast.error(err);
    if (result.imported > 0) { setImportOpen(false); setImportText(""); refresh(); }
  }, [importText, refresh]);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" data-testid="audit-preset-menu">
            <Bookmark className="h-4 w-4 mr-2" /> Presets
            <span className="ml-1 text-xs opacity-60" data-testid="audit-preset-count">
              ({presets.length}{selected.size > 0 ? ` · ${selected.size}✓` : ""})
            </span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-96 max-h-[70vh] overflow-y-auto">
          <DropdownMenuLabel>Presets salvos</DropdownMenuLabel>
          <DropdownMenuItem
            onSelect={(e) => { e.preventDefault(); openSaveDialog(); }}
            data-testid="audit-preset-save"
          >
            <Save className="h-4 w-4 mr-2" /> Salvar preset atual…
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={(e) => { e.preventDefault(); setImportOpen(true); }}
            data-testid="audit-preset-import"
          >
            <Upload className="h-4 w-4 mr-2" /> Importar de arquivo/texto…
          </DropdownMenuItem>
          <DropdownMenuSeparator />

          {selected.size > 0 && (
            <div className="px-2 py-1 flex flex-wrap gap-1 bg-muted/50" data-testid="audit-preset-bulkbar">
              <Button size="sm" variant="ghost" onClick={() => bulkFavorite(true)} data-testid="audit-preset-bulk-fav">
                <Star className="h-3.5 w-3.5 mr-1" /> Favoritar
              </Button>
              <Button size="sm" variant="ghost" onClick={() => bulkFavorite(false)} data-testid="audit-preset-bulk-unfav">
                Desfavoritar
              </Button>
              <Button size="sm" variant="ghost" onClick={shareLink} data-testid="audit-preset-bulk-share">
                <Share2 className="h-3.5 w-3.5 mr-1" /> Compartilhar
              </Button>
              <Button size="sm" variant="ghost" onClick={downloadFile} data-testid="audit-preset-bulk-download">
                <Download className="h-3.5 w-3.5 mr-1" /> Baixar
              </Button>
              <Button size="sm" variant="ghost" onClick={bulkDelete} data-testid="audit-preset-bulk-delete" className="text-destructive">
                <Trash2 className="h-3.5 w-3.5 mr-1" /> Excluir
              </Button>
            </div>
          )}

          {presets.length === 0 ? (
            <DropdownMenuItem disabled data-testid="audit-preset-empty">
              Nenhum preset salvo
            </DropdownMenuItem>
          ) : (
            presets.map((p) => (
              <div key={p.id} className="flex items-center gap-1 px-2 py-1 hover:bg-accent/50" data-testid={`audit-preset-row-${p.id}`}>
                <Checkbox
                  checked={selected.has(p.id)}
                  onCheckedChange={() => toggleSel(p.id)}
                  aria-label={`Selecionar ${p.name}`}
                  data-testid={`audit-preset-check-${p.id}`}
                />
                <button
                  className="flex-1 text-left text-sm truncate"
                  onClick={() => onLoad(p)}
                  data-testid={`audit-preset-item-${p.id}`}
                  data-name={p.name}
                >
                  {p.favorite && <Star className="inline h-3 w-3 mr-1 text-amber-500 fill-amber-500" />}
                  <span className="truncate">{p.name}</span>
                </button>
                <Button variant="ghost" size="icon" onClick={() => handleToggleFav(p.id)} data-testid={`audit-preset-fav-${p.id}`} aria-label="Favoritar">
                  <Star className={`h-4 w-4 ${p.favorite ? "text-amber-500 fill-amber-500" : ""}`} />
                </Button>
                <Button variant="ghost" size="icon" onClick={() => handleDuplicate(p.id)} data-testid={`audit-preset-duplicate-${p.id}`} aria-label="Duplicar">
                  <Copy className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="icon" onClick={() => handleDelete(p.id, p.name)} data-testid={`audit-preset-delete-${p.id}`} aria-label="Excluir">
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </div>
            ))
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent data-testid="audit-preset-save-dialog" aria-describedby="audit-preset-save-desc">
          <DialogHeader>
            <DialogTitle>Salvar preset</DialogTitle>
            <DialogDescription id="audit-preset-save-desc">
              Dê um nome ao preset para reencontrá-lo depois.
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
              aria-required="true"
              aria-invalid={saveError ? "true" : "false"}
            />
            {saveError && (
              <p data-testid="audit-preset-save-error" role="alert" aria-live="assertive" className="text-xs text-destructive">
                {saveError}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSaveOpen(false)} data-testid="audit-preset-save-cancel">Cancelar</Button>
            <Button onClick={confirmSave} data-testid="audit-preset-save-confirm" disabled={!nameDraft.trim()}>Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent data-testid="audit-preset-import-dialog">
          <DialogHeader>
            <DialogTitle>Importar presets</DialogTitle>
            <DialogDescription>
              Selecione um arquivo <code>.json</code> exportado ou cole o conteúdo. Presets com nomes duplicados serão renomeados.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) onFileChosen(f); }}
              data-testid="audit-preset-import-file"
              className="text-sm"
            />
            <Label htmlFor="audit-preset-import-text">Ou cole o JSON</Label>
            <textarea
              id="audit-preset-import-text"
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={8}
              className="w-full text-xs font-mono border rounded p-2"
              data-testid="audit-preset-import-text"
              placeholder='{"schema":"neertracker.audit-presets", ...}'
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setImportOpen(false)}>Cancelar</Button>
            <Button onClick={runImport} disabled={!importText.trim()} data-testid="audit-preset-import-confirm">
              Importar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
