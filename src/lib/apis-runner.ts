/**
 * Runner abortável de checagens em série. Extraído para permitir
 * teste unitário do cancelamento via AbortController — garante que,
 * após `signal.abort()`, nenhuma nova checagem é executada e nenhum
 * evento (`onSample`) é emitido.
 */
import type { Sample } from "@/lib/api-status-history";

export type CheckFn = (key: string) => Promise<Omit<Sample, "ts">>;

export type RunAbortableResult = {
  completed: string[];
  aborted: boolean;
};

export async function runAbortableChecks(
  keys: string[],
  check: CheckFn,
  onSample: (key: string, sample: Sample) => void,
  signal: AbortSignal,
): Promise<RunAbortableResult> {
  const completed: string[] = [];
  for (const key of keys) {
    if (signal.aborted) return { completed, aborted: true };
    const partial = await check(key);
    if (signal.aborted) return { completed, aborted: true };
    onSample(key, { ts: Date.now(), ...partial });
    completed.push(key);
  }
  return { completed, aborted: false };
}
