/**
 * Aviso fixo para usuários com acesso somente leitura (convite de afiliado).
 */
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Lock } from "lucide-react";
import { getMyAccess } from "@/lib/access.functions";
import { READ_ONLY_MESSAGE } from "@/lib/access";

export function useAccessMode() {
  const fetchAccess = useServerFn(getMyAccess);
  return useQuery({
    queryKey: ["my-access"],
    queryFn: () => fetchAccess({}),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function ReadOnlyBanner() {
  const { data } = useAccessMode();
  if (!data?.readOnly) return null;
  const expired = data.mode === "expired";
  return (
    <div className="mb-4 flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
      <div>
        <p className="font-medium">
          {expired ? "Acesso de convite expirado" : "Acesso somente leitura"}
        </p>
        <p className="text-muted-foreground">
          {expired
            ? "O período de 15 minutos do convite terminou. Assine um plano para liberar todas as funções."
            : READ_ONLY_MESSAGE}
          {data.accessEndsAt && !expired
            ? ` Válido até ${new Date(data.accessEndsAt).toLocaleTimeString("pt-BR")}.`
            : ""}
        </p>
      </div>
    </div>
  );
}
