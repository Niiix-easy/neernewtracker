/**
 * MÓDULO INDEPENDENTE — núcleo autorizado dos limites de alerta.
 *
 * Toda operação exige `has_role(auth.uid(),'admin')` no servidor (via
 * `assertAdmin`), inclusive o "teste imediato" do alerta. As dependências de
 * I/O são injetadas para permitir teste automatizado do fail-closed.
 */
import { assertAdmin, type SupabaseRoleClient } from "@/lib/admin-check";
import {
  buildThresholdTestAlert,
  type TestAlertInput,
  type ThresholdProfileRow,
} from "@/lib/alert-threshold-profiles";

export type ThresholdTestDeps = {
  /** Carrega a linha profile+channel. */
  loadRow: (input: TestAlertInput) => Promise<ThresholdProfileRow | null>;
  /** Entrega o alerta pelos canais configurados. */
  dispatch: (payload: {
    metric: string;
    severity: "warning";
    subject: string;
    body: string;
    correlationId: string;
  }) => Promise<{ dispatched: string[]; deadLettered?: string[] }>;
  now?: () => number;
};

/**
 * Executa o teste imediato. Lança `Forbidden` (sem tocar em `dispatch`)
 * quando o chamador não é admin — comportamento coberto por testes.
 */
export async function runThresholdAlertTest(
  supabase: SupabaseRoleClient,
  userId: string,
  input: TestAlertInput,
  deps: ThresholdTestDeps,
): Promise<{
  ok: true;
  correlationId: string;
  dispatched: string[];
  subject: string;
}> {
  await assertAdmin(supabase, userId);

  const row = await deps.loadRow(input);
  if (!row) throw new Error("Perfil/canal não configurado.");

  const correlationId = `threshold-test-${input.profile}-${input.channel}-${(deps.now ?? Date.now)()}`;
  const alert = buildThresholdTestAlert(row, input, correlationId);
  const res = await deps.dispatch({ ...alert, correlationId });

  return {
    ok: true,
    correlationId,
    dispatched: res.dispatched ?? [],
    subject: alert.subject,
  };
}
