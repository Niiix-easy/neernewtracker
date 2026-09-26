import { useState, useMemo, useEffect, useRef } from "react";
import confetti from "canvas-confetti";
import { jsPDF } from "jspdf";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useCurrency } from "@/lib/currency";
import { downloadCsvStream, toCsvStream, type CsvColumn } from "@/lib/csv";
import { toast } from "sonner";
import { 
  Plus, 
  Search, 
  X,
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
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Archive,
  Bell,
  Volume2,
  VolumeX
} from "lucide-react";
import { useNotifications } from "@/lib/notifications";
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

export interface TrackerItem {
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
  archived?: boolean;
  category: string; // e.g. "Work", "Personal", "Health", "Performance"
  priority: "Low" | "Medium" | "High";
  dueDate?: string; // Optional due date for tasks
  notes?: string;   // Optional context/notes
  completedAt?: string; // Optional completion date
  recurring?: "none" | "daily" | "weekly" | "monthly"; // Optional recurrence type
  streak?: number;  // Tracks consecutive completed days for recurring tasks
  reminderTime?: string; // Optional reminder date and time (ISO or YYYY-MM-DDTHH:mm)
  reminderTriggered?: boolean; // Tracks if the reminder notification has been triggered
  createdAt: string;
}

export interface TaskTemplate {
  id: string;
  templateName: string;
  name: string;
  platform: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  category: string;
  priority: "Low" | "Medium" | "High";
  notes?: string;
  recurring: "none" | "daily" | "weekly" | "monthly";
}

export const INITIAL_TEMPLATES: TaskTemplate[] = [
  {
    id: "tpl-1",
    templateName: "🚀 Lançamento Meta Semanal",
    name: "Lançamento Semanal - Conversão Leads",
    platform: "Meta Ads",
    utmSource: "facebook",
    utmMedium: "stories",
    utmCampaign: "leads-lookalike-v1",
    category: "Work",
    priority: "High",
    notes: "Otimizar o conjunto de anúncios diariamente, analisar CPL e verificar CTR.",
    recurring: "weekly"
  },
  {
    id: "tpl-2",
    templateName: "🔍 Distribuição de Conteúdo Google",
    name: "Otimização de Palavras-Chave de Marca",
    platform: "Google Ads",
    utmSource: "google",
    utmMedium: "search",
    utmCampaign: "content-dist-v2",
    category: "Performance",
    priority: "Medium",
    notes: "Revisar termos de busca, adicionar termos irrelevantes como palavras negativas.",
    recurring: "daily"
  },
  {
    id: "tpl-3",
    templateName: "🎯 Campanha de Retargeting",
    name: "Remarketing Público Morno 30 Dias",
    platform: "TikTok Ads",
    utmSource: "tiktok",
    utmMedium: "feed",
    utmCampaign: "retargeting-30d",
    category: "Retargeting",
    priority: "High",
    notes: "Anunciar descontos de fechamento de carrinho e cupons especiais para conversão rápida.",
    recurring: "none"
  }
];

export const INITIAL_TRACKERS: TrackerItem[] = [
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
    recurring: "daily",
    streak: 5,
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
    recurring: "daily",
    streak: 3,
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

export function TrackerList({
  trackers: propTrackers,
  setTrackers: propSetTrackers,
}: {
  trackers?: TrackerItem[];
  setTrackers?: React.Dispatch<React.SetStateAction<TrackerItem[]>>;
} = {}) {
  const { formatBRL } = useCurrency();
  const { notify, permission, requestBrowserPermission } = useNotifications();

  // Daily Focus / Task Limit State with localStorage persistence
  const [dailyTaskLimit, setDailyTaskLimit] = useState<number>(() => {
    try {
      const stored = localStorage.getItem("nertracker.dailyTaskLimit");
      return stored ? parseInt(stored, 10) : 5; // Default limit is 5 tasks
    } catch {
      return 5;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("nertracker.dailyTaskLimit", dailyTaskLimit.toString());
    } catch (e) {
      console.error(e);
    }
  }, [dailyTaskLimit]);

  // Daily Goal (User-defined goal for completed tasks per day)
  const [dailyGoal, setDailyGoal] = useState<number>(() => {
    try {
      const stored = localStorage.getItem("nertracker.dailyGoal");
      return stored ? parseInt(stored, 10) : 3; // Default goal is 3 completed tasks
    } catch {
      return 3;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("nertracker.dailyGoal", dailyGoal.toString());
    } catch (e) {
      console.error(e);
    }
  }, [dailyGoal]);

  // Sound Effects configuration toggle with localStorage persistence
  const [soundEffectsEnabled, setSoundEffectsEnabled] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem("nertracker.soundEffectsEnabled");
      return stored !== "false"; // Default to true
    } catch {
      return true;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("nertracker.soundEffectsEnabled", soundEffectsEnabled.toString());
    } catch (e) {
      console.error(e);
    }
  }, [soundEffectsEnabled]);

  const [showShortcutsOverlay, setShowShortcutsOverlay] = useState(false);

  // Collaboration / Sharing states with localStorage persistence
  const [showCollaborationModal, setShowCollaborationModal] = useState(false);
  const [shares, setShares] = useState<any[]>(() => {
    try {
      const stored = localStorage.getItem("nertracker.shares");
      return stored ? JSON.parse(stored) : [
        { id: "sh-1", email: "joao.gestor@empresa.com", permission: "write", sharedAt: "2026-09-24T10:00:00Z", status: "accepted" },
        { id: "sh-2", email: "mayconquevedocompartilhar@gmail.com", permission: "write", sharedAt: "2026-09-25T11:00:00Z", status: "accepted" }
      ];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("nertracker.shares", JSON.stringify(shares));
    } catch (e) {
      console.error(e);
    }
  }, [shares]);

  const [shareEmailInput, setShareEmailInput] = useState("");
  const [sharePermissionInput, setSharePermissionInput] = useState<"read" | "write">("write");
  const [activeWorkspace, setActiveWorkspace] = useState<string>("personal"); // "personal" or shared email

  // Dynamic Workspace tracker list state for simulated collaborator
  const [joaoTrackers, setJoaoTrackers] = useState<TrackerItem[]>(() => {
    try {
      const stored = localStorage.getItem("nertracker.joaoTrackers");
      return stored ? JSON.parse(stored) : [
        {
          id: "tr-j1",
          name: "Meta Ads Lançamento João - Público Frio",
          platform: "Meta Ads",
          utmSource: "facebook",
          utmMedium: "feed",
          utmCampaign: "frio-j1",
          clicks: 340,
          conversions: 18,
          spend: 400.00,
          revenue: 1600.00,
          completed: false,
          category: "Work",
          priority: "High",
          dueDate: "2026-10-10",
          notes: "João iniciou este canal compartilhado em grupo para auditoria de ROAS.",
          createdAt: "2026-09-24T10:00:00Z",
        }
      ];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("nertracker.joaoTrackers", JSON.stringify(joaoTrackers));
    } catch (e) {
      console.error(e);
    }
  }, [joaoTrackers]);

  // Audio synthesis functions using Web Audio API for maximum portability and zero assets dependency
  const playCompletionSound = () => {
    if (!soundEffectsEnabled) return;
    try {
      const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContext) return;
      const ctx = new AudioContext();
      
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      
      osc.type = "sine";
      // Pleasant rising arpeggio chime
      osc.frequency.setValueAtTime(523.25, ctx.currentTime); // C5
      osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.08); // E5
      osc.frequency.setValueAtTime(783.99, ctx.currentTime + 0.16); // G5
      osc.frequency.setValueAtTime(1046.50, ctx.currentTime + 0.24); // C6
      
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
      
      osc.connect(gain);
      gain.connect(ctx.destination);
      
      osc.start();
      osc.stop(ctx.currentTime + 0.45);
    } catch (e) {
      console.error("Audio error:", e);
    }
  };

  const playLevelUpSound = () => {
    if (!soundEffectsEnabled) return;
    try {
      const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContext) return;
      const ctx = new AudioContext();
      
      const now = ctx.currentTime;
      
      const playTone = (freq: number, start: number, duration: number, volume: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        
        osc.type = "triangle"; // softer, warmer than sine
        osc.frequency.setValueAtTime(freq, start);
        
        gain.gain.setValueAtTime(volume, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + duration - 0.05);
        
        osc.connect(gain);
        gain.connect(ctx.destination);
        
        osc.start(start);
        osc.stop(start + duration);
      };

      // Celebratory chord arpeggio: C4 -> E4 -> G4 -> C5 -> E5
      playTone(261.63, now, 0.5, 0.08);        // C4
      playTone(329.63, now + 0.08, 0.5, 0.08);  // E4
      playTone(392.00, now + 0.16, 0.5, 0.08);  // G4
      playTone(523.25, now + 0.24, 0.7, 0.12);  // C5
      playTone(659.25, now + 0.32, 0.7, 0.10);  // E5
    } catch (e) {
      console.error("Audio error:", e);
    }
  };

  const triggerConfetti = () => {
    try {
      confetti({
        particleCount: 100,
        spread: 70,
        origin: { y: 0.6 }
      });
    } catch (e) {
      console.error("Confetti error:", e);
    }
  };

  const triggerSpecialConfetti = () => {
    try {
      const duration = 2.5 * 1000;
      const end = Date.now() + duration;

      const frame = () => {
        confetti({
          particleCount: 4,
          angle: 60,
          spread: 55,
          origin: { x: 0 },
          colors: ["#a855f7", "#ec4899", "#3b82f6", "#eab308"]
        });
        confetti({
          particleCount: 4,
          angle: 120,
          spread: 55,
          origin: { x: 1 },
          colors: ["#a855f7", "#ec4899", "#3b82f6", "#eab308"]
        });

        if (Date.now() < end) {
          requestAnimationFrame(frame);
        }
      };
      frame();
    } catch (e) {
      console.error("Confetti error:", e);
    }
  };

  // Offline/Online detection state
  const [isOnline, setIsOnline] = useState(() => {
    return typeof navigator !== "undefined" ? navigator.onLine : true;
  });
  const [isSyncing, setIsSyncing] = useState(false);

  // Register Global Keyboard Shortcuts Keydown Listener
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const isCmdOrCtrl = e.metaKey || e.ctrlKey;
      
      // 1. Open Shortcuts dialog with Ctrl + / or Ctrl + Shift + /
      if (isCmdOrCtrl && e.key === "/") {
        e.preventDefault();
        setShowShortcutsOverlay(prev => !prev);
        return;
      }

      // 2. Open New Task dialog with Ctrl + N
      if (isCmdOrCtrl && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setShowAddForm(true);
        toast.info("Atalho acionado: Criar Nova Campanha");
        return;
      }

      // 3. Export to CSV with Ctrl + S
      if (isCmdOrCtrl && e.key.toLowerCase() === "s") {
        e.preventDefault();
        exportCsv();
        toast.info("Atalho acionado: Exportando CSV...");
        return;
      }

      // 4. Export to PDF with Ctrl + P
      if (isCmdOrCtrl && e.key.toLowerCase() === "p") {
        e.preventDefault();
        exportPdf();
        toast.info("Atalho acionado: Gerando Relatório PDF...");
        return;
      }

      // 5. Focus search input with Ctrl + K
      if (isCmdOrCtrl && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const searchInput = document.getElementById("search-trackers-input");
        if (searchInput) {
          searchInput.focus();
          toast.info("Atalho acionado: Busca focada");
        }
        return;
      }

      // 6. Navigation tabs with Alt + 1, 2, 3, 4
      if (e.altKey) {
        if (e.key === "1") {
          e.preventDefault();
          setActiveTab("trackers");
          toast.info("Atalho acionado: Canais e Objetivos");
        } else if (e.key === "2") {
          e.preventDefault();
          setActiveTab("insights");
          toast.info("Atalho acionado: Insights de Produtividade");
        } else if (e.key === "3") {
          e.preventDefault();
          setActiveTab("achievements");
          toast.info("Atalho acionado: Conquistas & Nível");
        } else if (e.key === "4") {
          e.preventDefault();
          setActiveTab("archive");
          toast.info("Atalho acionado: Arquivo Oculto");
        }
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown);
    };
  }, [exportCsv, exportPdf]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleOnline = () => {
      setIsOnline(true);
      setIsSyncing(true);
      
      // Simulate database cloud syncing on reconnection
      setTimeout(() => {
        setIsSyncing(false);
        toast.success("✨ Conexão reestabelecida! Seus dados foram sincronizados com o IndexedDB.", {
          description: "Os canais de rastreamento e métricas de ROAS estão atualizados.",
          duration: 6000,
        });
      }, 1500);
    };

    const handleOffline = () => {
      setIsOnline(false);
      toast.warning("📴 Modo Offline Ativo", {
        description: "Seus dados estão sendo salvos localmente no IndexedDB e serão sincronizados automaticamente ao retornar.",
        duration: 6000,
      });
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // Load initial trackers from localStorage if standalone
  const [localTrackers, setLocalTrackers] = useState<TrackerItem[]>(() => {
    if (propTrackers) return INITIAL_TRACKERS;
    try {
      const stored = localStorage.getItem("nertracker.trackers");
      return stored ? JSON.parse(stored) : INITIAL_TRACKERS;
    } catch {
      return INITIAL_TRACKERS;
    }
  });

  // Synchronize and load from IndexedDB on startup
  useEffect(() => {
    if (propTrackers) return;
    
    import("idb-keyval").then(({ get: idbGet, set: idbSet }) => {
      idbGet<TrackerItem[]>("nertracker.trackers").then((storedIndexedDb) => {
        if (storedIndexedDb && storedIndexedDb.length > 0) {
          // If IndexedDB has data, we can use it to populate our local state
          setLocalTrackers(storedIndexedDb);
          localStorage.setItem("nertracker.trackers", JSON.stringify(storedIndexedDb));
        } else {
          // Otherwise initialize IndexedDB with our default list
          idbSet("nertracker.trackers", localTrackers);
        }
      }).catch((e) => console.error("Error reading from IndexedDB:", e));
    });
  }, []);

  // Dynamic Workspace resolution for Group Tracking & Collaboration
  const trackers = activeWorkspace === "personal" 
    ? (propTrackers ?? localTrackers)
    : joaoTrackers;

  const setTrackers = activeWorkspace === "personal"
    ? (propSetTrackers ?? setLocalTrackers)
    : setJoaoTrackers;

  // Save to localStorage when local trackers change (standalone mode)
  useEffect(() => {
    if (propTrackers) return;
    try {
      localStorage.setItem("nertracker.trackers", JSON.stringify(localTrackers));
    } catch (e) {
      console.error(e);
    }

    // Save to IndexedDB asynchronously
    import("idb-keyval").then(({ set: idbSet }) => {
      idbSet("nertracker.trackers", localTrackers)
        .catch((e) => console.error("Error writing to IndexedDB:", e));
    });
  }, [localTrackers, propTrackers]);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "completed">("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  // Dynamic categories state loaded from localStorage with standard fallbacks
  const [categories, setCategories] = useState<string[]>(() => {
    try {
      const stored = localStorage.getItem("nertracker.categories");
      return stored ? JSON.parse(stored) : ["Work", "Personal", "Health", "Performance", "Retargeting"];
    } catch {
      return ["Work", "Personal", "Health", "Performance", "Retargeting"];
    }
  });

  // Save categories to local storage
  useEffect(() => {
    try {
      localStorage.setItem("nertracker.categories", JSON.stringify(categories));
    } catch (e) {
      console.error(e);
    }
  }, [categories]);

  // Task Templates state loaded from localStorage with default fallbacks
  const [templates, setTemplates] = useState<TaskTemplate[]>(() => {
    try {
      const stored = localStorage.getItem("nertracker.templates");
      return stored ? JSON.parse(stored) : INITIAL_TEMPLATES;
    } catch {
      return INITIAL_TEMPLATES;
    }
  });

  // Save templates to localStorage on changes
  useEffect(() => {
    try {
      localStorage.setItem("nertracker.templates", JSON.stringify(templates));
    } catch (e) {
      console.error(e);
    }
  }, [templates]);

  // AI Smart Suggestions interface and states
  interface SmartSuggestion {
    title: string;
    description: string;
    category: string;
    priority: "Low" | "Medium" | "High";
    actionType: "optimize" | "create";
    trackerId?: string;
    suggestedHour: string;
  }

  const [aiSuggestions, setAiSuggestions] = useState<SmartSuggestion[]>(() => {
    try {
      const stored = localStorage.getItem("nertracker.ai_suggestions");
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });
  const [loadingAi, setLoadingAi] = useState(false);

  // Sync suggestions to localStorage
  useEffect(() => {
    try {
      localStorage.setItem("nertracker.ai_suggestions", JSON.stringify(aiSuggestions));
    } catch (e) {
      console.error(e);
    }
  }, [aiSuggestions]);

  const fetchAiSuggestions = async () => {
    setLoadingAi(true);
    try {
      const response = await fetch("/api/public/suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trackers,
          currentTime: new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
        }),
      });

      if (!response.ok) {
        throw new Error("Falha na comunicação com o servidor de IA.");
      }

      const data = await response.json();
      if (data.suggestions && data.suggestions.length > 0) {
        setAiSuggestions(data.suggestions);
        toast.success("🧠 Sugestões de IA atualizadas com sucesso!");
      } else {
        toast.warning("Nenhuma sugestão retornada pelo modelo.");
      }
    } catch (e: any) {
      console.error(e);
      toast.error("Erro ao carregar sugestões: " + (e.message || "Tente novamente mais tarde."));
    } finally {
      setLoadingAi(false);
    }
  };

  // Category Color Helper Function
  const getCategoryColor = (category: string) => {
    const norm = category.toLowerCase().trim();
    if (norm === "work" || norm === "trabalho") return "text-blue-400";
    if (norm === "personal" || norm === "pessoal") return "text-purple-400";
    if (norm === "health" || norm === "saúde" || norm === "saude") return "text-emerald-400";
    if (norm === "performance") return "text-orange-400";
    if (norm === "retargeting") return "text-rose-400";

    const textColors = [
      "text-cyan-400",
      "text-pink-400",
      "text-amber-400",
      "text-teal-400",
      "text-indigo-400",
      "text-fuchsia-400"
    ];
    let hash = 0;
    for (let i = 0; i < category.length; i++) {
      hash = category.charCodeAt(i) + ((hash << 5) - hash);
    }
    const index = Math.abs(hash) % textColors.length;
    return textColors[index];
  };
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"createdAt" | "dueDate">("createdAt");
  const [activeTab, setActiveTab] = useState<"trackers" | "insights" | "achievements" | "archive">("trackers");
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  useEffect(() => {
    setSelectedIds([]);
    setIsSelectionMode(false);
  }, [activeTab]);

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
  const [reminderTime, setReminderTime] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);
  const [expandedNotes, setExpandedNotes] = useState<Record<string, boolean>>({});

  const toggleNotes = (id: string) => {
    setExpandedNotes((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  const [draggedItemId, setDraggedItemId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Global Keyboard Shortcuts (Ctrl+N, Cmd+N, /, Ctrl+K, Cmd+K, Ctrl+/, Alt+1-4, Ctrl+E, Ctrl+I, Esc)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isInput = document.activeElement?.tagName === "INPUT" || document.activeElement?.tagName === "TEXTAREA";

      // Toggle shortcuts overlay on 'Ctrl+/' or 'Cmd+/'
      if ((e.ctrlKey || e.metaKey) && e.key === "/") {
        e.preventDefault();
        setShowShortcutsOverlay((prev) => !prev);
        return;
      }

      // Toggle shortcuts overlay on '?' when not in an input
      if (!isInput && (e.key === "?" || (e.shiftKey && e.key === "?"))) {
        e.preventDefault();
        setShowShortcutsOverlay((prev) => !prev);
        return;
      }

      // Close overlays and forms on Escape
      if (e.key === "Escape") {
        setShowShortcutsOverlay(false);
        setShowAddForm(false);
        return;
      }

      // Create new tracker
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setShowAddForm((prev) => {
          if (!prev) {
            toast.success("Atalho Ctrl+N: Formulário de Novo Rastreio aberto!");
            setActiveTab("trackers");
          }
          return !prev;
        });
        return;
      }

      // Focus search input on '/' or 'Ctrl+K' / 'Cmd+K'
      if (!isInput && e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      // Tab navigation shortcuts
      if (e.altKey && e.key === "1") {
        e.preventDefault();
        setActiveTab("trackers");
        toast.info("Atalho: Canais e Objetivos");
        return;
      } else if (e.altKey && e.key === "2") {
        e.preventDefault();
        setActiveTab("insights");
        toast.info("Atalho: Insights de Produtividade");
        return;
      } else if (e.altKey && e.key === "3") {
        e.preventDefault();
        setActiveTab("achievements");
        toast.info("Atalho: Conquistas & Nível");
        return;
      } else if (e.altKey && e.key === "4") {
        e.preventDefault();
        setActiveTab("archive");
        toast.info("Atalho: Arquivo Oculto");
        return;
      }

      // Export CSV shortcut
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") {
        e.preventDefault();
        handleExportCsv();
        return;
      }

      // Trigger AI Suggestions shortcut
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "i") {
        e.preventDefault();
        fetchAiSuggestions();
        return;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [trackers, soundEffectsEnabled, aiSuggestions]);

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

  // Completion Rate over the last 30 days
  const completionRateTrendData = useMemo(() => {
    const today = new Date();
    const list: { date: string; displayDate: string; "Taxa de Conclusão": number; "Ativos": number; "Concluídos": number }[] = [];
    
    for (let i = 29; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const dateStr = d.toISOString().split("T")[0];
      const [year, month, day] = dateStr.split("-");
      
      let totalCreatedOnOrBefore = 0;
      let completedOnOrBefore = 0;

      trackers.forEach((t) => {
        const createdStr = t.createdAt.split("T")[0];
        if (createdStr <= dateStr) {
          totalCreatedOnOrBefore++;
          if (t.completed && t.completedAt) {
            const compStr = t.completedAt.split("T")[0];
            if (compStr <= dateStr) {
              completedOnOrBefore++;
            }
          }
        }
      });

      const rate = totalCreatedOnOrBefore > 0 
        ? Math.round((completedOnOrBefore / totalCreatedOnOrBefore) * 100) 
        : 100;

      list.push({
        date: dateStr,
        displayDate: `${day}/${month}`,
        "Taxa de Conclusão": rate,
        "Ativos": totalCreatedOnOrBefore - completedOnOrBefore,
        "Concluídos": completedOnOrBefore,
      });
    }

    return list;
  }, [trackers]);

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

  // Approach / Overdue Alerts Trigger with Browser Push Notifications
  useEffect(() => {
    if (!trackers || trackers.length === 0) return;

    let overdueCount = 0;
    let approachingCount = 0;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Load already notified items to prevent duplicate notification spams
    let notifiedMap: Record<string, string> = {};
    try {
      const stored = localStorage.getItem("nertracker.notified_deadlines");
      if (stored) notifiedMap = JSON.parse(stored);
    } catch (e) {
      console.error(e);
    }

    const updatedNotifiedMap = { ...notifiedMap };
    let hasNewNotification = false;

    trackers.forEach((item) => {
      if (!item.completed && item.dueDate) {
        const due = new Date(item.dueDate + "T00:00:00");
        const diffTime = due.getTime() - today.getTime();
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        const formattedDate = new Date(item.dueDate + "T00:00:00").toLocaleDateString("pt-BR");

        if (diffDays < 0) {
          overdueCount++;
          const cacheKey = `${item.id}-overdue`;
          const lastNotified = notifiedMap[cacheKey];
          const isStale = !lastNotified || (Date.now() - new Date(lastNotified).getTime() > 24 * 60 * 60 * 1000);

          if (isStale) {
            notify({
              level: "error",
              title: "Prazo Expirado 🚨",
              body: `O canal "${item.name}" passou do prazo planejado (${formattedDate})!`,
              href: "/campanhas",
            });
            updatedNotifiedMap[cacheKey] = new Date().toISOString();
            hasNewNotification = true;
          }
        } else if (diffDays >= 0 && diffDays <= 3) {
          approachingCount++;
          const cacheKey = `${item.id}-approaching-${diffDays}`;
          const lastNotified = notifiedMap[cacheKey];
          const isStale = !lastNotified || (Date.now() - new Date(lastNotified).getTime() > 24 * 60 * 60 * 1000);

          if (isStale) {
            notify({
              level: "warning",
              title: "Prazo Próximo ⏳",
              body: `A campanha "${item.name}" vence em ${diffDays} ${diffDays === 1 ? "dia" : "dias"} (${formattedDate})!`,
              href: "/campanhas",
            });
            updatedNotifiedMap[cacheKey] = new Date().toISOString();
            hasNewNotification = true;
          }
        }
      }
    });

    if (hasNewNotification) {
      try {
        localStorage.setItem("nertracker.notified_deadlines", JSON.stringify(updatedNotifiedMap));
      } catch (e) {
        console.error(e);
      }
    }

    if (overdueCount > 0) {
      toast.error(`Atenção: ${overdueCount} canais de rastreamento com prazo expirado!`, {
        description: "Existem objetivos que já passaram do prazo planejado. Notificações de feed e push geradas.",
        duration: 7000,
      });
    }
    if (approachingCount > 0) {
      toast.warning(`Aviso de Prazo: ${approachingCount} campanhas vencem nos próximos 3 dias!`, {
        description: "Revisar canais marcados com prazo crítico para evitar gargalos. Notificações de feed e push geradas.",
        duration: 6000,
      });
    }
  }, [trackers, notify]);

  // Reminders Background Scanner
  useEffect(() => {
    const checkReminders = () => {
      const now = new Date();
      let hasUpdates = false;

      setTrackers((prev) => {
        const next = prev.map((item) => {
          if (!item.completed && item.reminderTime && !item.reminderTriggered) {
            const scheduled = new Date(item.reminderTime);
            if (now >= scheduled) {
              // Trigger browser notification and feed item
              notify({
                level: "info",
                title: "Lembrete de Campanha! ⏰",
                body: `Está na hora de otimizar ou analisar o canal "${item.name}"!`,
                href: "/campanhas",
              });
              
              toast.info(`Lembrete: "${item.name}"`, {
                description: "Hora planejada para otimização ou análise de tráfego atingida!",
                duration: 9000,
              });

              hasUpdates = true;
              return {
                ...item,
                reminderTriggered: true
              };
            }
          }
          return item;
        });

        return hasUpdates ? next : prev;
      });
    };

    // Run once on mount, then every 15 seconds
    checkReminders();
    const interval = setInterval(checkReminders, 15000);
    return () => clearInterval(interval);
  }, [setTrackers, notify]);

  const toggleTrackerStatus = (id: string) => {
    // Play subtle audio feedback and trigger confetti when completing a task/tracker
    const itemToToggle = trackers.find((t) => t.id === id);
    if (itemToToggle && !itemToToggle.completed) {
      playCompletionSound();
      
      // Check if it's a recurring streak milestone
      if (itemToToggle.recurring && itemToToggle.recurring !== "none") {
        const nextStreak = (itemToToggle.streak ?? 0) + 1;
        if (nextStreak >= 5) {
          triggerSpecialConfetti();
          setTimeout(() => {
            toast.success(`🔥 INCRÍVEL: SEQUÊNCIA DE OURO ATINGIDA!`, {
              description: `Você alcançou a fantástica marca de ${nextStreak} dias seguidos completando o canal "${itemToToggle.name}"!`,
              duration: 8000,
            });
          }, 100);
        } else {
          triggerConfetti();
        }
      } else {
        triggerConfetti();
      }
    }

    setTrackers((prev) => {
      const updated = prev.map((item) => {
        if (item.id === id) {
          const nextCompleted = !item.completed;
          return {
            ...item,
            completed: nextCompleted,
            completedAt: nextCompleted ? new Date().toISOString() : undefined,
            streak: nextCompleted && item.recurring && item.recurring !== "none"
              ? (item.streak ?? 0) + 1
              : item.streak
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
        const nextStreak = (completedItem.streak ?? 0) + 1;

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
          streak: nextStreak, // Carry over and persist the incremented streak!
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

  const toggleArchiveTracker = (id: string) => {
    setTrackers((prev) => {
      const isArchiving = !prev.find((item) => item.id === id)?.archived;
      if (isArchiving) {
        toast.success("Canal movido para o arquivo com sucesso!");
      } else {
        toast.success("Canal restaurado do arquivo para a lista ativa!");
      }
      return prev.map((item) => {
        if (item.id === id) {
          return {
            ...item,
            archived: isArchiving,
          };
        }
        return item;
      });
    });
  };

  const bulkComplete = () => {
    if (selectedIds.length === 0) return;
    
    playCompletionSound();
    triggerConfetti();
    
    setTrackers((prev) => {
      return prev.map((item) => {
        if (selectedIds.includes(item.id)) {
          return {
            ...item,
            completed: true,
            completedAt: new Date().toISOString()
          };
        }
        return item;
      });
    });
    
    toast.success(`🎉 ${selectedIds.length} canais concluídos com sucesso!`);
    setSelectedIds([]);
    setIsSelectionMode(false);
  };

  const bulkArchive = () => {
    if (selectedIds.length === 0) return;
    const isArchiving = activeTab !== "archive";
    
    setTrackers((prev) => {
      return prev.map((item) => {
        if (selectedIds.includes(item.id)) {
          return {
            ...item,
            archived: isArchiving
          };
        }
        return item;
      });
    });
    
    toast.success(
      isArchiving 
        ? `📦 ${selectedIds.length} canais arquivados com sucesso!` 
        : `📤 ${selectedIds.length} canais restaurados do arquivo com sucesso!`
    );
    setSelectedIds([]);
    setIsSelectionMode(false);
  };

  const bulkDelete = () => {
    if (selectedIds.length === 0) return;
    
    setTrackers((prev) => {
      return prev.filter((item) => !selectedIds.includes(item.id));
    });
    
    toast.success(`🗑️ ${selectedIds.length} canais excluídos permanentemente.`);
    setSelectedIds([]);
    setIsSelectionMode(false);
  };

  const handleLoadTemplate = (templateId: string) => {
    if (!templateId) return;
    const tpl = templates.find((t) => t.id === templateId);
    if (tpl) {
      setName(tpl.name);
      setPlatform(tpl.platform);
      setUtmSource(tpl.utmSource);
      setUtmMedium(tpl.utmMedium);
      setUtmCampaign(tpl.utmCampaign);
      setCategory(tpl.category);
      setPriority(tpl.priority);
      setNotes(tpl.notes || "");
      setRecurring(tpl.recurring);
      toast.success(`Modelo "${tpl.templateName}" carregado com sucesso!`);
    }
  };

  const handleSaveAsTemplate = () => {
    if (!name.trim()) {
      toast.error("Por favor, preencha o Nome da Campanha antes de salvar como modelo.");
      return;
    }
    const templateTitle = prompt("Digite o nome para o seu novo modelo (Ex: Campanha Especial Meta):");
    if (!templateTitle || !templateTitle.trim()) return;

    const newTemplate: TaskTemplate = {
      id: `tpl-${Date.now()}`,
      templateName: templateTitle.trim(),
      name: name.trim(),
      platform,
      utmSource: utmSource.trim(),
      utmMedium: utmMedium.trim(),
      utmCampaign: utmCampaign.trim(),
      category,
      priority,
      notes: notes.trim() || undefined,
      recurring,
    };

    setTemplates((prev) => [newTemplate, ...prev]);
    toast.success(`Modelo "${templateTitle.trim()}" salvo com sucesso!`);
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
      reminderTime: reminderTime || undefined,
      reminderTriggered: false,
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
    setReminderTime("");
    setShowAddForm(false);
  };

  const filteredTrackers = useMemo(() => {
    return trackers.filter((item) => {
      // Archive Tab filter: if on archive tab, ONLY show archived. Otherwise, ONLY show non-archived.
      const matchesArchiveTab = activeTab === "archive" ? item.archived === true : !item.archived;
      if (!matchesArchiveTab) return false;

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
  }, [trackers, search, filter, categoryFilter, priorityFilter, activeTab]);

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

  // Export Filtered/Sorted Items to a highly formatted PDF Report
  const exportPdf = () => {
    try {
      const doc = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4",
      });

      // Colors
      const primaryColor = [99, 102, 241]; // Indigo
      const darkColor = [30, 41, 59]; // slate-800
      const lightGray = [241, 245, 249]; // slate-100
      const textMuted = [100, 116, 139]; // slate-500

      // Title & Header Banner
      doc.setFillColor(primaryColor[0], primaryColor[1], primaryColor[2]);
      doc.rect(0, 0, 210, 35, "F");

      // Title Text
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(22);
      doc.text("NerTracker Pro - Relatorio de Performance", 15, 22);

      // Date
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      const dateStr = new Date().toLocaleDateString("pt-BR") + " " + new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
      doc.text(`Gerado em: ${dateStr}`, 145, 22);

      // 1. Dashboard Overview Metrics Card section
      doc.setTextColor(darkColor[0], darkColor[1], darkColor[2]);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(14);
      doc.text("1. Resumo do Painel de Controle", 15, 50);

      // Add a nice line separator
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.5);
      doc.line(15, 53, 195, 53);

      // Metrics Grid Box (Completed, Active, Rate, Goal)
      const totalTrackers = trackers.length;
      const completedTrackers = trackers.filter(t => t.completed).length;
      const activeTrackers = totalTrackers - completedTrackers;
      const rate = totalTrackers > 0 ? Math.round((completedTrackers / totalTrackers) * 100) : 0;

      doc.setFillColor(lightGray[0], lightGray[1], lightGray[2]);
      doc.rect(15, 58, 85, 30, "F");
      doc.rect(110, 58, 85, 30, "F");

      // Left Box Text
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
      doc.text("STATUS GERAL DE ENTREGAS", 20, 65);
      doc.setFontSize(12);
      doc.setTextColor(darkColor[0], darkColor[1], darkColor[2]);
      doc.text(`Canais Totais: ${totalTrackers}`, 20, 73);
      doc.text(`Concluidos: ${completedTrackers}  |  Ativos: ${activeTrackers}`, 20, 81);

      // Right Box Text
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
      doc.text("EFICIENCIA OPERACIONAL", 115, 65);
      doc.setFontSize(12);
      doc.setTextColor(darkColor[0], darkColor[1], darkColor[2]);
      doc.text(`Taxa de Conclusao: ${rate}%`, 115, 73);
      doc.text(`Metas Diarias de Hoje: ${dailyProgress.completedToday} / ${dailyGoal}`, 115, 81);

      // 2. Financial Metrics & ROAS section
      doc.setFont("helvetica", "bold");
      doc.setFontSize(14);
      doc.text("2. Metricas Financeiras & Faturamento", 15, 102);
      doc.line(15, 105, 195, 105);

      // Calculate totals
      let totalSpend = 0;
      let totalRevenue = 0;
      trackers.forEach(t => {
        totalSpend += t.spend || 0;
        totalRevenue += t.revenue || 0;
      });
      const totalProfit = totalRevenue - totalSpend;
      const overallRoas = totalSpend > 0 ? (totalRevenue / totalSpend) : 0;

      doc.setFillColor(lightGray[0], lightGray[1], lightGray[2]);
      doc.rect(15, 110, 180, 25, "F");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(darkColor[0], darkColor[1], darkColor[2]);
      doc.text(`Gasto Total: R$ ${totalSpend.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 22, 118);
      doc.text(`Receita Total: R$ ${totalRevenue.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 22, 126);
      doc.text(`Lucro Liquido: R$ ${totalProfit.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 112, 118);
      doc.text(`ROAS Medio: ${overallRoas.toFixed(2)}x`, 112, 126);

      // 3. Task / Campaign Table list section
      doc.setFont("helvetica", "bold");
      doc.setFontSize(14);
      doc.text("3. Lista Consolidada de Canais e Objetivos", 15, 147);
      doc.line(15, 150, 195, 150);

      // Print Table headers
      doc.setFillColor(darkColor[0], darkColor[1], darkColor[2]);
      doc.rect(15, 154, 180, 8, "F");
      
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(9);
      doc.setFont("helvetica", "bold");
      doc.text("Campanha / Canal", 18, 159);
      doc.text("Plataforma", 78, 159);
      doc.text("Prioridade", 118, 159);
      doc.text("Status", 148, 159);
      doc.text("Data Limite", 173, 159);

      // Render items
      doc.setTextColor(darkColor[0], darkColor[1], darkColor[2]);
      doc.setFont("helvetica", "normal");
      
      let yLine = 167;
      const itemsToPrint = sortedAndFilteredTrackers.slice(0, 15); // Print up to 15 items comfortably on page 1
      
      itemsToPrint.forEach((item, index) => {
        // Alternating row background colors
        if (index % 2 === 0) {
          doc.setFillColor(248, 250, 252);
          doc.rect(15, yLine - 4, 180, 6, "F");
        }

        // Title (truncated)
        const nameTrunc = item.name.length > 32 ? item.name.slice(0, 30) + "..." : item.name;
        doc.text(nameTrunc, 18, yLine);
        
        // Platform
        doc.text(item.platform, 78, yLine);
        
        // Priority
        doc.text(item.priority || "Medium", 118, yLine);
        
        // Status
        const statusText = item.completed ? "Concluido" : "Ativo";
        if (item.completed) {
          doc.setTextColor(16, 185, 129); // Green
        } else {
          doc.setTextColor(99, 102, 241); // Indigo
        }
        doc.text(statusText, 148, yLine);
        doc.setTextColor(darkColor[0], darkColor[1], darkColor[2]);

        // Due date
        const dateFormatted = item.dueDate ? new Date(item.dueDate + "T00:00:00").toLocaleDateString("pt-BR") : "N/D";
        doc.text(dateFormatted, 173, yLine);

        yLine += 6;
      });

      // Footer notice
      doc.setFontSize(8);
      doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
      doc.text("NerTracker Pro * Relatorio de Gestao de Trafego Pago * Confidencial", 15, 285);
      doc.text("Pagina 1 de 1", 185, 285);

      // Save PDF
      doc.save(`relatorio_ner_tracker_${new Date().toISOString().slice(0, 10)}.pdf`);
      toast.success("🏆 Relatorio PDF baixado com sucesso!");
    } catch (err: any) {
      console.error(err);
      toast.error("Ocorreu um erro ao gerar o PDF: " + err.message);
    }
  };

  // Priority Insights Calculation
  const priorityInsights = useMemo(() => {
    const counts: Record<string, { completed: number; pending: number; total: number }> = {
      High: { completed: 0, pending: 0, total: 0 },
      Medium: { completed: 0, pending: 0, total: 0 },
      Low: { completed: 0, pending: 0, total: 0 }
    };

    trackers.forEach((t) => {
      const p = t.priority || "Medium";
      if (counts[p]) {
        if (t.completed) {
          counts[p].completed += 1;
        } else {
          counts[p].pending += 1;
        }
        counts[p].total += 1;
      }
    });

    return counts;
  }, [trackers]);

  // Task Performance Dashboard calculations
  const performanceMetrics = useMemo(() => {
    let totalCompletedTasks = 0;
    let totalDurationMs = 0;

    trackers.forEach((t) => {
      if (t.completed && t.completedAt) {
        const start = new Date(t.createdAt).getTime();
        const end = new Date(t.completedAt).getTime();
        const duration = end - start;
        if (duration > 0) {
          totalCompletedTasks++;
          totalDurationMs += duration;
        }
      }
    });

    // Average duration in hours and days
    const averageDurationHours = totalCompletedTasks > 0 
      ? Math.round((totalDurationMs / (1000 * 60 * 60)) * 10) / 10 
      : 0;

    const averageDurationDays = totalCompletedTasks > 0
      ? Math.round((totalDurationMs / (1000 * 60 * 60 * 24)) * 10) / 10
      : 0;

    // Task distribution and completion rate by Category
    const categoryStats: Record<string, { total: number; completed: number; pending: number }> = {};
    
    trackers.forEach((t) => {
      const cat = t.category || "Work";
      if (!categoryStats[cat]) {
        categoryStats[cat] = { total: 0, completed: 0, pending: 0 };
      }
      categoryStats[cat].total++;
      if (t.completed) {
        categoryStats[cat].completed++;
      } else {
        categoryStats[cat].pending++;
      }
    });

    const activeCategoriesData = Object.entries(categoryStats).map(([name, data]) => {
      const rate = data.total > 0 ? Math.round((data.completed / data.total) * 100) : 0;
      return {
        name: name === "Work" ? "Trabalho (Work)" :
              name === "Personal" ? "Pessoal (Personal)" :
              name === "Health" ? "Saúde (Health)" : name,
        "Total": data.total,
        "Concluídas": data.completed,
        "Pendentes": data.pending,
        "Eficiência": rate
      };
    }).sort((a, b) => b["Total"] - a["Total"]);

    return {
      averageDurationHours,
      averageDurationDays,
      activeCategoriesData,
      totalCompletedWithDuration: totalCompletedTasks
    };
  }, [trackers]);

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

  // Daily Task Limit Focus Calculations
  const activeCount = useMemo(() => {
    return trackers.filter((t) => !t.completed).length;
  }, [trackers]);

  const hasExceededLimit = useMemo(() => {
    return dailyTaskLimit > 0 && activeCount > dailyTaskLimit;
  }, [activeCount, dailyTaskLimit]);

  // Daily Progress Calculations (completed today vs daily goal)
  const dailyProgress = useMemo(() => {
    const todayStr = new Date().toISOString().split("T")[0];
    const completedTodayList = trackers.filter((t) => {
      if (!t.completed || !t.completedAt) return false;
      return t.completedAt.split("T")[0] === todayStr;
    });
    const completedToday = completedTodayList.length;
    const percent = dailyGoal > 0 ? Math.min(100, Math.round((completedToday / dailyGoal) * 100)) : 100;
    
    // Motivational messages
    let motivation = "Comece o dia com foco total! Complete seu primeiro canal.";
    if (percent === 0) {
      motivation = "Foco total hoje! Complete seu primeiro canal para iniciar o progresso.";
    } else if (percent < 50) {
      motivation = "Bom começo! Continue analisando e otimizando seus canais.";
    } else if (percent < 100) {
      motivation = "Metas próximas! Só mais um esforço para atingir seu alvo de hoje.";
    } else if (percent === 100) {
      motivation = "Meta atingida! Excelente trabalho de gestão de tráfego hoje! 🎉";
    } else {
      motivation = "Superou as metas! Produtividade e ROAS excepcionais hoje! 🚀";
    }

    return {
      completedToday,
      percent,
      motivation
    };
  }, [trackers, dailyGoal]);

  // Gamification Calculations
  const gamification = useMemo(() => {
    const completedCount = trackers.filter((t) => t.completed).length;
    
    const levels = [
      { name: "Iniciante do Rastreio", min: 0 },
      { name: "Gestor Aprendiz", min: 2 },
      { name: "Otimizador Ativo", min: 4 },
      { name: "Mestre das UTMs", min: 7 },
      { name: "Lenda do ROAS", min: 10 }
    ];

    let currentLevelIdx = 0;
    for (let i = 0; i < levels.length; i++) {
      if (completedCount >= levels[i].min) {
        currentLevelIdx = i;
      }
    }

    const currentLevel = levels[currentLevelIdx];
    const nextLevel = currentLevelIdx < levels.length - 1 ? levels[currentLevelIdx + 1] : null;
    
    const levelMinXP = currentLevel.min;
    const levelMaxXP = nextLevel ? nextLevel.min : currentLevel.min;
    
    // XP is just the completedCount
    const xpInCurrentLevel = completedCount - levelMinXP;
    const xpNeededForNextLevel = nextLevel ? nextLevel.min - levelMinXP : 0;
    const progressPercent = nextLevel 
      ? Math.min(100, (xpInCurrentLevel / xpNeededForNextLevel) * 100) 
      : 100;

    const badges = [
      {
        id: "first_campaign",
        name: "Primeiro Passo",
        desc: "Concluiu seu primeiro canal de rastreamento no painel.",
        icon: "🎯",
        unlocked: completedCount >= 1,
        hint: "Conclua pelo menos 1 canal."
      },
      {
        id: "consistency_3",
        name: "Selo de Consistência",
        desc: "Concluiu 3 canais de rastreamento de tráfego com sucesso.",
        icon: "🔥",
        unlocked: completedCount >= 3,
        hint: "Conclua pelo menos 3 canais."
      },
      {
        id: "traffic_master_5",
        name: "Mestre do Tráfego",
        desc: "Alcançou a marca de 5 canais e metas concluídas.",
        icon: "🏆",
        unlocked: completedCount >= 5,
        hint: "Conclua pelo menos 5 canais."
      },
      {
        id: "roas_emperor_10",
        name: "Império do Retorno",
        desc: "Concluiu 10 canais de rastreamento. Excelente performance de escala!",
        icon: "👑",
        unlocked: completedCount >= 10,
        hint: "Conclua pelo menos 10 canais."
      },
      {
        id: "high_priority_done",
        name: "Foco Total",
        desc: "Completou uma campanha marcada com prioridade Alta.",
        icon: "⚡",
        unlocked: trackers.some((t) => t.completed && t.priority === "High"),
        hint: "Conclua uma tarefa de prioridade Alta."
      },
      {
        id: "recurring_done",
        name: "Automação Infinita",
        desc: "Completou um canal que possui recorrência automática ativa.",
        icon: "🔄",
        unlocked: trackers.some((t) => t.completed && t.recurring && t.recurring !== "none"),
        hint: "Conclua um canal de rastreio recorrente."
      }
    ];

    const unlockedCount = badges.filter((b) => b.unlocked).length;

    return {
      completedCount,
      levelNumber: currentLevelIdx + 1,
      levelName: currentLevel.name,
      progressPercent,
      xpInCurrentLevel,
      xpNeededForNextLevel,
      nextLevelName: nextLevel ? nextLevel.name : "Nível Máximo",
      badges,
      unlockedCount,
      totalBadges: badges.length
    };
  }, [trackers]);

  // Real-time gamification toast notifications
  const prevLevelRef = useRef<number | null>(null);
  const prevUnlockedBadgesRef = useRef<string[]>([]);

  useEffect(() => {
    const currentLevel = gamification.levelNumber;
    const currentUnlockedIds = gamification.badges
      .filter((b) => b.unlocked)
      .map((b) => b.id);

    // Skip trigger on first load/mount
    if (prevLevelRef.current === null) {
      prevLevelRef.current = currentLevel;
      prevUnlockedBadgesRef.current = currentUnlockedIds;
      return;
    }

    // Check for Level Up
    if (currentLevel > prevLevelRef.current) {
      toast.success(`🎉 NOVO NÍVEL ALCANÇADO!`, {
        description: `Parabéns! Você subiu para o Nível ${currentLevel}: "${gamification.levelName}"!`,
        duration: 8000,
      });
      playLevelUpSound();
      triggerSpecialConfetti();
    }

    // Check for Badge Unlock
    currentUnlockedIds.forEach((id) => {
      if (!prevUnlockedBadgesRef.current.includes(id)) {
        const badge = gamification.badges.find((b) => b.id === id);
        if (badge) {
          toast.success(`🏅 CONQUISTA DESBLOQUEADA!`, {
            description: `Você obteve o selo "${badge.name}": ${badge.desc}`,
            duration: 8000,
          });
          playCompletionSound(); // Soft arpeggio sound for badge unlock
          triggerSpecialConfetti();
        }
      }
    });

    // Update refs for next changes
    prevLevelRef.current = currentLevel;
    prevUnlockedBadgesRef.current = currentUnlockedIds;
  }, [gamification]);

  return (
    <div className="space-y-6">
      {/* Premium Segmented Tab Selector at top level */}
      <div className="flex border-b border-border/40 pb-px mb-1 overflow-x-auto whitespace-nowrap items-center justify-between">
        <div className="flex items-center">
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
          <button
            onClick={() => setActiveTab("achievements")}
            className={cn(
              "px-4 py-2 text-sm font-semibold border-b-2 transition-all -mb-px flex items-center gap-2 relative cursor-pointer",
              activeTab === "achievements"
                ? "border-primary text-foreground font-bold"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            <Award className="h-4 w-4 text-primary animate-bounce-slow" /> Conquistas & Nível
            <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-primary/20 text-primary text-[10px] font-bold font-mono">
              {gamification.unlockedCount}/{gamification.totalBadges}
            </span>
          </button>
          <button
            onClick={() => setActiveTab("archive")}
            className={cn(
              "px-4 py-2 text-sm font-semibold border-b-2 transition-all -mb-px flex items-center gap-2 relative cursor-pointer",
              activeTab === "archive"
                ? "border-primary text-foreground font-bold"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            <Archive className="h-4 w-4 text-primary" /> Arquivo Oculto
            <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-primary/20 text-primary text-[10px] font-bold font-mono">
              {trackers.filter(t => t.archived).length}
            </span>
          </button>
        </div>

        {/* Status & Sound Controls Indicator */}
        <div className="flex items-center gap-2 sm:gap-3.5 pr-2 md:pr-4">
          {/* Active Workspace Share / Collaboration Trigger */}
          <button
            onClick={() => setShowCollaborationModal(true)}
            className={cn(
              "h-8 px-2.5 rounded-lg border flex items-center gap-1.5 text-xs font-bold transition-all shrink-0 cursor-pointer select-none",
              activeWorkspace === "personal"
                ? "border-border/80 hover:bg-muted/80 text-muted-foreground hover:text-foreground"
                : "bg-emerald-500/10 border-emerald-500/20 text-emerald-400 hover:bg-emerald-500/15"
            )}
            title="Compartilhamento e Projetos Compartilhados (Múltiplos Usuários)"
          >
            <span>👥 {activeWorkspace === "personal" ? "Base Pessoal" : `Base: ${activeWorkspace.split("@")[0]}`}</span>
          </button>

          {/* Shortcuts Overlay Button */}
          <button
            onClick={() => setShowShortcutsOverlay(true)}
            className="h-8 px-2.5 rounded-lg border border-border/80 hover:bg-muted/80 text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-xs font-bold transition-all shrink-0 cursor-pointer select-none"
            title="Atalhos do Teclado (Ctrl+/)"
          >
            <span className="hidden lg:inline-block px-1.5 py-0.2 rounded bg-muted border border-border text-[9px] font-mono font-bold">Ctrl+/</span>
            <span className="text-[11px]">⌨️ Atalhos</span>
          </button>

          {/* Sound Toggle Button */}
          <button
            onClick={() => {
              const nextVal = !soundEffectsEnabled;
              setSoundEffectsEnabled(nextVal);
              if (nextVal) {
                // Play quick check sound to let user preview their active setting
                try {
                  const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
                  if (AudioContext) {
                    const ctx = new AudioContext();
                    const osc = ctx.createOscillator();
                    const gain = ctx.createGain();
                    osc.type = "sine";
                    osc.frequency.setValueAtTime(600, ctx.currentTime);
                    gain.gain.setValueAtTime(0.04, ctx.currentTime);
                    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
                    osc.connect(gain);
                    gain.connect(ctx.destination);
                    osc.start();
                    osc.stop(ctx.currentTime + 0.2);
                  }
                } catch {}
                toast.success("🔊 Efeitos sonoros ativados!");
              } else {
                toast.info("🔇 Efeitos sonoros silenciados.");
              }
            }}
            className={cn(
              "h-8 px-2.5 rounded-lg border flex items-center gap-1.5 text-xs font-bold transition-all shrink-0 cursor-pointer select-none",
              soundEffectsEnabled
                ? "bg-indigo-500/10 border-indigo-500/20 text-indigo-400 hover:bg-indigo-500/15"
                : "bg-muted border-border text-muted-foreground hover:bg-muted/80"
            )}
            title={soundEffectsEnabled ? "Sons ativos (Clique para silenciar)" : "Sons mudos (Clique para ativar)"}
          >
            {soundEffectsEnabled ? (
              <>
                <Volume2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Sons: Ativos</span>
              </>
            ) : (
              <>
                <VolumeX className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Sons: Mutos</span>
              </>
            )}
          </button>

          {/* Online/Offline Status */}
          <div className="hidden md:flex items-center gap-2">
            {isSyncing ? (
              <div className="flex items-center gap-1.5 text-xs text-primary font-semibold font-mono animate-pulse">
                <span className="h-2 w-2 rounded-full bg-primary animate-ping" />
                <span>Sincronizando...</span>
              </div>
            ) : isOnline ? (
              <div className="flex items-center gap-1.5 text-xs text-emerald-400 font-semibold font-mono">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]" />
                <span>Online (Nuvem)</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-xs text-amber-500 font-semibold font-mono">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-500 animate-pulse shadow-[0_0_8px_rgba(245,158,11,0.5)]" />
                <span>Modo Offline</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {activeTab === "achievements" ? (
        /* ACHIEVEMENTS TAB VIEW */
        <div className="space-y-6 animate-in fade-in duration-300">
          {/* Main Level Progress Banner */}
          <Card className="border border-border/40 bg-gradient-to-br from-card/60 to-primary/5 shadow-md relative overflow-hidden">
            <div className="absolute top-0 right-0 h-40 w-40 bg-primary/5 rounded-full blur-3xl -z-10" />
            <CardContent className="p-6">
              <div className="flex flex-col md:flex-row items-center gap-6 justify-between">
                <div className="flex items-center gap-4">
                  <div className="relative flex items-center justify-center h-16 w-16 rounded-2xl bg-primary/10 border border-primary/20 text-3xl font-black text-primary animate-pulse shadow-[0_0_15px_oklch(0.65_0.22_295/0.2)]">
                    {gamification.levelNumber}
                  </div>
                  <div>
                    <span className="text-xs uppercase tracking-wider font-bold text-primary font-mono block">Nível do Gestor</span>
                    <h2 className="text-xl font-black text-foreground tracking-tight">{gamification.levelName}</h2>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Você completou <strong className="text-foreground">{gamification.completedCount} campanhas</strong> no total.
                    </p>
                  </div>
                </div>

                <div className="w-full md:max-w-md flex-1 space-y-2">
                  <div className="flex items-center justify-between text-xs text-muted-foreground font-medium">
                    <span className="flex items-center gap-1">
                      Progresso do Nível: <strong className="text-foreground font-mono">{Math.round(gamification.progressPercent)}%</strong>
                    </span>
                    <span>
                      {gamification.nextLevelName !== "Nível Máximo" ? (
                        <>
                          Faltam <strong className="text-foreground font-mono">{gamification.xpNeededForNextLevel - gamification.xpInCurrentLevel}</strong> para <strong className="text-foreground">{gamification.nextLevelName}</strong>
                        </>
                      ) : (
                        "Nível Máximo Alcançado!"
                      )}
                    </span>
                  </div>
                  <div className="h-2.5 w-full bg-muted/40 rounded-full overflow-hidden p-0.5 border border-border/10">
                    <div 
                      className="h-full bg-gradient-to-r from-primary via-indigo-500 to-emerald-500 rounded-full transition-all duration-700 ease-out"
                      style={{ width: `${gamification.progressPercent}%` }}
                    />
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Grid of badges */}
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-foreground tracking-tight uppercase">Conquistas & Selos Obtidos</h3>
                <p className="text-xs text-muted-foreground">Desbloqueie conquistas gerenciando e completando campanhas com alta performance.</p>
              </div>
              <div className="self-start sm:self-auto text-xs text-muted-foreground font-bold font-mono px-2.5 py-1 bg-muted/50 border border-border/40 rounded-lg shrink-0">
                🏅 {gamification.unlockedCount} / {gamification.totalBadges} Desbloqueados
              </div>
            </div>

            <div className="grid gap-4 grid-cols-1 md:grid-cols-2 lg:grid-cols-3">
              {gamification.badges.map((badge) => (
                <Card 
                  key={badge.id}
                  className={cn(
                    "border transition-all duration-300 overflow-hidden relative group",
                    badge.unlocked 
                      ? "border-emerald-500/20 bg-emerald-500/[0.02] hover:border-emerald-500/40" 
                      : "border-border/30 bg-card/10 opacity-75 grayscale hover:opacity-100"
                  )}
                >
                  {badge.unlocked && (
                    <div className="absolute top-0 right-0 h-16 w-16 bg-emerald-500/5 rounded-full blur-2xl pointer-events-none -z-10" />
                  )}

                  <CardContent className="p-5 flex items-start gap-4">
                    <div className={cn(
                      "flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-2xl border transition-transform duration-300 group-hover:scale-110",
                      badge.unlocked 
                        ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-500 shadow-[0_0_12px_rgba(16,185,129,0.15)]" 
                        : "bg-muted/40 border-border/50 text-muted-foreground"
                    )}>
                      {badge.icon}
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5">
                        <h4 className={cn(
                          "text-sm font-bold tracking-tight",
                          badge.unlocked ? "text-foreground" : "text-muted-foreground"
                        )}>
                          {badge.name}
                        </h4>
                        {badge.unlocked ? (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-500/15 text-emerald-400 font-mono tracking-wider uppercase">
                            ✓ Ativa
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-muted/80 text-muted-foreground font-mono tracking-wider uppercase">
                            Bloqueada
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        {badge.desc}
                      </p>
                      {!badge.unlocked && (
                        <p className="text-[10px] text-primary font-semibold font-mono mt-1 pt-1 border-t border-border/10 font-bold">
                          🎯 {badge.hint}
                        </p>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>

          {/* Interactive Gamification FAQ / Motivator banner */}
          <Card className="border border-border/40 bg-card/20">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-amber-500" /> Como Funciona a Gamificação do NerTracker?
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs leading-relaxed text-muted-foreground space-y-2">
              <p>
                A cada meta, entrega ou canal concluído e atualizado no painel, você acumula **XP (Pontos de Experiência)**. Ao subir de nível, você destrava novos títulos e medalhas digitais, estimulando sua rotina produtiva e mantendo o rastreamento das suas campanhas sempre impecável e atualizado!
              </p>
              <p>
                <b>Dica de Ouro:</b> Ative as notificações do sistema (Toasts) para ver balões celebrativos e alertas de conquistas em tempo real logo ao clicar no checkbox de "Concluir" de qualquer card de tráfego ativo!
              </p>
            </CardContent>
          </Card>
        </div>
      ) : activeTab === "insights" ? (
        /* INSIGHTS TAB VIEW */
        <div className="space-y-6">
          {/* AI Smart Suggestions Panel */}
          <Card className="border border-indigo-500/20 bg-indigo-500/[0.02] shadow-[0_0_24px_rgba(99,102,241,0.04)] relative overflow-hidden group">
            {/* Elegant visual backdrop blur accent */}
            <div className="absolute top-0 right-0 h-32 w-32 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none -z-10 transition-transform duration-1000 group-hover:scale-110" />

            <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <CardTitle className="text-base font-bold tracking-tight flex items-center gap-2 text-foreground">
                  <Sparkles className="h-4 w-4 text-indigo-400 animate-pulse" /> Sugestões Inteligentes com IA
                </CardTitle>
                <CardDescription className="text-xs">
                  Recomendações táticas em tempo real baseadas no seu histórico operacional de tráfego, ROAS e hora do dia.
                </CardDescription>
              </div>
              <Button 
                size="sm" 
                onClick={fetchAiSuggestions} 
                disabled={loadingAi}
                className="self-start sm:self-auto h-8 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold transition-all shadow-[0_0_12px_rgba(99,102,241,0.25)] hover:shadow-[0_0_16px_rgba(99,102,241,0.4)] cursor-pointer"
              >
                {loadingAi ? (
                  <>
                    <Activity className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Analisando Padrões...
                  </>
                ) : (
                  <>
                    <Sparkles className="mr-1.5 h-3.5 w-3.5" /> Atualizar com IA
                  </>
                )}
              </Button>
            </CardHeader>
            <CardContent>
              {aiSuggestions.length === 0 ? (
                <div className="flex flex-col items-center justify-center text-center py-8 px-4 rounded-xl border border-dashed border-border/40 bg-card/20">
                  <div className="h-10 w-10 rounded-full bg-indigo-500/10 text-indigo-400 flex items-center justify-center mb-3">
                    <Sparkles className="h-5 w-5" />
                  </div>
                  <h4 className="text-xs font-bold text-foreground">Pronto para Gerar Insights?</h4>
                  <p className="text-[11px] text-muted-foreground mt-1 max-w-md leading-relaxed">
                    Clique no botão "Atualizar com IA" acima para que o Gemini analise seus canais ativos, taxas de ROAS e hora atual para produzir recomendações operacionais exclusivas.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {aiSuggestions.map((sug, i) => (
                    <div 
                      key={i} 
                      className="p-4 rounded-xl border border-border/10 bg-background/50 hover:border-indigo-500/20 hover:bg-indigo-500/[0.01] transition-all duration-300 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className={cn(
                            "px-2 py-0.5 rounded text-[9px] font-bold font-mono tracking-wider uppercase border",
                            sug.actionType === "optimize" 
                              ? "bg-amber-500/10 border-amber-500/20 text-amber-400" 
                              : "bg-emerald-500/10 border-emerald-500/20 text-emerald-400"
                          )}>
                            {sug.actionType === "optimize" ? "⚡ Otimização" : "✨ Novo Canal"}
                          </span>
                          <span className="text-[10px] text-muted-foreground font-mono flex items-center gap-1">
                            ⏰ {sug.suggestedHour}
                          </span>
                        </div>

                        <h4 className="text-xs font-bold text-foreground leading-snug tracking-tight">{sug.title}</h4>
                        <p className="text-[11px] text-muted-foreground leading-relaxed">{sug.description}</p>
                      </div>

                      <div className="pt-2 border-t border-border/5 flex items-center justify-between gap-2">
                        <span className="text-[10px] text-muted-foreground font-medium truncate">
                          🏷️ {sug.category}
                        </span>
                        
                        {sug.actionType === "optimize" && sug.trackerId && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              // Filter list to this tracker and navigate back to lists tab!
                              const target = trackers.find((t) => t.id === sug.trackerId);
                              if (target) {
                                setSearch(target.name);
                                setActiveTab("trackers");
                                toast.success(`Exibindo canal "${target.name}" para otimização imediata!`);
                              } else {
                                toast.error("Este canal não pôde ser localizado mais.");
                              }
                            }}
                            className="h-7 text-[10px] font-bold text-indigo-400 hover:text-indigo-300 hover:bg-indigo-500/5 px-2 cursor-pointer shrink-0"
                          >
                            Ir para Canal →
                          </Button>
                        )}

                        {sug.actionType === "create" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              // Open modal and pre-fill form fields!
                              setName(sug.title);
                              setCategory(sug.category);
                              setPriority(sug.priority);
                              setNotes(`Canal inovador recomendado pela IA do Gemini baseado em lacunas de dados às ${sug.suggestedHour}.`);
                              setShowAddForm(true);
                              setActiveTab("trackers");
                              toast.success("Campos preenchidos! Salve o novo canal recomendado.");
                            }}
                            className="h-7 text-[10px] font-bold text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/5 px-2 cursor-pointer shrink-0"
                          >
                            Criar Canal →
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Daily Progress Widget (completed today vs daily goal) */}
            <Card className="border border-border/40 bg-gradient-to-br from-card/60 to-primary/[0.03] relative overflow-hidden group">
              <div className="absolute top-0 right-0 h-16 w-16 bg-primary/5 rounded-full blur-xl transition-all group-hover:scale-125 duration-500" />
              <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Progresso Diário</CardTitle>
                <div className="flex items-center gap-1 select-none">
                  <button
                    onClick={() => {
                      setDailyGoal(prev => Math.max(1, prev - 1));
                      toast.info("Meta diária atualizada!");
                    }}
                    className="h-5 w-5 rounded hover:bg-muted border border-border/50 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer text-xs font-black transition-colors"
                    title="Diminuir Meta"
                  >
                    -
                  </button>
                  <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border border-border/60 bg-muted/40 text-foreground" title="Sua meta de hoje">
                    Meta: {dailyGoal}
                  </span>
                  <button
                    onClick={() => {
                      setDailyGoal(prev => prev + 1);
                      toast.success("Meta diária aumentada!");
                    }}
                    className="h-5 w-5 rounded hover:bg-muted border border-border/50 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer text-xs font-black transition-colors"
                    title="Aumentar Meta"
                  >
                    +
                  </button>
                </div>
              </CardHeader>
              <CardContent className="space-y-2">
                <div className="flex items-baseline justify-between">
                  <div className="text-2xl font-black font-mono tracking-tight text-foreground flex items-center gap-1.5">
                    {dailyProgress.completedToday}
                    <span className="text-xs text-muted-foreground font-semibold">/ {dailyGoal}</span>
                  </div>
                  <div className="text-sm font-black text-primary font-mono">{dailyProgress.percent}%</div>
                </div>

                {/* Progress bar with active gradients and shadow glow tracking */}
                <div className="space-y-1.5">
                  <div className="h-2 w-full bg-muted/50 rounded-full overflow-hidden p-0.5 border border-border/10">
                    <div 
                      className="h-full bg-gradient-to-r from-primary to-emerald-500 rounded-full transition-all duration-500"
                      style={{ width: `${dailyProgress.percent}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-muted-foreground/90 font-semibold leading-relaxed italic truncate" title={dailyProgress.motivation}>
                    {dailyProgress.motivation}
                  </p>
                </div>
              </CardContent>
            </Card>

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

          {/* Priority Task Insights Panel */}
          <Card className="border border-border/40 bg-card/40 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-semibold tracking-tight">Resumo de Produtividade por Prioridade</CardTitle>
              <CardDescription className="text-xs">Divisão de campanhas concluídas versus pendentes por nível de criticidade (Alta, Média, Baixa).</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {/* High Priority Card */}
                <div className="rounded-xl border border-rose-500/10 bg-rose-500/[0.01] p-4.5 space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-rose-400">Prioridade Alta</span>
                    <span className="text-xs font-mono font-bold text-rose-500/80 px-2 py-0.5 rounded border border-rose-500/20 bg-rose-500/5">
                      {priorityInsights.High.total} no total
                    </span>
                  </div>
                  
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div className="p-2.5 rounded-lg bg-background/50 border border-border/10">
                      <span className="text-[10px] text-muted-foreground block font-medium uppercase tracking-wider">Concluídas</span>
                      <span className="text-lg font-bold font-mono text-emerald-500">{priorityInsights.High.completed}</span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-background/50 border border-border/10">
                      <span className="text-[10px] text-muted-foreground block font-medium uppercase tracking-wider">Pendentes</span>
                      <span className="text-lg font-bold font-mono text-rose-400">{priorityInsights.High.pending}</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs text-muted-foreground font-semibold">
                      <span>Progresso</span>
                      <span className="font-mono text-foreground">
                        {priorityInsights.High.total > 0 
                          ? Math.round((priorityInsights.High.completed / priorityInsights.High.total) * 100) 
                          : 0}%
                      </span>
                    </div>
                    <div className="h-2 w-full bg-muted/40 rounded-full overflow-hidden">
                      <div 
                        className="h-full bg-rose-500 rounded-full transition-all duration-500"
                        style={{ 
                          width: `${priorityInsights.High.total > 0 
                            ? (priorityInsights.High.completed / priorityInsights.High.total) * 100 
                            : 0}%` 
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* Medium Priority Card */}
                <div className="rounded-xl border border-amber-500/10 bg-amber-500/[0.01] p-4.5 space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-amber-400">Prioridade Média</span>
                    <span className="text-xs font-mono font-bold text-amber-500/80 px-2 py-0.5 rounded border border-amber-500/20 bg-amber-500/5">
                      {priorityInsights.Medium.total} no total
                    </span>
                  </div>
                  
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div className="p-2.5 rounded-lg bg-background/50 border border-border/10">
                      <span className="text-[10px] text-muted-foreground block font-medium uppercase tracking-wider">Concluídas</span>
                      <span className="text-lg font-bold font-mono text-emerald-500">{priorityInsights.Medium.completed}</span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-background/50 border border-border/10">
                      <span className="text-[10px] text-muted-foreground block font-medium uppercase tracking-wider">Pendentes</span>
                      <span className="text-lg font-bold font-mono text-amber-400">{priorityInsights.Medium.pending}</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs text-muted-foreground font-semibold">
                      <span>Progresso</span>
                      <span className="font-mono text-foreground">
                        {priorityInsights.Medium.total > 0 
                          ? Math.round((priorityInsights.Medium.completed / priorityInsights.Medium.total) * 100) 
                          : 0}%
                      </span>
                    </div>
                    <div className="h-2 w-full bg-muted/40 rounded-full overflow-hidden">
                      <div 
                        className="h-full bg-amber-500 rounded-full transition-all duration-500"
                        style={{ 
                          width: `${priorityInsights.Medium.total > 0 
                            ? (priorityInsights.Medium.completed / priorityInsights.Medium.total) * 100 
                            : 0}%` 
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* Low Priority Card */}
                <div className="rounded-xl border border-blue-500/10 bg-blue-500/[0.01] p-4.5 space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-blue-400">Prioridade Baixa</span>
                    <span className="text-xs font-mono font-bold text-blue-500/80 px-2 py-0.5 rounded border border-blue-500/20 bg-blue-500/5">
                      {priorityInsights.Low.total} no total
                    </span>
                  </div>
                  
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div className="p-2.5 rounded-lg bg-background/50 border border-border/10">
                      <span className="text-[10px] text-muted-foreground block font-medium uppercase tracking-wider">Concluídas</span>
                      <span className="text-lg font-bold font-mono text-emerald-500">{priorityInsights.Low.completed}</span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-background/50 border border-border/10">
                      <span className="text-[10px] text-muted-foreground block font-medium uppercase tracking-wider">Pendentes</span>
                      <span className="text-lg font-bold font-mono text-blue-400">{priorityInsights.Low.pending}</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs text-muted-foreground font-semibold">
                      <span>Progresso</span>
                      <span className="font-mono text-foreground">
                        {priorityInsights.Low.total > 0 
                          ? Math.round((priorityInsights.Low.completed / priorityInsights.Low.total) * 100) 
                          : 0}%
                      </span>
                    </div>
                    <div className="h-2 w-full bg-muted/40 rounded-full overflow-hidden">
                      <div 
                        className="h-full bg-blue-500 rounded-full transition-all duration-500"
                        style={{ 
                          width: `${priorityInsights.Low.total > 0 
                            ? (priorityInsights.Low.completed / priorityInsights.Low.total) * 100 
                            : 0}%` 
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Task Performance Dashboard */}
          <Card className="border border-border/40 bg-card/40 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-semibold tracking-tight">Painel de Performance de Tarefas</CardTitle>
              <CardDescription className="text-xs">Diagnóstico avançado de tempo de resolução, eficiência e atividade por categoria.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {/* Top stats grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl border border-border/10 bg-muted/20">
                  <span className="text-[10px] text-muted-foreground uppercase font-medium tracking-wider block">Tempo Médio de Conclusão</span>
                  <span className="text-2xl font-black font-mono tracking-tight text-foreground block mt-1">
                    {performanceMetrics.averageDurationHours > 0 
                      ? `${performanceMetrics.averageDurationHours}h` 
                      : "Sem dados"}
                  </span>
                  <span className="text-[11px] text-muted-foreground mt-1.5 block leading-normal">
                    {performanceMetrics.averageDurationDays > 0 
                      ? `Equivale a aprox. ${performanceMetrics.averageDurationDays} ${performanceMetrics.averageDurationDays === 1 ? "dia" : "dias"}` 
                      : "Crie e conclua canais com prazo para calcular"}
                  </span>
                </div>

                <div className="p-4 rounded-xl border border-border/10 bg-muted/20">
                  <span className="text-[10px] text-muted-foreground uppercase font-medium tracking-wider block">Categoria Mais Ativa</span>
                  <span className="text-2xl font-black tracking-tight text-primary block mt-1 truncate">
                    {performanceMetrics.activeCategoriesData.length > 0 
                      ? performanceMetrics.activeCategoriesData[0].name 
                      : "Sem dados"}
                  </span>
                  <span className="text-[11px] text-muted-foreground mt-1.5 block leading-normal">
                    {performanceMetrics.activeCategoriesData.length > 0 
                      ? `Possui ${performanceMetrics.activeCategoriesData[0]["Total"]} ${performanceMetrics.activeCategoriesData[0]["Total"] === 1 ? "canal mapeado" : "canais mapeados"}` 
                      : "Nenhuma categoria cadastrada"}
                  </span>
                </div>

                <div className="p-4 rounded-xl border border-border/10 bg-muted/20">
                  <span className="text-[10px] text-muted-foreground uppercase font-medium tracking-wider block">Taxa de Conclusão Global</span>
                  <span className="text-2xl font-black font-mono tracking-tight text-emerald-400 block mt-1">
                    {stats.rate}%
                  </span>
                  <span className="text-[11px] text-muted-foreground mt-1.5 block leading-normal">
                    {stats.completed} de {stats.total} canais totais concluídos
                  </span>
                </div>
              </div>

              {/* Category distribution bar chart */}
              <div className="pt-4 border-t border-border/10">
                <div className="mb-4">
                  <h4 className="text-sm font-semibold tracking-tight text-foreground">Distribuição e Eficiência por Categoria</h4>
                  <p className="text-xs text-muted-foreground">Volume de metas e percentual de entrega por categoria de rastreamento.</p>
                </div>
                
                {performanceMetrics.activeCategoriesData.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-6">Adicione e complete canais para visualizar os gráficos.</p>
                ) : (
                  <div className="h-[220px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={performanceMetrics.activeCategoriesData} margin={{ top: 10, right: 10, left: -25, bottom: 0 }}>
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
                        <Bar dataKey="Total" fill="oklch(0.65 0.22 295)" name="Canais Rastreados" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="Concluídas" fill="oklch(0.72 0.19 155)" name="Otimizados/Concluídos" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="Eficiência" fill="oklch(0.85 0.15 85)" name="Taxa de Entrega (%)" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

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

          {/* 30-Day Completion Rate Chart */}
          <Card className="border border-border/40 bg-card/40">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-semibold tracking-tight">Taxa de Conclusão nos Últimos 30 Dias</CardTitle>
              <CardDescription className="text-xs">Visualização diária do percentual de conclusão dos canais rastreados na sua base histórica.</CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              <div className="h-[240px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={completionRateTrendData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="colorCompletionRate" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="oklch(0.72 0.19 155)" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="oklch(0.72 0.19 155)" stopOpacity={0} />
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
                      domain={[0, 100]}
                      unit="%"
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
                      dataKey="Taxa de Conclusão" 
                      stroke="oklch(0.72 0.19 155)" 
                      strokeWidth={3}
                      fillOpacity={1} 
                      fill="url(#colorCompletionRate)" 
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
          {permission === "default" && (
            <div className="p-4 rounded-xl border border-primary/30 bg-primary/5 backdrop-blur-sm shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3.5 animate-in fade-in slide-in-from-top-2 duration-300">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0">
                  <Bell className="h-5 w-5 animate-pulse" />
                </div>
                <div className="space-y-1">
                  <h4 className="text-sm font-semibold text-foreground tracking-tight">Ative as Notificações de Prazo! 🔔</h4>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Receba alertas nativos diretamente no seu navegador quando os prazos de entrega e metas de suas campanhas estiverem próximos de vencer.
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                onClick={async () => {
                  const r = await requestBrowserPermission();
                  if (r === "granted") {
                    toast.success("Notificações de prazo ativadas com sucesso!");
                    notify({
                      level: "success",
                      title: "Notificações Ativas! 🔔",
                      body: "Você começará a receber alertas nativos de aproximação de prazos de suas campanhas.",
                    });
                  } else if (r === "denied") {
                    toast.error("Permissão de notificações recusada pelo navegador.");
                  }
                }}
                className="shrink-0 font-semibold cursor-pointer"
              >
                Ativar Alertas Nativos
              </Button>
            </div>
          )}
          {activeTab === "archive" && (
            <div className="p-4 rounded-xl border border-primary/30 bg-primary/5 backdrop-blur-sm shadow-[0_2px_12px_rgba(251,191,36,0.08)] flex items-start sm:items-center gap-3.5 animate-in fade-in slide-in-from-top-2 duration-300">
              <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0">
                <Archive className="h-5 w-5" />
              </div>
              <div className="flex-1 space-y-1">
                <h4 className="text-sm font-semibold text-foreground tracking-tight">Arquivo Oculto de Rastreios</h4>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Esta é a sua base histórica de canais de rastreamento concluídos e arquivados para manter seu painel principal limpo e focado nos objetivos atuais. Suas métricas de faturamento e ROAS continuam preservadas e sendo computadas nos Insights!
                </p>
              </div>
            </div>
          )}
          {/* Global Search Bar Card */}
          <Card className="border border-border/40 bg-card/40 backdrop-blur-sm overflow-hidden shadow-[0_4px_20px_rgba(0,0,0,0.15)]">
            <CardContent className="p-4 flex flex-col md:flex-row items-center gap-4 justify-between">
              <div className="relative w-full md:max-w-2xl flex-1">
                <Search className="absolute left-3.5 top-3 h-4 w-4 text-primary animate-pulse" />
                <Input
                  ref={searchInputRef}
                  id="search-trackers-input"
                  type="text"
                  placeholder="Pesquise por nome, notas, observações, UTMs ou plataforma... (Ctrl+K para buscar)"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-10 pr-10 h-10 w-full bg-background/50 border-primary/20 focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-primary/30 text-sm placeholder:text-muted-foreground/60 rounded-lg transition-all"
                />
                {search && (
                  <button
                    onClick={() => setSearch("")}
                    className="absolute right-3 top-3 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                    title="Limpar busca"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
                {!search && (
                  <div className="absolute right-3.5 top-2.5 hidden sm:flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-border/60 bg-muted/30 text-[10px] font-mono text-muted-foreground select-none pointer-events-none">
                    <span>/</span>
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between md:justify-end w-full md:w-auto shrink-0 gap-3 text-xs text-muted-foreground border-t md:border-t-0 border-border/15 pt-3 md:pt-0">
                <div className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-primary" />
                  <span>
                    Filtro:{" "}
                    <strong className="text-foreground">
                      {search ? `"${search}"` : "Nenhum"}
                    </strong>
                  </span>
                </div>
                <div className="px-2.5 py-1 rounded bg-primary/10 border border-primary/20 text-primary font-semibold font-mono">
                  {sortedAndFilteredTrackers.length === 1
                    ? "1 resultado"
                    : `${sortedAndFilteredTrackers.length} resultados`}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Daily Task Limit Warning Banner */}
          {hasExceededLimit && (
            <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/5 backdrop-blur-sm shadow-[0_2px_12px_rgba(245,158,11,0.08)] flex flex-col sm:flex-row items-start sm:items-center gap-3.5 animate-in fade-in slide-in-from-top-2 duration-300">
              <div className="p-2 rounded-lg bg-amber-500/10 text-amber-500 shrink-0">
                <AlertTriangle className="h-5 w-5 animate-bounce" />
              </div>
              <div className="flex-1 space-y-1">
                <h4 className="text-sm font-semibold text-amber-500 tracking-tight flex items-center gap-2">
                  <span>Alerta de Foco Diário Excedido!</span>
                  <span className="text-xs font-mono tabular-nums text-amber-400 font-bold ml-1">({activeCount} de {dailyTaskLimit} ativos)</span>
                </h4>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Para maximizar a eficiência e evitar sobrecarga cognitiva, recomendamos manter no máximo <span className="text-amber-500 font-semibold">{dailyTaskLimit} canais ativos</span> simultaneamente. Considere concluir ou pausar objetivos pendentes antes de criar novos.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 mt-2 sm:mt-0">
                <Button 
                  size="sm" 
                  variant="outline" 
                  className="h-8 border-amber-500/20 hover:bg-amber-500/10 text-amber-500 text-xs font-semibold"
                  onClick={() => setFilter("active")}
                >
                  Filtrar Ativos
                </Button>
                <Button 
                  size="sm" 
                  variant="ghost" 
                  className="h-8 text-muted-foreground hover:text-foreground text-xs font-medium"
                  onClick={() => setDailyTaskLimit(prev => prev === 999 ? 5 : prev + 1)}
                >
                  Aumentar Limite
                </Button>
              </div>
            </div>
          )}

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

              {/* Real-time Level Progress bar inside standard dashboard */}
              <div className="pt-2 border-t border-border/10">
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="font-semibold text-foreground flex items-center gap-1">
                    <Award className="h-3 w-3 text-primary animate-pulse" />
                    Nível {gamification.levelNumber}: {gamification.levelName}
                  </span>
                  <span className="text-muted-foreground font-mono text-[10px]">
                    {gamification.completedCount} concluidos
                  </span>
                </div>
                <div className="h-1.5 w-full bg-muted/40 rounded-full overflow-hidden">
                  <div 
                    className="h-full bg-gradient-to-r from-primary to-indigo-500 rounded-full transition-all duration-500"
                    style={{ width: `${gamification.progressPercent}%` }}
                  />
                </div>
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

      {/* Category Pills/Badges Filter Bar */}
      <div className="flex flex-col gap-2.5 p-4 rounded-xl border border-border/40 bg-card/20 backdrop-blur-sm shadow-[0_2px_12px_rgba(0,0,0,0.05)]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground uppercase tracking-wider">
            <Tag className="h-3.5 w-3.5 text-primary" />
            <span>Filtrar por Categorias</span>
          </div>
          <button
            onClick={() => {
              const val = prompt("Digite o nome da nova categoria (Ex: Finance, Dev):");
              if (val && val.trim()) {
                const clean = val.trim();
                if (!categories.some(c => c.toLowerCase() === clean.toLowerCase())) {
                  setCategories(prev => [...prev, clean]);
                  setCategoryFilter(clean);
                  toast.success(`Categoria "${clean}" criada com sucesso!`);
                } else {
                  setCategoryFilter(clean);
                }
              }
            }}
            className="text-[10px] font-bold text-primary hover:text-primary/80 transition-colors uppercase tracking-wider flex items-center gap-1 cursor-pointer"
          >
            <span>+ Criar Categoria</span>
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {/* "All" Category Pill */}
          <button
            onClick={() => setCategoryFilter("all")}
            className={cn(
              "px-3 py-1.5 rounded-lg text-xs font-semibold tracking-wide transition-all border cursor-pointer flex items-center gap-2",
              categoryFilter === "all"
                ? "bg-primary/20 border-primary/40 text-foreground shadow-sm font-bold"
                : "bg-muted/40 border-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground"
            )}
          >
            <span>Todas as Categorias</span>
            <span className={cn(
              "px-1.5 py-0.2 rounded-full text-[10px] font-mono",
              categoryFilter === "all" ? "bg-primary/30 text-foreground" : "bg-muted text-muted-foreground"
            )}>
              {trackers.length}
            </span>
          </button>

          {/* Individual Category Pills */}
          {categories.map((cat) => {
            const count = trackers.filter(t => t.category === cat).length;
            const isActive = categoryFilter === cat;
            const colorClass = getCategoryColor(cat);

            return (
              <div key={cat} className="flex items-center gap-0.5 group">
                <button
                  onClick={() => setCategoryFilter(cat)}
                  className={cn(
                    "px-3 py-1.5 rounded-lg text-xs font-semibold tracking-wide transition-all border cursor-pointer flex items-center gap-2",
                    isActive
                      ? "bg-primary/20 border-primary/50 text-foreground shadow-sm font-bold"
                      : "bg-muted/40 border-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                  )}
                >
                  <span className={cn("h-1.5 w-1.5 rounded-full bg-current", colorClass)} />
                  <span>
                    {cat === "Work" ? "Trabalho" :
                     cat === "Personal" ? "Pessoal" :
                     cat === "Health" ? "Saúde" : cat}
                  </span>
                  <span className={cn(
                    "px-1.5 py-0.2 rounded-full text-[10px] font-mono",
                    isActive ? "bg-primary/30 text-foreground" : "bg-muted text-muted-foreground"
                  )}>
                    {count}
                  </span>
                </button>

                {/* Allow deletion of custom categories if they are not Work, Personal, Health */}
                {!["work", "personal", "health", "performance", "retargeting"].includes(cat.toLowerCase()) && (
                  <button
                    onClick={() => {
                      if (confirm(`Deseja realmente excluir a categoria "${cat}"? As tarefas existentes desta categoria não serão excluídas.`)) {
                        setCategories(prev => prev.filter(c => c !== cat));
                        if (categoryFilter === cat) setCategoryFilter("all");
                        toast.success(`Categoria "${cat}" removida!`);
                      }
                    }}
                    className="p-1 rounded text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer duration-200"
                    title={`Excluir categoria ${cat}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Filter and Action Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        {/* Navigation/Interactive filter controls and category selector dropdown */}
        <div className="flex flex-wrap items-center gap-2">
          {activeTab === "trackers" && (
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
          )}

          {/* Category dropdown filter */}
          <div className="flex items-center gap-1.5 p-1 bg-muted/60 border border-border/40 rounded-lg shrink-0">
            <Tag className="h-3.5 w-3.5 text-muted-foreground ml-1.5" />
            <select
              value={categoryFilter}
              onChange={(e) => {
                if (e.target.value === "ADD_NEW_CAT") {
                  const val = prompt("Digite o nome da nova categoria (Ex: Finance, Dev):");
                  if (val && val.trim()) {
                    const clean = val.trim();
                    if (!categories.some(c => c.toLowerCase() === clean.toLowerCase())) {
                      setCategories(prev => [...prev, clean]);
                      setCategoryFilter(clean);
                      toast.success(`Categoria "${clean}" criada com sucesso!`);
                    } else {
                      setCategoryFilter(clean);
                    }
                  } else {
                    setCategoryFilter("all");
                  }
                } else {
                  setCategoryFilter(e.target.value);
                }
              }}
              className="bg-transparent text-xs font-medium text-foreground focus:outline-none pr-2 cursor-pointer"
            >
              <option value="all" className="bg-background">Todas Categorias</option>
              {categories.map((cat) => (
                <option key={cat} value={cat} className="bg-background">
                  {cat === "Work" ? "Trabalho (Work)" :
                   cat === "Personal" ? "Pessoal (Personal)" :
                   cat === "Health" ? "Saúde (Health)" : cat}
                </option>
              ))}
              <option value="ADD_NEW_CAT" className="bg-background text-primary font-bold">+ Criar Nova...</option>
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

          {/* Daily Task Limit Focus Selector */}
          {activeTab === "trackers" && (
            <div className="flex items-center gap-1.5 p-1 bg-muted/60 border border-border/40 rounded-lg shrink-0">
              <Activity className="h-3.5 w-3.5 text-primary ml-1.5" />
              <select
                value={dailyTaskLimit}
                onChange={(e) => setDailyTaskLimit(parseInt(e.target.value, 10))}
                className="bg-transparent text-xs font-semibold text-foreground focus:outline-none pr-2 cursor-pointer"
                title="Ajuste o seu limite diário de foco para canais ativos"
              >
                <option value={3} className="bg-background">Limite: 3 Ativos</option>
                <option value={5} className="bg-background">Limite: 5 Ativos (Recomendado)</option>
                <option value={8} className="bg-background">Limite: 8 Ativos</option>
                <option value={10} className="bg-background">Limite: 10 Ativos</option>
                <option value={999} className="bg-background">Limite: Sem Limites</option>
              </select>
            </div>
          )}
        </div>

        {/* Action Buttons: Export CSV, Import CSV, and Add Tracker */}
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          {(activeTab === "trackers" || activeTab === "archive") && (
            <Button
              size="sm"
              variant={isSelectionMode ? "secondary" : "outline"}
              onClick={() => {
                setIsSelectionMode(!isSelectionMode);
                setSelectedIds([]);
              }}
              className="h-9 shrink-0"
              title="Ativar seleção múltipla de canais para ações em lote"
            >
              <Check className="mr-2 h-4 w-4" />
              {isSelectionMode ? "Cancelar Seleção" : "Seleção em Lote"}
            </Button>
          )}

          <Button size="sm" variant="outline" onClick={exportCsv} className="h-9 shrink-0" title="Exportar Rastreamentos Atuais em CSV">
            <Download className="mr-2 h-4 w-4" /> Exportar CSV
          </Button>

          <Button 
            size="sm" 
            variant="outline" 
            onClick={exportPdf} 
            className="h-9 shrink-0 bg-indigo-500/5 hover:bg-indigo-500/10 text-indigo-400 border-indigo-500/20" 
            title="Exportar Relatório PDF Completo para Auditoria Externa"
          >
            <Download className="mr-2 h-4 w-4" /> Exportar Relatório PDF
          </Button>

          {activeTab === "trackers" && (
            <>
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
            </>
          )}
        </div>
      </div>

      {/* New Tracker Form Modal/Panel */}
      {activeTab === "trackers" && showAddForm && (
        <Card className="border-primary/20 bg-muted/20">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">Adicionar Novo Canal de Rastreio</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAddTracker} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {/* Template Selector Row */}
              <div className="sm:col-span-2 lg:col-span-3 p-3.5 rounded-lg border border-primary/20 bg-primary/5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-in fade-in duration-200">
                <div className="space-y-0.5">
                  <h4 className="text-xs font-bold text-foreground flex items-center gap-1.5">
                    🚀 Usar Modelo de Rastreio Predefinido?
                  </h4>
                  <p className="text-[10px] text-muted-foreground leading-snug">
                    Carregue dados preenchidos instantaneamente para acelerar a entrada de tarefas e rotinas frequentes.
                  </p>
                </div>
                <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                  <select
                    onChange={(e) => {
                      handleLoadTemplate(e.target.value);
                      e.target.value = ""; // reset value to allow reselection
                    }}
                    className="flex h-8 w-full sm:w-48 rounded-md border border-input bg-background px-2.5 py-1 text-xs shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
                  >
                    <option value="">-- Selecione um Modelo --</option>
                    {templates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.templateName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Daily Limit Warning inside creation form */}
              {activeCount >= dailyTaskLimit && (
                <div className="sm:col-span-2 lg:col-span-3 p-3.5 rounded-lg border border-amber-500/20 bg-amber-500/5 text-xs text-amber-400 flex items-start gap-2.5 leading-relaxed animate-in fade-in duration-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-500" />
                  <span>
                    <strong>Atenção ao seu Foco Profissional:</strong> Você já possui <strong className="text-foreground">{activeCount} canais de rastreamento ativos</strong>, atingindo ou superando seu limite planejado de <strong className="text-foreground">{dailyTaskLimit}</strong>. Considere concluir ou suspender alguma campanha existente para garantir o máximo de retorno real e foco na operação!
                  </span>
                </div>
              )}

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
                  <label className="text-xs font-medium text-muted-foreground block">Prioridade</label>
                  <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg border border-border/80 bg-background h-9">
                    <button
                      type="button"
                      onClick={() => setPriority("Low")}
                      className={cn(
                        "rounded text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center select-none",
                        priority === "Low"
                          ? "bg-blue-500/15 text-blue-400 border border-blue-500/20 shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      Baixa
                    </button>
                    <button
                      type="button"
                      onClick={() => setPriority("Medium")}
                      className={cn(
                        "rounded text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center select-none",
                        priority === "Medium"
                          ? "bg-amber-500/15 text-amber-400 border border-amber-500/20 shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      Média
                    </button>
                    <button
                      type="button"
                      onClick={() => setPriority("High")}
                      className={cn(
                        "rounded text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center select-none",
                        priority === "High"
                          ? "bg-rose-500/15 text-rose-400 border border-rose-500/20 shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      Alta
                    </button>
                  </div>
                </div>
                <div className="space-y-1.5 col-span-1">
                  <label className="text-xs font-medium text-muted-foreground">Categoria</label>
                  <select
                    value={category}
                    onChange={(e) => {
                      if (e.target.value === "ADD_NEW_CAT") {
                        const val = prompt("Digite o nome da nova categoria (Ex: Finance, Dev):");
                        if (val && val.trim()) {
                          const clean = val.trim();
                          if (!categories.some(c => c.toLowerCase() === clean.toLowerCase())) {
                            setCategories(prev => [...prev, clean]);
                            setCategory(clean);
                            toast.success(`Categoria "${clean}" criada com sucesso!`);
                          } else {
                            setCategory(clean);
                          }
                        } else {
                          setCategory("Work");
                        }
                      } else {
                        setCategory(e.target.value);
                      }
                    }}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
                  >
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat === "Work" ? "Trabalho (Work)" :
                         cat === "Personal" ? "Pessoal (Personal)" :
                         cat === "Health" ? "Saúde (Health)" : cat}
                      </option>
                    ))}
                    <option value="ADD_NEW_CAT" className="text-primary font-bold">+ Criar Nova...</option>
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
                  <Textarea
                    placeholder="Adicione observações detalhadas sobre esta campanha (suporta múltiplas linhas)..."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="min-h-[80px] resize-y bg-background"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:col-span-2 lg:col-span-3">
                <div className="space-y-1.5 col-span-1">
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
                <div className="space-y-1.5 col-span-1">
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
                <div className="space-y-1.5 col-span-1">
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
                <div className="space-y-1.5 col-span-1">
                  <label className="text-xs font-semibold flex items-center gap-1 text-indigo-400">
                    ⏰ Definir Lembrete?
                  </label>
                  <Input
                    type="datetime-local"
                    value={reminderTime}
                    onChange={(e) => setReminderTime(e.target.value)}
                    className="h-9 cursor-pointer"
                    title="Selecione data e hora para receber um lembrete nativo"
                  />
                </div>
              </div>

              <div className="sm:col-span-2 lg:col-span-3 flex justify-end gap-2 pt-2 border-t border-border/40">
                <Button type="button" size="sm" variant="outline" onClick={handleSaveAsTemplate} className="mr-auto text-xs font-semibold text-primary border-primary/20 hover:bg-primary/5 cursor-pointer">
                  💾 Salvar como Modelo
                </Button>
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

      {/* Bulk Actions Bar */}
      {isSelectionMode && (
        <div className="p-4 rounded-xl border border-primary/30 bg-primary/5 backdrop-blur-sm shadow-[0_4px_16px_rgba(0,0,0,0.1)] flex flex-col md:flex-row items-center justify-between gap-3 animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex items-center gap-3 w-full md:w-auto">
            <Checkbox
              id="select-all"
              checked={sortedAndFilteredTrackers.length > 0 && selectedIds.length === sortedAndFilteredTrackers.length}
              onCheckedChange={(checked) => {
                if (checked) {
                  setSelectedIds(sortedAndFilteredTrackers.map(t => t.id));
                } else {
                  setSelectedIds([]);
                }
              }}
              className="h-5 w-5 border-primary/40 data-[state=checked]:bg-primary"
            />
            <label htmlFor="select-all" className="text-xs sm:text-sm font-semibold text-foreground cursor-pointer select-none">
              Selecionar Todos ({selectedIds.length} de {sortedAndFilteredTrackers.length} visíveis)
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto md:justify-end">
            <Button
              size="sm"
              variant="outline"
              className="h-8.5 text-xs border-emerald-500/30 hover:bg-emerald-500/10 text-emerald-500 font-semibold"
              disabled={selectedIds.length === 0}
              onClick={bulkComplete}
            >
              <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
              Concluir ({selectedIds.length})
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8.5 text-xs border-amber-500/30 hover:bg-amber-500/10 text-amber-500 font-semibold"
              disabled={selectedIds.length === 0}
              onClick={bulkArchive}
            >
              <Archive className="h-3.5 w-3.5 mr-1.5" />
              {activeTab === "archive" ? "Desarquivar" : "Arquivar"} ({selectedIds.length})
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8.5 text-xs border-rose-500/30 hover:bg-rose-500/10 text-rose-500 font-semibold"
              disabled={selectedIds.length === 0}
              onClick={bulkDelete}
            >
              <XCircle className="h-3.5 w-3.5 mr-1.5" />
              Excluir ({selectedIds.length})
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-8.5 text-xs text-muted-foreground hover:text-foreground font-medium"
              onClick={() => {
                setIsSelectionMode(false);
                setSelectedIds([]);
              }}
            >
              Cancelar
            </Button>
          </div>
        </div>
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
                    {isSelectionMode && (
                      <div className="pt-1 select-none pr-1">
                        <Checkbox
                          id={`select-${item.id}`}
                          checked={selectedIds.includes(item.id)}
                          onCheckedChange={(checked) => {
                            setSelectedIds(prev => 
                              checked 
                                ? [...prev, item.id] 
                                : prev.filter(id => id !== item.id)
                            );
                          }}
                          className="h-5 w-5 border-primary/50 data-[state=checked]:bg-primary data-[state=checked]:border-primary"
                          aria-label={`Select ${item.name} for bulk action`}
                        />
                      </div>
                    )}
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
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCategoryFilter(item.category);
                            toast.info(`Filtrando pela categoria: ${item.category === "Work" ? "Trabalho" : item.category === "Personal" ? "Pessoal" : item.category === "Health" ? "Saúde" : item.category}`);
                          }}
                          className={cn(
                            "text-[10px] font-bold uppercase tracking-wider hover:underline hover:scale-105 active:scale-95 transition-all cursor-pointer",
                            getCategoryColor(item.category)
                          )}
                          title={`Clique para filtrar por ${item.category}`}
                        >
                          {item.category === "Work" ? "Trabalho" : 
                           item.category === "Personal" ? "Pessoal" : 
                           item.category === "Health" ? "Saúde" : 
                           item.category}
                        </button>
                        {item.recurring && item.recurring !== "none" && (
                          <>
                            <span aria-hidden="true" className="text-border">•</span>
                            <span className="text-[11px] text-primary font-bold flex items-center gap-1 uppercase tracking-wide">
                              <Activity className="h-3 w-3 animate-pulse text-primary" />
                              {item.recurring === "daily" ? "Diário" : item.recurring === "weekly" ? "Semanal" : "Mensal"}
                            </span>
                            <span aria-hidden="true" className="text-border">•</span>
                            <span className={cn(
                              "text-[11px] font-extrabold flex items-center gap-0.5 font-mono",
                              (item.streak ?? 0) >= 5 
                                ? "text-amber-400 drop-shadow-[0_0_8px_rgba(251,191,36,0.6)] font-black" 
                                : "text-muted-foreground/80"
                            )}>
                              🔥 {item.streak ?? 0} dias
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
                        {item.reminderTime && (
                          <>
                            <span aria-hidden="true" className="text-border">•</span>
                            <span className={cn(
                              "flex items-center gap-1 text-[11px] font-mono",
                              item.reminderTriggered 
                                ? "text-muted-foreground/60 line-through" 
                                : "text-indigo-400 font-semibold"
                            )} title={item.reminderTriggered ? "Lembrete já enviado" : "Lembrete ativo programado"}>
                              ⏰ {new Date(item.reminderTime).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }).replace(",", "")}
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

                {/* Expandable context notes and Actions display */}
                <div className="mt-3 flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    {item.notes && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleNotes(item.id);
                        }}
                        className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground hover:text-foreground hover:bg-muted/40 px-2 py-1 rounded transition-all focus:outline-none cursor-pointer"
                      >
                        {expandedNotes[item.id] ? (
                          <>
                            <ChevronUp className="h-3.5 w-3.5 text-primary" />
                            <span>Ocultar Notas</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-3.5 w-3.5 text-primary" />
                            <span>Ver Notas</span>
                          </>
                        )}
                      </button>
                    )}

                    {item.completed && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleArchiveTracker(item.id);
                        }}
                        className={cn(
                          "flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded transition-all focus:outline-none cursor-pointer",
                          item.archived
                            ? "text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10 border border-emerald-500/20"
                            : "text-amber-500 hover:text-amber-400 hover:bg-amber-500/10 border border-amber-500/20"
                        )}
                        title={item.archived ? "Desarquivar e trazer de volta à lista ativa" : "Arquivar e mover para visualização oculta"}
                      >
                        <Archive className="h-3 w-3" />
                        <span>{item.archived ? "Desarquivar" : "Arquivar"}</span>
                      </button>
                    )}
                  </div>

                  {item.notes && expandedNotes[item.id] && (
                    <p className="mt-1 text-xs text-muted-foreground italic bg-muted/20 p-3 rounded-lg border border-border/20 leading-relaxed whitespace-pre-wrap animate-in fade-in slide-in-from-top-1 duration-150">
                      {item.notes}
                    </p>
                  )}
                </div>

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
            {activeTab === "archive" ? (
              <>
                <Archive className="mx-auto h-8 w-8 text-muted-foreground/60 mb-3" />
                <p className="text-sm font-semibold text-foreground">Nenhum canal arquivado</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Canais concluídos podem ser arquivados clicando em "Arquivar" para manter sua lista ativa organizada.
                </p>
              </>
            ) : (
              <>
                <XCircle className="mx-auto h-8 w-8 text-muted-foreground/60 mb-3" />
                <p className="text-sm font-semibold text-foreground">Nenhum rastreamento encontrado</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Tente redefinir seus filtros de busca ou clique em "Novo Rastreio" para criar um canal.
                </p>
              </>
            )}
          </div>
        )}
      </div>

      {/* Command Palette Keyboard Shortcuts Overlay Modal */}
      {showShortcutsOverlay && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 md:p-10 bg-background/80 backdrop-blur-md animate-in fade-in duration-200"
          onClick={() => setShowShortcutsOverlay(false)}
        >
          <div 
            className="w-full max-w-xl bg-card border border-border/60 rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 relative"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header / Title styling */}
            <div className="p-4 border-b border-border/40 bg-muted/30 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-indigo-400 animate-pulse" />
                <h3 className="text-sm font-bold text-foreground tracking-tight">Atalhos de Teclado Globais</h3>
              </div>
              <button 
                onClick={() => setShowShortcutsOverlay(false)}
                className="p-1 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                title="Fechar (Esc)"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* List / Categories grid */}
            <div className="p-5 max-h-[60vh] overflow-y-auto space-y-5">
              <p className="text-xs text-muted-foreground leading-relaxed">
                Aumente sua produtividade na gestão de tráfego pago utilizando atalhos rápidos no teclado. Pressione <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border font-mono text-[10px] font-bold text-foreground">Esc</kbd> a qualquer momento para fechar.
              </p>

              {/* Category: Navegação */}
              <div className="space-y-2">
                <h4 className="text-[10px] font-bold text-primary font-mono tracking-wider uppercase">Navegação de Abas (Alt)</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="flex items-center justify-between p-2 rounded-lg border border-border/10 bg-background/30 text-xs">
                    <span className="text-muted-foreground">Ir para Canais e Objetivos</span>
                    <div className="flex items-center gap-1 font-mono text-[10px] font-bold text-foreground">
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">Alt</kbd>
                      <span className="text-muted-foreground/60">+</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">1</kbd>
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-2 rounded-lg border border-border/10 bg-background/30 text-xs">
                    <span className="text-muted-foreground">Ir para Insights</span>
                    <div className="flex items-center gap-1 font-mono text-[10px] font-bold text-foreground">
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">Alt</kbd>
                      <span className="text-muted-foreground/60">+</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">2</kbd>
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-2 rounded-lg border border-border/10 bg-background/30 text-xs">
                    <span className="text-muted-foreground">Ir para Conquistas & Nível</span>
                    <div className="flex items-center gap-1 font-mono text-[10px] font-bold text-foreground">
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">Alt</kbd>
                      <span className="text-muted-foreground/60">+</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">3</kbd>
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-2 rounded-lg border border-border/10 bg-background/30 text-xs">
                    <span className="text-muted-foreground">Ir para Arquivo Oculto</span>
                    <div className="flex items-center gap-1 font-mono text-[10px] font-bold text-foreground">
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">Alt</kbd>
                      <span className="text-muted-foreground/60">+</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">4</kbd>
                    </div>
                  </div>
                </div>
              </div>

              {/* Category: Operações e Busca */}
              <div className="space-y-2">
                <h4 className="text-[10px] font-bold text-indigo-400 font-mono tracking-wider uppercase">Operações e Busca</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="flex items-center justify-between p-2 rounded-lg border border-border/10 bg-background/30 text-xs">
                    <span className="text-muted-foreground">Focar barra de pesquisa</span>
                    <div className="flex items-center gap-1 font-mono text-[10px] font-bold text-foreground">
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">Ctrl</kbd>
                      <span className="text-muted-foreground/60">+</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">K</kbd>
                      <span className="text-muted-foreground/40 text-[9px]">ou</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">/</kbd>
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-2 rounded-lg border border-border/10 bg-background/30 text-xs">
                    <span className="text-muted-foreground">Criar novo Rastreio / Canal</span>
                    <div className="flex items-center gap-1 font-mono text-[10px] font-bold text-foreground">
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">Ctrl</kbd>
                      <span className="text-muted-foreground/60">+</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">N</kbd>
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-2 rounded-lg border border-border/10 bg-background/30 text-xs">
                    <span className="text-muted-foreground">Exportar lista para CSV</span>
                    <div className="flex items-center gap-1 font-mono text-[10px] font-bold text-foreground">
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">Ctrl</kbd>
                      <span className="text-muted-foreground/60">+</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">E</kbd>
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-2 rounded-lg border border-border/10 bg-background/30 text-xs">
                    <span className="text-muted-foreground">Sincronizar Insights de IA</span>
                    <div className="flex items-center gap-1 font-mono text-[10px] font-bold text-foreground">
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">Ctrl</kbd>
                      <span className="text-muted-foreground/60">+</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">I</kbd>
                    </div>
                  </div>
                </div>
              </div>

              {/* Category: Sistemas e Janelas */}
              <div className="space-y-2">
                <h4 className="text-[10px] font-bold text-emerald-400 font-mono tracking-wider uppercase">Sistemas e Janelas</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="flex items-center justify-between p-2 rounded-lg border border-border/10 bg-background/30 text-xs">
                    <span className="text-muted-foreground">Mostrar este Painel</span>
                    <div className="flex items-center gap-1 font-mono text-[10px] font-bold text-foreground">
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">Ctrl</kbd>
                      <span className="text-muted-foreground/60">+</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">/</kbd>
                      <span className="text-muted-foreground/40 text-[9px]">ou</span>
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">?</kbd>
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-2 rounded-lg border border-border/10 bg-background/30 text-xs">
                    <span className="text-muted-foreground">Fechar janelas e modais</span>
                    <div className="flex items-center gap-1 font-mono text-[10px] font-bold text-foreground">
                      <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border shadow-sm">Esc</kbd>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Footer containing hints */}
            <div className="p-3 bg-muted/40 border-t border-border/40 flex items-center justify-between text-[10px] text-muted-foreground font-medium">
              <span>💡 Pressione <kbd className="px-1.5 py-0.2 rounded bg-muted border border-border font-mono font-bold text-[9px]">Cmd</kbd> no macOS.</span>
              <span>Pressione <kbd className="px-1.5 py-0.2 rounded bg-muted border border-border font-mono font-bold text-[9px]">Esc</kbd> para fechar</span>
            </div>
          </div>
        </div>
      )}

      {/* Collaboration and Group Sharing Center Modal */}
      {showCollaborationModal && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-background/80 backdrop-blur-md animate-in fade-in duration-200"
          onClick={() => setShowCollaborationModal(false)}
        >
          <div 
            className="w-full max-w-xl bg-card border border-border/60 rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 relative"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="p-4.5 border-b border-border/40 bg-muted/30 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="h-4.5 w-4.5 text-primary" />
                <h3 className="text-sm font-bold text-foreground tracking-tight">Centro de Colaboração & Grupo</h3>
              </div>
              <button 
                onClick={() => setShowCollaborationModal(false)}
                className="p-1 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                title="Fechar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Content */}
            <div className="p-5 overflow-y-auto max-h-[75vh] space-y-5.5 text-xs">
              
              {/* Section 1: Active Workspace Switcher */}
              <div className="space-y-2.5 p-3.5 rounded-xl border border-primary/20 bg-primary/[0.02]">
                <h4 className="font-bold text-foreground text-[11px] uppercase tracking-wider text-primary">💼 Seu Espaço de Trabalho Ativo</h4>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Trabalhe em sua base pessoal de tráfego ou mude instantaneamente para um projeto compartilhado em grupo.
                </p>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveWorkspace("personal");
                      toast.success("Você alternou para o seu espaço de trabalho pessoal!");
                    }}
                    className={cn(
                      "p-3 rounded-lg border text-left flex flex-col justify-between h-20 transition-all cursor-pointer",
                      activeWorkspace === "personal"
                        ? "border-primary bg-primary/5 text-primary shadow-sm"
                        : "border-border/60 hover:bg-muted/40 text-muted-foreground"
                    )}
                  >
                    <span className="font-bold text-foreground text-xs">Minha Base (Pessoal)</span>
                    <span className="text-[10px] text-muted-foreground">Exclusivo para suas campanhas</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setActiveWorkspace("joao.gestor@empresa.com");
                      toast.success("Conectado à Base de João! Sincronização em grupo ativa.");
                    }}
                    className={cn(
                      "p-3 rounded-lg border text-left flex flex-col justify-between h-20 transition-all cursor-pointer",
                      activeWorkspace === "joao.gestor@empresa.com"
                        ? "border-primary bg-primary/5 text-primary shadow-sm"
                        : "border-border/60 hover:bg-muted/40 text-muted-foreground"
                    )}
                  >
                    <span className="font-bold text-foreground text-xs">Base Compartilhada: João</span>
                    <span className="text-[10px] text-emerald-400 font-semibold">● Sincronização Real-time</span>
                  </button>
                </div>
              </div>

              {/* Section 2: Invite Collaborator form */}
              <div className="space-y-3">
                <h4 className="font-bold text-foreground text-[11px] uppercase tracking-wider">✉️ Compartilhar esta Base por E-mail</h4>
                <p className="text-[11px] text-muted-foreground">
                  Insira o e-mail de outro gestor cadastrado na NerTracker para dar acesso a esta lista.
                </p>
                <form 
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!shareEmailInput || !shareEmailInput.includes("@")) {
                      toast.error("Por favor, digite um endereço de e-mail válido.");
                      return;
                    }
                    const exists = shares.find(s => s.email.toLowerCase() === shareEmailInput.toLowerCase());
                    if (exists) {
                      toast.error("Esta base já está compartilhada ou enviada para este e-mail.");
                      return;
                    }

                    const newShare = {
                      id: `sh-${Date.now()}`,
                      email: shareEmailInput.toLowerCase(),
                      permission: sharePermissionInput,
                      sharedAt: new Date().toISOString(),
                      status: "accepted"
                    };

                    setShares(prev => [...prev, newShare]);
                    setShareEmailInput("");
                    toast.success(`Meta-convite aceito! Lista compartilhada com sucesso com: ${newShare.email}`);
                  }}
                  className="flex flex-col sm:flex-row items-stretch gap-2"
                >
                  <div className="flex-1 relative">
                    <input
                      type="email"
                      placeholder="exemplo@gestor.com"
                      value={shareEmailInput}
                      onChange={(e) => setShareEmailInput(e.target.value)}
                      className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-xs shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
                      required
                    />
                  </div>
                  <select
                    value={sharePermissionInput}
                    onChange={(e) => setSharePermissionInput(e.target.value as any)}
                    className="h-9 rounded-md border border-input bg-background px-2 py-1 text-xs shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary min-w-[120px]"
                  >
                    <option value="write">Pode Editar</option>
                    <option value="read">Visualizar</option>
                  </select>
                  <button
                    type="submit"
                    className="h-9 bg-primary hover:bg-primary/95 text-white font-bold px-4 rounded-md text-xs cursor-pointer transition-colors shadow-sm"
                  >
                    Compartilhar
                  </button>
                </form>
              </div>

              {/* Section 3: Active Collaborators Lists */}
              <div className="space-y-2.5">
                <h4 className="font-bold text-foreground text-[11px] uppercase tracking-wider">👥 Membros do Grupo Ativos</h4>
                <div className="rounded-lg border border-border/60 divide-y divide-border/40 overflow-hidden bg-background/20">
                  {shares.map((sh) => (
                    <div key={sh.id} className="p-3 flex items-center justify-between gap-3 bg-card/10">
                      <div className="space-y-0.5">
                        <span className="font-bold text-foreground block">{sh.email}</span>
                        <span className="text-[10px] text-muted-foreground font-mono">
                          Compartilhado em: {new Date(sh.sharedAt).toLocaleDateString("pt-BR")}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className={cn(
                          "px-2 py-0.5 rounded text-[9px] font-bold font-mono tracking-wide uppercase border",
                          sh.permission === "write"
                            ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400"
                            : "bg-blue-500/10 border-blue-500/20 text-blue-400"
                        )}>
                          {sh.permission === "write" ? "Pode Editar" : "Apenas Visualizar"}
                        </span>

                        <button
                          type="button"
                          onClick={() => {
                            setShares(prev => prev.filter(s => s.id !== sh.id));
                            toast.success(`Acesso revogado para o e-mail: ${sh.email}`);
                          }}
                          className="p-1 rounded text-rose-400 hover:text-rose-300 hover:bg-rose-500/5 transition-colors cursor-pointer"
                          title="Revogar acesso"
                        >
                          <Trash className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {shares.length === 0 && (
                    <div className="p-6 text-center text-muted-foreground text-xs leading-relaxed">
                      Esta base ainda não está compartilhada com nenhum outro membro do grupo de tráfego.
                    </div>
                  )}
                </div>
              </div>

            </div>

            {/* Footer */}
            <div className="p-3 bg-muted/40 border-t border-border/40 flex items-center justify-between text-[10px] text-muted-foreground font-medium">
              <span>🔒 Criptografia SSL e controle de acesso integrado</span>
              <span>Pressione <kbd className="px-1.5 py-0.2 rounded bg-muted border border-border font-mono font-bold text-[9px]">Esc</kbd> para fechar</span>
            </div>
          </div>
        </div>
      )}
    </div>
  )}
</div>
  );
}
