import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useAuth } from "@/lib/mock-auth";
import { isFullAccessEmail } from "@/lib/admin-rbac";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { RefreshCw, ShieldCheck, Zap, Globe } from "lucide-react";
import { useState } from "react";
import { pingAi } from "@/lib/ai-ping.functions";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/admin/module-health")({
  component: ModuleHealthPage,
});

function ModuleHealthPage() {
  const { user } = useAuth();
  const router = useRouter();
  const isAdmin = user?.role === "admin" || (user && isFullAccessEmail(user.email));
  const [pinging, setPinging] = useState(false);
  const [cleaning, setCleaning] = useState(false);


  const testAi = async () => {
    setPinging(true);
    try {
      const res = await pingAi({ data: { prompt: "Health check" } });
      toast.success("IA respondendo!", { description: `Latência: ${res.ms}ms` });
    } catch (e: any) {
      toast.error("IA Offline", { description: e.message });
    } finally {
      setPinging(false);
    }
  };

  const forceClear = async () => {
    setCleaning(true);
    try {
      if (typeof window !== "undefined") {
        // 1. Unregister all SWs
        if ("serviceWorker" in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map(r => r.unregister()));
        }
        // 2. Clear all caches
        if ("caches" in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map(k => caches.delete(k)));
        }
        // 3. Clear auth storage
        Object.keys(localStorage)
          .filter(k => k.startsWith('sb-'))
          .forEach(k => localStorage.removeItem(k));
          
        toast.success("Cache e sessões limpos.");
        // Reload hard
        window.location.href = "/auth";
      }
    } catch (e: any) {
      toast.error("Falha ao limpar", { description: e.message });
      setCleaning(false);
    }
  };


  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Saúde dos Módulos</h1>
        <p className="text-muted-foreground">Status em tempo real da infraestrutura e integrações.</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Inteligência Artificial</CardTitle>
            <Zap className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">Lovable Gateway</div>
            <p className="text-xs text-muted-foreground">Pronto para uso</p>
            <Button 
              variant="outline" 
              size="sm" 
              className="mt-4 w-full gap-2" 
              onClick={testAi}
              disabled={pinging}
            >
              <RefreshCw className={`h-3 w-3 ${pinging ? 'animate-spin' : ''}`} />
              Testar Conexão
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">PWA & Cache</CardTitle>
            <ShieldCheck className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">Otimizado</div>
            <p className="text-xs text-muted-foreground">Autolimpeza ativa</p>
            <Button 
              variant="outline" 
              size="sm" 
              className="mt-4 w-full gap-2"
              onClick={forceClear}
              disabled={cleaning}
            >
              <RefreshCw className={`h-3 w-3 ${cleaning ? 'animate-spin' : ''}`} />
              Limpar Tudo & Logout
            </Button>

          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Controle de Acesso</CardTitle>
            <Globe className="h-4 w-4 text-blue-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">RBAC Ativo</div>
            <p className="text-xs text-muted-foreground">
              {isAdmin ? "Acesso total detectado" : "Acesso restrito"}
            </p>
            <div className="mt-4 text-xs font-mono bg-muted p-2 rounded">
              User: {user?.email}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
