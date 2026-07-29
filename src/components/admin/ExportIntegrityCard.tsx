/**
 * Integridade do conteúdo exportado.
 *
 * Mostra, por export assinado, o hash SHA-256 de cada parte entregue, o ETag
 * consolidado e o veredito de consistência — para garantir que um download
 * retomado ou cancelado não gere um arquivo inconsistente. Também permite
 * conferir localmente o arquivo baixado (hash calculado no navegador).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, FileSearch, Loader2, RefreshCw, ShieldAlert } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { listExportIntegrity } from "@/lib/export-controls.functions";
import { Sha256Stream } from "@/lib/sha256-stream";

type Row = Awaited<ReturnType<typeof listExportIntegrity>>[number];

const REASON_LABEL: Record<string, string> = {
  ok: "Arquivo consistente",
  sem_partes: "Nenhuma parte baixada ainda",
  sequencia_quebrada: "Falta uma parte entre as retomadas",
  parte_duplicada: "Parte baixada em duplicidade",
  parte_incompleta: "Há parte em andamento / sem hash",
  hash_divergente: "ETag não confere com as partes",
};

/** Normaliza o ETag registrado (aspas e prefixo weak) para comparar com o hash local. */
function normalizeEtag(etag: string | null | undefined): string | null {
  if (!etag) return null;
  return etag.replace(/^W\//, "").replace(/"/g, "").trim().toLowerCase();
}

type LocalCheck = {
  fileName: string;
  size: number;
  hex: string;
  partIndex: number | null;
  etagMatch: boolean;
  checkedAt: string;
};

export function ExportIntegrityCard() {
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const targetRef = useRef<Row | null>(null);
  /** Último arquivo conferido por export, para permitir revalidar sem reabrir o seletor. */
  const lastFileRef = useRef<Map<string, File>>(new Map());
  const [checks, setChecks] = useState<Record<string, LocalCheck>>({});

  const load = useCallback(async () => {
    setBusy(true);
    try {
      setRows((await listExportIntegrity({ data: { exportKey: null, limit: 20 } })) as Row[]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar integridade");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function onFile(file: File, target?: Row) {
    target = target ?? targetRef.current ?? undefined;
    if (!target) return;
    lastFileRef.current.set(target.export_key, file);
    setChecking(target.export_key);
    try {
      const hasher = new Sha256Stream();
      const reader = file.stream().getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        hasher.update(value as Uint8Array);
      }
      const hex = hasher.digestHex();
      const parts = (target.parts ?? []) as Array<{ sha256: string; index: number }>;
      const match = parts.find((p) => p.sha256 === hex);
      const etag = normalizeEtag(target.etag);
      const etagMatch = !!etag && (etag === hex || etag === normalizeEtag(target.content_sha256));
      setChecks((c) => ({
        ...c,
        [target!.export_key]: {
          fileName: file.name,
          size: file.size,
          hex,
          partIndex: match?.index ?? null,
          etagMatch,
          checkedAt: new Date().toISOString(),
        },
      }));
      if (etagMatch) toast.success("Arquivo íntegro — hash confere com o ETag registrado.");
      else if (match) toast.success(`Arquivo confere com a parte #${match.index} (ETag consolidado difere).`);
      else toast.error("Hash divergente: não confere com o ETag nem com nenhuma parte registrada.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao verificar o arquivo");
    } finally {
      setChecking(null);
      targetRef.current = null;
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <FileSearch className="h-4 w-4" /> Integridade dos exports (hash / ETag)
        </CardTitle>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onFile(f);
          }}
        />
        {rows.length === 0 && (
          <p className="text-sm text-muted-foreground">Nenhum export assinado registrado ainda.</p>
        )}
        {rows.map((r) => {
          const parts = (r.parts ?? []) as Array<{
            index: number; sha256: string; rows: number; bytes: number; status: string;
          }>;
          const byCid = (r.rows_by_correlation ?? {}) as Record<string, number>;
          const interrupted = (r.canceled_correlation_ids ?? []) as string[];
          return (
            <div key={r.id} className="space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-mono text-xs">{r.export_key}</p>
                  <p className="text-xs text-muted-foreground">
                    {r.format?.toUpperCase()} • {r.rows_emitted} linhas • {(r.correlation_ids ?? []).length} correlação(ões) • {r.status}
                  </p>
                </div>
                <Badge
                  className={
                    r.verdict?.ok
                      ? "gap-1 bg-emerald-500/15 text-emerald-600"
                      : "gap-1 bg-amber-500/15 text-amber-600"
                  }
                >
                  {r.verdict?.ok ? <CheckCircle2 className="h-3 w-3" /> : <ShieldAlert className="h-3 w-3" />}
                  {REASON_LABEL[r.verdict?.reason ?? ""] ?? r.verdict?.reason}
                </Badge>
              </div>

              <p className="break-all font-mono text-[11px] text-muted-foreground">
                ETag {r.etag ?? "—"} • SHA-256 última parte {r.content_sha256?.slice(0, 24) ?? "—"}…
              </p>

              {parts.length > 0 && (
                <ul className="space-y-1 text-[11px]">
                  {parts.map((p) => (
                    <li key={p.index} className="flex flex-wrap gap-2 font-mono text-muted-foreground">
                      <span>#{p.index}</span>
                      <span>{p.rows} linhas</span>
                      <span>{Math.round(p.bytes / 1024)} KB</span>
                      <span>{p.status}</span>
                      <span className="break-all">{p.sha256.slice(0, 32)}…</span>
                    </li>
                  ))}
                </ul>
              )}

              {Object.keys(byCid).length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Linhas incluídas por correlação:{" "}
                  {Object.entries(byCid)
                    .slice(0, 8)
                    .map(([cid, n]) => `${cid}: ${n}`)
                    .join(" • ")}
                </p>
              )}
              {interrupted.length > 0 && (
                <p className="text-xs text-amber-600">
                  Interrompidos: {interrupted.slice(0, 8).join(", ")}
                  {interrupted.length > 8 ? "…" : ""}
                </p>
              )}

              <Button
                variant="outline"
                size="sm"
                disabled={checking === r.export_key}
                onClick={() => {
                  targetRef.current = r;
                  fileRef.current?.click();
                }}
              >
                {checking === r.export_key ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <FileSearch className="mr-2 h-4 w-4" />
                )}
                Verificar arquivo baixado
              </Button>
              {checks[r.export_key] && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-2"
                  disabled={checking === r.export_key}
                  onClick={() => {
                    const f = lastFileRef.current.get(r.export_key);
                    if (!f) return toast.error("Selecione o arquivo novamente para revalidar.");
                    void onFile(f, r);
                  }}
                >
                  <RefreshCw className="mr-2 h-4 w-4" /> Revalidar
                </Button>
              )}
              {checks[r.export_key] && (
                <div
                  className={`rounded-md border p-2 text-[11px] ${
                    checks[r.export_key].etagMatch
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-700"
                  }`}
                >
                  <p className="font-medium">
                    {checks[r.export_key].etagMatch
                      ? "Hash local confere com o ETag registrado"
                      : checks[r.export_key].partIndex !== null
                        ? `Confere com a parte #${checks[r.export_key].partIndex}, mas difere do ETag consolidado`
                        : "Hash local NÃO confere com o ETag registrado"}
                  </p>
                  <p className="break-all font-mono">
                    {checks[r.export_key].fileName} • {Math.round(checks[r.export_key].size / 1024)} KB
                  </p>
                  <p className="break-all font-mono">local {checks[r.export_key].hex}</p>
                  <p className="break-all font-mono">etag  {normalizeEtag(r.etag) ?? "—"}</p>
                  <p>verificado em {new Date(checks[r.export_key].checkedAt).toLocaleString("pt-BR")}</p>
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
