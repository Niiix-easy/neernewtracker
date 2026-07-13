import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && (
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function MetricCard({
  label,
  value,
  delta,
  positive,
}: {
  label: string;
  value: string;
  delta?: string;
  positive?: boolean;
}) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-xs font-medium text-muted-foreground">
          {label}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-semibold">{value}</div>
        {delta && (
          <Badge
            variant="secondary"
            className={
              positive
                ? "mt-2 bg-primary/15 text-primary"
                : "mt-2 bg-destructive/15 text-destructive"
            }
          >
            {delta}
          </Badge>
        )}
      </CardContent>
    </Card>
  );
}

export function MockNotice() {
  return (
    <div className="mb-6 rounded-md border border-warning/30 bg-warning/10 px-4 py-2 text-xs text-warning-foreground">
      <span className="font-medium text-warning">Modo demo:</span> os dados
      abaixo são mockados. Serão substituídos por dados reais quando o Lovable
      Cloud for ativado.
    </div>
  );
}
