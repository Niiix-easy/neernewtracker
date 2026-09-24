import { useState, useMemo, useEffect } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCurrency } from "@/lib/currency";
import { downloadCsvStream, toCsvStream, type CsvColumn } from "@/lib/csv";
import { toast } from "sonner";
import { 
  Plus, 
  Search, 
  TrendingUp, 
  MousePointerClick, 
  Sparkles, 
  Info,
  CheckCircle2,
  XCircle,
  Play,
  Check,
  Award,
  Activity,
  Download,
  Upload,
  Tag,
  Calendar,
  ArrowUpDown,
  AlertTriangle
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
  AreaChart,
  Area
} from "recharts";

interface TrackerItem {
  id: string;
  name: string;
  platform: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  clicks: number;
  conversions: number;
  spend: number;
  revenue: number;
  completed: boolean;
  category: string; // e.g. "Work", "Personal", "Health", "Performance"
  priority: "Low" | "Medium" | "High";
  dueDate?: string; // Optional due date for tasks
  notes?: string;   // Optional context/notes
  completedAt?: string; // Optional completion date
  recurring?: "none" | "daily" | "weekly" | "monthly"; // Optional recurrence type
  createdAt: string;
}

const INITIAL_TRACKERS: TrackerItem[] = [
  {
    id: "tr-1",
    name: "Lançamento Produto Perpétuo - Vídeo 01",
    platform: "Meta Ads",
    utmSource: "facebook",
    utmMedium: "cpc",
    utmCampaign: "perf-v1-leads",
    clicks: 1420,
    conversions: 84,
    spend: 1200.00,
    revenue: 4116.00,
    completed: false,
    category: "Work",
    priority: "High",
    dueDate: "2026-10-05",
    notes: "Otimizar criativos com foco no público morno de remarketing e analisar CTR.",
    createdAt: "2026-09-20T10:00:00Z",
  },
  {
    id: "tr-2",
    name: "Campanha Distribuição Conteúdo Quente",
    platform: "Google Ads",
    utmSource: "google",
    utmMedium: "search",
    utmCampaign: "brand-keywords",
    clicks: 890,
    conversions: 42,
    spend: 450.00,
    revenue: 1890.00,
    completed: false,
    category: "Personal",
    priority: "Low",
    dueDate: "2026-09-30",
    notes: "Campanha focada em termos de busca institucionais para proteção de marca.",
    createdAt: "2026-09-21T14:30:00Z",
  },
  {
    id: "tr-3",
    name: "Remarketing Público Geral - Checkout Aberto",
    platform: "Meta Ads",
    utmSource: "instagram",
    utmMedium: "stories",
    utmCampaign: "rmkt-checkout",
    clicks: 610,
    conversions: 98,
    spend: 950.00,
    revenue: 5880.00,
    completed: true,
    category: "Health",
    priority: "Medium",
    dueDate: "2026-09-25",
    notes: "Remarketing focado em quem iniciou checkout nos últimos 7 dias.",
    completedAt: "2026-09-22T16:00:00Z",
    createdAt: "2026-09-18T08:15:00Z",
  },
  {
    id: "tr-4",
    name: "Parceria Influenciador Estilo de Vida",
    platform: "TikTok Ads",
    utmSource: "tiktok",
    utmMedium: "influencer",
    utmCampaign: "lifestyle-fit",
    clicks: 2300,
    conversions: 110,
    spend: 1500.00,
    revenue: 3300.00,
    completed: false,
    category: "Work",
    priority: "High",
    dueDate: "2026-10-12",
    notes: "Garantir postagem de cupom exclusivo no link da bio do criador.",
    createdAt: "2026-09-19T11:45:00Z",
  },
  {
    id: "tr-5",
    name: "Google Shopping Recorrente - Termos Gerais",
    platform: "Google Ads",
    utmSource: "google",
    utmMedium: "shopping",
    utmCampaign: "gp-shop-all",
    clicks: 1200,
    conversions: 55,
    spend: 800.00,
    revenue: 2100.00,
    completed: true,
    category: "Work",
    priority: "Medium",
    dueDate: "2026-09-22",
    notes: "Importante monitorar ROAS diário para evitar picos descontrolados de leilão.",
    completedAt: "2026-09-20T11:30:00Z",
    createdAt: "2026-09-15T10:00:00Z",
  },
  {
    id: "tr-6",
    name: "Email Blast - Promoção de Primavera",
    platform: "Stripe",
    utmSource: "newsletter",
    utmMedium: "email",
    utmCampaign: "spring-promo",
    clicks: 740,
    conversions: 39,
    spend: 150.00,
    revenue: 1250.00,
    completed: true,
    category: "Personal",
    priority: "Low",
    dueDate: "2026-09-21",
    notes: "Segmentar lista com base no histórico de compras dos últimos 6 meses.",
    completedAt: "2026-09-21T18:15:00Z",
    createdAt: "2026-09-16T09:00:00Z",
  }
];

export function TrackerList() {
  const { formatBRL } = useCurrency();
  const [trackers, setTrackers] = useState<TrackerItem[]>(INITIAL_TRACKERS);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "completed">("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"createdAt" | "dueDate">("createdAt");
  const [activeTab, setActiveTab] = useState<"trackers" | "insights">("trackers");

  // Form states for new tracking entry
  const [name, setName] = useState("");
  const [platform, setPlatform] = useState("Meta Ads");
  const [utmSource, setUtmSource] = useState("");
  const [utmMedium, setUtmMedium] = useState("");
  const [utmCampaign, setUtmCampaign] = useState("");
  const [spend, setSpend] = useState("");
  const [revenue, setRevenue] = useState("");
  const [category, setCategory] = useState("Work");
  const [priority, setPriority] = useState<"Low" | "Medium" | "High">("Medium");
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [recurring, setRecurring] = useState<"none" | "daily" | "weekly" | "monthly">("none");
  const [showAddForm, setShowAddForm] = useState(false);

  const [draggedItemId, setDraggedItemId] = useState<string | null>(null);

  // Global Keyboard Shortcuts (Ctrl+N or Cmd+N)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setShowAddForm((prev) => {
          if (!prev) {
            toast.success("Atalho Ctrl+N: Formulário de Novo Rastreio aberto!");
            setActiveTab("trackers");
          }
          return !prev;
        });
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleDragStart = (e: React.DragEvent, id: string) => {
    setDraggedItemId(id);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    if (!draggedItemId || draggedItemId === targetId) return;

    const sourceIndex = trackers.findIndex((t) => t.id === draggedItemId);
    const targetIndex = trackers.findIndex((t) => t.id === targetId);

    if (sourceIndex !== -1 && targetIndex !== -1) {
      const updatedTrackers = [...trackers];
      const [movedItem] = updatedTrackers.splice(sourceIndex, 1);
      updatedTrackers.splice(targetIndex, 0, movedItem);
      setTrackers(updatedTrackers);
      toast.success("Ordem dos canais atualizada com sucesso!");
    }
    setDraggedItemId(null);
  };

  const handleImportCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      if (!text) return;

      try {
        const lines = text.split(/\r?\n/);
        if (lines.length < 2) {
          toast.error("O arquivo CSV está vazio ou não possui cabeçalhos.");
          return;
        }

        const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
        const importedItems: TrackerItem[] = [];

        for (let i = 1; i < lines.length; i++) {
          const line = lines[i].trim();
          if (!line) continue;

          // Parse CSV line with robust quote-handling
          const values: string[] = [];
          let currentVal = "";
          let insideQuotes = false;
          for (let c = 0; c < line.length; c++) {
            const char = line[c];
            if (char === '"') {
              insideQuotes = !insideQuotes;
            } else if (char === "," && !insideQuotes) {
              values.push(currentVal.trim().replace(/^"|"$/g, ""));
              currentVal = "";
            } else {
              currentVal += char;
            }
          }
          values.push(currentVal.trim().replace(/^"|"$/g, ""));

          if (values.length < headers.length) continue;

          const itemMap: Record<string, string> = {};
          headers.forEach((header, idx) => {
            itemMap[header] = values[idx] || "";
          });

          const name = itemMap["Nome da Campanha"] || itemMap["name"] || "";
          if (!name) continue;

          const platform = itemMap["Plataforma"] || itemMap["platform"] || "Meta Ads";
          const category = itemMap["Categoria"] || itemMap["category"] || "Work";
          const dueDate = itemMap["Data Limite"] || itemMap["dueDate"] || undefined;
          const notes = itemMap["Observacoes"] || itemMap["notes"] || undefined;
          const utmSource = itemMap["utm_source"] || itemMap["utmSource"] || "direct";
          const utmMedium = itemMap["utm_medium"] || itemMap["utmMedium"] || "organic";
          const utmCampaign = itemMap["utm_campaign"] || itemMap["utmCampaign"] || "imported";
          const clicks = parseInt(itemMap["Cliques"] || itemMap["clicks"]) || 0;
          const conversions = parseInt(itemMap["Conversoes"] || itemMap["conversions"]) || 0;
          const spend = parseFloat(itemMap["Gasto"] || itemMap["spend"]) || 0;
          const revenue = parseFloat(itemMap["Receita"] || itemMap["revenue"]) || 0;

          importedItems.push({
            id: `tr-${Date.now()}-${i}`,
            name,
            platform,
            utmSource,
            utmMedium,
            utmCampaign,
            clicks,
            conversions,
            spend,
            revenue,
            completed: false,
            category,
            priority: "Medium",
            dueDate,
            notes,
            createdAt: new Date().toISOString()
          });
        }

        if (importedItems.length > 0) {
          setTrackers((prev) => [...importedItems, ...prev]);
          toast.success(`Sucesso: ${importedItems.length} canais importados do CSV!`, {
            description: "Os dados foram mesclados à sua visualização atual.",
          });
        } else {
          toast.error("Nenhum registro válido foi encontrado no arquivo CSV.");
        }
      } catch (error) {
        console.error(error);
        toast.error("Erro ao analisar o arquivo CSV. Verifique a formatação do arquivo.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  // Productivity Trend over time based on task completion dates
  const productivityTrendData = useMemo(() => {
    const today = new Date();
    const list: { date: string; displayDate: string; "Entregas Diárias": number; "Entregas Acumuladas": number }[] = [];
    
    // Create map for the last 10 days to show detailed timeline trends
    const daysMap: Record<string, { count: number; cumulative: number }> = {};
    for (let i = 9; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const dateStr = d.toISOString().split("T")[0];
      daysMap[dateStr] = { count: 0, cumulative: 0 };
    }

    // Populate actual completion data
    trackers.forEach((t) => {
      if (t.completed && t.completedAt) {
        const dateStr = t.completedAt.split("T")[0];
        if (daysMap[dateStr]) {
          daysMap[dateStr].count += 1;
        }
      }
    });

    // Compute cumulative run total for trend curve
    let runningTotal = trackers.filter(t => t.completed && t.completedAt && t.completedAt.split("T")[0] < Object.keys(daysMap)[0]).length;

    const sortedDates = Object.keys(daysMap).sort();
    sortedDates.forEach((dateStr) => {
      const dayData = daysMap[dateStr];
      runningTotal += dayData.count;
      
      const [year, month, day] = dateStr.split("-");
      list.push({
        date: dateStr,
        displayDate: `${day}/${month}`,
        "Entregas Diárias": dayData.count,
        "Entregas Acumuladas": runningTotal
      });
    });

    return list;
  }, [trackers]);

  // Approach / Overdue Alerts Trigger
  useEffect(() => {
    let overdueCount = 0;
    let approachingCount = 0;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    trackers.forEach((item) => {
      if (!item.completed && item.dueDate) {
        const due = new Date(item.dueDate + "T00:00:00");
        const diffTime = due.getTime() - today.getTime();
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

        if (diffDays < 0) {
          overdueCount++;
        } else if (diffDays >= 0 && diffDays <= 3) {
          approachingCount++;
        }
      }
    });

    if (overdueCount > 0) {
      toast.error(`Atenção: ${overdueCount} canais de rastreamento com prazo expirado!`, {
        description: "Existem objetivos que já passaram do prazo planejado.",
        duration: 7000,
      });
    }
    if (approachingCount > 0) {
      toast.warning(`Aviso de Prazo: ${approachingCount} campanhas vencem nos próximos 3 dias!`, {
        description: "Revisar canais marcados com prazo crítico para evitar gargalos.",
        duration: 6000,
      });
    }
  }, []);

  const toggleTrackerStatus = (id: string) => {
    setTrackers((prev) => {
      const updated = prev.map((item) => {
        if (item.id === id) {
          const nextCompleted = !item.completed;
          return {
            ...item,
            completed: nextCompleted,
            completedAt: nextCompleted ? new Date().toISOString() : undefined 
          };
        }
        return item;
      });

      // Now check if the completed tracker is recurring
      const completedItem = prev.find((item) => item.id === id);
      if (completedItem && !completedItem.completed && completedItem.recurring && completedItem.recurring !== "none") {
        let newDueDate: string | undefined = undefined;
        if (completedItem.dueDate) {
          const originalDate = new Date(completedItem.dueDate + "T00:00:00");
          if (completedItem.recurring === "daily") {
            originalDate.setDate(originalDate.getDate() + 1);
          } else if (completedItem.recurring === "weekly") {
            originalDate.setDate(originalDate.getDate() + 7);
          } else if (completedItem.recurring === "monthly") {
            originalDate.setMonth(originalDate.getMonth() + 1);
          }
          newDueDate = originalDate.toISOString().split("T")[0];
        } else {
          const currentDate = new Date();
          if (completedItem.recurring === "daily") {
            currentDate.setDate(currentDate.getDate() + 1);
          } else if (completedItem.recurring === "weekly") {
            currentDate.setDate(currentDate.getDate() + 7);
          } else if (completedItem.recurring === "monthly") {
            currentDate.setMonth(currentDate.getMonth() + 1);
          }
          newDueDate = currentDate.toISOString().split("T")[0];
        }

        const recurringTitle = completedItem.recurring === "daily" ? "Diário" : completedItem.recurring === "weekly" ? "Semanal" : "Mensal";

        const nextEntry: TrackerItem = {
          ...completedItem,
          id: `tr-${Date.now()}-rec`,
          completed: false,
          completedAt: undefined,
          dueDate: newDueDate,
          clicks: 0,
          conversions: 0,
          spend: 0,
          revenue: 0,
          createdAt: new Date().toISOString(),
          notes: completedItem.notes 
            ? `${completedItem.notes} (Ciclo ${recurringTitle})` 
            : `Recorrência ${recurringTitle} automática do canal "${completedItem.name}".`
        };

        setTimeout(() => {
          toast.success(`Canal Recorrente Criado!`, {
            description: `Como "${completedItem.name}" é recorrente (${recurringTitle}), um novo canal ativo foi gerado com prazo em ${newDueDate ? new Date(newDueDate + "T00:00:00").toLocaleDateString("pt-BR") : "breve"}.`,
            duration: 8000,
          });
        }, 100);

        return [nextEntry, ...updated];
      }

      return updated;
    });
  };

  const handleAddTracker = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    const newEntry: TrackerItem = {
      id: `tr-${Date.now()}`,
      name: name.trim(),
      platform,
      utmSource: utmSource.trim() || "direct",
      utmMedium: utmMedium.trim() || "organic",
      utmCampaign: utmCampaign.trim() || "untracked",
      clicks: 0,
      conversions: 0,
      spend: parseFloat(spend) || 0,
      revenue: parseFloat(revenue) || 0,
      completed: false,
      category,
      priority,
      dueDate: dueDate || undefined,
      notes: notes.trim() || undefined,
      recurring: recurring !== "none" ? recurring : undefined,
      createdAt: new Date().toISOString(),
    };

    setTrackers((prev) => [newEntry, ...prev]);
    
    // Reset form
    setName("");
    setPlatform("Meta Ads");
    setUtmSource("");
    setUtmMedium("");
    setUtmCampaign("");
    setSpend("");
    setRevenue("");
    setCategory("Work");
    setPriority("Medium");
    setDueDate("");
    setNotes("");
    setRecurring("none");
    setShowAddForm(false);
  };

  const filteredTrackers = useMemo(() => {
    return trackers.filter((item) => {
      const matchesSearch =
        item.name.toLowerCase().includes(search.toLowerCase()) ||
        item.platform.toLowerCase().includes(search.toLowerCase()) ||
        item.utmCampaign.toLowerCase().includes(search.toLowerCase()) ||
        (item.notes && item.notes.toLowerCase().includes(search.toLowerCase()));

      const matchesFilter =
        filter === "all" ||
        (filter === "active" && !item.completed) ||
        (filter === "completed" && item.completed);

      const matchesCategory =
        categoryFilter === "all" || item.category === categoryFilter;

      const matchesPriority =
        priorityFilter === "all" || item.priority === priorityFilter;

      return matchesSearch && matchesFilter && matchesCategory && matchesPriority;
    });
  }, [trackers, search, filter, categoryFilter, priorityFilter]);

  // Real-time sorting by creation date or due date
  const sortedAndFilteredTrackers = useMemo(() => {
    const list = [...filteredTrackers];
    if (sortBy === "dueDate") {
      list.sort((a, b) => {
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
      });
    } else {
      list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }
    return list;
  }, [filteredTrackers, sortBy]);

  // Export Filtered/Sorted Items to CSV format
  const exportCsv = async () => {
    const cols: CsvColumn<TrackerItem>[] = [
      { key: "name", header: "Nome da Campanha", value: (c) => c.name },
      { key: "platform", header: "Plataforma", value: (c) => c.platform },
      { key: "category", header: "Categoria", value: (c) => c.category },
      { key: "dueDate", header: "Data Limite", value: (c) => c.dueDate || "" },
      { key: "notes", header: "Observacoes", value: (c) => c.notes || "" },
      { key: "utmSource", header: "utm_source", value: (c) => c.utmSource },
      { key: "utmMedium", header: "utm_medium", value: (c) => c.utmMedium },
      { key: "utmCampaign", header: "utm_campaign", value: (c) => c.utmCampaign },
      { key: "clicks", header: "Cliques", value: (c) => c.clicks },
      { key: "conversions", header: "Conversoes", value: (c) => c.conversions },
      { key: "spend", header: "Gasto", value: (c) => c.spend },
      { key: "revenue", header: "Receita", value: (c) => c.revenue },
      { key: "completed", header: "Status", value: (c) => c.completed ? "Concluido" : "Ativo" },
      { key: "createdAt", header: "Criado Em", value: (c) => c.createdAt },
    ];

    const stream = toCsvStream(sortedAndFilteredTrackers, cols, { chunkSize: 200 });
    await downloadCsvStream(
      `tracker_export_${new Date().toISOString().slice(0, 10)}.csv`,
      stream,
    );
  };

  // Dynamic Chart Calculations
  const stats = useMemo(() => {
    const total = trackers.length;
    const completed = trackers.filter(t => t.completed).length;
    const active = total - completed;
    const rate = total > 0 ? Math.round((completed / total) * 100) : 0;

    // Pie chart dataset for overall tracking efficiency
    const pieData = [
      { name: "Concluídos", value: completed, color: "oklch(0.72 0.19 155)" }, // Emerald Green
      { name: "Ativos", value: active, color: "oklch(0.65 0.22 295)" } // Brand Purple
    ];

    // Bar chart dataset for platform completion rate
    const platformMap: Record<string, { active: number; completed: number }> = {};
    trackers.forEach(t => {
      if (!platformMap[t.platform]) {
        platformMap[t.platform] = { active: 0, completed: 0 };
      }
      if (t.completed) {
        platformMap[t.platform].completed += 1;
      } else {
        platformMap[t.platform].active += 1;
      }
    });

    const barData = Object.entries(platformMap).map(([name, data]) => ({
      name,
      "Canais Ativos": data.active,
      "Canais Concluídos": data.completed,
    }));

    return { total, completed, active, rate, pieData, barData };
  }, [trackers]);

  return (
    <div className="space-y-6">
      {/* Premium Segmented Tab Selector at top level */}
      <div className="flex border-b border-border/40 pb-px mb-1">
        <button
          onClick={() => setActiveTab("trackers")}
          className={cn(
            "px-4 py-2 text-sm font-semibold border-b-2 transition-all -mb-px relative cursor-pointer",
            activeTab === "trackers"
              ? "border-primary text-foreground font-bold"
              : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          Canais e Objetivos
        </button>
        <button
          onClick={() => setActiveTab("insights")}
          className={cn(
            "px-4 py-2 text-sm font-semibold border-b-2 transition-all -mb-px flex items-center gap-2 relative cursor-pointer",
            activeTab === "insights"
              ? "border-primary text-foreground font-bold"
              : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          <TrendingUp className="h-4 w-4 text-primary" /> Insights de Produtividade
        </button>
      </div>

      {activeTab === "insights" ? (
        /* INSIGHTS TAB VIEW */
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card className="border border-border/40 bg-card/40">
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Entregas Totais</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono tracking-tight">
                  {trackers.filter(t => t.completed).length} Campanhas
                </div>
                <p className="text-[11px] text-emerald-500 mt-1">✓ Ritmo constante de otimização</p>
              </CardContent>
            </Card>

            <Card className="border border-border/40 bg-card/40">
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Velocidade Recente</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono tracking-tight text-primary">
                  {trackers.filter(t => t.completed && t.completedAt && (new Date().getTime() - new Date(t.completedAt).getTime() < 3 * 24 * 60 * 60 * 1000)).length} Concluídas
                </div>
                <p className="text-[11px] text-muted-foreground mt-1">Nos últimos 3 dias úteis</p>
              </CardContent>
            </Card>

            <Card className="border border-border/40 bg-card/40">
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Taxa de Conclusão</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono tracking-tight text-foreground">
                  {stats.rate}%
                </div>
                <p className="text-[11px] text-muted-foreground mt-1">Proporção total concluída</p>
              </CardContent>
            </Card>
          </div>

          {/* Main AreaChart showing Productivity Trend Line over time */}
          <Card className="border border-border/40 bg-card/40">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-semibold tracking-tight">Tendência de Produtividade (Entregas Acumuladas)</CardTitle>
              <CardDescription className="text-xs">Curva de crescimento e progresso baseada em datas de conclusão das tarefas.</CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              <div className="h-[280px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={productivityTrendData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="colorCumulative" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="oklch(0.65 0.22 295)" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="oklch(0.65 0.22 295)" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="oklch(0.3 0.025 265)" opacity={0.3} />
                    <XAxis 
                      dataKey="displayDate" 
                      stroke="oklch(0.68 0.02 260)" 
                      fontSize={11} 
                      tickLine={false} 
                    />
                    <YAxis 
                      stroke="oklch(0.68 0.02 260)" 
                      fontSize={11} 
                      tickLine={false} 
                      allowDecimals={false}
                    />
                    <Tooltip
                      contentStyle={{
                        background: "oklch(0.21 0.025 265)",
                        border: "1px solid oklch(0.3 0.025 265)",
                        borderRadius: 8,
                        fontSize: 12,
                      }}
                    />
                    <Legend 
                      verticalAlign="top" 
                      height={32} 
                      iconSize={10} 
                      wrapperStyle={{ fontSize: 11 }}
                    />
                    <Area 
                      type="monotone" 
                      dataKey="Entregas Acumuladas" 
                      stroke="oklch(0.65 0.22 295)" 
                      strokeWidth={3}
                      fillOpacity={1} 
                      fill="url(#colorCumulative)" 
                    />
                    <Line 
                      type="monotone" 
                      dataKey="Entregas Diárias" 
                      stroke="oklch(0.72 0.19 155)" 
                      strokeWidth={2} 
                      dot={{ r: 4 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          {/* Productivity Analysis Insights block */}
          <Card className="border border-border/40 bg-card/40">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-amber-500" /> Diagnóstico de Performance & Ritmo
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs leading-relaxed text-muted-foreground">
              <p>
                Sua curva de produtividade mostra um crescimento saudável e constante. Ao longo dos últimos 10 dias, sua equipe completou com sucesso <strong className="text-foreground">{trackers.filter(t => t.completed).length} campanhas importantes</strong>.
              </p>
              <p>
                As conclusões de objetivos mostram consistência em plataformas como <strong className="text-foreground">Meta Ads</strong> e <strong className="text-foreground">Google Ads</strong>. Campanhas com prioridade <strong className="text-rose-400">Alta</strong> estão sendo resolvidas dentro do cronograma planejado.
              </p>
              <div className="p-3 bg-primary/5 rounded-lg border border-primary/10 flex items-start gap-2.5">
                <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                <span className="text-foreground">
                  <b>Dica de Produtividade:</b> Mantenha a ordenação por "Data limite (Due Date)" ativa na aba anterior para garantir visibilidade máxima sobre as datas de entrega mais urgentes de Meta Ads e TikTok Ads!
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : (
        /* ORIGINAL TRACKERS TAB VIEW */
        <div className="space-y-6">
      {/* Recharts Analytics Dashboard Header Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Donut Chart Card for overall Task Completion / Tracking Efficiency */}
        <Card className="border border-border/40 bg-card/40">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold tracking-tight">Eficiência de Rastreamento</CardTitle>
                <CardDescription className="text-xs">Taxa de conclusão de objetivos ativos.</CardDescription>
              </div>
              <Activity className="h-4 w-4 text-primary" />
            </div>
          </CardHeader>
          <CardContent className="flex flex-col sm:flex-row items-center justify-center gap-6 py-4">
            <div className="relative h-[160px] w-[160px] flex items-center justify-center">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={stats.pieData}
                    cx="50%"
                    cy="50%"
                    innerRadius={55}
                    outerRadius={70}
                    paddingAngle={3}
                    dataKey="value"
                  >
                    {stats.pieData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              {/* Centered Percentage Label */}
              <div className="absolute flex flex-col items-center justify-center text-center">
                <span className="text-2xl font-bold font-mono tracking-tight text-foreground">
                  {stats.rate}%
                </span>
                <span className="text-[10px] text-muted-foreground uppercase font-medium tracking-wider">
                  Eficiência
                </span>
              </div>
            </div>

            {/* Custom Legend & KPI metrics */}
            <div className="flex-1 space-y-3 w-full sm:w-auto">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="p-2.5 rounded-lg bg-muted/30 border border-border/10">
                  <span className="text-[10px] text-muted-foreground block font-medium uppercase tracking-wider">Ativos</span>
                  <span className="text-lg font-bold font-mono text-foreground">{stats.active}</span>
                </div>
                <div className="p-2.5 rounded-lg bg-muted/30 border border-border/10">
                  <span className="text-[10px] text-muted-foreground block font-medium uppercase tracking-wider">Concluídos</span>
                  <span className="text-lg font-bold font-mono text-emerald-500">{stats.completed}</span>
                </div>
              </div>
              
              <div className="text-xs text-muted-foreground flex items-center gap-2">
                <Award className="h-4 w-4 text-emerald-500 shrink-0" />
                <span>
                  {stats.rate >= 50 
                    ? "Excelente progresso! Mais da metade das campanhas estão maduras e otimizadas." 
                    : "Configure ou marque mais canais como ativos para acelerar a precisão de rastreio."}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Bar Chart Card for platforms comparison */}
        <Card className="border border-border/40 bg-card/40">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-semibold tracking-tight">Status de Conclusão por Plataforma</CardTitle>
            <CardDescription className="text-xs">Divisão de rastreamento ativo vs. concluído para canais de tráfego.</CardDescription>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="h-[160px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stats.barData} margin={{ top: 10, right: 10, left: -25, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="oklch(0.3 0.025 265)" opacity={0.3} />
                  <XAxis 
                    dataKey="name" 
                    stroke="oklch(0.68 0.02 260)" 
                    fontSize={11} 
                    tickLine={false} 
                  />
                  <YAxis 
                    stroke="oklch(0.68 0.02 260)" 
                    fontSize={11} 
                    tickLine={false} 
                    allowDecimals={false}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "oklch(0.21 0.025 265)",
                      border: "1px solid oklch(0.3 0.025 265)",
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                  />
                  <Legend 
                    verticalAlign="top" 
                    height={28} 
                    iconSize={10} 
                    wrapperStyle={{ fontSize: 11 }}
                  />
                  <Bar dataKey="Canais Ativos" fill="oklch(0.65 0.22 295)" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Canais Concluídos" fill="oklch(0.72 0.19 155)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filter and Action Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        {/* Navigation/Interactive filter controls and category selector dropdown */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-muted/60 border border-border/40 rounded-lg shrink-0">
            <button
              onClick={() => setFilter("all")}
              className={cn(
                "px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap",
                filter === "all"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Todos os Rastreios
            </button>
            <button
              onClick={() => setFilter("active")}
              className={cn(
                "px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap",
                filter === "active"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Ativos
            </button>
            <button
              onClick={() => setFilter("completed")}
              className={cn(
                "px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap",
                filter === "completed"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Concluídos
            </button>
          </div>

          {/* Category dropdown filter */}
          <div className="flex items-center gap-1.5 p-1 bg-muted/60 border border-border/40 rounded-lg shrink-0">
            <Tag className="h-3.5 w-3.5 text-muted-foreground ml-1.5" />
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="bg-transparent text-xs font-medium text-foreground focus:outline-none pr-2 cursor-pointer"
            >
              <option value="all" className="bg-background">Todas Categorias</option>
              <option value="Work" className="bg-background">Trabalho (Work)</option>
              <option value="Personal" className="bg-background">Pessoal (Personal)</option>
              <option value="Health" className="bg-background">Saúde (Health)</option>
              <option value="Performance" className="bg-background">Performance</option>
              <option value="Retargeting" className="bg-background">Retargeting</option>
            </select>
          </div>

          {/* Priority Filter */}
          <div className="flex items-center gap-1.5 p-1 bg-muted/60 border border-border/40 rounded-lg shrink-0">
            <AlertTriangle className="h-3.5 w-3.5 text-muted-foreground ml-1.5" />
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="bg-transparent text-xs font-medium text-foreground focus:outline-none pr-2 cursor-pointer"
            >
              <option value="all" className="bg-background">Prioridade: Todas</option>
              <option value="High" className="bg-background">Alta</option>
              <option value="Medium" className="bg-background">Média</option>
              <option value="Low" className="bg-background">Baixa</option>
            </select>
          </div>

          {/* Sort dropdown filter */}
          <div className="flex items-center gap-1.5 p-1 bg-muted/60 border border-border/40 rounded-lg shrink-0">
            <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground ml-1.5" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="bg-transparent text-xs font-medium text-foreground focus:outline-none pr-2 cursor-pointer"
            >
              <option value="createdAt" className="bg-background">Criado recentemente</option>
              <option value="dueDate" className="bg-background">Data limite (Due Date)</option>
            </select>
          </div>
        </div>

        {/* Search bar, Download CSV, and Add button */}
        <div className="flex flex-wrap items-center gap-2 max-w-xl w-full sm:justify-end">
          <div className="relative flex-1 max-w-xs">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Buscar rastreios..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 h-9"
            />
          </div>
          
          <Button size="sm" variant="outline" onClick={exportCsv} className="h-9 shrink-0" title="Exportar Rastreamentos Atuais em CSV">
            <Download className="mr-2 h-4 w-4" /> Exportar CSV
          </Button>

          <Button size="sm" variant="outline" onClick={() => document.getElementById("csv-import-file")?.click()} className="h-9 shrink-0" title="Importar Rastreamentos de um arquivo CSV">
            <Upload className="mr-2 h-4 w-4" /> Importar CSV
          </Button>
          <input
            id="csv-import-file"
            type="file"
            accept=".csv"
            className="hidden"
            onChange={handleImportCsv}
          />

          <Button size="sm" onClick={() => setShowAddForm(!showAddForm)} className="h-9 shrink-0">
            <Plus className="mr-2 h-4 w-4" /> Novo Rastreio
          </Button>
        </div>
      </div>

      {/* New Tracker Form Modal/Panel */}
      {showAddForm && (
        <Card className="border-primary/20 bg-muted/20">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">Adicionar Novo Canal de Rastreio</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAddTracker} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">Nome da Campanha / Entrada</label>
                <Input
                  required
                  placeholder="Ex: Lançamento Outubro - Lookalike"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-9"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">Plataforma</label>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="Meta Ads">Meta Ads</option>
                  <option value="Google Ads">Google Ads</option>
                  <option value="TikTok Ads">TikTok Ads</option>
                  <option value="Kiwify Link">Kiwify Link</option>
                  <option value="Hotmart Link">Hotmart Link</option>
                  <option value="Stripe Page">Stripe Page</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">utm_source</label>
                <Input
                  placeholder="Ex: facebook, google, email"
                  value={utmSource}
                  onChange={(e) => setUtmSource(e.target.value)}
                  className="h-9"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">utm_medium</label>
                <Input
                  placeholder="Ex: cpc, stories, organic"
                  value={utmMedium}
                  onChange={(e) => setUtmMedium(e.target.value)}
                  className="h-9"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1.5 col-span-1">
                  <label className="text-xs font-medium text-muted-foreground">Prioridade</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as any)}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="High">Alta</option>
                    <option value="Medium">Média</option>
                    <option value="Low">Baixa</option>
                  </select>
                </div>
                <div className="space-y-1.5 col-span-1">
                  <label className="text-xs font-medium text-muted-foreground">Categoria</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="Work">Trabalho (Work)</option>
                    <option value="Personal">Pessoal (Personal)</option>
                    <option value="Health">Saúde (Health)</option>
                    <option value="Performance">Performance</option>
                    <option value="Retargeting">Retargeting</option>
                  </select>
                </div>
                <div className="space-y-1.5 col-span-1">
                  <label className="text-xs font-medium text-muted-foreground">Data Limite (Due Date)</label>
                  <Input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="h-9"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:col-span-2 lg:col-span-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Observações / Notas</label>
                  <Input
                    placeholder="Adicione um contexto ou observação importante para essa campanha..."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="h-9"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 sm:col-span-2 lg:col-span-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Gasto Inicial (R$)</label>
                  <Input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={spend}
                    onChange={(e) => setSpend(e.target.value)}
                    className="h-9"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Faturamento (R$)</label>
                  <Input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={revenue}
                    onChange={(e) => setRevenue(e.target.value)}
                    className="h-9"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground font-semibold flex items-center gap-1 text-primary">
                    <Activity className="h-3 w-3 animate-pulse" /> Canal Recorrente?
                  </label>
                  <select
                    value={recurring}
                    onChange={(e) => setRecurring(e.target.value as any)}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
                  >
                    <option value="none">Não (Único)</option>
                    <option value="daily">Sim, Diário</option>
                    <option value="weekly">Sim, Semanal</option>
                    <option value="monthly">Sim, Mensal</option>
                  </select>
                </div>
              </div>

              <div className="sm:col-span-2 lg:col-span-3 flex justify-end gap-2 pt-2 border-t border-border/40">
                <Button type="button" size="sm" variant="ghost" onClick={() => setShowAddForm(false)}>
                  Cancelar
                </Button>
                <Button type="submit" size="sm">
                  Salvar Canal
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Tracker Card Grid - Compact and elegant layout */}
      <div className="grid gap-4 sm:grid-cols-1 md:grid-cols-2 lg:grid-cols-2 xl:grid-cols-2">
        {sortedAndFilteredTrackers.map((item) => {
          const roas = item.spend > 0 ? item.revenue / item.spend : 0;
          const isPositiveRoas = roas >= 1.5;

          return (
            <Card
              key={item.id}
              draggable
              onDragStart={(e) => handleDragStart(e, item.id)}
              onDragOver={handleDragOver}
              onDrop={(e) => handleDrop(e, item.id)}
              className={cn(
                "relative transition-all duration-200 border bg-card/40 overflow-hidden cursor-grab active:cursor-grabbing",
                draggedItemId === item.id && "opacity-30 border-primary/50 bg-primary/5",
                item.completed 
                  ? "opacity-60 border-border/30 bg-muted/10" 
                  : "hover:border-primary/30 hover:bg-card/60 shadow-sm"
              )}
            >
              {/* Highlight strip for platforms */}
              <div 
                className={cn(
                  "absolute top-0 left-0 bottom-0 w-[4px]",
                  item.platform.includes("Meta") && "bg-blue-600",
                  item.platform.includes("Google") && "bg-emerald-500",
                  item.platform.includes("TikTok") && "bg-cyan-400",
                  item.platform.includes("Kiwify") && "bg-orange-500",
                  item.platform.includes("Hotmart") && "bg-red-500",
                  item.platform.includes("Stripe") && "bg-indigo-500"
                )}
              />

              <CardContent className="p-5 pl-7">
                {/* Upper Row: Checkbox, Title, and Completion toggle */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    {/* The Checkbox toggles the completion status as requested */}
                    <div className="pt-1">
                      <Checkbox
                        id={`check-${item.id}`}
                        checked={item.completed}
                        onCheckedChange={() => toggleTrackerStatus(item.id)}
                        className="h-5 w-5 rounded border-muted-foreground/40 data-[state=checked]:bg-primary data-[state=checked]:border-primary"
                        aria-label={`Toggle completion for ${item.name}`}
                      />
                    </div>
                    <div>
                      <h3 className={cn(
                        "text-sm font-semibold text-foreground tracking-tight line-clamp-1",
                        item.completed && "line-through text-muted-foreground"
                      )}>
                        {item.name}
                      </h3>
                      
                      {/* Zero-Pill Metadata Constraint applied here */}
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground font-medium">
                        {item.priority && (
                          <span className={cn(
                            "text-[10px] font-bold px-1.5 py-0.5 rounded border uppercase tracking-wider",
                            item.priority === "High" && "border-rose-500/30 text-rose-500 bg-rose-500/5",
                            item.priority === "Medium" && "border-amber-500/30 text-amber-500 bg-amber-500/5",
                            item.priority === "Low" && "border-blue-500/30 text-blue-500 bg-blue-500/5"
                          )}>
                            {item.priority === "High" ? "Alta" : item.priority === "Medium" ? "Média" : "Baixa"}
                          </span>
                        )}
                        <span aria-hidden="true" className="text-border">•</span>
                        <span>{item.platform}</span>
                        <span aria-hidden="true" className="text-border">•</span>
                        <span>{item.utmSource}/{item.utmMedium}</span>
                        <span aria-hidden="true" className="text-border">•</span>
                        <span className="font-mono text-[11px] text-primary/80">{item.utmCampaign}</span>
                        <span aria-hidden="true" className="text-border">•</span>
                        <span className="text-[10px] text-foreground bg-secondary/60 px-1.5 py-0.5 rounded font-medium border border-border/20 uppercase tracking-wide">
                          {item.category}
                        </span>
                        {item.recurring && item.recurring !== "none" && (
                          <>
                            <span aria-hidden="true" className="text-border">•</span>
                            <span className="text-[11px] text-primary font-bold flex items-center gap-1 uppercase tracking-wide">
                              <Activity className="h-3 w-3 animate-pulse text-primary" />
                              {item.recurring === "daily" ? "Diário" : item.recurring === "weekly" ? "Semanal" : "Mensal"}
                            </span>
                          </>
                        )}
                        {item.dueDate && (
                          <>
                            <span aria-hidden="true" className="text-border">•</span>
                            <span className="flex items-center gap-1 text-[11px] text-amber-500 font-mono">
                              <Calendar className="h-3 w-3" />
                              {new Date(item.dueDate + "T00:00:00").toLocaleDateString("pt-BR")}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Complete/Incomplete Simple text label (not enclosed in a pill!) */}
                  <span className={cn(
                    "text-[11px] font-medium tracking-wide uppercase font-mono hidden sm:inline",
                    item.completed ? "text-muted-foreground" : "text-emerald-500"
                  )}>
                    {item.completed ? "Pausado/Concluído" : "Ativo"}
                  </span>
                </div>

                {/* Optional context notes display per request */}
                {item.notes && (
                  <p className="mt-2 text-xs text-muted-foreground italic bg-muted/15 p-2 rounded border border-border/5 leading-relaxed">
                    "{item.notes}"
                  </p>
                )}

                {/* Lower Row: Financial KPIs & Clicks (using tabular numerals per guidelines) */}
                <div className="mt-5 pt-4 border-t border-border/40 grid grid-cols-4 gap-2">
                  <div className="space-y-0.5">
                    <span className="text-[10px] text-muted-foreground uppercase tracking-wider block font-medium">Gasto</span>
                    <span className="text-xs font-semibold font-mono tabular-nums text-foreground">
                      {formatBRL(item.spend)}
                    </span>
                  </div>

                  <div className="space-y-0.5">
                    <span className="text-[10px] text-muted-foreground uppercase tracking-wider block font-medium">Receita</span>
                    <span className="text-xs font-semibold font-mono tabular-nums text-foreground">
                      {formatBRL(item.revenue)}
                    </span>
                  </div>

                  <div className="space-y-0.5">
                    <span className="text-[10px] text-muted-foreground uppercase tracking-wider block font-medium">ROAS</span>
                    <span className={cn(
                      "text-xs font-bold font-mono tabular-nums block",
                      roas === 0 ? "text-muted-foreground" : isPositiveRoas ? "text-emerald-500" : "text-amber-500"
                    )}>
                      {roas.toFixed(2)}x
                    </span>
                  </div>

                  <div className="space-y-0.5 text-right">
                    <span className="text-[10px] text-muted-foreground uppercase tracking-wider block font-medium">Cliques</span>
                    <span className="text-xs font-semibold font-mono tabular-nums text-foreground">
                      {item.clicks.toLocaleString("pt-BR")}
                    </span>
                  </div>
                </div>

                {/* Additional tracking metadata & visual outcomes if not completed */}
                {!item.completed && (
                  <div className="mt-3 bg-primary/5 rounded-lg p-2.5 flex items-start gap-2 border border-primary/10 transition-all duration-200">
                    <TrendingUp className="h-4.5 w-4.5 text-primary shrink-0 mt-0.5" />
                    <div className="text-xs text-foreground/90 leading-normal">
                      Conversões de vendas ativas. <b className="font-mono text-primary">{item.conversions}</b> vendas registradas por atribuição automática.
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}

        {sortedAndFilteredTrackers.length === 0 && (
          <div className="col-span-full py-12 text-center border border-dashed border-border/60 rounded-xl bg-muted/10">
            <XCircle className="mx-auto h-8 w-8 text-muted-foreground/60 mb-3" />
            <p className="text-sm font-semibold text-foreground">Nenhum rastreamento encontrado</p>
            <p className="text-xs text-muted-foreground mt-1">
              Tente redefinir seus filtros de busca ou clique em "Novo Rastreio" para criar um canal.
            </p>
          </div>
        )}
      </div>
    </div>
  )}
</div>
  );
}
