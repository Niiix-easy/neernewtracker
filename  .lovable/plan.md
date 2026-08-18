# Plano de Reformulação de Acesso e Assinatura

O objetivo é transformar a aplicação em uma plataforma aberta ao público para cadastro, mas com acesso restrito a planos pagos ($37,25 e $97). O sistema de convites será desativado para o fluxo de entrada.

## Alterações Sugeridas

### 1. Acesso Público e Cadastro
- **Desativar Convites**: Remover a obrigatoriedade de `invite_code` no cadastro (`src/routes/auth.tsx`).
- **Atualização da Landing Page**: Alterar as chamadas para ação (CTAs) para refletir que o cadastro é livre, mas o uso exige assinatura.

### 2. Estrutura de Planos ($37,25 e $97)
- **Plano Normal ($37,25)**: Acesso moderado às funcionalidades. Sem acesso ao "Assistente de IA".
- **Plano Pro ($97)**: Acesso total. Inclui "Assistente de IA" (configurável com chave própria ou créditos do sistema).
- **Remoção de Trial**: Desativar o trial de 15 minutos que era concedido via convite.

### 3. Restrição de Funcionalidades por Plano
- **Assistente de IA**: Bloquear o acesso à rota ou funcionalidade para usuários no plano "Normal", a menos que configurem uma chave de API manual (conforme a solicitação do usuário).
- **Módulos IA e CRM IA**: Validar se o plano "Normal" permite o uso dessas ferramentas (o usuário mencionou "acesso moderado").

## Detalhes Técnicos

- **`src/lib/subscription-plans.functions.ts`**: Atualizar a lista de planos estáticos e a lógica de sincronização com o Stripe.
- **`src/routes/planos.tsx`**: Reformular a UI para mostrar apenas os dois planos, removendo menções a "Grátis por tempo limitado" ou trials.
- **`src/routes/auth.tsx`**: Remover a validação de `validateInviteCode` e o uso de `attachReferral` no `SignUpForm`.
- **`src/routes/_authenticated/assistente.tsx`**: Adicionar verificação de plano para habilitar/desabilitar o chat.
- **`src/routes/__root.tsx`**: Atualizar a instrução oculta no sistema.

## Checklist de Segurança
- Garantir que usuários sem assinatura ativa sejam redirecionados para `/planos` ao tentar acessar o dashboard (exceto para visualização do perfil/assinatura).
- Revisar RLS para garantir que a ausência de assinatura bloqueie operações de escrita em tabelas de negócio.
