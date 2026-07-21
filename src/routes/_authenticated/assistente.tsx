import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { mockProviders, mockTokenUsage } from "@/lib/mock-data";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Send, Zap } from "lucide-react";
import { pingAi } from "@/lib/ai-ping.functions";

export const Route = createFileRoute("/_authenticated/assistente")({
  head: () => ({ meta: [{ title: "Assistente IA — NerTracker" }] }),
  component: AssistentePage,
});

function AssistentePage() {
  return (
    <div>
      <PageHeader title="Assistente de IA" description="Converse com seus dados e configure provedores." />
      <MockNotice />
      <Tabs defaultValue="chat">
        <TabsList>
          <TabsTrigger value="chat">Chat</TabsTrigger>
          <TabsTrigger value="providers">Provedores</TabsTrigger>
          <TabsTrigger value="usage">Uso de tokens</TabsTrigger>
        </TabsList>

        <TabsContent value="chat">
          <Card>
            <CardContent className="p-6">
              <div className="mb-4 space-y-3">
                <div className="rounded-lg bg-muted/40 p-3 text-sm">
                  <div className="text-xs text-muted-foreground">Assistente</div>
                  Olá! Posso analisar suas campanhas, sugerir otimizações ou explicar métricas. O que quer saber?
                </div>
              </div>
              <div className="flex gap-2">
                <Textarea placeholder="Ex: qual campanha teve o melhor ROAS na última semana?" rows={2} />
                <Button><Send className="h-4 w-4" /></Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="providers">
          <div className="mb-4">
            <AiProviderTest />
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {mockProviders.map((p) => (
              <Card key={p.id}>
                <CardContent className="flex items-center justify-between p-4">
                  <div>
                    <div className="font-medium">{p.name}</div>
                    <Badge className={p.active ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}>
                      {p.active ? "ativo" : "sem chave"}
                    </Badge>
                  </div>
                  <Button variant="outline" size="sm">{p.active ? "Editar" : "Configurar"}</Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="usage">
          <Card>
            <CardHeader><CardTitle>Tokens usados nos últimos 7 dias</CardTitle></CardHeader>
            <CardContent>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={mockTokenUsage}>
                    <CartesianGrid strokeDasharray="3 3" stroke="oklch(0.3 0.025 265)" />
                    <XAxis dataKey="day" stroke="oklch(0.68 0.02 260)" fontSize={12} />
                    <YAxis stroke="oklch(0.68 0.02 260)" fontSize={12} />
                    <Tooltip contentStyle={{ background: "oklch(0.21 0.025 265)", border: "1px solid oklch(0.3 0.025 265)", borderRadius: 8 }} />
                    <Bar dataKey="tokens" fill="oklch(0.72 0.19 155)" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
