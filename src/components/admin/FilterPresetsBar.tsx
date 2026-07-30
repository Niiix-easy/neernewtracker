import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Bookmark, Link2, Save, Trash2 } from "lucide-react";
import {
  describePreset,
  presetShareUrl,
  readShareToken,
  type FilterPreset,
  type PresetFilters,
  type PresetScope,
} from "@/lib/filter-presets";
import {
  deleteFilterPreset,
  listFilterPresets,
  resolveSharedPreset,
  saveFilterPreset,
} from "@/lib/filter-presets.functions";

/**
 * MÓDULO INDEPENDENTE (UI) — Barra de presets de filtros salvos e
 * compartilháveis. Reutilizável por qualquer tela: basta informar o escopo, os
 * filtros atuais e o callback de aplicação.
 */
export function FilterPresetsBar({
  scope,
  path,
  currentFilters,
  onApply,
}: {
  scope: PresetScope;
  path: string;
  currentFilters: PresetFilters;
  onApply: (filters: PresetFilters) => void;
}) {
  const [presets, setPresets] = useState<FilterPreset[]>([]);
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState(false);

  const reload = async () => {
    try {
      const res = await listFilterPresets({ data: { scope } });
      setPresets(res.rows ?? []);
    } catch {
      /* silencioso: presets são auxiliares */
    }
  };

  useEffect(() => {
    void reload();
    // Aplica automaticamente o preset recebido por link (?preset=token)
    const token = typeof window !== "undefined" ? readShareToken(window.location.search) : null;
    if (!token) return;
    void (async () => {
      try {
        const res = await resolveSharedPreset({ data: { token } });
        if (res.preset && res.preset.scope === scope) {
          onApply(res.preset.filters as PresetFilters);
          toast.success(`Preset compartilhado aplicado: ${res.preset.name}`);
        }
      } catch {
        toast.error("Não foi possível abrir o preset compartilhado.");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  const save = async () => {
    if (name.trim().length < 2) {
      toast.error("Informe um nome com pelo menos 2 caracteres.");
      return;
    }
    setBusy(true);
    try {
      await saveFilterPreset({ data: { scope, name: name.trim(), filters: currentFilters, shared } });
      setName("");
      toast.success("Preset salvo.");
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao salvar preset.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await deleteFilterPreset({ data: { id } });
      toast.success("Preset removido.");
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao remover preset.");
    }
  };

  const copyShare = async (preset: FilterPreset) => {
    if (!preset.share_token) {
      toast.error("Este preset não está compartilhado.");
      return;
    }
    const url = presetShareUrl(window.location.origin, path, preset.share_token);
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link do preset copiado.");
    } catch {
      toast.info(url);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Bookmark className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm font-medium">Presets de filtros</span>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nome do preset (ex.: últimos 7 dias com erro)"
          className="h-8 w-72"
        />
        <div className="flex items-center gap-2">
          <Switch id={`shared-${scope}`} checked={shared} onCheckedChange={setShared} />
          <Label htmlFor={`shared-${scope}`} className="text-xs">
            Compartilhável
          </Label>
        </div>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void save()}>
          <Save className="mr-2 h-4 w-4" /> Salvar filtros atuais
        </Button>
      </div>

      {presets.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nenhum preset salvo para esta tela ainda.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {presets.map((p) => (
            <div key={p.id} className="flex items-center gap-1 rounded-md border bg-muted/40 px-2 py-1">
              <button
                type="button"
                className="text-xs font-medium hover:underline"
                title={describePreset(p)}
                onClick={() => {
                  onApply((p.filters ?? {}) as PresetFilters);
                  toast.success(`Preset aplicado: ${p.name}`);
                }}
              >
                {p.name}
              </button>
              {p.shared && (
                <Badge variant="secondary" className="text-[10px]">
                  link
                </Badge>
              )}
              {p.share_token && (
                <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => void copyShare(p)}>
                  <Link2 className="h-3 w-3" />
                </Button>
              )}
              <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => void remove(p.id)}>
                <Trash2 className="h-3 w-3" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default FilterPresetsBar;
