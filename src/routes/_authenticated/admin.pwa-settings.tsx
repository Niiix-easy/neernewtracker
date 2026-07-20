import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { getPwaSettings, updatePwaSettings, type PwaSettings } from "@/lib/pwa-settings.functions";

export const Route = createFileRoute("/_authenticated/admin/pwa-settings")({
  head: () => ({ meta: [{ title: "Admin — PWA" }] }),
  component: AdminPwaSettingsPage,
});

function AdminPwaSettingsPage() {
  const getFn = useServerFn(getPwaSettings);
  const saveFn = useServerFn(updatePwaSettings);
  const [form, setForm] = useState<PwaSettings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void getFn().then((s) => setForm(s));
  }, [getFn]);

  const save = async () => {
    if (!form) return;
    setSaving(true);
    try {
      await saveFn({
        data: {
          name: form.name,
          short_name: form.short_name,
          description: form.description,
          icon_url: form.icon_url,
          theme_color: form.theme_color,
          background_color: form.background_color,
        },
      });
      // dispara reload das outras abas/janelas
      try {
        window.localStorage.setItem("pwa-settings-updated", String(Date.now()));
      } catch { /* noop */ }
      toast.success("Configurações do PWA salvas");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (!form) {
    return (
      <div className="p-6">
        <PageHeader title="Configurações do PWA" description="Carregando…" />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6">
      <PageHeader
        title="Configurações do PWA"
        description="Nome, ícone e cores exibidos no botão “Instalar” e no manifesto."
      />

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Identidade</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="name">Nome</Label>
              <Input
                id="name"
                data-testid="pwa-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="short_name">Nome curto</Label>
              <Input
                id="short_name"
                value={form.short_name}
                maxLength={24}
                onChange={(e) => setForm({ ...form, short_name: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="description">Descrição</Label>
              <Textarea
                id="description"
                rows={3}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="icon_url">URL do ícone (512×512)</Label>
              <Input
                id="icon_url"
                value={form.icon_url}
                onChange={(e) => setForm({ ...form, icon_url: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">
                Aceita caminho relativo (ex: <code>/icon-512.png</code>) ou URL absoluta.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Cores &amp; preview</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="theme">Theme color</Label>
                <div className="flex items-center gap-2">
                  <input
                    id="theme"
                    type="color"
                    value={form.theme_color}
                    onChange={(e) => setForm({ ...form, theme_color: e.target.value })}
                    className="h-9 w-14 cursor-pointer rounded border"
                  />
                  <Input
                    value={form.theme_color}
                    onChange={(e) => setForm({ ...form, theme_color: e.target.value })}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="bg">Background</Label>
                <div className="flex items-center gap-2">
                  <input
                    id="bg"
                    type="color"
                    value={form.background_color}
                    onChange={(e) => setForm({ ...form, background_color: e.target.value })}
                    className="h-9 w-14 cursor-pointer rounded border"
                  />
                  <Input
                    value={form.background_color}
                    onChange={(e) => setForm({ ...form, background_color: e.target.value })}
                  />
                </div>
              </div>
            </div>

            <div
              className="mt-4 rounded-xl border p-4"
              style={{ background: form.background_color, color: "#fff" }}
            >
              <div className="flex items-center gap-3">
                <img
                  src={form.icon_url}
                  alt="ícone"
                  className="h-12 w-12 rounded-lg"
                  onError={(e) => ((e.currentTarget.style.opacity = "0.3"))}
                />
                <div>
                  <div className="font-semibold">{form.name}</div>
                  <div className="text-xs opacity-80">{form.short_name}</div>
                </div>
              </div>
              <p className="mt-3 text-xs opacity-80">{form.description}</p>
              <div
                className="mt-3 inline-block rounded-md px-3 py-1 text-xs font-medium text-white"
                style={{ background: form.theme_color }}
              >
                Instalar {form.name}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex justify-end">
        <Button onClick={save} disabled={saving} data-testid="pwa-save">
          {saving ? "Salvando…" : "Salvar alterações"}
        </Button>
      </div>
    </div>
  );
}
