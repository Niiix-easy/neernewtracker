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
};

const DEFAULT: State = { completed: false, completedAt: null, currentStep: 0 };

function read(): State {
  if (typeof window === "undefined") return DEFAULT;
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? { ...DEFAULT, ...(JSON.parse(raw) as Partial<State>) } : DEFAULT;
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
export function completeOnboarding() {
  write({ completed: true, completedAt: new Date().toISOString(), currentStep: -1 });
}
export function resetOnboarding() { write(DEFAULT); }

export function useOnboarding(): State {
  return useSyncExternalStore(subscribe, read, () => DEFAULT);
}
