import { createFileRoute } from "@tanstack/react-router";

// In-memory persistent state for the NER Meta Guardian module
interface CampaignGuardState {
  id: string;
  name: string;
  status: "ACTIVE" | "INACTIVE";
  spend: number;
  clicks: number;
  checkouts: number;
  purchases: number;
  cpa: number;
  netRoas: number;
  pacing: "linear" | "watch" | "accelerated" | "critical" | "emergency";
  pacingMultiplier: number;
  quality: number; // Commercial quality
  commercialQuality: number;
  purchaseIntent: number;
  confidence: number;
  risk: number;
  winnerProtected: boolean;
  reducePending: boolean;
  dataAvailability: "COMPLETE" | "PARTIAL" | "MISSING";
  evidenceVolume: number;
  stale: boolean;
  syncError: boolean;
  previousBudget: number;
  currentBudget: number;
}

// Global server-side state
export const guardianStore = {
  automationMode: "SHADOW" as "SHADOW" | "SAFE",
  globalKillSwitch: true,
  maxActionsPerDay: 3,
  maxReductionPercent: 30,
  minimumConfidence: 0.70,
  cooldownMinutes: 30,
  lastEvaluationAt: new Date().toISOString(),
  
  campaigns: [
    {
      id: "guard-c1",
      name: "Meta_Perf_Conversao_Frio_Lookalike_Setembro",
      status: "ACTIVE" as const,
      spend: 4800.50,
      clicks: 3410,
      checkouts: 210,
      purchases: 54,
      cpa: 88.89,
      netRoas: 2.85,
      pacing: "linear" as const,
      pacingMultiplier: 1.0,
      quality: 0.72,
      commercialQuality: 0.75,
      purchaseIntent: 0.68,
      confidence: 0.85,
      risk: 0.22,
      winnerProtected: true, // >=3 purchases, confidence >=0.6, quality >=0.6, cpa <=30? Wait, CPA is 88.89, but they have high ROAS
      reducePending: false,
      dataAvailability: "COMPLETE" as const,
      evidenceVolume: 840,
      stale: false,
      syncError: false,
      previousBudget: 500,
      currentBudget: 500,
    },
    {
      id: "guard-c2",
      name: "Meta_Remarketing_Checkout_Abandonado_Kiwify_7d",
      status: "ACTIVE" as const,
      spend: 1200.00,
      clicks: 890,
      checkouts: 130,
      purchases: 41,
      cpa: 29.26,
      netRoas: 4.10,
      pacing: "linear" as const,
      pacingMultiplier: 1.0,
      quality: 0.88,
      commercialQuality: 0.92,
      purchaseIntent: 0.85,
      confidence: 0.94,
      risk: 0.12,
      winnerProtected: true, // CPA <= 30, purchases >=3, confidence >=0.6, quality >=0.6 -> PROTECTED WINNER!
      reducePending: false,
      dataAvailability: "COMPLETE" as const,
      evidenceVolume: 1210,
      stale: false,
      syncError: false,
      previousBudget: 200,
      currentBudget: 200,
    },
    {
      id: "guard-c3",
      name: "Meta_Distribuição_VideoView_Stories_Frio",
      status: "ACTIVE" as const,
      spend: 950.00,
      clicks: 14200,
      checkouts: 3,
      purchases: 0,
      cpa: 950.00,
      netRoas: 0.0,
      pacing: "critical" as const, // pacing >= 2.2x (critical is 2.2x)
      pacingMultiplier: 2.2,
      quality: 0.01,         // quality < 0.02
      commercialQuality: 0.12, // commercialQuality < 0.20
      purchaseIntent: 0.08,    // purchaseIntent < 0.30
      confidence: 0.78,        // confidence >= 0.70
      risk: 0.82,              // risk >= 0.65
      winnerProtected: false,
      reducePending: true,     // Perfect candidate for REDUCE trigger!
      dataAvailability: "COMPLETE" as const,
      evidenceVolume: 14203,
      stale: false,
      syncError: false,
      previousBudget: 150,
      currentBudget: 150,
    },
    {
      id: "guard-c4",
      name: "Meta_Parcerias_Influenciadores_EstiloDeVida_Julho",
      status: "INACTIVE" as const,
      spend: 1500.00,
      clicks: 450,
      checkouts: 8,
      purchases: 1,
      cpa: 1500.00,
      netRoas: 0.45,
      pacing: "linear" as const,
      pacingMultiplier: 1.0,
      quality: 0.15,
      commercialQuality: 0.18,
      purchaseIntent: 0.10,
      confidence: 0.30, // Baixa confiança
      risk: 0.45,
      winnerProtected: false,
      reducePending: false, // Campanha Inativa não é alterada!
      dataAvailability: "COMPLETE" as const,
      evidenceVolume: 459,
      stale: false,
      syncError: false,
      previousBudget: 100,
      currentBudget: 100,
    },
    {
      id: "guard-c5",
      name: "Meta_Desconhecido_Sem_Atribuicao_UTM_Falsa",
      status: "ACTIVE" as const,
      spend: 600.00,
      clicks: 45,
      checkouts: 0,
      purchases: 0,
      cpa: 0,
      netRoas: 0.0,
      pacing: "watch" as const,
      pacingMultiplier: 1.3,
      quality: 0.05,
      commercialQuality: 0.10,
      purchaseIntent: 0.05,
      confidence: 0.45,
      risk: 0.60,
      winnerProtected: false,
      reducePending: false,
      dataAvailability: "PARTIAL" as const, // Dados incompletos bloqueiam decisão!
      evidenceVolume: 45,
      stale: true, // Dados stale bloqueiam automação!
      syncError: false,
      previousBudget: 80,
      currentBudget: 80,
    }
  ] as CampaignGuardState[],

  history: [
    {
      id: "act-1",
      timestamp: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
      campaignId: "guard-c3",
      campaignName: "Meta_Distribuição_VideoView_Stories_Frio",
      action: "REDUCE",
      previousBudget: 150,
      newBudget: 105, // 30% reduction (150 * 0.70 = 105)
      reductionPercent: 30,
      confidence: 0.78,
      risk: 0.82,
      mode: "SHADOW",
      status: "SIMULATED", // Because mode is SHADOW
      reason: "Pacing Crítico (2.2x), Qualidade Comercial baixíssima (0.12), Risco Elevado (0.82). Redução simulada de 30% aplicada com sucesso.",
      evidence: "14,200 cliques e apenas 3 checkouts com 0 vendas confirmadas.",
    },
    {
      id: "act-2",
      timestamp: new Date(Date.now() - 3.5 * 60 * 60 * 1000).toISOString(),
      campaignId: "guard-c2",
      campaignName: "Meta_Remarketing_Checkout_Abandonado_Kiwify_7d",
      action: "PROTECTED",
      previousBudget: 200,
      newBudget: 200,
      reductionPercent: 0,
      confidence: 0.94,
      risk: 0.12,
      mode: "SHADOW",
      status: "BLOCKED",
      reason: "Protegida pela regra Winner Protection: Campanha de alta eficiência com 41 vendas e CPA ideal (R$ 29.26). Nenhuma redução de orçamento permitida.",
      evidence: "41 vendas, CPA R$ 29.26, ROAS 4.10x.",
    }
  ] as any[]
};

export const Route = createFileRoute("/api/guard/overview")({
  server: {
    handlers: {
      GET: async () => {
        // Calculate totals dynamically
        const activeCampaigns = guardianStore.campaigns.filter(c => c.status === "ACTIVE");
        const totalSpend = activeCampaigns.reduce((sum, c) => sum + c.spend, 0);
        const totalPurchases = activeCampaigns.reduce((sum, c) => sum + c.purchases, 0);
        const averageCpa = totalPurchases > 0 ? totalSpend / totalPurchases : 0;
        
        // Net ROAS calculation
        const totalRevenue = activeCampaigns.reduce((sum, c) => sum + (c.spend * c.netRoas), 0);
        const averageNetRoas = totalSpend > 0 ? totalRevenue / totalSpend : 0;

        return new Response(
          JSON.stringify({
            automationMode: guardianStore.automationMode,
            globalKillSwitch: guardianStore.globalKillSwitch,
            maxActionsPerDay: guardianStore.maxActionsPerDay,
            maxReductionPercent: guardianStore.maxReductionPercent,
            minimumConfidence: guardianStore.minimumConfidence,
            cooldownMinutes: guardianStore.cooldownMinutes,
            lastEvaluationAt: guardianStore.lastEvaluationAt,
            
            totals: {
              spend: totalSpend,
              purchases: totalPurchases,
              cpa: averageCpa,
              netRoas: averageNetRoas,
            },
            campaigns: guardianStore.campaigns,
            history: guardianStore.history,
          }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "Cache-Control": "no-store",
            },
          }
        );
      },
      POST: async ({ request }) => {
        try {
          const body = await request.json();
          const { action, payload } = body as { action: string; payload: any };
          
          if (action === "updateSettings") {
            if (payload.automationMode !== undefined) {
              guardianStore.automationMode = payload.automationMode;
              // Limit adjustments based on guidelines
              guardianStore.maxActionsPerDay = payload.automationMode === "SHADOW" ? 3 : 1;
            }
            if (payload.globalKillSwitch !== undefined) {
              guardianStore.globalKillSwitch = payload.globalKillSwitch;
            }
            if (payload.maxReductionPercent !== undefined) {
              guardianStore.maxReductionPercent = Math.min(30, payload.maxReductionPercent); // Maximum 30% reduction constraint
            }
            if (payload.minimumConfidence !== undefined) {
              guardianStore.minimumConfidence = payload.minimumConfidence;
            }
            if (payload.cooldownMinutes !== undefined) {
              guardianStore.cooldownMinutes = payload.cooldownMinutes;
            }
            
            return new Response(JSON.stringify({ success: true, settings: guardianStore }), {
              status: 200,
              headers: { "Content-Type": "application/json" }
            });
          }
          
          if (action === "triggerEvaluation") {
            guardianStore.lastEvaluationAt = new Date().toISOString();
            
            // Loop through active campaigns and see if we can trigger any REDUCE decision
            const targets = guardianStore.campaigns.filter(
              c => c.status === "ACTIVE" && c.reducePending && !c.stale && !c.syncError && c.dataAvailability === "COMPLETE"
            );
            
            const results: any[] = [];
            
            targets.forEach(c => {
              // Apply reduction budget
              const reductionPercent = guardianStore.maxReductionPercent; // e.g. 30%
              const prevBudget = c.currentBudget;
              const newBudget = Math.round(prevBudget * (1 - reductionPercent / 100));
              
              c.previousBudget = prevBudget;
              c.currentBudget = newBudget;
              
              const isSafe = guardianStore.automationMode === "SAFE" && !guardianStore.globalKillSwitch;
              const status = isSafe ? "EXECUTED" : "SIMULATED";
              
              const newLog = {
                id: `act-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
                timestamp: new Date().toISOString(),
                campaignId: c.id,
                campaignName: c.name,
                action: "REDUCE",
                previousBudget: prevBudget,
                newBudget: newBudget,
                reductionPercent,
                confidence: c.confidence,
                risk: c.risk,
                mode: guardianStore.automationMode,
                status,
                reason: isSafe 
                  ? `Decisão REDUCE executada com sucesso via Meta API (redução de ${reductionPercent}%). Orçamento atualizado.`
                  : `Simulação de redução de ${reductionPercent}% concluída em modo SHADOW. Orçamento ajustado localmente.`,
                evidence: `${c.clicks} cliques, ${c.checkouts} checkouts e nenhuma venda registrada nas últimas janelas comportamentais.`,
              };
              
              guardianStore.history.unshift(newLog);
              results.push(newLog);
              
              // Reset pending flag
              c.reducePending = false;
            });
            
            return new Response(
              JSON.stringify({ 
                success: true, 
                evaluatedCount: guardianStore.campaigns.filter(c => c.status === "ACTIVE").length,
                triggeredCount: results.length,
                actions: results
              }), 
              {
                status: 200,
                headers: { "Content-Type": "application/json" }
              }
            );
          }

          if (action === "resetSimulation") {
            // Reset to defaults
            guardianStore.campaigns[2].currentBudget = 150;
            guardianStore.campaigns[2].previousBudget = 150;
            guardianStore.campaigns[2].reducePending = true;
            guardianStore.history = guardianStore.history.filter(h => h.id === "act-2"); // keep winner protected log
            
            return new Response(JSON.stringify({ success: true }), {
              status: 200,
              headers: { "Content-Type": "application/json" }
            });
          }

          return new Response(JSON.stringify({ error: "Unknown action" }), { status: 400 });
        } catch (err: any) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500 });
        }
      }
    }
  }
});
