import { pingAi } from "@/lib/ai-ping.functions";
import { registerPWA, unregisterAppSW } from "@/lib/pwa-register";
import { isFullAccessEmail } from "@/lib/admin-rbac";

export async function runHealthCheck() {
  const results: any = {
    ai: { status: "pending" },
    pwa: { status: "pending" },
    rbac: { status: "pending" },
    timestamp: new Date().toISOString()
  };

  // 1. Teste AI
  try {
    const aiResult = await pingAi({ data: { prompt: "Health check" } });
    results.ai = { status: "ok", ms: aiResult.ms, model: aiResult.model };
  } catch (e) {
    results.ai = { status: "error", message: e instanceof Error ? e.message : String(e) };
  }

  // 2. Teste PWA (Client side checks)
  if (typeof window !== "undefined") {
    results.pwa = {
      serviceWorker: "serviceWorker" in navigator,
      controller: !!navigator.serviceWorker?.controller,
      online: navigator.onLine
    };
  }

  // 3. Teste RBAC
  const testEmail = "neersoftwarebr@gmail.com";
  results.rbac = {
    email: testEmail,
    isFullAccess: isFullAccessEmail(testEmail)
  };

  return results;
}
