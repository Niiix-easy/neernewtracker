/**
 * Estado do tutorial de onboarding. Persistido em localStorage para não
 * exigir tabela nova. O hook expõe estado reativo e helpers de
 * conclusão/reset. Uma nova conta é reconhecida quando a flag não existe;
 * o wizard em `/onboarding` marca conclusão.
 */
import { useSyncExternalStore } from "react";

const KEY = "neertracker.onboarding.v1";

type State = {
  completed: boolean;
  completedAt: string | null;
  currentStep: number;
  skipped: boolean;
  skippedAt: string | null;
  stepsDone: string[];
};

const DEFAULT: State = {
  completed: false,
  completedAt: null,
  currentStep: 0,
  skipped: false,
  skippedAt: null,
  stepsDone: [],
};

function read(): State {
  if (typeof window === "undefined") return DEFAULT;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULT;
    const parsed = JSON.parse(raw) as Partial<State>;
    return {
      ...DEFAULT,
      ...parsed,
      stepsDone: Array.isArray(parsed.stepsDone) ? parsed.stepsDone : [],
    };
  } catch {
    return DEFAULT;
  }
}

function write(next: State) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch { /* quota */ }
  emit();
}

const listeners = new Set<() => void>();
function emit() { for (const l of listeners) l(); }
function subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; }

export function getOnboardingState(): State { return read(); }
export function markStep(step: number) { write({ ...read(), currentStep: step }); }
export function markStepDone(id: string) {
  const cur = read();
  if (cur.stepsDone.includes(id)) return;
  write({ ...cur, stepsDone: [...cur.stepsDone, id] });
}
export function completeOnboarding() {
  const cur = read();
  write({ ...cur, completed: true, completedAt: new Date().toISOString(), currentStep: -1 });
}
export function skipOnboarding() {
  const cur = read();
  write({
    ...cur,
    skipped: true,
    skippedAt: new Date().toISOString(),
    completed: true,
    completedAt: cur.completedAt ?? new Date().toISOString(),
  });
}
export function resetOnboarding() { write(DEFAULT); }


export function useOnboarding(): State {
  return useSyncExternalStore(subscribe, read, () => DEFAULT);
}
