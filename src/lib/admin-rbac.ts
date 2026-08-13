/**
 * MÓDULO INDEPENDENTE — RBAC do Admin (lógica pura).
 *
 * Três níveis de acesso ao Admin, do menor para o maior:
 *   viewer   → só leitura dos painéis.
 *   operator → leitura + ações operacionais (ack/resolve, exportações,
 *              reexecuções e reconciliação manual).
 *   admin    → tudo, incluindo escrita de perfis, rollback de versões,
 *              gestão de usuários e exportações assinadas.
 *
 * Sem banco, rede ou React: usado tanto no cliente (UX) quanto no servidor
 * (autorização real) para evitar divergência de regra.
 */

export const ADMIN_LEVELS = ["viewer", "operator", "admin"] as const;
export type AdminLevel = (typeof ADMIN_LEVELS)[number];

/** Papéis possíveis do usuário na aplicação. */
export const APP_ROLES = ["user", "viewer", "operator", "admin"] as const;
export type AppRole = (typeof APP_ROLES)[number];

export const PERMISSIONS = [
  "admin.view",
  "sla.ack",
  "sla.resolve",
  "sla.simulate",
  "sla.profile.write",
  "sla.profile.rollback",
  "export.run",
  "export.signed",
  "ops.execute",
  "users.manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const MATRIX: Record<AdminLevel, Permission[]> = {
  viewer: ["admin.view"],
  operator: ["admin.view", "sla.ack", "sla.resolve", "sla.simulate", "export.run", "ops.execute"],
  admin: [...PERMISSIONS],
};

/**
 * Contas com acesso liberado a todos os módulos (owner do produto).
 * Serve apenas para a UX client-side; o servidor continua validando papéis.
 */
export const FULL_ACCESS_EMAILS = ["neersoftwarebr@gmail.com", "neernewsoftwarebr@gmail.com"] as const;

export function isFullAccessEmail(email: string | null | undefined): boolean {
  const e = (email ?? "").trim().toLowerCase();
  return FULL_ACCESS_EMAILS.some((allowed) => allowed === e);
}

const RANK: Record<AppRole, number> = { user: 0, viewer: 1, operator: 2, admin: 3 };

export function roleLabel(role: string): string {
  switch (role) {
    case "admin":
      return "Administrador";
    case "operator":
      return "Operador";
    case "viewer":
      return "Visualizador";
    case "user":
      return "Usuário";
    default:
      return role;
  }
}

export function permissionLabel(p: string): string {
  switch (p) {
    case "admin.view":
      return "Ver painéis do Admin";
    case "sla.ack":
      return "Reconhecer alertas de SLA";
    case "sla.resolve":
      return "Resolver alertas de SLA";
    case "sla.simulate":
      return "Simular perfis de SLA";
    case "sla.profile.write":
      return "Criar/editar perfis de SLA";
    case "sla.profile.rollback":
      return "Restaurar versão de perfil";
    case "export.run":
      return "Executar exportações";
    case "export.signed":
      return "Gerar links assinados de exportação";
    case "ops.execute":
      return "Executar rotinas operacionais";
    case "users.manage":
      return "Gerenciar usuários e papéis";
    default:
      return p;
  }
}

/** Converte uma lista de papéis brutos no maior nível efetivo. */
export function highestRole(roles: readonly string[]): AppRole {
  let best: AppRole = "user";
  for (const r of roles) {
    if ((APP_ROLES as readonly string[]).includes(r) && RANK[r as AppRole] > RANK[best]) best = r as AppRole;
  }
  return best;
}

/** Nível de Admin correspondente ao papel; `null` quando não tem acesso. */
export function adminLevelOf(role: string | null | undefined): AdminLevel | null {
  if (role === "admin" || role === "operator" || role === "viewer") return role;
  return null;
}

export function hasPermission(role: string | null | undefined, permission: Permission): boolean {
  const level = adminLevelOf(role);
  if (!level) return false;
  return MATRIX[level].includes(permission);
}

export function permissionsFor(role: string | null | undefined): Permission[] {
  const level = adminLevelOf(role);
  return level ? [...MATRIX[level]] : [];
}

/** Mensagem padronizada de bloqueio, usada na UI e nas server functions. */
export function denyMessage(role: string | null | undefined, permission: Permission): string {
  return `Ação "${permissionLabel(permission)}" exige permissão adicional. Seu papel atual é "${roleLabel(
    role ?? "user",
  )}".`;
}

export function atLeast(role: string | null | undefined, level: AdminLevel): boolean {
  const current = role && (APP_ROLES as readonly string[]).includes(role) ? (role as AppRole) : "user";
  return RANK[current] >= RANK[level];
}
