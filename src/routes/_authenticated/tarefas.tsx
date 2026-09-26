import { createFileRoute } from "@tanstack/react-router";
import { useState, useEffect, useMemo } from "react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useTheme } from "@/lib/theme";
import {
  ClipboardList,
  Plus,
  Trash2,
  CheckCircle2,
  XCircle,
  Download,
  Search,
  Filter,
  ArrowUpDown,
  TrendingUp,
  BarChart4,
  Calendar,
  Layers,
  Sparkles,
  Info,
  Check,
  AlertCircle
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
  AreaChart,
  Area
} from "recharts";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/tarefas")({
  component: TasksComponent,
});

// Interfaces
interface Task {
  id: string;
  title: string;
  description: string;
  category: string;
  completed: boolean;
  priority: "Alta" | "Média" | "Baixa";
  createdAt: string;
}

const STORAGE_TASKS_KEY = "nertracker.tasks";
const STORAGE_CATEGORIES_KEY = "nertracker.categories";

const DEFAULT_CATEGORIES = ["Marketing", "Financeiro", "Operações", "Infraestrutura", "Suporte", "Produto"];

const DEFAULT_TASKS: Task[] = [
  {
    id: "task-1",
    title: "Revisar pixel de rastreio",
    description: "Garantir que os eventos de PAGE_VIEW e PURCHASE não estejam duplicados no site principal.",
    category: "Marketing",
    completed: true,
    priority: "Alta",
    createdAt: "2026-09-20T10:00:00.000Z"
  },
  {
    id: "task-2",
    title: "Conectar conta de anúncios",
    description: "Sincronizar as chaves da Meta API para carregar o gasto intradiário das campanhas.",
    category: "Marketing",
    completed: false,
    priority: "Alta",
    createdAt: "2026-09-21T11:30:00.000Z"
  },
  {
    id: "task-3",
    title: "Configurar taxa de intermediação",
    description: "Inserir o percentual de 3.5% sobre as vendas realizadas pelo gateway Stripe.",
    category: "Financeiro",
    completed: true,
    priority: "Média",
    createdAt: "2026-09-22T09:15:00.000Z"
  },
  {
    id: "task-4",
    title: "Testar Webhook de contingência",
    description: "Simular payloads de teste de queda de faturamento para disparar alertas no Slack.",
    category: "Operações",
    completed: false,
    priority: "Média",
    createdAt: "2026-09-23T14:20:00.000Z"
  },
  {
    id: "task-5",
    title: "Atualizar políticas LGPD",
    description: "Adaptar termos de consentimento no formulário do quiz para conformidade com cookies.",
    category: "Infraestrutura",
    completed: true,
    priority: "Baixa",
    createdAt: "2026-09-24T16:45:00.000Z"
  },
  {
    id: "task-6",
    title: "Resolver chamados de sincronização",
    description: "Verificar o atraso na fila de integração de pedidos pendentes da plataforma Shopify.",
    category: "Suporte",
    completed: false,
    priority: "Alta",
    createdAt: "2026-09-25T08:00:00.000Z"
  },
  {
    id: "task-7",
    title: "Análise de ROI por criativo",
    description: "Avaliar o desempenho das imagens e vídeos de anúncio gerados no UTM-Builder.",
    category: "Produto",
    completed: true,
    priority: "Média",
    createdAt: "2026-09-25T15:30:00.000Z"
  }
];

function TasksComponent() {
  const { theme } = useTheme();

  // Load state from localStorage or use defaults
  const [tasks, setTasks] = useState<Task[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  
  const [loading, setLoading] = useState(true);

  // Form states for creating new task
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newCategory, setNewCategory] = useState("Marketing");
  const [newPriority, setNewPriority] = useState<"Alta" | "Média" | "Baixa">("Média");

  // Form states for creating new category
  const [newCatName, setNewCatName] = useState("");

  // Filter and Sort states
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState("Todas");
  const [selectedSort, setSelectedSort] = useState<"date-desc" | "date-asc" | "alpha-asc" | "alpha-desc" | "priority-desc">("date-desc");

  // Initial load
  useEffect(() => {
    try {
      const storedTasks = localStorage.getItem(STORAGE_TASKS_KEY);
      const storedCats = localStorage.getItem(STORAGE_CATEGORIES_KEY);

      if (storedTasks) {
        setTasks(JSON.parse(storedTasks));
      } else {
        setTasks(DEFAULT_TASKS);
        localStorage.setItem(STORAGE_TASKS_KEY, JSON.stringify(DEFAULT_TASKS));
      }

      if (storedCats) {
        setCategories(JSON.parse(storedCats));
      } else {
        setCategories(DEFAULT_CATEGORIES);
        localStorage.setItem(STORAGE_CATEGORIES_KEY, JSON.stringify(DEFAULT_CATEGORIES));
      }
    } catch (e) {
      console.error(e);
      setTasks(DEFAULT_TASKS);
      setCategories(DEFAULT_CATEGORIES);
    } finally {
      setLoading(false);
    }
  }, []);

  // Save changes to tasks
  const saveTasks = (updatedTasks: Task[]) => {
    setTasks(updatedTasks);
    try {
      localStorage.setItem(STORAGE_TASKS_KEY, JSON.stringify(updatedTasks));
    } catch (e) {
      console.error(e);
    }
  };

  // Save changes to categories
  const saveCategories = (updatedCats: string[]) => {
    setCategories(updatedCats);
    try {
      localStorage.setItem(STORAGE_CATEGORIES_KEY, JSON.stringify(updatedCats));
    } catch (e) {
      console.error(e);
    }
  };

  // Add category
  const handleAddCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newCatName.trim();
    if (!cleanName) {
      toast.error("O nome da categoria não pode ser vazio.");
      return;
    }
    if (categories.some(c => c.toLowerCase() === cleanName.toLowerCase())) {
      toast.error("Esta categoria já existe.");
      return;
    }
    const updated = [...categories, cleanName];
    saveCategories(updated);
    setNewCatName("");
    toast.success(`Categoria "${cleanName}" adicionada com sucesso!`);
  };

  // Delete category
  const handleDeleteCategory = (catToDelete: string) => {
    if (catToDelete === "Marketing") {
      toast.error("A categoria base 'Marketing' não pode ser deletada.");
      return;
    }
    const updatedCats = categories.filter(c => c !== catToDelete);
    saveCategories(updatedCats);
    
    // Reset tasks in deleted category to first category or 'Marketing'
    const updatedTasks = tasks.map(t => {
      if (t.category === catToDelete) {
        return { ...t, category: "Marketing" };
      }
      return t;
    });
    saveTasks(updatedTasks);
    toast.success(`Categoria "${catToDelete}" removida. Tarefas associadas movidas para "Marketing".`);
  };

  // Add task
  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = newTitle.trim();
    if (!cleanTitle) {
      toast.error("O título da tarefa é obrigatório.");
      return;
    }

    const newTask: Task = {
      id: `task-${Date.now()}`,
      title: cleanTitle,
      description: newDescription.trim(),
      category: newCategory,
      completed: false,
      priority: newPriority,
      createdAt: new Date().toISOString()
    };

    const updated = [newTask, ...tasks];
    saveTasks(updated);
    setNewTitle("");
    setNewDescription("");
    toast.success("Tarefa criada com sucesso!");
  };

  // Toggle task completed state
  const handleToggleTask = (id: string) => {
    const updated = tasks.map(t => {
      if (t.id === id) {
        const nextCompleted = !t.completed;
        toast.info(nextCompleted ? `Tarefa "${t.title}" concluída! 🎉` : `Tarefa "${t.title}" marcada como pendente.`);
        return { ...t, completed: nextCompleted };
      }
      return t;
    });
    saveTasks(updated);
  };

  // Delete task
  const handleDeleteTask = (id: string, title: string) => {
    const updated = tasks.filter(t => t.id !== id);
    saveTasks(updated);
    toast.success(`Tarefa "${title}" removida.`);
  };

  // Real-time Filtering
  const filteredTasks = useMemo(() => {
    return tasks.filter(task => {
      // Category match
      const categoryMatch = selectedCategoryFilter === "Todas" || task.category === selectedCategoryFilter;
      
      // Global search: search by title or description in real-time
      const searchLower = searchQuery.toLowerCase();
      const searchMatch = !searchLower || 
        task.title.toLowerCase().includes(searchLower) || 
        task.description.toLowerCase().includes(searchLower);

      return categoryMatch && searchMatch;
    });
  }, [tasks, selectedCategoryFilter, searchQuery]);

  // Sorting
  const sortedAndFilteredTasks = useMemo(() => {
    const list = [...filteredTasks];
    list.sort((a, b) => {
      if (selectedSort === "date-desc") {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      if (selectedSort === "date-asc") {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      if (selectedSort === "alpha-asc") {
        return a.title.localeCompare(b.title);
      }
      if (selectedSort === "alpha-desc") {
        return b.title.localeCompare(a.title);
      }
      if (selectedSort === "priority-desc") {
        const priorityWeight = { Alta: 3, Média: 2, Baixa: 1 };
        return priorityWeight[b.priority] - priorityWeight[a.priority];
      }
      return 0;
    });
    return list;
  }, [filteredTasks, selectedSort]);

  // VISUAL PROGRESS BAR CALCULATION
  // Completion percentage of tasks *based on the currently active category filter*
  const { completionPercentage, totalCount, completedCount } = useMemo(() => {
    const total = filteredTasks.length;
    const completed = filteredTasks.filter(t => t.completed).length;
    const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { completionPercentage: percent, totalCount: total, completedCount: completed };
  }, [filteredTasks]);

  // BACKUP EXPORTS
  const handleExportJSON = () => {
    try {
      const dataStr = JSON.stringify({ tasks, categories }, null, 2);
      const dataUri = "data:application/json;charset=utf-8," + encodeURIComponent(dataStr);
      
      const exportFileDefaultName = `nertracker-backup-tasks-${new Date().toISOString().slice(0,10)}.json`;
      
      const linkElement = document.createElement("a");
      linkElement.setAttribute("href", dataUri);
      linkElement.setAttribute("download", exportFileDefaultName);
      linkElement.click();
      toast.success("Backup JSON exportado com sucesso!");
    } catch (e) {
      console.error(e);
      toast.error("Erro ao exportar backup em JSON.");
    }
  };

  const handleExportCSV = () => {
    try {
      // Headers
      let csvContent = "ID,Título,Descrição,Categoria,Estado,Prioridade,Data_Criacao\n";
      
      tasks.forEach(t => {
        // Escape quotes to avoid broken CSV formatting
        const escapedTitle = `"${t.title.replace(/"/g, '""')}"`;
        const escapedDesc = `"${t.description.replace(/"/g, '""')}"`;
        const completedStr = t.completed ? "Concluída" : "Pendente";
        
        csvContent += `${t.id},${escapedTitle},${escapedDesc},"${t.category}",${completedStr},${t.priority},${t.createdAt}\n`;
      });

      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute("download", `nertracker-backup-tasks-${new Date().toISOString().slice(0,10)}.csv`);
      link.click();
      toast.success("Backup CSV exportado com sucesso!");
    } catch (e) {
      console.error(e);
      toast.error("Erro ao exportar backup em CSV.");
    }
  };

  // RECHARTS ANALYTICS: Group tasks by completion and category distribution
  const categoryDistributionData = useMemo(() => {
    const counts: Record<string, { name: string; value: number }> = {};
    categories.forEach(c => {
      counts[c] = { name: c, value: 0 };
    });
    
    tasks.forEach(t => {
      if (counts[t.category]) {
        counts[t.category].value += 1;
      } else {
        counts[t.category] = { name: t.category, value: 1 };
      }
    });

    return Object.values(counts).filter(item => item.value > 0);
  }, [tasks, categories]);

  const completionOverTimeData = useMemo(() => {
    // Generate dates for previous 5 days leading to today
    const dates: string[] = [];
    for (let i = 4; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      dates.push(d.toISOString().slice(0, 10));
    }

    return dates.map(dateStr => {
      // Find tasks created up to this day
      const tasksUpToDate = tasks.filter(t => {
        const taskDate = t.createdAt.slice(0, 10);
        return taskDate <= dateStr;
      });

      const total = tasksUpToDate.length;
      // Mock some completed distribution or use actual dates
      const completed = tasksUpToDate.filter(t => {
        // If task is completed and creation matches date window
        return t.completed;
      }).length;

      return {
        data: new Date(dateStr).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }),
        "Concluídas": completed,
        "Pendentes": total - completed,
        "Total": total
      };
    });
  }, [tasks]);

  const COLORS = ["#10b981", "#3b82f6", "#f59e0b", "#a855f7", "#ec4899", "#14b8a6", "#6366f1"];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Gerenciamento de Tarefas & Projetos"
        description="Filtre, ordene e configure suas metas de marketing, atribuição, finanças e desenvolvimento em tempo real."
      />

      {/* Backup Exports Row & Local State Status */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4 p-4 rounded-xl border border-primary/20 bg-primary/5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-lg shrink-0 bg-primary/10 text-primary">
            <Layers className="h-6 w-6 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm tracking-tight text-foreground">
                Backup e Portabilidade de Dados Ativos
              </span>
              <Badge className="font-mono text-[10px] font-bold bg-emerald-500 text-white">
                Pronto
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Exporte todo o seu cronograma e categorização de projetos para segurança offline do seu negócio.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="text-xs font-semibold h-9 cursor-pointer border-border hover:bg-muted"
            onClick={handleExportJSON}
          >
            <Download className="h-3.5 w-3.5 mr-1.5 text-blue-400" />
            Exportar JSON
          </Button>

          <Button
            size="sm"
            variant="outline"
            className="text-xs font-semibold h-9 cursor-pointer border-border hover:bg-muted"
            onClick={handleExportCSV}
          >
            <Download className="h-3.5 w-3.5 mr-1.5 text-emerald-400" />
            Exportar CSV
          </Button>
        </div>
      </div>

      {/* REACTIVE VISUAL PROGRESS BAR */}
      <Card className="border-border/40 bg-card/30">
        <CardContent className="p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-2.5">
            <div className="space-y-0.5">
              <h3 className="font-bold text-sm tracking-tight text-foreground flex items-center gap-2">
                Progresso no Filtro Ativo: 
                <Badge variant="outline" className="border-primary/40 text-primary font-bold uppercase text-[10px]">
                  {selectedCategoryFilter}
                </Badge>
              </h3>
              <p className="text-xs text-muted-foreground">
                Mede a taxa de conclusão das tarefas baseada na categoria filtrada na barra de controle.
              </p>
            </div>
            <div className="text-right shrink-0">
              <span className="text-2xl font-black font-mono text-primary leading-none">
                {completionPercentage}%
              </span>
              <span className="text-xs text-muted-foreground block">
                {completedCount} de {totalCount} concluídas
              </span>
            </div>
          </div>

          {/* Visual Bar with sleek animation */}
          <div className="w-full bg-muted/60 h-3.5 rounded-full overflow-hidden border border-border/20 p-0.5">
            <div
              className="bg-primary h-2 rounded-full transition-all duration-500 ease-out shadow-sm"
              style={{ width: `${completionPercentage}%` }}
            />
          </div>
        </CardContent>
      </Card>

      {/* FILTER & SORT CONTROLS BAR */}
      <Card className="border-border/30 bg-card/20">
        <CardContent className="p-4 flex flex-col md:flex-row items-stretch md:items-center gap-4">
          
          {/* Active Category Filter */}
          <div className="flex-1 min-w-[140px] space-y-1">
            <Label className="text-[10px] font-bold uppercase text-muted-foreground">Filtrar Categoria</Label>
            <div className="flex flex-wrap gap-1">
              <Button
                size="sm"
                variant={selectedCategoryFilter === "Todas" ? "default" : "outline"}
                onClick={() => setSelectedCategoryFilter("Todas")}
                className="h-8 text-xs font-semibold cursor-pointer"
              >
                Todas ({tasks.length})
              </Button>
              {categories.map(cat => {
                const count = tasks.filter(t => t.category === cat).length;
                return (
                  <Button
                    key={cat}
                    size="sm"
                    variant={selectedCategoryFilter === cat ? "default" : "outline"}
                    onClick={() => setSelectedCategoryFilter(cat)}
                    className="h-8 text-xs font-semibold cursor-pointer"
                  >
                    {cat} ({count})
                  </Button>
                );
              })}
            </div>
          </div>

          {/* Real-time Global Search Input */}
          <div className="w-full md:w-64 space-y-1">
            <Label className="text-[10px] font-bold uppercase text-muted-foreground">Busca em Tempo Real</Label>
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Buscar por título ou descrição..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 h-9 text-xs"
              />
            </div>
          </div>

          {/* Sort By Dropdown Option */}
          <div className="w-full md:w-48 space-y-1">
            <Label className="text-[10px] font-bold uppercase text-muted-foreground">Ordenar Lista</Label>
            <div className="relative">
              <ArrowUpDown className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" />
              <select
                value={selectedSort}
                onChange={(e: any) => setSelectedSort(e.target.value)}
                className="w-full pl-9 h-9 text-xs rounded-lg border border-input bg-background/80 text-foreground px-3 focus:outline-none focus:ring-1 focus:ring-primary font-medium"
              >
                <option value="date-desc">Novas Primeiro</option>
                <option value="date-asc">Antigas Primeiro</option>
                <option value="alpha-asc">Alfabética (A-Z)</option>
                <option value="alpha-desc">Alfabética (Z-A)</option>
                <option value="priority-desc">Alta Prioridade</option>
              </select>
            </div>
          </div>

        </CardContent>
      </Card>

      {/* DASHBOARD ANALYTICS PANEL USING RECHARTS */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        
        {/* completionRates chart */}
        <Card className="border-border/40 bg-card/40">
          <CardHeader>
            <div className="flex items-center gap-2">
              <BarChart4 className="h-4 w-4 text-primary" />
              <CardTitle className="text-sm font-bold tracking-tight">Evolução do Cronograma de Tarefas</CardTitle>
            </div>
            <CardDescription className="text-xs">
              Estatísticas cumulativas de tarefas pendentes e concluídas ao longo dos últimos dias.
            </CardDescription>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={completionOverTimeData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="colorCompleted" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.25}/>
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.01}/>
                  </linearGradient>
                  <linearGradient id="colorPending" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.25}/>
                    <stop offset="95%" stopColor="#f59e0b" stopOpacity={0.01}/>
                  </linearGradient>
                </defs>
                <XAxis dataKey="data" stroke="#888888" fontSize={10} tickLine={false} />
                <YAxis stroke="#888888" fontSize={10} tickLine={false} />
                <Tooltip 
                  contentStyle={{ 
                    backgroundColor: "var(--color-card)", 
                    borderColor: "var(--color-border)",
                    borderRadius: "0.5rem"
                  }}
                  labelStyle={{ fontWeight: "bold" }}
                />
                <Legend iconSize={8} wrapperStyle={{ fontSize: 10 }} />
                <Area type="monotone" dataKey="Concluídas" stroke="#10b981" strokeWidth={2} fillOpacity={1} fill="url(#colorCompleted)" />
                <Area type="monotone" dataKey="Pendentes" stroke="#f59e0b" strokeWidth={2} fillOpacity={1} fill="url(#colorPending)" />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* category distribution */}
        <Card className="border-border/40 bg-card/40">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-primary" />
              <CardTitle className="text-sm font-bold tracking-tight">Distribuição de Escopos por Categoria</CardTitle>
            </div>
            <CardDescription className="text-xs">
              Participação percentual de cada categoria no volume total de tarefas salvas.
            </CardDescription>
          </CardHeader>
          <CardContent className="h-64 flex items-center justify-center">
            {categoryDistributionData.length === 0 ? (
              <p className="text-xs text-muted-foreground font-mono">Nenhuma distribuição disponível.</p>
            ) : (
              <div className="w-full h-full flex flex-col sm:flex-row items-center justify-center gap-4">
                <div className="w-1/2 h-full min-h-[180px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={categoryDistributionData}
                        cx="50%"
                        cy="50%"
                        innerRadius={50}
                        outerRadius={70}
                        paddingAngle={4}
                        dataKey="value"
                      >
                        {categoryDistributionData.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip 
                        contentStyle={{ 
                          backgroundColor: "var(--color-card)", 
                          borderColor: "var(--color-border)",
                          borderRadius: "0.5rem"
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="w-full sm:w-1/2 flex flex-col gap-2 max-h-[160px] overflow-y-auto pr-2">
                  {categoryDistributionData.map((item, index) => {
                    const total = tasks.length;
                    const percent = total > 0 ? Math.round((item.value / total) * 100) : 0;
                    return (
                      <div key={item.name} className="flex items-center justify-between text-xs font-medium">
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: COLORS[index % COLORS.length] }} />
                          <span className="text-foreground truncate max-w-[120px]">{item.name}</span>
                        </div>
                        <span className="text-muted-foreground font-mono font-semibold">
                          {item.value} ({percent}%)
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

      </div>

      {/* CORE WORK AREA: LIST & CATEGORIES CONFIG */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Left column: Categories management & Add task */}
        <div className="lg:col-span-1 space-y-6">
          
          {/* Add New Task Form */}
          <Card className="border-border/40 bg-card/40">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <Plus className="h-4 w-4 text-primary" />
                <CardTitle className="text-sm font-bold tracking-tight">Criar Nova Tarefa</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleAddTask} className="space-y-4">
                
                <div className="space-y-1.5">
                  <Label htmlFor="task-title" className="text-xs font-bold">Título da Tarefa</Label>
                  <Input
                    id="task-title"
                    placeholder="Ex: Auditar criativos duplicados"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    className="h-9 text-xs"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="task-desc" className="text-xs font-bold">Descrição (Opcional)</Label>
                  <textarea
                    id="task-desc"
                    placeholder="Adicione detalhes cruciais sobre este cronograma..."
                    value={newDescription}
                    onChange={(e) => setNewDescription(e.target.value)}
                    rows={3}
                    className="w-full text-xs rounded-lg border border-input bg-background/60 p-2 focus:outline-none focus:ring-1 focus:ring-primary text-foreground placeholder:text-muted-foreground"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="task-cat" className="text-xs font-bold">Categoria</Label>
                    <select
                      id="task-cat"
                      value={newCategory}
                      onChange={(e) => setNewCategory(e.target.value)}
                      className="w-full h-9 text-xs rounded-lg border border-input bg-background text-foreground px-2 focus:outline-none"
                    >
                      {categories.map(c => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="task-priority" className="text-xs font-bold">Prioridade</Label>
                    <select
                      id="task-priority"
                      value={newPriority}
                      onChange={(e: any) => setNewPriority(e.target.value)}
                      className="w-full h-9 text-xs rounded-lg border border-input bg-background text-foreground px-2 focus:outline-none"
                    >
                      <option value="Alta">Alta</option>
                      <option value="Média">Média</option>
                      <option value="Baixa">Baixa</option>
                    </select>
                  </div>
                </div>

                <Button type="submit" className="w-full h-9 text-xs font-bold cursor-pointer">
                  <Plus className="h-3.5 w-3.5 mr-1.5" />
                  Salvar Tarefa
                </Button>

              </form>
            </CardContent>
          </Card>

          {/* Categories Manager list */}
          <Card className="border-border/40 bg-card/40">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-primary" />
                <CardTitle className="text-sm font-bold tracking-tight">Painel de Categorias</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              
              <form onSubmit={handleAddCategory} className="flex gap-1.5">
                <Input
                  placeholder="Nova categoria..."
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  className="h-8.5 text-xs flex-1"
                />
                <Button type="submit" size="sm" className="h-8.5 text-xs font-bold shrink-0 cursor-pointer">
                  Adicionar
                </Button>
              </form>

              <div className="space-y-1.5 max-h-[180px] overflow-y-auto pr-1">
                {categories.map(cat => (
                  <div key={cat} className="flex items-center justify-between p-2 rounded-lg bg-background/50 border border-border/10 text-xs">
                    <span className="font-semibold text-foreground">{cat}</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteCategory(cat)}
                      className="text-muted-foreground hover:text-rose-400 p-1 rounded hover:bg-rose-500/10 shrink-0 transition-colors cursor-pointer"
                      title="Deletar categoria"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

            </CardContent>
          </Card>

        </div>

        {/* Right column: Interactive Tasks List */}
        <div className="lg:col-span-2 space-y-6">
          
          <Card className="border-border/40 bg-card/40">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-sm font-bold tracking-tight">Listagem Ativa de Tarefas</CardTitle>
                  <CardDescription className="text-xs">
                    Selecione tarefas concluídas e gerencie o backlog em tempo real.
                  </CardDescription>
                </div>
                <Badge variant="outline" className="font-mono text-xs font-bold border-primary/20 text-primary">
                  {sortedAndFilteredTasks.length} listadas
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              {sortedAndFilteredTasks.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 gap-2 text-center">
                  <Info className="h-8 w-8 text-muted-foreground animate-bounce" />
                  <p className="text-xs text-muted-foreground font-semibold">Nenhuma tarefa encontrada para os filtros aplicados.</p>
                  <p className="text-[10px] text-muted-foreground/80 max-w-xs">Experimente limpar a barra de busca ou mudar a categoria ativa no painel acima.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {sortedAndFilteredTasks.map(task => {
                    return (
                      <div
                        key={task.id}
                        className={`p-3.5 rounded-xl border transition-all duration-300 flex items-start justify-between gap-4 ${
                          task.completed
                            ? "border-emerald-500/20 bg-emerald-500/[0.01] opacity-75"
                            : "border-border/40 bg-background hover:border-primary/35 hover:shadow-sm"
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          {/* Complete checkbox */}
                          <button
                            type="button"
                            onClick={() => handleToggleTask(task.id)}
                            className={`p-1 rounded-md border shrink-0 transition-all cursor-pointer mt-0.5 ${
                              task.completed
                                ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-500"
                                : "border-border hover:border-primary text-transparent"
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>

                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={`text-xs font-bold leading-none ${task.completed ? "line-through text-muted-foreground" : "text-foreground"}`}>
                                {task.title}
                              </span>
                              <Badge variant="secondary" className="text-[8.5px] font-bold py-0 h-4 uppercase">
                                {task.category}
                              </Badge>
                              <Badge className={`text-[8.5px] font-bold py-0 h-4 uppercase ${
                                task.priority === "Alta"
                                  ? "bg-rose-500 text-white"
                                  : task.priority === "Média"
                                  ? "bg-amber-500 text-black"
                                  : "bg-blue-500 text-white"
                              }`}>
                                {task.priority}
                              </Badge>
                            </div>
                            
                            {task.description && (
                              <p className={`text-[11px] leading-relaxed max-w-lg ${task.completed ? "line-through text-muted-foreground/70" : "text-muted-foreground"}`}>
                                {task.description}
                              </p>
                            )}

                            <div className="text-[9px] font-mono text-muted-foreground/70 flex items-center gap-1">
                              <Calendar className="h-3 w-3" />
                              Criada em: {new Date(task.createdAt).toLocaleString("pt-BR")}
                            </div>
                          </div>
                        </div>

                        {/* Action buttons */}
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleDeleteTask(task.id, task.title)}
                            className="p-1.5 rounded-lg text-muted-foreground hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                            title="Excluir tarefa"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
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

    </div>
  );
}
