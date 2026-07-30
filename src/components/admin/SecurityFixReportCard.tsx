/**
 * MÓDULO INDEPENDENTE — Trilha das correções de segurança aplicadas
 * (antes/depois) com download CSV/JSON, em /admin/security-exceptions.
 */
import { Download, FileJson, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  SECURITY_FIXES,
  buildSecurityFixCsv,
  buildSecurityFixJson,
  securityFixFilename,
} from "@/lib/security-fix-report";
import { downloadDiffFile } from "@/lib/security-diff-export";

export function SecurityFixReportCard() {
  const onCsv = () => {
    downloadDiffFile(securityFixFilename("csv"), buildSecurityFixCsv(), "text/csv;charset=utf-8");
    toast.success(`CSV gerado com ${SECURITY_FIXES.length} correção(ões).`);
  };

  const onJson = () => {
    downloadDiffFile(
      securityFixFilename("json"),
      JSON.stringify(buildSecurityFixJson(), null, 2),
      "application/json",
    );
    toast.success("JSON das correções gerado.");
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4" /> Correções aplicadas ({SECURITY_FIXES.length})
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={onCsv}>
              <Download className="mr-1 h-3.5 w-3.5" /> CSV
            </Button>
            <Button variant="outline" size="sm" onClick={onJson}>
              <FileJson className="mr-1 h-3.5 w-3.5" /> JSON
            </Button>
          </div>
        </CardTitle>
        <CardDescription>
          Registro antes/depois por internal_id, com severidade, motivo e a mudança de policy/grant
          aplicada. Protegido por testes de regressão no CI.
        </CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>internal_id</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Severidade</TableHead>
              <TableHead>Quando</TableHead>
              <TableHead>Motivo / mudança</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {SECURITY_FIXES.map((f) => (
              <TableRow key={f.internal_id}>
                <TableCell className="font-mono text-[11px]">{f.internal_id}</TableCell>
                <TableCell className="whitespace-nowrap text-xs">
                  <Badge variant="outline">{f.before_status}</Badge> →{" "}
                  <Badge>{f.after_status}</Badge>
                </TableCell>
                <TableCell className="whitespace-nowrap text-xs">
                  {f.before_severity} → {f.after_severity}
                </TableCell>
                <TableCell className="whitespace-nowrap text-xs">
                  {new Date(f.applied_at).toLocaleString("pt-BR")}
                </TableCell>
                <TableCell className="max-w-[420px] text-xs text-muted-foreground">
                  <p>{f.reason}</p>
                  <p className="mt-1 font-mono text-[10px]">{f.change_summary}</p>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
