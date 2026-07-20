import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/lgpd")({
  head: () => ({
    meta: [
      { title: "Privacidade & LGPD — NerTracker" },
      {
        name: "description",
        content:
          "Como o NerTracker coleta, usa e protege seus dados pessoais em conformidade com a LGPD (Lei nº 13.709/2018).",
      },
      { property: "og:title", content: "Privacidade & LGPD — NerTracker" },
      {
        property: "og:description",
        content:
          "Política de privacidade, base legal, direitos do titular e canais de contato do encarregado (DPO).",
      },
      { property: "og:type", content: "article" },
    ],
  }),
  component: LgpdPage,
});

function LgpdPage() {
  const dpoEmail = "dpo@nertracker.app";
  return (
    <main className="mx-auto max-w-3xl px-4 py-12 text-sm leading-relaxed text-foreground">
      <nav className="mb-6 text-xs text-muted-foreground">
        <Link to="/" className="hover:underline">
          ← Voltar para o site
        </Link>
      </nav>
      <h1 className="text-3xl font-semibold tracking-tight">
        Privacidade & LGPD
      </h1>
      <p className="mt-2 text-muted-foreground">
        Última atualização: {new Date().toLocaleDateString("pt-BR")}
      </p>

      <section className="mt-8 space-y-3">
        <h2 className="text-xl font-semibold">1. Controlador</h2>
        <p>
          O NerTracker é o controlador dos dados coletados através da plataforma
          e é responsável pelo tratamento conforme a Lei Geral de Proteção de
          Dados (Lei nº 13.709/2018).
        </p>
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-xl font-semibold">2. Dados que coletamos</h2>
        <ul className="list-disc pl-6 space-y-1">
          <li>Dados de cadastro (nome, e-mail, senha em hash).</li>
          <li>Dados de faturamento processados via Stripe (não armazenamos cartão).</li>
          <li>Metadados de uso: cliques, UTMs, IP, user-agent, timestamps.</li>
          <li>Eventos de webhooks recebidos de gateways integrados.</li>
        </ul>
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-xl font-semibold">3. Finalidade e base legal</h2>
        <ul className="list-disc pl-6 space-y-1">
          <li>Execução do contrato: prestação do serviço de rastreamento.</li>
          <li>Legítimo interesse: prevenção a fraude e segurança.</li>
          <li>Consentimento: comunicações de marketing (opt-in).</li>
          <li>Obrigação legal: guarda de logs (Marco Civil da Internet).</li>
        </ul>
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-xl font-semibold">4. Compartilhamento</h2>
        <p>
          Compartilhamos apenas com operadores necessários à prestação do
          serviço: Supabase (hospedagem/BD), Stripe (pagamentos), provedores de
          e-mail transacional. Nenhum dado é vendido a terceiros.
        </p>
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-xl font-semibold">5. Retenção</h2>
        <p>
          Dados de conta: enquanto a assinatura estiver ativa e por até 5 anos
          após o encerramento (obrigações fiscais). Eventos de webhooks:
          política de 30 dias, com limpeza agendada. Logs de acesso: 6 meses.
        </p>
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-xl font-semibold">6. Direitos do titular</h2>
        <p>
          Você pode a qualquer tempo solicitar: confirmação de tratamento,
          acesso, correção, anonimização, portabilidade, eliminação, revogação
          de consentimento e informação sobre compartilhamento. Basta escrever
          para <a className="text-primary underline" href={`mailto:${dpoEmail}`}>{dpoEmail}</a>.
        </p>
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-xl font-semibold">7. Segurança</h2>
        <p>
          Aplicamos RLS por linha, criptografia em trânsito (TLS) e em repouso,
          controle de acesso por papéis (admin/user), auditoria de ações
          sensíveis e monitoramento contínuo de integrações.
        </p>
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-xl font-semibold">8. Cookies</h2>
        <p>
          Usamos cookies estritamente necessários (sessão) e analíticos
          agregados (sem venda a terceiros). Você pode desativá-los no seu
          navegador; alguns recursos podem deixar de funcionar.
        </p>
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-xl font-semibold">9. Encarregado (DPO)</h2>
        <p>
          Contato do encarregado de dados:{" "}
          <a className="text-primary underline" href={`mailto:${dpoEmail}`}>
            {dpoEmail}
          </a>
          . Respondemos em até 15 dias corridos.
        </p>
      </section>

      <p className="mt-10 text-xs text-muted-foreground">
        Esta política pode ser atualizada. Alterações materiais serão
        comunicadas por e-mail ou dentro da plataforma.
      </p>
    </main>
  );
}
