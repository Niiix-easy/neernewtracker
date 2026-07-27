/**
 * Notificações in-app.
 *
 * - Armazena um feed local (localStorage) de notificações da aplicação.
 * - `notify()` cria a entrada e, se o usuário concedeu permissão,
 *   também dispara uma notificação nativa via `window.Notification`.
 * - `useNotifications()` expõe o feed + contadores para a UI (sino).
 *
 * Sem service worker (skill/pwa: manifest-only) — as notificações são
 * mostradas apenas com a aba aberta. Push em background exige backend.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

const FEED_KEY = "neertracker.notifications.feed";
const MAX_ITEMS = 50;

export type NotificationLevel = "info" | "success" | "warning" | "error";

export type AppNotification = {
  id: string;
  title: string;
  body?: string;
  level: NotificationLevel;
  href?: string;
  createdAt: string;
  read: boolean;
};

type Ctx = {
  items: AppNotification[];
  unread: number;
  permission: NotificationPermission | "unsupported";
  supportsBrowserPush: boolean;
  notify: (n: Omit<AppNotification, "id" | "createdAt" | "read">) => void;
  markAllRead: () => void;
  clear: () => void;
  requestBrowserPermission: () => Promise<NotificationPermission | "unsupported">;
};

const NotificationsContext = createContext<Ctx | null>(null);

function readFeed(): AppNotification[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(FEED_KEY);
    return raw ? (JSON.parse(raw) as AppNotification[]) : [];
  } catch {
    return [];
  }
}

function writeFeed(items: AppNotification[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(FEED_KEY, JSON.stringify(items.slice(0, MAX_ITEMS)));
}

function currentPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return window.Notification.permission;
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [permission, setPermission] = useState<Ctx["permission"]>("unsupported");

  useEffect(() => {
    setItems(readFeed());
    setPermission(currentPermission());
    const onStorage = (e: StorageEvent) => {
      if (e.key === FEED_KEY) setItems(readFeed());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const notify: Ctx["notify"] = useCallback((n) => {
    const entry: AppNotification = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      read: false,
      ...n,
    };
    setItems((prev) => {
      const next = [entry, ...prev].slice(0, MAX_ITEMS);
      writeFeed(next);
      return next;
    });
    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      window.Notification.permission === "granted" &&
      document.visibilityState !== "visible"
    ) {
      try {
        new window.Notification(entry.title, {
          body: entry.body,
          icon: "/icon-512.png",
          tag: entry.id,
        });
      } catch {
        // ignora — navegador pode bloquear em contextos específicos
      }
    }
  }, []);

  const markAllRead = useCallback(() => {
    setItems((prev) => {
      const next = prev.map((n) => ({ ...n, read: true }));
      writeFeed(next);
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    writeFeed([]);
    setItems([]);
  }, []);

  const requestBrowserPermission = useCallback(async () => {
    if (typeof window === "undefined" || !("Notification" in window)) return "unsupported" as const;
    const result = await window.Notification.requestPermission();
    setPermission(result);
    return result;
  }, []);

  const value = useMemo<Ctx>(
    () => ({
      items,
      unread: items.filter((n) => !n.read).length,
      permission,
      supportsBrowserPush: permission !== "unsupported",
      notify,
      markAllRead,
      clear,
      requestBrowserPermission,
    }),
    [items, permission, notify, markAllRead, clear, requestBrowserPermission],
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications() {
  const ctx = useContext(NotificationsContext);
  if (!ctx) throw new Error("useNotifications deve ser usado dentro de <NotificationsProvider>");
  return ctx;
}

/**
 * Variante tolerante: retorna `null` fora do provider (útil em componentes
 * montados isoladamente em testes ou harnesses de desenvolvimento).
 */
export function useOptionalNotifications(): Ctx | null {
  return useContext(NotificationsContext);
}
