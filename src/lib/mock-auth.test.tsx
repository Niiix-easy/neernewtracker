/**
 * Testes unitários do provedor de autenticação mock.
 * Como não há mais usuários seed (todas as contas são criadas via
 * signUp — a primeira vira admin), cada teste bootstrapa a conta que
 * precisa. Isso mantém o teste alinhado com o fluxo real de produção.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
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

async function bootstrap() {
  const result = await mount();
  await act(async () => {
    await result.current.signUp("Demo", EMAIL, PASS);
  });
  await act(async () => {
    await result.current.signOut();
  });
  return result;
}

beforeEach(() => {
  window.localStorage.clear();
});

describe("mock-auth :: signIn", () => {
  it("aceita credenciais válidas", async () => {
    const result = await bootstrap();
    let res;
    await act(async () => {
      res = await result.current.signIn(EMAIL, PASS);
    });
    expect(res).toEqual({});
    expect(result.current.user?.email).toBe(EMAIL);
  });

  it("rejeita senha errada", async () => {
    const result = await bootstrap();
    let res;
    await act(async () => {
      res = await result.current.signIn(EMAIL, "errada");
    });
    expect(res).toEqual({ error: "Senha incorreta." });
    expect(result.current.user).toBeNull();
  });

  it("rejeita e-mail inexistente", async () => {
    const result = await mount();
    let res;
    await act(async () => {
      res = await result.current.signIn("naoexiste@ex.com", "x");
    });
    expect(res).toEqual({ error: "E-mail não encontrado." });
  });
});

describe("mock-auth :: signUp", () => {
  it("cria conta nova e autentica", async () => {
    const result = await mount();
    let res;
    await act(async () => {
      res = await result.current.signUp("Novo User", "novo@ex.com", "senha1234");
    });
    expect(res).toEqual({});
    expect(result.current.user?.email).toBe("novo@ex.com");
  });

  it("bloqueia e-mail duplicado", async () => {
    const result = await bootstrap();
    let res;
    await act(async () => {
      res = await result.current.signUp("Dup", EMAIL, "senha1234");
    });
    expect(res).toEqual({ error: "Já existe uma conta com esse e-mail." });
  });
});

describe("mock-auth :: reset de senha", () => {
  it("gera token válido e permite trocar a senha", async () => {
    const result = await bootstrap();
    let req: { error?: string; token?: string } = {};
    await act(async () => {
      req = await result.current.requestPasswordReset(EMAIL);
    });
    expect(req.error).toBeUndefined();
    expect(req.token).toMatch(/^mock-/);

    let done;
    await act(async () => {
      done = await result.current.resetPassword(req.token!, "nova-senha-123");
    });
    expect(done).toEqual({});

    let signIn;
    await act(async () => {
      signIn = await result.current.signIn(EMAIL, "nova-senha-123");
    });
    expect(signIn).toEqual({});

    await act(async () => {
      await result.current.signOut();
    });
    let old;
    await act(async () => {
      old = await result.current.signIn(EMAIL, PASS);
    });
    expect(old).toEqual({ error: "Senha incorreta." });
  });

  it("rejeita token inválido", async () => {
    const result = await mount();
    let res;
    await act(async () => {
      res = await result.current.resetPassword("token-fake", "qualquer");
    });
    expect(res).toEqual({ error: "Token inválido." });
  });

  it("rejeita e-mail inexistente ao solicitar reset", async () => {
    const result = await mount();
    let res: { error?: string; token?: string } = {};
    await act(async () => {
      res = await result.current.requestPasswordReset("ninguem@ex.com");
    });
    expect(res.error).toBe("E-mail não encontrado.");
  });
});

describe("mock-auth :: sessão", () => {
  it("signOut limpa o usuário", async () => {
    const result = await bootstrap();
    await act(async () => {
      await result.current.signIn(EMAIL, PASS);
    });
    expect(result.current.user).not.toBeNull();
    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.user).toBeNull();
  });
});
