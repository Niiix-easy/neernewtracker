import { createFileRoute } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { 
  ShieldCheck, 
  ShieldAlert, 
  Settings, 
  Play, 
  RefreshCw, 
  ListCollapse, 
  Activity, 
  TrendingUp, 
  Coins, 
  CheckCircle2, 
  XCircle, 
  AlertTriangle,
  FileText,
  Search,
  Sliders,
  ChevronDown,
  ChevronRight,
  Sparkles,
  Award
} from "lucide-react";
import { toast } from "sonner";
import { useCurrency } from "@/lib/currency";

export const Route = createFileRoute("/_authenticated/meta-guardian")({
  component: MetaGuardianComponent,
});

function MetaGuardianComponent() {
  const { formatBRL } = useCurrency();
  const [activeTab, setActiveTab] = useState<"overview" | "breakdown" | "calibration">("overview");
  
  // Guard server state
  const [loading, setLoading] = useState(true);
  const [runningLoop, setRunningLoop] = useState(false);
  const [resetting, setResetting] = useState(false);
  
  const [automationMode, setAutomationMode] = useState<"SHADOW" | "SAFE">("SHADOW");
  const [globalKillSwitch, setGlobalKillSwitch] = useState(true);
  const [maxActionsPerDay, setMaxActionsPerDay] = useState(3);
  const [maxReductionPercent, setMaxReductionPercent] = useState(30);
  const [minimumConfidence, setMinimumConfidence] = useState(0.70);
  const [cooldownMinutes, setCooldownMinutes] = useState(30);
  const [lastEvaluationAt, setLastEvaluationAt] = useState("");
  
  const [totals, setTotals] = useState({ spend: 0, purchases: 0, cpa: 0, netRoas: 0 });
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [breakdownData, setBreakdownData] = useState<any[]>([]);
  const [calibrationData, setCalibrationData] = useState<any>(null);
  
  // UI states
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedCampaigns, setExpandedCampaigns] = useState<Record<string, boolean>>({});
  const [expandedAdSets, setExpandedAdSets] = useState<Record<string, boolean>>({});
  const [expandedAds, setExpandedAds] = useState<Record<string, boolean>>({});

  // Fetch overview & breakdown & calibration data
  const fetchData = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      // 1. Overview & Settings
      const overviewRes = await fetch("/api/guard/overview");
      if (overviewRes.ok) {
        const data = await overviewRes.json();
        setAutomationMode(data.automationMode);
        setGlobalKillSwitch(data.globalKillSwitch);
        setMaxActionsPerDay(data.maxActionsPerDay);
        setMaxReductionPercent(data.maxReductionPercent);
        setMinimumConfidence(data.minimumConfidence);
        setCooldownMinutes(data.cooldownMinutes);
        setLastEvaluationAt(data.lastEvaluationAt);
        setTotals(data.totals);
        setCampaigns(data.campaigns);
        setHistory(data.history);
      }
      
      // 2. Breakdown Hierarchy
      const breakdownRes = await fetch("/api/guard/breakdown");
      if (breakdownRes.ok) {
        const data = await breakdownRes.json();
        setBreakdownData(data);
      }

      // 3. Calibration
      const calibrationRes = await fetch("/api/guard/calibration");
      if (calibrationRes.ok) {
        const data = await calibrationRes.json();
        setCalibrationData(data);
      }
    } catch (e) {
      console.error(e);
      toast.error("Erro ao carregar dados do NER Meta Guardian.");
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  // Handle setting updates
  const handleUpdateSettings = async (updates: any) => {
    try {
      const response = await fetch("/api/guard/overview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "updateSettings",
          payload: {
            ...updates
          }
        })
      });

      if (response.ok) {
        toast.success("Configurações do Guardian atualizadas com sucesso!");
        fetchData(true);
      } else {
        toast.error("Erro ao salvar configurações no servidor.");
      }
    } catch (e) {
      console.error(e);
      toast.error("Falha ao sincronizar configurações.");
    }
  };

  // Trigger evaluation loop
  const handleTriggerEvaluation = async () => {
    setRunningLoop(true);
    try {
      const response = await fetch("/api/guard/overview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "triggerEvaluation" })
      });

      if (response.ok) {
        const data = await response.json();
        if (data.triggeredCount > 0) {
          toast.success(`⚡ Loop concluído! ${data.triggeredCount} ações de redução geradas.`);
        } else {
          toast.info("Loop executado: Nenhuma campanha atendeu às condições de redução pendente.");
        }
        fetchData(true);
      } else {
        toast.error("Falha ao rodar loop de avaliação.");
      }
    } catch (e) {
      console.error(e);
      toast.error("Erro de comunicação no loop de segurança.");
    } finally {
      setRunningLoop(false);
    }
  };

  // Reset simulation state
  const handleResetSimulation = async () => {
    setResetting(true);
    try {
      const response = await fetch("/api/guard/overview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "resetSimulation" })
      });

      if (response.ok) {
        toast.success("Simulador restaurado ao estado original de treinamento!");
        fetchData(true);
      }
    } catch (e) {
      console.error(e);
      toast.error("Erro ao resetar simulação.");
    } finally {
      setResetting(false);
    }
  };

  const toggleCampaignExpand = (id: string) => {
    setExpandedCampaigns(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleAdSetExpand = (id: string) => {
    setExpandedAdSets(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleAdExpand = (id: string) => {
    setExpandedAds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const filteredCampaigns = campaigns.filter(c => 
    c.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="NER Meta Guardian"
        description="Módulo de automação de contingência, otimização de orçamentos e segurança em Shadow/Safe Mode para Meta Ads."
      />

      {/* Mode Bar / Quick Toggle Actions */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4 p-4 rounded-xl border border-primary/20 bg-primary/5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className={`p-2.5 rounded-lg shrink-0 ${globalKillSwitch ? "bg-rose-500/10 text-rose-500" : "bg-emerald-500/10 text-emerald-400"}`}>
            {globalKillSwitch ? <ShieldAlert className="h-6 w-6" /> : <ShieldCheck className="h-6 w-6" />}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm tracking-tight text-foreground">
                STATUS: {globalKillSwitch ? "KILL SWITCH ATIVO (TRAVADO)" : "MONITORAMENTO SEGURO ATIVO"}
              </span>
              <Badge variant={automationMode === "SAFE" ? "default" : "secondary"} className="font-mono text-[10px] font-bold uppercase">
                Modo {automationMode}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              {globalKillSwitch 
                ? "Automação bloqueada globalmente pelo Kill Switch de contingência." 
                : `Ajustes automáticos de orçamento permitidos com limite de redução máxima de 30% em modo ${automationMode}.`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button 
            size="sm" 
            variant="outline" 
            className="border-primary/20 text-primary hover:bg-primary/5 text-xs font-semibold h-9 cursor-pointer"
            onClick={handleResetSimulation}
            disabled={resetting}
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${resetting ? "animate-spin" : ""}`} />
            Resetar Simulação
          </Button>

          <Button 
            size="sm" 
            className="text-xs font-bold h-9 cursor-pointer"
            onClick={handleTriggerEvaluation}
            disabled={runningLoop}
          >
            <Play className={`h-3.5 w-3.5 mr-1.5 ${runningLoop ? "animate-pulse" : ""}`} />
            Simular Avaliação Guard (Janela 5m)
          </Button>
        </div>
      </div>

      {/* Tabs Layout */}
      <div className="flex border-b border-border/40 pb-px mb-1 overflow-x-auto whitespace-nowrap">
        <button
          onClick={() => setActiveTab("overview")}
          className={`px-4 py-2 text-sm font-semibold border-b-2 transition-all -mb-px relative cursor-pointer ${
            activeTab === "overview"
              ? "border-primary text-foreground font-bold"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          Visão Geral & Campanhas
        </button>
        <button
          onClick={() => setActiveTab("breakdown")}
          className={`px-4 py-2 text-sm font-semibold border-b-2 transition-all -mb-px relative cursor-pointer ${
            activeTab === "breakdown"
              ? "border-primary text-foreground font-bold"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          Hierarquia de Breakdown (UTM)
        </button>
        <button
          onClick={() => setActiveTab("calibration")}
          className={`px-4 py-2 text-sm font-semibold border-b-2 transition-all -mb-px relative cursor-pointer ${
            activeTab === "calibration"
              ? "border-primary text-foreground font-bold"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          Calibração em Shadow (ML)
        </button>
      </div>

      {loading ? (
        <div className="flex flex-col items-center justify-center py-20 gap-3">
          <RefreshCw className="h-8 w-8 text-primary animate-spin" />
          <p className="text-xs text-muted-foreground font-mono">Carregando parâmetros do Meta Guardian...</p>
        </div>
      ) : (
        <>
          {activeTab === "overview" && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              
              {/* Left Side: Parameters, Configuration & State */}
              <div className="lg:col-span-1 space-y-6">
                <Card className="border-border/40 bg-card/40">
                  <CardHeader>
                    <div className="flex items-center gap-2">
                      <Sliders className="h-4 w-4 text-primary" />
                      <CardTitle className="text-sm font-bold tracking-tight">Portões de Decisão (Settings)</CardTitle>
                    </div>
                    <CardDescription className="text-xs">
                      Limites rígidos e salvaguardas reguladoras da automação de orçamento.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    
                    {/* Kill Switch Toggle */}
                    <div className="flex items-center justify-between p-3 rounded-lg border border-border/60 bg-muted/20">
                      <div className="space-y-0.5">
                        <Label htmlFor="kill-switch" className="text-xs font-bold text-foreground">Global Kill Switch</Label>
                        <p className="text-[10px] text-muted-foreground leading-snug">
                          Bloqueia instantaneamente qualquer envio de orçamentos remotos.
                        </p>
                      </div>
                      <Switch 
                        id="kill-switch" 
                        checked={globalKillSwitch} 
                        onCheckedChange={(checked) => {
                          setGlobalKillSwitch(checked);
                          handleUpdateSettings({ globalKillSwitch: checked });
                        }}
                      />
                    </div>

                    {/* Automation Mode Selection */}
                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold text-foreground">Modo de Automação</Label>
                      <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg border border-border/80 bg-background h-9">
                        <button
                          type="button"
                          onClick={() => {
                            setAutomationMode("SHADOW");
                            handleUpdateSettings({ automationMode: "SHADOW" });
                          }}
                          className={`rounded text-[10px] font-bold transition-all flex items-center justify-center cursor-pointer ${
                            automationMode === "SHADOW"
                              ? "bg-primary/15 text-primary border border-primary/20 shadow-sm"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          Shadow (Simulado)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAutomationMode("SAFE");
                            handleUpdateSettings({ automationMode: "SAFE" });
                          }}
                          className={`rounded text-[10px] font-bold transition-all flex items-center justify-center cursor-pointer ${
                            automationMode === "SAFE"
                              ? "bg-primary/15 text-primary border border-primary/20 shadow-sm"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          Safe (Em Produção)
                        </button>
                      </div>
                    </div>

                    {/* Action limits */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase text-muted-foreground">Max Ações Diárias</Label>
                        <Input 
                          type="number" 
                          disabled
                          value={automationMode === "SAFE" ? 1 : 3}
                          className="h-9 font-mono text-xs text-center bg-muted/40 text-muted-foreground font-semibold"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase text-muted-foreground">Redução Máxima</Label>
                        <div className="relative">
                          <Input 
                            type="number"
                            max={30}
                            value={maxReductionPercent}
                            onChange={(e) => {
                              const val = Math.min(30, parseInt(e.target.value) || 0);
                              setMaxReductionPercent(val);
                            }}
                            onBlur={() => handleUpdateSettings({ maxReductionPercent })}
                            className="h-9 font-mono text-xs text-center pr-6"
                          />
                          <span className="absolute right-2.5 top-2 text-xs text-muted-foreground font-semibold">%</span>
                        </div>
                      </div>
                    </div>

                    {/* Minimum Confidence and Cooldown */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase text-muted-foreground">Confiança Mínima</Label>
                        <Input 
                          type="number"
                          step="0.05"
                          min="0.5"
                          max="1.0"
                          value={minimumConfidence}
                          onChange={(e) => setMinimumConfidence(parseFloat(e.target.value) || 0.70)}
                          onBlur={() => handleUpdateSettings({ minimumConfidence })}
                          className="h-9 font-mono text-xs text-center"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-bold uppercase text-muted-foreground">Cooldown (Minutos)</Label>
                        <Input 
                          type="number"
                          value={cooldownMinutes}
                          onChange={(e) => setCooldownMinutes(parseInt(e.target.value) || 30)}
                          onBlur={() => handleUpdateSettings({ cooldownMinutes })}
                          className="h-9 font-mono text-xs text-center"
                        />
                      </div>
                    </div>

                    <div className="p-3 rounded-lg border border-amber-500/10 bg-amber-500/5 text-[10px] text-amber-500 leading-relaxed space-y-1">
                      <h5 className="font-bold flex items-center gap-1">
                        <AlertTriangle className="h-3 w-3" />
                        Critérios Regulatórios do Gate
                      </h5>
                      <p>
                        Ações automáticas de redução orçamentária exigem Modo SAFE habilitado, Kill Switch desativado, Confiança &ge; {minimumConfidence * 100}%, Risco &ge; 65%, janela de cooldown livre e limite diário disponível.
                      </p>
                    </div>

                  </CardContent>
                </Card>

                {/* Automation Log Checklist */}
                <Card className="border-border/40 bg-card/40">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Checklist de Execução de Contingência</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2.5">
                    <div className="flex items-start gap-2.5 text-xs">
                      <div className="p-0.5 rounded bg-primary/20 text-primary shrink-0">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </div>
                      <span>LOW_EVIDENCE nunca sofre redução (Redução Bloqueada)</span>
                    </div>
                    <div className="flex items-start gap-2.5 text-xs">
                      <div className="p-0.5 rounded bg-primary/20 text-primary shrink-0">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </div>
                      <span>Campanhas marcadas em WINNER nunca sofrem redução (Winner Protection)</span>
                    </div>
                    <div className="flex items-start gap-2.5 text-xs">
                      <div className="p-0.5 rounded bg-primary/20 text-primary shrink-0">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </div>
                      <span>Erros de sincronização ou dados STALE bloqueiam decisões de investimento</span>
                    </div>
                    <div className="flex items-start gap-2.5 text-xs">
                      <div className="p-0.5 rounded bg-primary/20 text-primary shrink-0">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </div>
                      <span>Não há aumentos de orçamento automáticos na V1 (Somente reduções)</span>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Right Side: Campaigns Monitor, Totals Cards and Real-time Log */}
              <div className="lg:col-span-2 space-y-6">
                
                {/* Micro Stats Row */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <Card className="border-border/30 bg-card/20 p-4">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">Gasto Total Ativo</span>
                    <span className="text-lg font-bold font-mono text-foreground block mt-1">{formatBRL(totals.spend)}</span>
                  </Card>
                  <Card className="border-border/30 bg-card/20 p-4">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">Pedidos PAID</span>
                    <span className="text-lg font-bold font-mono text-primary block mt-1">{totals.purchases} orders</span>
                  </Card>
                  <Card className="border-border/30 bg-card/20 p-4">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">CPA Médio (PAID)</span>
                    <span className="text-lg font-bold font-mono text-amber-500 block mt-1">{formatBRL(totals.cpa)}</span>
                  </Card>
                  <Card className="border-border/30 bg-card/20 p-4">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">Net ROAS Médio</span>
                    <span className={`text-lg font-bold font-mono block mt-1 ${totals.netRoas >= 2 ? "text-emerald-400" : "text-rose-400"}`}>
                      {totals.netRoas.toFixed(2)}x
                    </span>
                  </Card>
                </div>

                {/* Campaigns Dashboard list */}
                <Card className="border-border/40 bg-card/40">
                  <CardHeader className="pb-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div>
                      <CardTitle className="text-sm font-bold tracking-tight">Monitor de Orçamento das Campanhas</CardTitle>
                      <CardDescription className="text-xs">
                        Dados consolidados com atribuição baseada em Order.status = PAID.
                      </CardDescription>
                    </div>

                    <div className="relative w-full md:w-60">
                      <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="Buscar campanhas..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="pl-9 h-9 text-xs"
                      />
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-border/60 text-muted-foreground font-semibold">
                            <th className="py-2.5">Campanha</th>
                            <th className="py-2.5 text-center">Gasto</th>
                            <th className="py-2.5 text-center">PAID Orders</th>
                            <th className="py-2.5 text-center">Net ROAS</th>
                            <th className="py-2.5 text-center">CPA</th>
                            <th className="py-2.5 text-center">Qualidade</th>
                            <th className="py-2.5 text-center">Pacing</th>
                            <th className="py-2.5 text-right">Status Guard</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/20 font-medium">
                          {filteredCampaigns.map(c => {
                            const isProtected = c.winnerProtected;
                            const isPending = c.reducePending;
                            const isInactive = c.status === "INACTIVE";
                            const hasBlocker = c.stale || c.syncError || c.dataAvailability !== "COMPLETE";

                            return (
                              <tr key={c.id} className="hover:bg-muted/10 transition-colors">
                                <td className="py-3.5 pr-2">
                                  <div className="space-y-0.5 max-w-[200px]">
                                    <span className="font-bold text-foreground block truncate" title={c.name}>{c.name}</span>
                                    <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
                                      <span className="font-mono">ID: {c.id}</span>
                                      <span>•</span>
                                      <span className={c.status === "ACTIVE" ? "text-emerald-500 font-semibold" : "text-muted-foreground"}>
                                        {c.status === "ACTIVE" ? "Ativa" : "Inativa"}
                                      </span>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3.5 text-center font-mono">{formatBRL(c.spend)}</td>
                                <td className="py-3.5 text-center font-mono">{c.purchases}</td>
                                <td className="py-3.5 text-center font-mono">
                                  <span className={c.netRoas >= 2 ? "text-emerald-400" : "text-rose-400"}>
                                    {c.netRoas.toFixed(2)}x
                                  </span>
                                </td>
                                <td className="py-3.5 text-center font-mono">{c.purchases > 0 ? formatBRL(c.cpa) : "R$ 0,00"}</td>
                                <td className="py-3.5 text-center font-mono">
                                  <span className={c.quality >= 0.60 ? "text-emerald-400 font-bold" : c.quality < 0.20 ? "text-rose-400" : "text-foreground"}>
                                    {(c.quality * 100).toFixed(0)}%
                                  </span>
                                </td>
                                <td className="py-3.5 text-center">
                                  <Badge variant="outline" className={`font-mono text-[9px] py-0 ${
                                    c.pacing === "critical" || c.pacing === "emergency"
                                      ? "border-rose-500/30 text-rose-400 bg-rose-500/5"
                                      : c.pacing === "watch"
                                      ? "border-amber-500/30 text-amber-500 bg-amber-500/5"
                                      : "border-blue-500/30 text-blue-400 bg-blue-500/5"
                                  }`}>
                                    {c.pacing.toUpperCase()} ({c.pacingMultiplier.toFixed(1)}x)
                                  </Badge>
                                </td>
                                <td className="py-3.5 text-right">
                                  {isInactive && (
                                    <Badge variant="outline" className="text-[10px] text-muted-foreground border-border/50">
                                      Inativa
                                    </Badge>
                                  )}
                                  {!isInactive && isProtected && (
                                    <Badge className="text-[9px] bg-emerald-500 hover:bg-emerald-600 font-bold text-white uppercase tracking-wider animate-pulse">
                                      🛡️ WINNER
                                    </Badge>
                                  )}
                                  {!isInactive && !isProtected && isPending && (
                                    <Badge className="text-[9px] bg-rose-500 hover:bg-rose-600 font-bold text-white uppercase tracking-wider animate-bounce">
                                      🚨 PENDING REDUCE
                                    </Badge>
                                  )}
                                  {!isInactive && !isProtected && !isPending && hasBlocker && (
                                    <Badge variant="destructive" className="text-[9px] font-bold uppercase">
                                      ⚠️ BLOCKED
                                    </Badge>
                                  )}
                                  {!isInactive && !isProtected && !isPending && !hasBlocker && (
                                    <Badge variant="outline" className="text-[9px] font-bold text-muted-foreground">
                                      Seguro
                                    </Badge>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>

                {/* Audit & Decisions History Log */}
                <Card className="border-border/40 bg-card/40">
                  <CardHeader>
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-primary" />
                      <CardTitle className="text-sm font-bold tracking-tight">Registro de Decisões e Histórico do Guard</CardTitle>
                    </div>
                    <CardDescription className="text-xs">
                      Auditoria completa das intervenções simuladas em Shadow e reduções em Safe.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {history.length === 0 ? (
                      <p className="text-xs text-muted-foreground font-mono text-center py-6">Nenhum histórico registrado.</p>
                    ) : (
                      <div className="space-y-3.5">
                        {history.map((log) => {
                          const isSimulated = log.status === "SIMULATED";
                          const isBlocked = log.status === "BLOCKED";
                          const isExecuted = log.status === "EXECUTED";

                          return (
                            <div 
                              key={log.id} 
                              className={`p-3.5 rounded-xl border flex flex-col gap-2.5 transition-all duration-300 ${
                                isBlocked 
                                  ? "border-emerald-500/25 bg-emerald-500/[0.02]" 
                                  : isExecuted
                                  ? "border-indigo-500/30 bg-indigo-500/[0.02]"
                                  : "border-border/10 bg-muted/5 hover:bg-muted/10"
                              }`}
                            >
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                <div className="flex items-center gap-2.5">
                                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border tracking-wide font-mono uppercase ${
                                    log.action === "REDUCE" 
                                      ? "bg-rose-500/10 border-rose-500/20 text-rose-400" 
                                      : "bg-emerald-500/10 border-emerald-500/20 text-emerald-400"
                                  }`}>
                                    {log.action}
                                  </span>
                                  <h4 className="text-xs font-bold text-foreground">{log.campaignName}</h4>
                                </div>
                                <span className="text-[10px] font-mono text-muted-foreground">
                                  ⏰ {new Date(log.timestamp).toLocaleString("pt-BR")}
                                </span>
                              </div>

                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px] font-mono bg-background/50 p-2 rounded border border-border/5">
                                <div>
                                  <span className="text-muted-foreground block uppercase">Orçamento Antigo</span>
                                  <span className="font-bold text-foreground block mt-0.5">{formatBRL(log.previousBudget)}/dia</span>
                                </div>
                                <div>
                                  <span className="text-muted-foreground block uppercase">Orçamento Novo</span>
                                  <span className="font-bold text-primary block mt-0.5">{formatBRL(log.newBudget)}/dia</span>
                                </div>
                                <div>
                                  <span className="text-muted-foreground block uppercase">Redução (%)</span>
                                  <span className="font-bold text-rose-400 block mt-0.5">-{log.reductionPercent}%</span>
                                </div>
                                <div>
                                  <span className="text-muted-foreground block uppercase">Status de Envio</span>
                                  <Badge className={`text-[9px] h-4.5 px-1.5 uppercase font-bold mt-0.5 ${
                                    isBlocked 
                                      ? "bg-emerald-500 text-white" 
                                      : isExecuted 
                                      ? "bg-indigo-500 text-white" 
                                      : "bg-amber-500 text-black font-extrabold"
                                  }`}>
                                    {log.status}
                                  </Badge>
                                </div>
                              </div>

                              <div className="text-xs space-y-1">
                                <p className="text-foreground leading-relaxed">
                                  <strong>Motivo:</strong> {log.reason}
                                </p>
                                <p className="text-muted-foreground text-[11px] leading-relaxed">
                                  <strong>Evidência Operacional (Volume):</strong> {log.evidence}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </CardContent>
                </Card>

              </div>

            </div>
          )}

          {activeTab === "breakdown" && (
            <Card className="border-border/40 bg-card/40">
              <CardHeader>
                <div className="flex items-center gap-2">
                  <ListCollapse className="h-4 w-4 text-primary" />
                  <CardTitle className="text-sm font-bold tracking-tight">Estrutura de Atribuição Hierárquica</CardTitle>
                </div>
                <CardDescription className="text-xs">
                  Aprofundamento granular em Campaign &rarr; AdSet &rarr; Ad &rarr; UTM. Gastos são exibidos como "N/D" (Não Disponível) onde a consistência da atribuição granular estiver comprometida.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                
                <div className="space-y-3.5">
                  {breakdownData.map((campaign) => {
                    const isCampExpanded = !!expandedCampaigns[campaign.id];
                    
                    return (
                      <div key={campaign.id} className="border border-border/10 rounded-xl bg-background/50 overflow-hidden">
                        
                        {/* Campaign Row */}
                        <div 
                          className="p-4 flex items-center justify-between gap-4 bg-muted/20 hover:bg-muted/40 cursor-pointer transition-colors"
                          onClick={() => toggleCampaignExpand(campaign.id)}
                        >
                          <div className="flex items-center gap-2.5">
                            {isCampExpanded ? <ChevronDown className="h-4 w-4 text-primary" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
                            <span className="text-xs font-bold text-foreground truncate max-w-sm sm:max-w-md">{campaign.name}</span>
                            <Badge variant="outline" className="font-mono text-[9px] py-0">CAMPAINHA</Badge>
                          </div>
                          
                          <div className="flex items-center gap-4 text-xs font-mono">
                            <div>
                              <span className="text-muted-foreground mr-1.5 text-[10px]">GASTO:</span>
                              <span className="font-bold text-foreground">{formatBRL(campaign.spend)}</span>
                            </div>
                            <div className="hidden sm:block">
                              <span className="text-muted-foreground mr-1.5 text-[10px]">PAID VENDAS:</span>
                              <span className="font-bold text-primary">{campaign.purchases}</span>
                            </div>
                            <div>
                              <span className="text-muted-foreground mr-1.5 text-[10px]">DATA:</span>
                              <Badge variant="outline" className="text-[10px] text-emerald-400 border-emerald-500/20 py-0">{campaign.dataAvailability}</Badge>
                            </div>
                          </div>
                        </div>

                        {/* Campaign Children (AdSets) */}
                        {isCampExpanded && (
                          <div className="pl-4 divide-y divide-border/10 border-t border-border/10">
                            {campaign.adSets.map((adSet: any) => {
                              const isAdSetExpanded = !!expandedAdSets[adSet.id];
                              
                              return (
                                <div key={adSet.id} className="bg-background/20">
                                  
                                  {/* AdSet Row */}
                                  <div 
                                    className="p-3 flex items-center justify-between gap-4 hover:bg-muted/20 cursor-pointer transition-colors"
                                    onClick={() => toggleAdSetExpand(adSet.id)}
                                  >
                                    <div className="flex items-center gap-2">
                                      {isAdSetExpanded ? <ChevronDown className="h-3.5 w-3.5 text-primary" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
                                      <span className="text-xs font-semibold text-foreground/90 truncate max-w-sm">{adSet.name}</span>
                                      <Badge variant="outline" className="font-mono text-[8px] py-0 text-muted-foreground border-border/50">ADSET</Badge>
                                    </div>
                                    
                                    <div className="flex items-center gap-4 text-xs font-mono">
                                      <div>
                                        <span className="text-muted-foreground mr-1 text-[10px]">GASTO:</span>
                                        <span className="font-semibold text-foreground">{formatBRL(adSet.spend)}</span>
                                      </div>
                                      <div>
                                        <span className="text-muted-foreground mr-1 text-[10px]">VENDAS:</span>
                                        <span className="font-semibold text-primary">{adSet.purchases}</span>
                                      </div>
                                    </div>
                                  </div>

                                  {/* AdSet Children (Ads) */}
                                  {isAdSetExpanded && (
                                    <div className="pl-6 divide-y divide-border/5 bg-background/10">
                                      {adSet.ads.map((ad: any) => {
                                        const isAdExpanded = !!expandedAds[ad.id];
                                        
                                        return (
                                          <div key={ad.id}>
                                            {/* Ad Row */}
                                            <div 
                                              className="p-2.5 flex items-center justify-between gap-4 hover:bg-muted/10 cursor-pointer transition-colors"
                                              onClick={() => toggleAdExpand(ad.id)}
                                            >
                                              <div className="flex items-center gap-1.5">
                                                {isAdExpanded ? <ChevronDown className="h-3 w-3 text-primary" /> : <ChevronRight className="h-3 w-3 text-muted-foreground" />}
                                                <span className="text-[11px] font-medium text-muted-foreground truncate max-w-xs">{ad.name}</span>
                                                <Badge variant="outline" className="font-mono text-[8px] py-0 text-muted-foreground border-border/50">AD</Badge>
                                              </div>
                                              <div className="flex items-center gap-4 text-xs font-mono">
                                                <div>
                                                  <span className="text-muted-foreground mr-1 text-[10px]">GASTO:</span>
                                                  <span className="font-medium text-foreground">{formatBRL(ad.spend)}</span>
                                                </div>
                                              </div>
                                            </div>

                                            {/* Ad Children (UTMs) */}
                                            {isAdExpanded && (
                                              <div className="pl-6 pr-4 py-2 bg-muted/10 border-l border-border/40 space-y-2">
                                                <h6 className="text-[10px] font-bold uppercase text-muted-foreground tracking-wider flex items-center gap-1">
                                                  <span>🔗 Parâmetros de Rastreio UTM Atribuídos</span>
                                                </h6>
                                                
                                                {ad.utms.map((utm: any, utmIdx: number) => {
                                                  const isND = utm.spend === "N/D";
                                                  
                                                  return (
                                                    <div 
                                                      key={utmIdx} 
                                                      className="p-2.5 rounded-lg border border-border/10 bg-background/50 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 text-xs"
                                                    >
                                                      <div className="font-mono space-y-1 shrink-0">
                                                        <div className="flex items-center gap-1.5">
                                                          <span className="text-muted-foreground">Source:</span>
                                                          <span className="text-foreground font-semibold">{utm.utmSource}</span>
                                                        </div>
                                                        <div className="flex items-center gap-1.5">
                                                          <span className="text-muted-foreground">Medium:</span>
                                                          <span className="text-foreground font-semibold">{utm.utmMedium}</span>
                                                        </div>
                                                        <div className="flex items-center gap-1.5">
                                                          <span className="text-muted-foreground">Campaign:</span>
                                                          <span className="text-primary font-bold">{utm.utmCampaign}</span>
                                                        </div>
                                                      </div>

                                                      <div className="grid grid-cols-3 gap-4 text-xs font-mono text-right shrink-0">
                                                        <div>
                                                          <span className="text-[10px] text-muted-foreground block uppercase">Gasto Atribuído</span>
                                                          <span className={`font-bold block mt-0.5 ${isND ? "text-rose-400 font-extrabold" : "text-foreground"}`}>
                                                            {isND ? "N/D (Não Confiável)" : formatBRL(parseFloat(utm.spend))}
                                                          </span>
                                                        </div>
                                                        <div>
                                                          <span className="text-[10px] text-muted-foreground block uppercase">Vendas PAID</span>
                                                          <span className="font-bold text-primary block mt-0.5">{utm.purchases}</span>
                                                        </div>
                                                        <div>
                                                          <span className="text-[10px] text-muted-foreground block uppercase">Volume Evidência</span>
                                                          <span className="font-bold text-amber-500 block mt-0.5">{utm.evidenceVolume}</span>
                                                        </div>
                                                      </div>
                                                    </div>
                                                  );
                                                })}
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}

                                </div>
                              );
                            })}
                          </div>
                        )}

                      </div>
                    );
                  })}
                </div>

              </CardContent>
            </Card>
          )}

          {activeTab === "calibration" && (
            <div className="space-y-6">
              
              {/* Timeline Overview */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <Card className="border-border/40 bg-card/40">
                  <CardHeader className="pb-2">
                    <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">Janela de Treinamento</span>
                    <CardTitle className="text-base font-bold text-foreground mt-0.5">21 Dias Completos</CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-muted-foreground leading-relaxed">
                    Sincronização histórica completa para isolar comportamentos de compra consistentes e estabelecer pesos padrão.
                  </CardContent>
                </Card>

                <Card className="border-border/40 bg-card/40">
                  <CardHeader className="pb-2">
                    <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">Janela de Validação</span>
                    <CardTitle className="text-base font-bold text-foreground mt-0.5">9 Dias Posteriores</CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-muted-foreground leading-relaxed">
                    Ajuste fino de pesos comportamentais para evitar overfitting de sinais publicitários temporários.
                  </CardContent>
                </Card>

                <Card className="border-border/40 bg-card/40">
                  <CardHeader className="pb-2">
                    <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">Dataset Mínimo Exigido</span>
                    <CardTitle className="text-base font-bold text-foreground mt-0.5">500 Sessões / 20 Buyers</CardTitle>
                  </CardHeader>
                  <CardContent className="text-xs text-muted-foreground leading-relaxed">
                    {calibrationData?.datasetRequirements?.requirementPassed ? (
                      <span className="text-emerald-400 font-bold flex items-center gap-1 mt-1">
                        <CheckCircle2 className="h-4 w-4" /> REQUISITO PASSOU ({calibrationData?.datasetRequirements?.actualSessions} sessões, {calibrationData?.datasetRequirements?.actualBuyers} compradores)
                      </span>
                    ) : (
                      <span className="text-rose-400 font-bold">REQUISITOS NÃO ALCANÇADOS</span>
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* Calibration Weights Table */}
              <Card className="border-border/40 bg-card/40">
                <CardHeader>
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-primary" />
                    <CardTitle className="text-sm font-bold tracking-tight">Sinais Preditivos e Combinação de Pesos (ML + Manual)</CardTitle>
                  </div>
                  <CardDescription className="text-xs">
                    Regra rigorosa de calibração: Sinais raros são desconsiderados (requerem &ge; 30 sessões com evento e &ge; 5 compradores). Os pesos aprendidos de ML são limitados a &plusmn;20% do manual e combinados em 75% Manual + 25% Aprendido.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-border/60 text-muted-foreground font-semibold">
                          <th className="py-2.5">Sinal Comportamental</th>
                          <th className="py-2.5 text-center">Sessões Totais</th>
                          <th className="py-2.5 text-center">Compradores</th>
                          <th className="py-2.5 text-center">Filtro Sinal Raro</th>
                          <th className="py-2.5 text-center">Peso Manual (75%)</th>
                          <th className="py-2.5 text-center">Peso Aprendido (25%)</th>
                          <th className="py-2.5 text-center">Variação ML Limitada</th>
                          <th className="py-2.5 text-right">Peso Final Sincronizado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/10 font-medium">
                        {calibrationData?.weights?.map((weight: any, i: number) => {
                          const isRare = weight.rareSignal;
                          
                          return (
                            <tr key={i} className="hover:bg-muted/5 transition-colors">
                              <td className="py-3">
                                <span className="font-bold text-foreground">{weight.signalName}</span>
                              </td>
                              <td className="py-3 text-center font-mono">{weight.sessionsCount}</td>
                              <td className="py-3 text-center font-mono">{weight.buyersCount}</td>
                              <td className="py-3 text-center">
                                {isRare ? (
                                  <Badge variant="destructive" className="text-[9px] font-bold py-0">⚠️ RARO (BLOQUEADO)</Badge>
                                ) : (
                                  <Badge variant="outline" className="text-[9px] text-emerald-400 border-emerald-500/20 py-0">VALIDADO</Badge>
                                )}
                              </td>
                              <td className="py-3 text-center font-mono text-muted-foreground">{(weight.manualWeight * 100).toFixed(1)}%</td>
                              <td className="py-3 text-center font-mono text-muted-foreground">{(weight.learnedWeight * 100).toFixed(1)}%</td>
                              <td className="py-3 text-center font-mono">
                                <span className={weight.delta.includes("-") ? "text-rose-400" : weight.delta.includes("+") ? "text-emerald-400" : "text-muted-foreground"}>
                                  {weight.delta}
                                </span>
                              </td>
                              <td className="py-3 text-right font-mono font-bold text-primary">
                                {(weight.combinedWeight * 100).toFixed(3)}%
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="mt-4 p-3.5 rounded-lg border border-border/10 bg-muted/5 text-xs text-muted-foreground leading-relaxed space-y-2">
                    <h5 className="font-bold text-foreground flex items-center gap-1">
                      <Award className="h-3.5 w-3.5 text-primary" />
                      Status da Calibração Shadow
                    </h5>
                    <p>
                      O status de calibração atual está no modo **SHADOW_TRAINING**. A marcação **READY_FOR_REVIEW** está habilitada, indicando que os pesos aprendidos estão prontos para auditoria de tráfego, mas não serão aplicados diretamente à produção sem aprovação ou intervenção manual (Conforme regras estritas de congelamento de arquitetura).
                    </p>
                  </div>
                </CardContent>
              </Card>

            </div>
          )}
        </>
      )}

    </div>
  );
}
