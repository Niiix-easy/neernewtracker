import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Loader2, Trash2, RefreshCw, Download, X, Eye, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { clearAudit, listAudit, type AuditEntry } from "@/lib/audit-log";
import { downloadCsvStream, toCsvStream, type CsvColumn } from "@/lib/csv";
import {
  DEFAULT_REDACT_KEYS,
  loadRedactKeys,
  redactDeep,
  redactString,
  saveRedactKeys,
} from "@/lib/redact";


const PAGE_SIZE = 20;

export const Route = createFileRoute("/_authenticated/admin/auditoria")({
  head: () => ({
    meta: [
      { title: "Auditoria — NeerTracker" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuditPage,
});

type ColKey =
  | "createdAt"
  | "action"
  | "actorName"
  | "actorEmail"
  | "actorId"
  | "targetName"
  | "targetEmail"
  | "targetId"
  | "before"
  | "after";

const ALL_COLUMNS: { key: ColKey; header: string; value: (e: AuditEntry) => string }[] = [
  { key: "createdAt", header: "Quando", value: (e) => e.createdAt },
  { key: "action", header: "Acao", value: (e) => e.action },
  { key: "actorName", header: "Admin", value: (e) => e.actorName ?? "" },
  { key: "actorEmail", header: "Admin_email", value: (e) => e.actorEmail ?? "" },
  { key: "actorId", header: "Admin_id", value: (e) => e.actorId ?? "" },
  { key: "targetName", header: "Alvo", value: (e) => e.targetName ?? "" },
  { key: "targetEmail", header: "Alvo_email", value: (e) => e.targetEmail ?? "" },
  { key: "targetId", header: "Alvo_id", value: (e) => e.targetId ?? "" },
  { key: "before", header: "Antes", value: (e) => e.before ?? "" },
  { key: "after", header: "Depois", value: (e) => e.after ?? "" },
];

function AuditPage() {
  const { allowed, loading } = useRequireRole("admin");
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [actorQ, setActorQ] = useState("");
  const [targetQ, setTargetQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [detail, setDetail] = useState<AuditEntry | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [redactOpen, setRedactOpen] = useState(false);
  const [redactKeys, setRedactKeys] = useState<string[]>(() => loadRedactKeys());


  useEffect(() => {
    if (allowed) setEntries(listAudit());
  }, [allowed, version]);

  const filtered = useMemo(() => {
    const a = actorQ.trim().toLowerCase();
    const t = targetQ.trim().toLowerCase();
    const fromMs = from ? new Date(`${from}T00:00:00`).getTime() : null;
    const toMs = to ? new Date(`${to}T23:59:59.999`).getTime() : null;
    return entries.filter((e) => {
      if (a) {
        const hay = `${e.actorName ?? ""} ${e.actorEmail ?? ""}`.toLowerCase();
        if (!hay.includes(a)) return false;
      }
      if (t) {
        const hay = `${e.targetName ?? ""} ${e.targetEmail ?? ""}`.toLowerCase();
        if (!hay.includes(t)) return false;
      }
      const ts = new Date(e.createdAt).getTime();
      if (fromMs !== null && ts < fromMs) return false;
      if (toMs !== null && ts > toMs) return false;
      return true;
    });
  }, [entries, actorQ, targetQ, from, to]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = useMemo(
    () => filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [filtered, currentPage],
  );

  useEffect(() => {
    setPage(1);
  }, [actorQ, targetQ, from, to, version]);

  if (loading || !allowed) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  function handleClear() {
    if (!window.confirm("Limpar todo o log de auditoria local?")) return;
    clearAudit();
    setVersion((v) => v + 1);
    toast.success("Log de auditoria limpo.");
  }

  function clearFilters() {
    setActorQ("");
    setTargetQ("");
    setFrom("");
    setTo("");
  }

  const hasFilters = actorQ || targetQ || from || to;

  return (
    <div>
      <PageHeader
        title="Auditoria"
        description="Alterações administrativas registradas no navegador."
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => setVersion((v) => v + 1)}>
              <RefreshCw className="mr-2 h-4 w-4" /> Atualizar
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setExportOpen(true)}
              disabled={filtered.length === 0}
            >
              <Download className="mr-2 h-4 w-4" /> Exportar CSV
            </Button>
            <Button size="sm" variant="outline" onClick={() => setRedactOpen(true)}>
              <ShieldAlert className="mr-2 h-4 w-4" /> Redação
            </Button>
            <Button size="sm" variant="destructive" onClick={handleClear} disabled={entries.length === 0}>

              <Trash2 className="mr-2 h-4 w-4" /> Limpar
            </Button>
          </>
        }
      />
      <MockNotice />

      <Card className="mb-4">
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <Label htmlFor="f-actor" className="text-xs">Admin responsável</Label>
            <Input
              id="f-actor"
              placeholder="nome ou email"
              value={actorQ}
              onChange={(e) => setActorQ(e.target.value)}
            />
          </div>
          <div className="lg:col-span-2">
            <Label htmlFor="f-target" className="text-xs">Usuário afetado</Label>
            <Input
              id="f-target"
              placeholder="nome ou email"
              value={targetQ}
              onChange={(e) => setTargetQ(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-2 lg:col-span-1">
            <div>
              <Label htmlFor="f-from" className="text-xs">De</Label>
              <Input id="f-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="f-to" className="text-xs">Até</Label>
              <Input id="f-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
          </div>
          {hasFilters && (
            <div className="sm:col-span-2 lg:col-span-5">
              <Button size="sm" variant="ghost" onClick={clearFilters}>
                <X className="mr-2 h-4 w-4" /> Limpar filtros
              </Button>
              <span className="ml-2 text-xs text-muted-foreground">
                {filtered.length} de {entries.length} evento(s)
              </span>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Ação</TableHead>
                <TableHead>Admin responsável</TableHead>
                <TableHead>Usuário afetado</TableHead>
                <TableHead>Mudança</TableHead>
                <TableHead className="w-16"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageItems.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                    {new Date(e.createdAt).toLocaleString("pt-BR")}
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary">{e.action}</Badge>
                  </TableCell>
                  <TableCell className="text-sm">
                    <div className="font-medium">{redactString(e.actorName, redactKeys) || "—"}</div>
                    <div className="text-xs text-muted-foreground">{redactString(e.actorEmail, redactKeys)}</div>
                  </TableCell>
                  <TableCell className="text-sm">
                    <div className="font-medium">{redactString(e.targetName, redactKeys) || "—"}</div>
                    <div className="text-xs text-muted-foreground">{redactString(e.targetEmail, redactKeys)}</div>
                  </TableCell>
                  <TableCell className="text-xs">
                    {e.before && e.after ? (
                      <>
                        <Badge variant="outline">{redactString(e.before, redactKeys)}</Badge>
                        <span className="mx-1 text-muted-foreground">→</span>
                        <Badge className="bg-primary/15 text-primary">{redactString(e.after, redactKeys)}</Badge>
                      </>
                    ) : (
                      "—"
                    )}
                  </TableCell>

                  <TableCell>
                    <Button size="icon" variant="ghost" onClick={() => setDetail(e)} title="Ver detalhes">
                      <Eye className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {pageItems.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="p-8 text-center text-sm text-muted-foreground">
                    {entries.length === 0
                      ? "Nenhum evento registrado."
                      : "Nenhum evento corresponde aos filtros."}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {filtered.length > PAGE_SIZE && (
        <div className="mt-4 flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            Página {currentPage} de {totalPages} · {filtered.length} evento(s)
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
            >
              Anterior
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
            >
              Próxima
            </Button>
          </div>
        </div>
      )}

      <p className="mt-4 text-xs text-muted-foreground">
        Armazenado em <code className="font-mono">localStorage</code>. Migra
        para tabela <code className="font-mono">audit_log</code> com RLS
        <code className="mx-1 font-mono">has_role(auth.uid(), 'admin')</code>
        quando o Cloud for ativado.
      </p>

      <DetailDialog entry={detail} allEntries={entries} redactKeys={redactKeys} onClose={() => setDetail(null)} />
      <ExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        filtered={filtered}
        pageItems={pageItems}
        redactKeys={redactKeys}
      />
      <RedactDialog
        open={redactOpen}
        onOpenChange={setRedactOpen}
        keys={redactKeys}
        onSave={(k) => {
          saveRedactKeys(k);
          setRedactKeys(loadRedactKeys());
          toast.success("Regras de redação atualizadas.");
        }}
      />
    </div>
  );
}


function DetailDialog({
  entry,
  allEntries,
  redactKeys,
  onClose,
}: {
  entry: AuditEntry | null;
  allEntries: AuditEntry[];
  redactKeys: string[];
  onClose: () => void;
}) {

  const history = useMemo(() => {
    if (!entry?.targetId) return [];
    return allEntries
      .filter((e) => e.targetId === entry.targetId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }, [entry, allEntries]);

  return (
    <Dialog open={!!entry} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        {entry && (
          <>
            <DialogHeader>
              <DialogTitle>Detalhes do evento</DialogTitle>
              <DialogDescription>
                {new Date(entry.createdAt).toLocaleString("pt-BR")} · {entry.action}
              </DialogDescription>
            </DialogHeader>
            <div className="max-h-[60vh] space-y-4 overflow-y-auto text-sm">
              <section className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-md border border-border/60 bg-muted/30 p-3">
                  <div className="mb-1 text-xs uppercase text-muted-foreground">Admin responsável</div>
                  <div className="font-medium">{redactString(entry.actorName, redactKeys) || "—"}</div>
                  <div className="text-xs text-muted-foreground">{redactString(entry.actorEmail, redactKeys)}</div>
                  <div className="mt-1 font-mono text-[10px] text-muted-foreground">
                    id: {entry.actorId ?? "—"}
                  </div>
                </div>
                <div className="rounded-md border border-border/60 bg-muted/30 p-3">
                  <div className="mb-1 text-xs uppercase text-muted-foreground">Usuário afetado</div>
                  <div className="font-medium">{redactString(entry.targetName, redactKeys) || "—"}</div>
                  <div className="text-xs text-muted-foreground">{redactString(entry.targetEmail, redactKeys)}</div>
                  <div className="mt-1 font-mono text-[10px] text-muted-foreground">
                    id: {entry.targetId ?? "—"}
                  </div>
                </div>
              </section>

              <section>
                <div className="mb-1 text-xs uppercase text-muted-foreground">Mudança</div>
                <div className="flex items-center gap-2">
                  <Badge variant="outline">{redactString(entry.before, redactKeys) || "—"}</Badge>
                  <span className="text-muted-foreground">→</span>
                  <Badge className="bg-primary/15 text-primary">{redactString(entry.after, redactKeys) || "—"}</Badge>
                </div>
              </section>

              <section>
                <div className="mb-1 text-xs uppercase text-muted-foreground">Payload (evento, redigido)</div>
                <pre className="max-h-48 overflow-auto rounded-md border border-border/60 bg-muted/30 p-3 font-mono text-[11px]">
                  {JSON.stringify(redactDeep(entry, redactKeys), null, 2)}
                </pre>
              </section>


              <section>
                <div className="mb-1 text-xs uppercase text-muted-foreground">
                  Histórico do usuário afetado ({history.length})
                </div>
                {history.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Nenhum outro evento registrado para este usuário.
                  </p>
                ) : (
                  <div className="space-y-1">
                    {history.map((h) => (
                      <div
                        key={h.id}
                        className={`flex items-center gap-2 rounded-md border border-border/60 p-2 text-xs ${
                          h.id === entry.id ? "bg-primary/10" : "bg-muted/20"
                        }`}
                      >
                        <span className="text-muted-foreground">
                          {new Date(h.createdAt).toLocaleString("pt-BR")}
                        </span>
                        <Badge variant="secondary" className="text-[10px]">{h.action}</Badge>
                        <span className="truncate text-muted-foreground">
                          por {h.actorName ?? h.actorEmail ?? "—"}
                        </span>
                        {h.before && h.after && (
                          <span className="ml-auto font-mono text-[10px]">
                            {h.before} → {h.after}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Fechar</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ExportDialog({
  open,
  onOpenChange,
  filtered,
  pageItems,
  redactKeys,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  filtered: AuditEntry[];
  pageItems: AuditEntry[];
  redactKeys: string[];
}) {
  const defaultName = `auditoria_${new Date().toISOString().slice(0, 10)}.csv`;
  const [filename, setFilename] = useState(defaultName);
  const [scope, setScope] = useState<"filtered" | "page">("filtered");
  const [selected, setSelected] = useState<Set<ColKey>>(
    () => new Set(ALL_COLUMNS.map((c) => c.key)),
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setFilename(defaultName);
      setScope("filtered");
      setSelected(new Set(ALL_COLUMNS.map((c) => c.key)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const rows = scope === "filtered" ? filtered : pageItems;
  // Aplica redação nos valores exportados — nunca despeja segredos no CSV.
  const cols: CsvColumn<AuditEntry>[] = ALL_COLUMNS.filter((c) => selected.has(c.key)).map((c) => ({
    key: c.key,
    header: c.header,
    value: (e) => redactString(c.value(e), redactKeys),
  }));


  async function doExport() {
    if (cols.length === 0) {
      toast.error("Selecione ao menos uma coluna.");
      return;
    }
    setBusy(true);
    try {
      const name = filename.trim().endsWith(".csv") ? filename.trim() : `${filename.trim()}.csv`;
      const stream = toCsvStream(rows, cols, { chunkSize: 200 });
      await downloadCsvStream(name || defaultName, stream);
      toast.success(`Exportado ${rows.length} linha(s).`);
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Exportar auditoria em CSV</DialogTitle>
          <DialogDescription>
            Mantém os filtros aplicados. Streaming em chunks — seguro para
            volumes altos.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <Label htmlFor="csv-filename" className="text-xs">Nome do arquivo</Label>
            <Input
              id="csv-filename"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              placeholder={defaultName}
            />
          </div>

          <div>
            <Label className="text-xs">Escopo</Label>
            <div className="mt-1 flex gap-2">
              <Button
                size="sm"
                variant={scope === "filtered" ? "default" : "outline"}
                onClick={() => setScope("filtered")}
              >
                Todas filtradas ({filtered.length})
              </Button>
              <Button
                size="sm"
                variant={scope === "page" ? "default" : "outline"}
                onClick={() => setScope("page")}
              >
                Página atual ({pageItems.length})
              </Button>
            </div>
          </div>

          <div>
            <Label className="text-xs">Colunas</Label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {ALL_COLUMNS.map((c) => (
                <label key={c.key} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={selected.has(c.key)}
                    onCheckedChange={(v) => {
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (v) next.add(c.key);
                        else next.delete(c.key);
                        return next;
                      });
                    }}
                  />
                  {c.header}
                </label>
              ))}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={doExport} disabled={busy}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Exportar {rows.length} linha(s)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RedactDialog({
  open,
  onOpenChange,
  keys,
  onSave,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  keys: string[];
  onSave: (k: string[]) => void;
}) {
  const [text, setText] = useState(keys.join(", "));

  useEffect(() => {
    if (open) setText(keys.join(", "));
  }, [open, keys]);

  function apply() {
    const list = text
      .split(/[,\n]/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    onSave(list);
    onOpenChange(false);
  }

  function reset() {
    setText(DEFAULT_REDACT_KEYS.join(", "));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Regras de redação</DialogTitle>
          <DialogDescription>
            Lista de chaves (case-insensitive, match parcial) cujos valores
            serão substituídos por <code className="font-mono">[REDACTED]</code>{" "}
            na tela, no modal de detalhes e nos exports CSV. Strings tipo JWT
            também são mascaradas automaticamente.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="redact-keys" className="text-xs">
            Chaves (separadas por vírgula ou linha)
          </Label>
          <Textarea
            id="redact-keys"
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={DEFAULT_REDACT_KEYS.join(", ")}
          />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={reset}>Restaurar padrão</Button>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={apply}>Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
