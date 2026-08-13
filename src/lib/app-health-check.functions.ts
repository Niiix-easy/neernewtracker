import { createServerFn } from "@tanstack/react-start";
import { pingAi } from "@/lib/ai-ping.functions";
import { isFullAccessEmail } from "@/lib/admin-rbac";


export const runHealthCheck = createServerFn({ method: "GET" })
  .handler(async () => {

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
    results.pwa = { status: "server_ok" };


  // 3. Teste RBAC
  const testEmail = "neernewsoftwarebr@gmail.com";
  results.rbac = {
    email: testEmail,
    isFullAccess: isFullAccessEmail(testEmail)
  };

  return results;
  });

