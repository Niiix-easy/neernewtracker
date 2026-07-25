import { useCallback, useEffect, useRef, useState } from "react";
import { Bookmark, Save, Trash2, Copy, Star, Upload, Download, Link2, ListRestart } from "lucide-react";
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
  snapshotPresets,
  restorePresets,
  listShareLinks,
  revokeShareLink,
  deleteShareLinkRecord,
  shareLinkStatus,
  type AuditPreset,
  type ShareLinkRecord,
} from "@/lib/audit-sensitive-presets";

export type AuditPresetMenuProps = {
  currentSearch: Record<string, unknown>;
  onLoad: (preset: AuditPreset) => void;
};

type BulkAction = "delete" | "favorite" | "unfavorite" | "duplicate";

const BULK_LABEL: Record<BulkAction, { title: string; verb: string }> = {
  delete:     { title: "Excluir presets",      verb: "excluir" },
  favorite:   { title: "Favoritar presets",    verb: "favoritar" },
  unfavorite: { title: "Desfavoritar presets", verb: "desfavoritar" },
  duplicate:  { title: "Duplicar presets",     verb: "duplicar" },
};

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    const perms = (navigator as unknown as {
      permissions?: { query: (x: { name: string }) => Promise<PermissionStatus> };
    }).permissions;
    if (perms?.query) {
      try {
        const st = await perms.query({ name: "clipboard-write" as PermissionName });
        if (st.state === "denied") return false;
      } catch { /* nome não suportado — ignora */ }
    }
    await navigator.clipboard.writeText(text);
    return true;
  } catch { return false; }
}

async function saveJsonFile(
  defaultName: string,
  contents: string,
): Promise<"picker" | "anchor" | "error" | "canceled"> {
  const w = window as unknown as {
    showSaveFilePicker?: (opts: {
      suggestedName: string;
      types: unknown[];
    }) => Promise<{
      createWritable: () => Promise<{
        write: (d: string) => Promise<void>;
        close: () => Promise<void>;
      }>;
    }>;
  };
  try {
    if (typeof w.showSaveFilePicker === "function") {
      const handle = await w.showSaveFilePicker({
        suggestedName: defaultName,
        types: [{ description: "Presets JSON", accept: { "application/json": [".json"] } }],
      });
      const ws = await handle.createWritable();
      await ws.write(contents);
      await ws.close();
      return "picker";
    }
  } catch (e) {
    if ((e as Error).name === "AbortError") return "canceled";
    /* cai no anchor */
  }
  try {
    const blob = new Blob([contents], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = defaultName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return "anchor";
  } catch { return "error"; }
}

export function AuditPresetMenu({ currentSearch, onLoad }: AuditPresetMenuProps) {
  const [presets, setPresets] = useState<AuditPreset[]>([]);
  const [saveOpen, setSaveOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [bulkAction, setBulkAction] = useState<BulkAction | null>(null);
  const [linksOpen, setLinksOpen] = useState(false);
  const [links, setLinks] = useState<ShareLinkRecord[]>([]);
  const [linkExpiresDays, setLinkExpiresDays] = useState<number>(7);
  const [linkPassword, setLinkPassword] = useState<string>("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(() => setPresets(listPresets()), []);
  const refreshLinks = useCallback(() => setLinks(listShareLinks()), []);
  useEffect(() => { refresh(); refreshLinks(); }, [refresh, refreshLinks]);

  // Auto-import de link compartilhado.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash;
    if (!hash.includes("presets=")) return;
    const preview = parsePresetShareHash(hash);
    if (!preview) return;
    if (!window.confirm(`Importar ${preview.presets.length} preset(s) compartilhado(s)?`)) return;
    void (async () => {
      const result = await importPresetsFromShareLink(hash, { rename: true });
      if (result.imported > 0) toast.success(`${result.imported} preset(s) importado(s).`);
      if (result.skipped > 0) toast.warning(`${result.skipped} preset(s) ignorado(s).`);
      for (const err of result.errors) toast.error(err);
      history.replaceState(null, "", window.location.pathname + window.location.search);
      refresh();
    })();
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
      setSaveError("Já existe um preset com esse nome"); return;
    }
    try {
      const p = savePreset(trimmed, currentSearch);
      toast.success(`Preset "${p.name}" salvo`);
      setSaveOpen(false);
      setNameDraft("");
      refresh();
    } catch (e) { setSaveError((e as Error).message); }
  }, [nameDraft, currentSearch, presets, refresh]);

  const undoToast = useCallback(
    (msg: string, snap: AuditPreset[]) => {
      toast.success(msg, {
        action: {
          label: "Desfazer",
          onClick: () => { restorePresets(snap); refresh(); toast.info("Ação desfeita"); },
        },
        duration: 8000,
      });
    },
    [refresh],
  );

  const handleDelete = useCallback((id: string, name: string) => {
    const snap = snapshotPresets();
    deletePreset(id);
    setSelected((s) => { const n = new Set(s); n.delete(id); return n; });
    refresh();
    undoToast(`Preset "${name}" removido`, snap);
  }, [refresh, undoToast]);

  const handleDuplicate = useCallback((id: string) => {
    const snap = snapshotPresets();
    try {
      const copy = duplicatePreset(id);
      if (copy) { refresh(); undoToast(`Duplicado como "${copy.name}"`, snap); }
    } catch (e) { toast.error((e as Error).message); }
  }, [refresh, undoToast]);

  const handleToggleFav = useCallback((id: string) => {
    const snap = snapshotPresets();
    const now = toggleFavorite(id);
    refresh();
    undoToast(now ? "Marcado como favorito" : "Removido dos favoritos", snap);
  }, [refresh, undoToast]);

  const toggleSel = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });

  const runBulk = useCallback((action: BulkAction) => {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    const snap = snapshotPresets();
    let msg = "";
    if (action === "delete") {
      const n = deletePresets(ids);
      msg = `${n} preset(s) removido(s)`;
      setSelected(new Set());
    } else if (action === "favorite" || action === "unfavorite") {
      const n = setFavoriteBulk(ids, action === "favorite");
      msg = `${n} preset(s) ${action === "favorite" ? "favoritado(s)" : "desfavoritado(s)"}`;
    } else if (action === "duplicate") {
      let n = 0;
      for (const id of ids) { try { if (duplicatePreset(id)) n++; } catch { /* limite */ } }
      msg = `${n} preset(s) duplicado(s)`;
    }
    refresh();
    setBulkAction(null);
    undoToast(msg, snap);
  }, [selected, refresh, undoToast]);

  const copyLink = useCallback(async () => {
    if (selected.size === 0) { toast.error("Selecione ao menos um preset"); return; }
    try {
      const expiresInMs = linkExpiresDays > 0 ? linkExpiresDays * 24 * 60 * 60 * 1000 : null;
      const pwd = linkPassword.trim();
      const { url, bytes, token, expiresAt, hasPassword } = await buildPresetShareLink(
        Array.from(selected),
        { expiresInMs, password: pwd || undefined },
      );
      const ok = await copyToClipboard(url);
      refreshLinks();
      const parts = [`${bytes} bytes`, `token ${token.slice(0, 12)}…`];
      if (expiresAt) parts.push(`expira ${new Date(expiresAt).toLocaleString("pt-BR")}`);
      if (hasPassword) parts.push("🔒 com senha");
      if (ok) toast.success(`Link copiado — ${parts.join(" · ")}`);
      else toast.warning("Sem permissão de clipboard. Abra 'Links compartilhados' e copie manualmente.");
    } catch (e) { toast.error((e as Error).message); }
  }, [selected, refreshLinks, linkExpiresDays, linkPassword]);

  const generateJsonFile = useCallback(async () => {
    const ids = selected.size > 0 ? Array.from(selected) : undefined;
    const json = serializePresetsJson(ids);
    const count = ids?.length ?? presets.length;
    const suggested = `presets-${count}-${new Date().toISOString().slice(0, 10)}.json`;
    const outcome = await saveJsonFile(suggested, json);
    if (outcome === "picker") toast.success(`Arquivo salvo (${count} preset(s))`);
    else if (outcome === "anchor") toast.success(`Arquivo baixado (${count} preset(s))`);
    else if (outcome === "canceled") toast.info("Geração cancelada");
    else toast.error("Falha ao gerar arquivo");
  }, [selected, presets.length]);

  const onFileChosen = useCallback((f: File) => {
    if (f.size > 2 * 1024 * 1024) { toast.error("Arquivo excede 2MB"); return; }
    const reader = new FileReader();
    reader.onload = () => setImportText(String(reader.result ?? ""));
    reader.onerror = () => toast.error("Falha ao ler arquivo");
    reader.readAsText(f);
  }, []);

  const runImport = useCallback(() => {
    const snap = snapshotPresets();
    const result = importPresetsFromJson(importText, { rename: true });
    if (result.imported > 0) undoToast(`${result.imported} preset(s) importado(s)`, snap);
    if (result.skipped > 0) toast.warning(`${result.skipped} ignorado(s)`);
    for (const err of result.errors) toast.error(err);
    if (result.imported > 0) { setImportOpen(false); setImportText(""); refresh(); }
  }, [importText, refresh, undoToast]);

  const previewNames = Array.from(selected)
    .map((id) => presets.find((p) => p.id === id)?.name)
    .filter(Boolean) as string[];

  const activeLinksCount = links.filter((l) => !l.revoked).length;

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
          <DropdownMenuItem onSelect={(e) => { e.preventDefault(); openSaveDialog(); }} data-testid="audit-preset-save">
            <Save className="h-4 w-4 mr-2" /> Salvar preset atual…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setImportOpen(true); }} data-testid="audit-preset-import">
            <Upload className="h-4 w-4 mr-2" /> Importar de arquivo/texto…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={(e) => { e.preventDefault(); refreshLinks(); setLinksOpen(true); }} data-testid="audit-preset-links">
            <Link2 className="h-4 w-4 mr-2" /> Links compartilhados… ({activeLinksCount} ativo{activeLinksCount === 1 ? "" : "s"})
          </DropdownMenuItem>
          <DropdownMenuSeparator />

          {selected.size > 0 && (
            <div className="px-2 py-1 flex flex-wrap gap-1 bg-muted/50" data-testid="audit-preset-bulkbar">
              <Button size="sm" variant="ghost" onClick={() => setBulkAction("favorite")} data-testid="audit-preset-bulk-fav">
                <Star className="h-3.5 w-3.5 mr-1" /> Favoritar
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setBulkAction("unfavorite")} data-testid="audit-preset-bulk-unfav">
                Desfavoritar
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setBulkAction("duplicate")} data-testid="audit-preset-bulk-dup">
                <Copy className="h-3.5 w-3.5 mr-1" /> Duplicar
              </Button>
              <Button size="sm" variant="ghost" onClick={copyLink} data-testid="audit-preset-bulk-copylink">
                <Link2 className="h-3.5 w-3.5 mr-1" /> Copiar link
              </Button>
              <Button size="sm" variant="ghost" onClick={generateJsonFile} data-testid="audit-preset-bulk-json">
                <Download className="h-3.5 w-3.5 mr-1" /> Gerar JSON
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setBulkAction("delete")} data-testid="audit-preset-bulk-delete" className="text-destructive">
                <Trash2 className="h-3.5 w-3.5 mr-1" /> Excluir
              </Button>
              <div className="w-full flex flex-wrap items-center gap-2 pt-1 border-t mt-1 text-xs" data-testid="audit-preset-link-options">
                <label className="flex items-center gap-1">
                  Expira em
                  <input
                    type="number"
                    min={0}
                    max={365}
                    value={linkExpiresDays}
                    onChange={(e) => setLinkExpiresDays(Math.max(0, Math.min(365, Number(e.target.value) || 0)))}
                    className="h-7 w-16 rounded border px-1 text-xs"
                    data-testid="audit-preset-link-expiry"
                    aria-label="Expiração em dias"
                  />
                  dias (0 = sem)
                </label>
                <label className="flex items-center gap-1">
                  Senha
                  <input
                    type="password"
                    value={linkPassword}
                    onChange={(e) => setLinkPassword(e.target.value)}
                    placeholder="opcional"
                    className="h-7 w-32 rounded border px-1 text-xs"
                    data-testid="audit-preset-link-password"
                    aria-label="Senha opcional do link"
                  />
                </label>
              </div>
            </div>
          )}

          {presets.length === 0 ? (
            <DropdownMenuItem disabled data-testid="audit-preset-empty">Nenhum preset salvo</DropdownMenuItem>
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

      {/* Save */}
      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent data-testid="audit-preset-save-dialog" aria-describedby="audit-preset-save-desc">
          <DialogHeader>
            <DialogTitle>Salvar preset</DialogTitle>
            <DialogDescription id="audit-preset-save-desc">Dê um nome ao preset para reencontrá-lo depois.</DialogDescription>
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
              <p data-testid="audit-preset-save-error" role="alert" aria-live="assertive" className="text-xs text-destructive">{saveError}</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSaveOpen(false)} data-testid="audit-preset-save-cancel">Cancelar</Button>
            <Button onClick={confirmSave} data-testid="audit-preset-save-confirm" disabled={!nameDraft.trim()}>Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Import */}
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
            <Button onClick={runImport} disabled={!importText.trim()} data-testid="audit-preset-import-confirm">Importar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk confirm com preview */}
      <Dialog open={!!bulkAction} onOpenChange={(o) => { if (!o) setBulkAction(null); }}>
        <DialogContent data-testid="audit-preset-bulk-dialog" aria-describedby="audit-preset-bulk-desc">
          <DialogHeader>
            <DialogTitle>{bulkAction ? BULK_LABEL[bulkAction].title : ""}</DialogTitle>
            <DialogDescription id="audit-preset-bulk-desc">
              Confirme a ação para {selected.size} preset(s). Você poderá desfazer imediatamente após.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-60 overflow-auto rounded border p-2 text-xs" data-testid="audit-preset-bulk-preview">
            <ul className="space-y-1">
              {previewNames.slice(0, 50).map((n) => <li key={n} className="truncate">• {n}</li>)}
              {previewNames.length > 50 && (
                <li className="text-muted-foreground">… e mais {previewNames.length - 50}</li>
              )}
            </ul>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setBulkAction(null)}>Cancelar</Button>
            <Button
              variant={bulkAction === "delete" ? "destructive" : "default"}
              onClick={() => bulkAction && runBulk(bulkAction)}
              data-testid="audit-preset-bulk-confirm"
            >
              Confirmar {bulkAction ? BULK_LABEL[bulkAction].verb : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Links compartilhados */}
      <Dialog open={linksOpen} onOpenChange={setLinksOpen}>
        <DialogContent data-testid="audit-preset-links-dialog">
          <DialogHeader>
            <DialogTitle>Links de compartilhamento</DialogTitle>
            <DialogDescription>
              Revogue links para que este dispositivo recuse importações a partir deles.
              A revogação é local — links já baixados em outros dispositivos continuam funcionando.
            </DialogDescription>
          </DialogHeader>
          {links.length === 0 ? (
            <div className="text-sm text-muted-foreground">Nenhum link gerado ainda.</div>
          ) : (
            <ul className="space-y-2 max-h-80 overflow-auto text-xs" data-testid="audit-preset-links-list">
              {links.map((l) => {
                const st = shareLinkStatus(l);
                const expiryLabel = l.expiresAt
                  ? (st === "expired"
                      ? `expirado em ${new Date(l.expiresAt).toLocaleString("pt-BR")}`
                      : `expira ${new Date(l.expiresAt).toLocaleString("pt-BR")}`)
                  : "sem expiração";
                return (
                <li
                  key={l.id}
                  className="flex items-center gap-2 border rounded p-2"
                  data-testid={`audit-preset-link-${l.id}`}
                  data-revoked={l.revoked ? "true" : "false"}
                  data-status={st}
                >
                  <div className="flex-1 min-w-0">
                    <div className="font-mono truncate flex items-center gap-1">
                      {l.id}
                      {l.hasPassword && <span aria-label="Protegido por senha" title="Protegido por senha">🔒</span>}
                    </div>
                    <div className="text-muted-foreground truncate">
                      {new Date(l.createdAt).toLocaleString("pt-BR")} · {l.presetNames.join(", ") || "(vazio)"} · {l.bytes} bytes
                    </div>
                    <div
                      className={
                        st === "expired" ? "text-red-600" :
                        st === "revoked" ? "text-amber-600" :
                        "text-emerald-700"
                      }
                      data-testid={`audit-preset-link-validity-${l.id}`}
                    >
                      {st === "revoked" ? "revogado" : expiryLabel}
                    </div>
                  </div>
                  {(l.revoked || st === "expired") ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => { deleteShareLinkRecord(l.id); refreshLinks(); }}
                      aria-label="Remover registro"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        if (revokeShareLink(l.id)) { toast.success("Link revogado"); refreshLinks(); }
                      }}
                      data-testid={`audit-preset-link-revoke-${l.id}`}
                    >
                      <ListRestart className="h-3.5 w-3.5 mr-1" /> Revogar
                    </Button>
                  )}
                </li>
                );
              })}
            </ul>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setLinksOpen(false)}>Fechar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
