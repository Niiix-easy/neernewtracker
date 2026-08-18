import { createFileRoute } from "@tanstack/react-router";
import { useState, useMemo } from "react";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { 
  Users, 
  Search, 
  Plus, 
  Trash2, 
  Mail, 
  Phone, 
  Tag, 
  MessageSquare,
  TrendingUp,
  Brain
} from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { toast } from "sonner";
import { useCurrency } from "@/lib/currency";

export const Route = createFileRoute("/_authenticated/crm-ia")({
  head: () => ({
    meta: [
      { title: "CRM IA — NerTracker" },
      { name: "description", content: "Gestão de contatos inteligente com pontuação de leads por IA e automação de vendas." },
      { property: "og:title", content: "CRM IA — NerTracker" },
      { property: "og:description", content: "Gestão de contatos inteligente com pontuação de leads por IA e automação de vendas." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CrmIaPage,
});

// Mock data adapted from NerSalesMoneyversao_completa.jsx
const CHANNEL_LIST = [
  { id: 'whatsapp', name: 'WhatsApp' },
  { id: 'instagram', name: 'Instagram' },
  { id: 'webchat', name: 'Webchat' },
  { id: 'telegram', name: 'Telegram' },
  { id: 'email', name: 'E-mail' },
];

const INITIAL_CONTACTS = [
  { id: 'c1', name: 'Ana Ferreira', email: 'ana.ferreira@mail.com', phone: '+55 11 91234-0001', channel: 'whatsapp', tags: ['VIP', 'Cliente'], value: 4500, createdAt: '2026-07-28' },
  { id: 'c2', name: 'Bruno Costa', email: 'bruno.costa@mail.com', phone: '+55 21 99876-1122', channel: 'instagram', tags: ['Interessado'], value: 0, createdAt: '2026-08-01' },
  { id: 'c3', name: 'Carla Menezes', email: 'carla.m@mail.com', phone: '+55 31 98765-3344', channel: 'webchat', tags: ['Cliente', 'Recorrente'], value: 2890, createdAt: '2026-07-15' },
  { id: 'c4', name: 'Diego Ramos', email: 'diego.ramos@mail.com', phone: '+55 41 99222-5566', channel: 'whatsapp', tags: ['Carrinho abandonado'], value: 0, createdAt: '2026-08-05' },
];

function CrmIaPage() {
  const { formatBRL } = useCurrency();
  const [contacts, setContacts] = useState(INITIAL_CONTACTS);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(INITIAL_CONTACTS[0].id);
  const [showForm, setShowForm] = useState(false);
  const [newTag, setNewTag] = useState("");

  const filteredContacts = contacts.filter(c => 
    c.name.toLowerCase().includes(search.toLowerCase()) || 
    c.email.toLowerCase().includes(search.toLowerCase())
  );

  const selectedContact = contacts.find(c => c.id === selectedId);

  // IA Lead Scoring Logic (derived from file)
  const leadScore = useMemo(() => {
    if (!selectedContact) return 0;
    const base = (selectedContact.value / 100);
    const tagWeight = selectedContact.tags.length * 12;
    const channelBonus = selectedContact.channel === 'whatsapp' ? 8 : 0;
    return Math.min(99, Math.round(base + tagWeight + channelBonus + 20));
  }, [selectedContact]);

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTag.trim() || !selectedId) return;
    setContacts(prev => prev.map(c => 
      c.id === selectedId ? { ...c, tags: [...new Set([...c.tags, newTag.trim()])] } : c
    ));
    setNewTag("");
    toast.success("Tag adicionada");
  };

  const handleDeleteContact = (id: string) => {
    setContacts(prev => prev.filter(c => c.id !== id));
    if (selectedId === id) setSelectedId(contacts[0]?.id || "");
    toast.success("Contato removido");
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="CRM Inteligente"
        description="Gestão de contatos com pontuação de lead por IA e histórico unificado."
        actions={
          <Button onClick={() => setShowForm(!showForm)}>
            <Plus className="mr-2 h-4 w-4" /> Novo Contato
          </Button>
        }
      />

      <MockNotice />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Contact List */}
        <Card className="lg:col-span-2">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <Search className="h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Buscar por nome ou e-mail..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="border-none bg-transparent focus-visible:ring-0"
              />
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nome</TableHead>
                  <TableHead>Canal</TableHead>
                  <TableHead>Tags</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredContacts.map((c) => (
                  <TableRow 
                    key={c.id} 
                    className={`cursor-pointer ${selectedId === c.id ? "bg-muted/50" : ""}`}
                    onClick={() => setSelectedId(c.id)}
                  >
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2">
                        <Avatar className="h-7 w-7">
                          <AvatarFallback className="text-[10px] bg-primary/10 text-primary">
                            {c.name.split(' ').map(n => n[0]).join('')}
                          </AvatarFallback>
                        </Avatar>
                        {c.name}
                      </div>
                    </TableCell>
                    <TableCell className="capitalize text-xs">{c.channel}</TableCell>
                    <TableCell>
                      <div className="flex gap-1 flex-wrap">
                        {c.tags.slice(0, 2).map(t => (
                          <Badge key={t} variant="secondary" className="text-[10px] px-1 h-4">
                            {t}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-right text-xs">
                      {c.value > 0 ? formatBRL(c.value) : "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button 
                        variant="ghost" 
                        size="icon" 
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteContact(c.id);
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* Contact Details & IA Analysis */}
        <div className="space-y-6">
          {selectedContact ? (
            <>
              <Card>
                <CardHeader className="flex flex-row items-center gap-4 space-y-0">
                  <Avatar className="h-12 w-12">
                    <AvatarFallback className="text-lg bg-primary/10 text-primary">
                      {selectedContact.name.split(' ').map(n => n[0]).join('')}
                    </AvatarFallback>
                  </Avatar>
                  <div>
                    <CardTitle className="text-lg">{selectedContact.name}</CardTitle>
                    <CardDescription>Desde {selectedContact.createdAt}</CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2 text-sm">
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <Mail className="h-3.5 w-3.5" /> {selectedContact.email}
                    </div>
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <Phone className="h-3.5 w-3.5" /> {selectedContact.phone}
                    </div>
                  </div>

                  <div className="space-y-2 pt-2 border-t">
                    <Label className="text-xs font-semibold">Lead Score IA</Label>
                    <div className="flex items-center gap-3">
                      <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                        <div 
                          className={`h-full transition-all ${
                            leadScore > 70 ? "bg-emerald-500" : leadScore > 40 ? "bg-amber-500" : "bg-rose-500"
                          }`}
                          style={{ width: `${leadScore}%` }}
                        />
                      </div>
                      <span className="text-sm font-bold">{leadScore}</span>
                    </div>
                    <p className="text-[10px] text-muted-foreground italic">
                      Calculado com base no LTV, origem ({selectedContact.channel}) e segmentação.
                    </p>
                  </div>

                  <div className="space-y-2 pt-2 border-t">
                    <Label className="text-xs font-semibold">Tags</Label>
                    <div className="flex flex-wrap gap-1 mb-2">
                      {selectedContact.tags.map(t => (
                        <Badge key={t} className="bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 border-emerald-200/50">
                          {t}
                        </Badge>
                      ))}
                    </div>
                    <form onSubmit={handleAddTag} className="flex gap-2">
                      <Input 
                        placeholder="Nova tag..." 
                        value={newTag} 
                        onChange={(e) => setNewTag(e.target.value)}
                        className="h-8 text-xs"
                      />
                      <Button type="submit" size="icon" variant="outline" className="h-8 w-8">
                        <Tag className="h-3 w-3" />
                      </Button>
                    </form>
                  </div>
                </CardContent>
              </Card>

              {/* IA Assistant Insights for CRM */}
              <Card className="bg-primary/5 border-primary/20">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Brain className="h-4 w-4 text-primary" /> Sugestão da IA
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground leading-relaxed">
                  {leadScore > 70 ? (
                    "Este lead tem alto potencial. Sugerimos um contato direto via WhatsApp oferecendo um desconto de 10% para fechar em 24h."
                  ) : selectedContact.tags.includes('Carrinho abandonado') ? (
                    "Recuperação prioritária: Envie o template 'Carrinho Quase Expirando' para aumentar as chances de conversão."
                  ) : (
                    "Lead em estágio inicial. Mantenha no fluxo de nutrição semanal com novidades do catálogo."
                  )}
                </CardContent>
              </Card>
            </>
          ) : (
            <Card>
              <CardContent className="p-12 text-center text-muted-foreground italic text-sm">
                Selecione um contato para ver detalhes.
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
