/**
 * Agrupa amostras "down" em incidentes por janela de tempo.
 * Um incidente = sequência ininterrupta de amostras não-ok,
 * com pelo menos 2 amostras dentro da janela (padrão 10 min).
 */
import type { Sample, SampleStatus } from "@/lib/api-status-history";

export type Incident = {
  key: string;
  name: string;
  startTs: number;
  endTs: number;
  count: number;
  worst: SampleStatus;
  detail?: string;
};

export function groupIncidents(
  key: string,
  name: string,
  samples: Sample[],
  windowMs = 10 * 60 * 1000,
): Incident[] {
  const incidents: Incident[] = [];
  let cur: Incident | null = null;
  const bad: SampleStatus[] = ["degraded", "down"];

  for (const s of samples) {
    const isBad = bad.includes(s.status);
    if (isBad) {
      if (cur && s.ts - cur.endTs <= windowMs) {
        cur.endTs = s.ts;
        cur.count++;
        if (s.status === "down") cur.worst = "down";
      } else {
        if (cur && cur.count >= 2) incidents.push(cur);
        cur = { key, name, startTs: s.ts, endTs: s.ts, count: 1, worst: s.status };
      }
    } else {
      if (cur && cur.count >= 2) incidents.push(cur);
      cur = null;
    }
  }
  if (cur && cur.count >= 2) incidents.push(cur);
  return incidents.reverse();
}

export function probableCause(status: SampleStatus, detail?: string): string {
  if (status === "down") {
    if (detail?.includes("500")) return "Erro interno do provedor (5xx).";
    if (detail?.includes("Failed to fetch") || detail?.includes("NetworkError"))
      return "Falha de rede / DNS / timeout.";
    return "Serviço não respondeu ou retornou erro.";
  }
  if (status === "degraded") return "Latência alta ou resposta parcial.";
  return "Comportamento anômalo.";
}
