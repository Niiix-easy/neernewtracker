/**
 * Testes unitários do provedor de autenticação mock.
 * Cobre signIn, signUp, requestPasswordReset e resetPassword.
 */
import { describe, it, expect } from "vitest";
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

describe("mock-auth :: signIn", () => {
  it("aceita credenciais válidas do usuário seed", async () => {
    const result = await mount();
    let res;
    await act(async () => {
      res = await result.current.signIn("demo@neertracker.local", "demo1234");
    });
    expect(res).toEqual({});
    expect(result.current.user?.email).toBe("demo@neertracker.local");
    expect(result.current.user?.role).toBe("user");
  });

  it("rejeita senha errada", async () => {
    const result = await mount();
    let res;
    await act(async () => {
      res = await result.current.signIn("demo@neertracker.local", "errada");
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
    expect(result.current.user?.role).toBe("user");
  });

  it("bloqueia e-mail duplicado", async () => {
    const result = await mount();
    let res;
    await act(async () => {
      res = await result.current.signUp("Dup", "demo@neertracker.local", "senha1234");
    });
    expect(res).toEqual({ error: "Já existe uma conta com esse e-mail." });
  });
});

describe("mock-auth :: reset de senha", () => {
  it("gera token válido e permite trocar a senha", async () => {
    const result = await mount();
    let req: { error?: string; token?: string } = {};
    await act(async () => {
      req = await result.current.requestPasswordReset("demo@neertracker.local");
    });
    expect(req.error).toBeUndefined();
    expect(req.token).toMatch(/^mock-/);

    let done;
    await act(async () => {
      done = await result.current.resetPassword(req.token!, "nova-senha-123");
    });
    expect(done).toEqual({});

    // Login com senha nova funciona
    let signIn;
    await act(async () => {
      signIn = await result.current.signIn("demo@neertracker.local", "nova-senha-123");
    });
    expect(signIn).toEqual({});

    // Senha antiga não funciona mais
    await act(async () => {
      await result.current.signOut();
    });
    let old;
    await act(async () => {
      old = await result.current.signIn("demo@neertracker.local", "demo1234");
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
    const result = await mount();
    await act(async () => {
      await result.current.signIn("demo@neertracker.local", "demo1234");
    });
    expect(result.current.user).not.toBeNull();
    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.user).toBeNull();
  });
});
