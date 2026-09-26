/**
 * MÓDULO INDEPENDENTE — tutoriais de uso por módulo (conteúdo puro).
 *
 * Cada rota da área logada tem um passo a passo curto explicando o que o
 * usuário deve fazer. Usado pelo componente `<ModuleTutorial />`, que é
 * renderizado uma única vez no layout autenticado e resolve o conteúdo
 * pela rota atual.
 */
export type ModuleTutorial = {
  /** Caminho exato da rota. */
  path: string;
  title: string;
  /** O que o módulo resolve, em 1 frase. */
  goal: string;
  /** Passos práticos, na ordem em que o usuário deve executar. */
  steps: string[];
  /** Dica opcional de boas práticas. */
  tip?: string;
};

export const MODULE_TUTORIALS: ModuleTutorial[] = [
  {
    path: "/resumo",
    title: "Resumo",
    goal: "Ver, num só lugar, de onde vieram as vendas e quanto sobrou de lucro.",
    steps: [
      "Escolha o período no topo da página para recalcular os números.",
      "Compare receita, despesas e lucro líquido dos cartões.",
      "Clique numa origem (Instagram, Google, direto…) para abrir as vendas daquela fonte.",
    ],
    tip: "Se os cartões estiverem zerados, conecte uma integração em Integrações ou lance vendas manualmente.",
  },
  {
    path: "/admin",
    title: "Painel administrativo",
    goal: "Gerenciar a plataforma, usuários e saúde do sistema.",
    steps: [
      "Confira as métricas globais de usuários e MRR.",
      "Use os atalhos para gerenciar usuários, auditoria ou webhooks.",
      "Acompanhe os painéis de saúde dos jobs e notificações abaixo.",
    ],
    tip: "Seu e-mail tem bypass total de RBAC — você vê tudo independente da role.",
  },
  {
    path: "/admin/security-exceptions",
    title: "Exceções de segurança",
    goal: "Gerenciar achados de segurança aceitos ou revogados.",
    steps: [
      "Analise a lista de achados por internal_id.",
      "Marque como 'Aceito' achados intencionais, fornecendo uma justificativa.",
      "Use as ações em lote para processar múltiplos achados de uma vez.",
    ],
    tip: "Defina um baseline para focar apenas em novos achados de segurança.",
  },
  {
    path: "/contas",
    title: "Minhas contas",
    goal: "Cadastrar as empresas/lojas que você acompanha no app.",
    steps: [
      "Clique em Nova conta e informe nome e identificação fiscal.",
      "Defina uma conta como padrão — os relatórios usam essa conta.",
      "Convide sócios ou colaboradores pelo botão de membros.",
    ],
  },
  {
    path: "/vendas",
    title: "Vendas",
    goal: "Acompanhar cada pedido com a origem do lead e a margem.",
    steps: [
      "Use os filtros de período, status e origem para achar os pedidos.",
      "Abra um pedido para ver taxas, frete e lucro líquido calculado.",
      "Exporte a lista em CSV quando precisar conferir com o contador.",
    ],
  },
  {
    path: "/vendas-mp",
    title: "Vendas Multi-MP",
    goal: "Comparar desempenho entre marketplaces (Mercado Livre, Shopee, Amazon…).",
    steps: [
      "Selecione os marketplaces que quer comparar.",
      "Confira o ranking de produtos e a variação de vendas.",
      "Investigue quedas usando o alerta de queda ao lado do produto.",
    ],
  },
  {
    path: "/campanhas",
    title: "Campanhas",
    goal: "Saber qual campanha de anúncio realmente gerou venda.",
    steps: [
      "Crie os links da campanha no Gerador Ner.",
      "Publique os links nas redes e aguarde os primeiros cliques.",
      "Volte aqui e compare sessões, conversões e receita por campanha.",
    ],
  },
  {
    path: "/utm-builder",
    title: "Gerador Ner",
    goal: "Gerar links rastreáveis para cada post, anúncio ou bio.",
    steps: [
      "Cole a URL de destino (sua loja ou página de produto).",
      "Preencha origem, mídia e nome da campanha.",
      "Copie o link gerado e use-o no anúncio ou na bio.",
    ],
    tip: "Um link por criativo: é assim que o app distingue o que vendeu.",
  },
  {
    path: "/eventos",
    title: "Eventos",
    goal: "Ver em tempo real os eventos que o pixel está capturando.",
    steps: [
      "Instale o pixel seguindo as instruções em Integrações.",
      "Abra seu site em outra aba e navegue.",
      "Confirme aqui se os eventos de página, intenção e compra aparecem.",
    ],
  },
  {
    path: "/alertas-vendas",
    title: "Alertas de vendas",
    goal: "Ser avisado quando uma venda entra ou quando as vendas caem.",
    steps: [
      "Defina o valor mínimo e o intervalo de silêncio.",
      "Escolha os canais internos de aviso.",
      "Salve e acompanhe o histórico das notificações enviadas.",
    ],
  },
  {
    path: "/convidar",
    title: "Convidar amigos",
    goal: "Gerar convites de acesso ao app.",
    steps: [
      "Clique em Gerar convite para criar um link com validade.",
      "Envie o link à pessoa — o cadastro só abre com convite válido.",
      "Acompanhe se o convite foi usado ou expirou.",
    ],
  },
  {
    path: "/afiliados",
    title: "Afiliado",
    goal: "Ganhar assinatura indicando o app.",
    steps: [
      "Copie seu código/link de afiliado.",
      "Divulgue e acompanhe as indicações confirmadas.",
      "Ao atingir 10 indicações em 30 dias, a assinatura é liberada.",
    ],
  },
  {
    path: "/afiliados-ciclos",
    title: "Convites e ciclos",
    goal: "Ver o ciclo atual de 30 dias e o que falta para o prêmio.",
    steps: [
      "Confira a data de início e fim do ciclo.",
      "Veja quantas indicações já contam para a meta.",
      "Reenvie convites pendentes que ainda não foram usados.",
    ],
  },
  {
    path: "/despesas",
    title: "Despesas",
    goal: "Registrar custos para o lucro líquido ficar correto.",
    steps: [
      "Cadastre despesas fixas (aluguel, ferramentas) e variáveis (anúncios).",
      "Classifique por categoria para os relatórios.",
      "Revise mensalmente antes de fechar o período.",
    ],
  },
  {
    path: "/taxas",
    title: "Taxas",
    goal: "Informar as taxas de cada canal de venda e meio de pagamento.",
    steps: [
      "Cadastre a taxa percentual e fixa por marketplace/gateway.",
      "Defina a vigência da taxa (a partir de quando vale).",
      "Confirme em Vendas se a margem passou a considerar a taxa.",
    ],
  },
  {
    path: "/relatorios-financeiros",
    title: "Relatórios financeiros",
    goal: "Fechar o mês com receita, custos, taxas e lucro.",
    steps: [
      "Escolha o período e a conta.",
      "Confira o resumo por canal e por produto.",
      "Exporte em CSV/XLSX para enviar à contabilidade.",
    ],
  },
  {
    path: "/assinatura",
    title: "Assinatura",
    goal: "Gerenciar seu plano e forma de pagamento.",
    steps: [
      "Veja o status atual e a data de renovação.",
      "Escolha pagar por cartão ou PIX.",
      "No PIX, envie o comprovante e aguarde a aprovação.",
    ],
  },
  {
    path: "/integracoes",
    title: "Integrações",
    goal: "Conectar o pixel, as redes e os marketplaces.",
    steps: [
      "Copie o código do pixel e cole no seu site/loja.",
      "Conecte os marketplaces desejados e autorize o acesso.",
      "Use Testar conexão para confirmar que os dados chegam.",
    ],
  },
  {
    path: "/marketplaces",
    title: "Marketplaces",
    goal: "Ver o estado das conexões e sincronizações.",
    steps: [
      "Verifique o status e a data da última sincronização.",
      "Rode uma sincronização manual quando faltar pedido.",
      "Se aparecer erro, reconecte as credenciais.",
    ],
  },
  {
    path: "/notificacoes",
    title: "Notificações",
    goal: "Escolher o que você quer receber e quando.",
    steps: [
      "Ative os tipos de aviso relevantes.",
      "Configure janela de silêncio e fuso horário.",
      "Use a prévia do template antes de salvar.",
    ],
  },
  {
    path: "/notificacoes-historico",
    title: "Histórico de notificações",
    goal: "Auditar o que foi enviado e reenviar o que falhou.",
    steps: [
      "Filtre por período ou correlation id.",
      "Abra um item para ver as tentativas.",
      "Reenvie manualmente as entregas com falha.",
    ],
  },
  {
    path: "/tradutor",
    title: "Tradutor",
    goal: "Traduzir textos de anúncio e descrição com IA.",
    steps: [
      "Cole o texto original e escolha o idioma de destino.",
      "Clique em Traduzir e revise o resultado.",
      "Copie o texto para usar no anúncio.",
    ],
    tip: "Precisa da IA ligada — use o botão IA no topo da tela.",
  },
  {
    path: "/webhooks",
    title: "Webhooks",
    goal: "Receber eventos de sistemas externos no app.",
    steps: [
      "Copie a URL do webhook e cadastre no sistema de origem.",
      "Guarde o segredo de assinatura para validar as chamadas.",
      "Confira as entregas recebidas e reenvie se precisar.",
    ],
  },
  {
    path: "/assistente",
    title: "Assistente IA",
    goal: "Perguntar sobre seus dados e receber recomendações.",
    steps: [
      "Ative a IA no botão do topo, se estiver desligada.",
      "Pergunte em linguagem natural (ex.: “qual campanha deu mais lucro?”).",
      "Use as sugestões para ajustar campanhas e preços.",
    ],
  },
  {
    path: "/configuracoes",
    title: "Configurações",
    goal: "Ajustar perfil, idioma, moeda e preferências do app.",
    steps: [
      "Atualize nome e dados de contato.",
      "Escolha idioma e moeda no cabeçalho da tela.",
      "Salve — as preferências valem para todos os relatórios.",
    ],
  },
  {
    path: "/privacidade",
    title: "Privacidade & LGPD",
    goal: "Exercer seus direitos sobre os dados armazenados.",
    steps: [
      "Solicite exportação dos seus dados quando quiser.",
      "Peça anonimização ou exclusão se encerrar o uso.",
      "Acompanhe o status da solicitação nesta tela.",
    ],
  },
  {
    path: "/onboarding",
    title: "Tutorial guiado",
    goal: "Configurar o essencial na ordem certa no primeiro uso.",
    steps: [
      "Siga o checklist de cima para baixo.",
      "Cada item leva à tela correspondente e volta marcado.",
      "Conclua os 100% antes de investir em anúncios.",
    ],
  },
  {
    path: "/marketplaces/credentials",
    title: "Credenciais de marketplace",
    goal: "Guardar com segurança as chaves de acesso dos marketplaces.",
    steps: [
      "Selecione a plataforma e cole as credenciais.",
      "Salve — as chaves ficam cifradas e nunca são exibidas de volta.",
      "Rode um teste de conexão para validar.",
    ],
  },
  {
    path: "/marketplaces/connection-tests",
    title: "Testes de conexão",
    goal: "Confirmar que cada marketplace responde corretamente.",
    steps: [
      "Rode o teste na conexão desejada.",
      "Veja latência, status e mensagem de erro do retorno.",
      "Exporte o histórico quando precisar abrir suporte.",
    ],
  },
  {
    path: "/analista-campanha",
    title: "Analista de Campanha",
    goal: "Obter um diagnóstico profundo de ROAS, qualidade de tráfego e fraude por IA.",
    steps: [
      "Confira o ROAS Global e o Score de Campanha no topo.",
      "Analise o laudo de IA (Achados da IA) para identificar gargalos e oportunidades.",
      "Verifique o Risco de Fraude para garantir que não está pagando por cliques de bot.",
      "Use o botão Consultar Gemini para recomendações avançadas de escala.",
    ],
    tip: "O Score Ner cruza dados de atribuição com sinais de fraude do Fraud Shield.",
  },
  {
    path: "/modulo-ia",
    title: "Hub de Inteligência Artificial",
    goal: "Centralizar o acesso aos modelos de IA mais avançados (Claude, GPT, Gemini, DeepSeek).",
    steps: [
      "Selecione o modelo desejado no menu lateral esquerdo.",
      "Envie seu prompt ou pergunta no campo de chat.",
      "Acompanhe a latência de resposta em tempo real.",
      "Use as diferentes IAs para validar a mesma ideia e escolher a melhor.",
    ],
    tip: "O Gemini 2 Thinking é ideal para raciocínio complexo, enquanto o GPT-4o é excelente para tarefas gerais.",
  },
  {
    path: "/crm-ia",
    title: "CRM Inteligente",
    goal: "Gerenciar sua base de clientes com o auxílio de pontuação de leads por IA.",
    steps: [
      "Busque um contato na lista central para ver seus detalhes no painel lateral.",
      "Acompanhe o 'Lead Score IA', que indica a probabilidade de conversão baseada em dados reais.",
      "Use as tags para segmentar sua base e ver as sugestões de ação da IA (ex: contatar via WhatsApp).",
      "Adicione novas tags ou remova contatos inativos para manter sua base higienizada.",
    ],
    tip: "Contatos vindos do WhatsApp ganham um bônus no Score pela facilidade de comunicação direta.",
  },
  {
    path: "/meta-guardian",
    title: "NER Meta Guardian",
    goal: "Proteger o orçamento das campanhas no Facebook Ads por meio de limites rígidos, qualidade de tráfego, intenção de compra e salvaguardas regulatórias.",
    steps: [
      "Monitore o gasto intradiário, compras PAID e ROAS Líquido nos cartões de status superior.",
      "Ative ou desative o Global Kill Switch de contingência caso surjam instabilidades graves na entrega da Meta.",
      "Configure o modo de automação entre SHADOW (Simulação de decisão de orçamento) e SAFE (Sincronização de investimento real).",
      "Analise as classificações de segurança de suas campanhas na tabela principal, observando indicadores de Pacing e Qualidade.",
      "Clique em 'Simular Avaliação' para acionar o loop de decisão imediato, gerando registros de redução ou proteção temporária.",
      "Navegue pelas abas 'Hierarquia de Breakdown' e 'Calibração em Shadow' para inspecionar parâmetros de atribuição e otimização por IA.",
    ],
    tip: "Campanhas com o status 🛡️ WINNER estão imunes a qualquer redução automatizada de orçamento, protegendo suas conversões de alta performance.",
  },
];

const BY_PATH = new Map(MODULE_TUTORIALS.map((t) => [t.path, t]));

/** Resolve o tutorial pelo caminho atual (aceita subrotas: /vendas/123). */
export function tutorialForPath(pathname: string | null | undefined): ModuleTutorial | null {
  if (!pathname) return null;
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (BY_PATH.has(clean)) return BY_PATH.get(clean)!;
  // Casa a rota mais específica que seja prefixo do caminho atual.
  let best: ModuleTutorial | null = null;
  for (const t of MODULE_TUTORIALS) {
    if (clean.startsWith(`${t.path}/`) && (!best || t.path.length > best.path.length)) best = t;
  }
  return best;
}

/** Chave de persistência do estado (aberto/fechado) por módulo. */
export function tutorialStorageKey(path: string): string {
  return `ner.tutorial.${path}`;
}
