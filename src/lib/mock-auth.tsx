/**
 * Mock authentication + persistence layer.
 *
 * Simula usuários, sessões e reset de senha usando localStorage.
 * Substituído por Supabase Auth quando o Lovable Cloud for ativado.
 * Toda API é assíncrona pra facilitar o swap.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { appendAudit } from "@/lib/audit-log";

const USERS_KEY = "neertracker.mock.users";
const SESSION_KEY = "neertracker.mock.session";
const RESET_KEY = "neertracker.mock.resetTokens";

export type MockUser = {
  id: string;
  name: string;
  email: string;
  role: "user" | "admin";
  createdAt: string;
};

type StoredUser = MockUser & { password: string };

type AuthState = {
  user: MockUser | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signUp: (name: string, email: string, password: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<{ error?: string; token?: string }>;
  resetPassword: (token: string, newPassword: string) => Promise<{ error?: string }>;
  listUsers: () => MockUser[];
  updateUserRole: (userId: string, role: MockUser["role"]) => Promise<{ error?: string }>;
  refreshUsers: () => void;
};

const AuthContext = createContext<AuthState | null>(null);

function isBrowser() {
  return typeof window !== "undefined";
}

function readUsers(): StoredUser[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(USERS_KEY);
    if (!raw) return seedIfEmpty();
    const parsed = JSON.parse(raw) as StoredUser[];
    return parsed.length ? parsed : seedIfEmpty();
  } catch {
    return [];
  }
}

function writeUsers(users: StoredUser[]) {
  if (!isBrowser()) return;
  window.localStorage.setItem(USERS_KEY, JSON.stringify(users));
}

function seedIfEmpty(): StoredUser[] {
  const seed: StoredUser[] = [
    {
      id: "u-admin",
      name: "Admin Demo",
      email: "admin@neertracker.local",
      password: "admin123",
      role: "admin",
      createdAt: new Date().toISOString(),
    },
    {
      id: "u-demo",
      name: "Usuário Demo",
      email: "demo@neertracker.local",
      password: "demo1234",
      role: "user",
      createdAt: new Date().toISOString(),
    },
  ];
  writeUsers(seed);
  return seed;
}

function readSession(): MockUser | null {
  if (!isBrowser()) return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as MockUser) : null;
  } catch {
    return null;
  }
}

function writeSession(user: MockUser | null) {
  if (!isBrowser()) return;
  if (user) window.localStorage.setItem(SESSION_KEY, JSON.stringify(user));
  else window.localStorage.removeItem(SESSION_KEY);
}

function readResetTokens(): Record<string, { email: string; expires: number }> {
  if (!isBrowser()) return {};
  try {
    return JSON.parse(window.localStorage.getItem(RESET_KEY) || "{}");
  } catch {
    return {};
  }
}

function writeResetTokens(tokens: Record<string, { email: string; expires: number }>) {
  if (!isBrowser()) return;
  window.localStorage.setItem(RESET_KEY, JSON.stringify(tokens));
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<MockUser | null>(null);
  const [loading, setLoading] = useState(true);
  // `usersVersion` só existe para forçar rerender quando alteramos roles.
  const [, setUsersVersion] = useState(0);
  const refreshUsers = () => setUsersVersion((v) => v + 1);

  useEffect(() => {
    setUser(readSession());
    setLoading(false);
    const onStorage = (e: StorageEvent) => {
      if (e.key === SESSION_KEY) setUser(readSession());
      if (e.key === USERS_KEY) refreshUsers();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const signIn: AuthState["signIn"] = async (email, password) => {
    const users = readUsers();
    const found = users.find((u) => u.email.toLowerCase() === email.toLowerCase());
    if (!found) return { error: "E-mail não encontrado." };
    if (found.password !== password) return { error: "Senha incorreta." };
    const publicUser: MockUser = {
      id: found.id,
      name: found.name,
      email: found.email,
      role: found.role,
      createdAt: found.createdAt,
    };
    writeSession(publicUser);
    setUser(publicUser);
    return {};
  };

  const signUp: AuthState["signUp"] = async (name, email, password) => {
    const users = readUsers();
    if (users.some((u) => u.email.toLowerCase() === email.toLowerCase())) {
      return { error: "Já existe uma conta com esse e-mail." };
    }
    const newUser: StoredUser = {
      id: `u-${Date.now()}`,
      name,
      email,
      password,
      role: "user",
      createdAt: new Date().toISOString(),
    };
    writeUsers([...users, newUser]);
    const publicUser: MockUser = {
      id: newUser.id,
      name: newUser.name,
      email: newUser.email,
      role: newUser.role,
      createdAt: newUser.createdAt,
    };
    writeSession(publicUser);
    setUser(publicUser);
    return {};
  };

  const signOut: AuthState["signOut"] = async () => {
    writeSession(null);
    setUser(null);
  };

  const requestPasswordReset: AuthState["requestPasswordReset"] = async (email) => {
    const users = readUsers();
    const found = users.find((u) => u.email.toLowerCase() === email.toLowerCase());
    if (!found) return { error: "E-mail não encontrado." };
    const token = `mock-${crypto.randomUUID()}`;
    const tokens = readResetTokens();
    tokens[token] = { email: found.email, expires: Date.now() + 1000 * 60 * 30 };
    writeResetTokens(tokens);
    // Simula link enviado por e-mail — no mock, devolvemos o token.
    return { token };
  };

  const resetPassword: AuthState["resetPassword"] = async (token, newPassword) => {
    const tokens = readResetTokens();
    const entry = tokens[token];
    if (!entry) return { error: "Token inválido." };
    if (entry.expires < Date.now()) return { error: "Token expirado." };
    const users = readUsers();
    const idx = users.findIndex((u) => u.email.toLowerCase() === entry.email.toLowerCase());
    if (idx < 0) return { error: "Usuário não encontrado." };
    users[idx] = { ...users[idx], password: newPassword };
    writeUsers(users);
    delete tokens[token];
    writeResetTokens(tokens);
    return {};
  };

  const listUsers: AuthState["listUsers"] = () =>
    readUsers().map(({ password: _p, ...u }) => u);

  const updateUserRole: AuthState["updateUserRole"] = async (userId, role) => {
    const users = readUsers();
    const idx = users.findIndex((u) => u.id === userId);
    if (idx < 0) return { error: "Usuário não encontrado." };
    const before = users[idx].role;
    if (before === role) return {};
    const target = users[idx];
    users[idx] = { ...target, role };
    writeUsers(users);
    appendAudit({
      action: "role_change",
      actorId: user?.id ?? null,
      actorName: user?.name ?? null,
      actorEmail: user?.email ?? null,
      targetId: target.id,
      targetName: target.name,
      targetEmail: target.email,
      before,
      after: role,
    });
    // Se alteramos o próprio usuário logado, refletir na sessão ativa.
    if (user && user.id === userId) {
      const updated = { ...user, role };
      writeSession(updated);
      setUser(updated);
    }
    refreshUsers();
    return {};
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        signIn,
        signUp,
        signOut,
        requestPasswordReset,
        resetPassword,
        listUsers,
        updateUserRole,
        refreshUsers,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth deve ser usado dentro de <AuthProvider>");
  return ctx;
}
