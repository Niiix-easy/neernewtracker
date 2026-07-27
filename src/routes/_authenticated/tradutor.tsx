import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { LOCALES, useI18n } from "@/lib/i18n";
import { translateText } from "@/lib/translate.functions";
import { Loader2, Copy, Languages } from "lucide-react";

export const Route = createFileRoute("/_authenticated/tradutor")({
  head: () => ({
    meta: [
      { title: "Tradutor — NerTracker" },
      {
        name: "description",
        content: "Traduza textos do painel para os idiomas suportados pelo NerTracker.",
      },
    ],
  }),
  component: TradutorPage,
});

function TradutorPage() {
  const { t } = useI18n();
  const run = useServerFn(translateText);
  const [text, setText] = useState("");
  const [target, setTarget] = useState("en");
  const [out, setOut] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleTranslate() {
    if (!text.trim()) return;
    setBusy(true);
    try {
      const res = await run({ data: { text, target } });
      setOut(res.translation);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao traduzir.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Tradutor"
        description="Traduza qualquer texto para os idiomas suportados, direto na aplicação."
      />
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Languages className="h-4 w-4" /> Texto original
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Textarea
              rows={10}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Cole aqui o texto que deseja traduzir…"
            />
            <div className="space-y-2">
              <Label>Idioma de destino</Label>
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LOCALES.map((l) => (
                    <SelectItem key={l.code} value={l.code}>
                      {l.flag} {l.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button onClick={handleTranslate} disabled={busy || !text.trim()}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {t("common.translate")}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Tradução</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Textarea rows={10} value={out} readOnly placeholder="A tradução aparece aqui." />
            <Button
              variant="outline"
              disabled={!out}
              onClick={() => {
                navigator.clipboard.writeText(out);
                toast.success("Tradução copiada.");
              }}
            >
              <Copy className="mr-2 h-4 w-4" />
              {t("common.copy")}
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
