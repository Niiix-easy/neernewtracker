/**
 * Testes unitários do provedor de autenticação.
 *
 * Depois da migração para Supabase Auth real, o antigo store em memória
 * saiu do runtime. Estes testes mantêm a cobertura da CAMADA DE ADAPTAÇÃO
 * (`useAuth()` → mensagens, estados, refresh de sessão) mockando o cliente
 * Supabase e o helper de roles com um store em memória equivalente. É esse
 * comportamento que a UI depende — a integração real é validada por E2E
 * separadamente (`e2e/nertracker.spec.ts`).
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

// ─── mock supabase.auth (in-memory) ────────────────────────────────────────
type StoreUser = { id: string; email: string; password: string; name: string; created_at: string };
type Session = { user: { id: string; email: string; created_at: string; user_metadata: { name: string } } } | null;

const store: {
  users: Map<string, StoreUser>;
  session: Session;
  listeners: Set<(event: string, session: Session) => void>;
  resetTokens: Map<string, string>; // email → token
} = {
  users: new Map(),
  session: null,
  listeners: new Set(),
  resetTokens: new Map(),
};

function emit(event: string) {
  for (const cb of store.listeners) cb(event, store.session);
}

function toSessionUser(u: StoreUser): NonNullable<Session>["user"] {
  return { id: u.id, email: u.email, created_at: u.created_at, user_metadata: { name: u.name } };
}

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      async getSession() {
        return { data: { session: store.session }, error: null };
      },
      onAuthStateChange(cb: (event: string, session: Session) => void) {
        store.listeners.add(cb);
        return { data: { subscription: { unsubscribe: () => store.listeners.delete(cb) } } };
      },
      async signInWithPassword({ email, password }: { email: string; password: string }) {
        const u = store.users.get(email);
        if (!u) return { data: null, error: { message: "E-mail não encontrado." } };
        if (u.password !== password) return { data: null, error: { message: "Senha incorreta." } };
        store.session = { user: toSessionUser(u) };
        emit("SIGNED_IN");
        return { data: { user: toSessionUser(u) }, error: null };
      },
      async signUp({ email, password, options }: { email: string; password: string; options?: { data?: { name?: string } } }) {
        if (store.users.get(email)) return { data: null, error: { message: "Já existe uma conta com esse e-mail." } };
        const u: StoreUser = {
          id: `u_${store.users.size + 1}`,
          email,
          password,
          name: options?.data?.name ?? email.split("@")[0],
          created_at: new Date().toISOString(),
        };
        store.users.set(email, u);
        store.session = { user: toSessionUser(u) };
        emit("SIGNED_IN");
        return { data: { user: toSessionUser(u) }, error: null };
      },
      async signOut() {
        store.session = null;
        emit("SIGNED_OUT");
        return { error: null };
      },
      async resetPasswordForEmail(email: string) {
        const u = store.users.get(email);
        if (!u) return { data: null, error: { message: "E-mail não encontrado." } };
        const token = `mock-${Math.random().toString(36).slice(2, 10)}`;
        store.resetTokens.set(email, token);
        return { data: {}, error: null };
      },
      async updateUser({ password }: { password: string }) {
        if (!store.session) return { data: null, error: { message: "Sessão inválida." } };
        const cur = store.session.user;
        const u = store.users.get(cur.email);
        if (!u) return { data: null, error: { message: "Usuário não encontrado." } };
        u.password = password;
        return { data: { user: toSessionUser(u) }, error: null };
      },
    },
    from() {
      // resolveRole: user_roles.select().eq() — sempre vazio no teste (papel "user").
      return {
        select() { return this; },
        eq() { return Promise.resolve({ data: [], error: null }); },
      };
    },
  },
}));

vi.mock("@/lib/user-management.functions", () => ({
  listAllUsers: vi.fn(async () => []),
  setUserRole: vi.fn(async () => ({ ok: true })),
}));

// Importado APÓS os mocks para pegá-los.
import { AuthProvider, useAuth } from "@/lib/mock-auth";

function wrapper({ children }: { children: ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>;
}

async function mount() {
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.loading).toBe(false));
  return result;
}

const EMAIL = "demo@neertracker.local";
const PASS = "demo1234";

/**
 * Cria conta e IMEDIATAMENTE encerra a sessão para deixar o provedor
 * pronto para exercitar `signIn`. Aguarda cada mutação propagar no
 * provedor via `waitFor`, garantindo que o `signIn` posterior encontre
 * o usuário persistido no store.
 */
async function bootstrap() {
  const result = await mount();
  await act(async () => { await result.current.signUp("Demo", EMAIL, PASS); });
  await waitFor(() => expect(result.current.user?.email).toBe(EMAIL));
  await act(async () => { await result.current.signOut(); });
  await waitFor(() => expect(result.current.user).toBeNull());
  return result;
}

beforeEach(() => {
  window.localStorage.clear();
  store.users.clear();
  store.session = null;
  store.listeners.clear();
  store.resetTokens.clear();
});

describe("mock-auth :: signIn", () => {
  it("aceita credenciais válidas", async () => {
    const result = await bootstrap();
    let res: { error?: string } | undefined;
    await act(async () => { res = await result.current.signIn(EMAIL, PASS); });
    expect(res).toEqual({});
    await waitFor(() => expect(result.current.user?.email).toBe(EMAIL));
  });

  it("rejeita senha errada", async () => {
    const result = await bootstrap();
    let res: { error?: string } | undefined;
    await act(async () => { res = await result.current.signIn(EMAIL, "errada"); });
    expect(res).toEqual({ error: "Senha incorreta." });
    expect(result.current.user).toBeNull();
  });

  it("rejeita e-mail inexistente", async () => {
    const result = await mount();
    let res: { error?: string } | undefined;
    await act(async () => { res = await result.current.signIn("naoexiste@ex.com", "x"); });
    expect(res).toEqual({ error: "E-mail não encontrado." });
  });
});

describe("mock-auth :: signUp", () => {
  it("cria conta nova e autentica", async () => {
    const result = await mount();
    let res: { error?: string } | undefined;
    await act(async () => { res = await result.current.signUp("Novo User", "novo@ex.com", "senha1234"); });
    expect(res).toEqual({});
    await waitFor(() => expect(result.current.user?.email).toBe("novo@ex.com"));
  });

  it("bloqueia e-mail duplicado", async () => {
    const result = await bootstrap();
    let res: { error?: string } | undefined;
    await act(async () => { res = await result.current.signUp("Dup", EMAIL, "senha1234"); });
    expect(res).toEqual({ error: "Já existe uma conta com esse e-mail." });
  });
});

describe("mock-auth :: reset de senha", () => {
  it("gera token e permite trocar a senha via sessão de recovery", async () => {
    const result = await bootstrap();
    let req: { error?: string; token?: string } = {};
    await act(async () => { req = await result.current.requestPasswordReset(EMAIL); });
    expect(req.error).toBeUndefined();
    // Adapter Supabase não expõe token ao cliente — devolve string vazia.
    expect(req.token).toBe("");

    // Simula link do e-mail: recria sessão para o dono.
    await act(async () => { await result.current.signIn(EMAIL, PASS); });
    await waitFor(() => expect(result.current.user?.email).toBe(EMAIL));

    let done: { error?: string } | undefined;
    await act(async () => { done = await result.current.resetPassword("", "nova-senha-123"); });
    expect(done).toEqual({});

    await act(async () => { await result.current.signOut(); });
    await waitFor(() => expect(result.current.user).toBeNull());

    let signIn: { error?: string } | undefined;
    await act(async () => { signIn = await result.current.signIn(EMAIL, "nova-senha-123"); });
    expect(signIn).toEqual({});

    await act(async () => { await result.current.signOut(); });
    await waitFor(() => expect(result.current.user).toBeNull());
    let old: { error?: string } | undefined;
    await act(async () => { old = await result.current.signIn(EMAIL, PASS); });
    expect(old).toEqual({ error: "Senha incorreta." });
  });

  it("rejeita e-mail inexistente ao solicitar reset", async () => {
    const result = await mount();
    let res: { error?: string; token?: string } = {};
    await act(async () => { res = await result.current.requestPasswordReset("ninguem@ex.com"); });
    expect(res.error).toBe("E-mail não encontrado.");
  });
});

describe("mock-auth :: sessão", () => {
  it("signOut limpa o usuário — signIn persiste antes do logout", async () => {
    const result = await bootstrap();
    // Persiste o signIn e AGUARDA o provedor refletir a sessão antes de logout,
    // evitando a race em que o teste antigo chamava signOut antes do estado atualizar.
    await act(async () => { await result.current.signIn(EMAIL, PASS); });
    await waitFor(() => expect(result.current.user).not.toBeNull());
    expect(result.current.user?.email).toBe(EMAIL);

    await act(async () => { await result.current.signOut(); });
    await waitFor(() => expect(result.current.user).toBeNull());
  });
});
