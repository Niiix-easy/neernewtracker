/**
 * Cache offline básico via localStorage: espelha o resultado da query em
 * disco e retorna o snapshot quando a conexão cai ou a última fetch falhou.
 *
 * Uso: `const { snapshot, isFromCache } = useOfflineSnapshot("key", query.data, query.isError)`.
 */
import { useEffect, useState } from "react";

const PREFIX = "nertracker.offline.";
const MAX_BYTES = 512 * 1024; // 512 KB por snapshot

function safeStringify(v: unknown): string | null {
  try {
    const s = JSON.stringify({ at: new Date().toISOString(), data: v });
    if (s.length > MAX_BYTES) return null;
    return s;
  } catch {
    return null;
  }
}

export function useOfflineSnapshot<T>(
  key: string,
  fresh: T | undefined,
  hasError: boolean,
): { snapshot: T | undefined; savedAt: string | null; isFromCache: boolean; online: boolean } {
  const storageKey = PREFIX + key;
  const [online, setOnline] = useState<boolean>(
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [snapshot, setSnapshot] = useState<{ data: T; at: string } | null>(null);

  // Read once on mount.
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.data !== undefined) setSnapshot({ data: parsed.data as T, at: parsed.at });
    } catch {
      /* ignore */
    }
  }, [storageKey]);

  // Save on new fresh data.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (fresh === undefined) return;
    const s = safeStringify(fresh);
    if (!s) return;
    try {
      window.localStorage.setItem(storageKey, s);
      setSnapshot({ data: fresh, at: new Date().toISOString() });
    } catch {
      /* quota */
    }
  }, [fresh, storageKey]);

  // Listen for online/offline transitions so the UI can flip banners.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);

  const useSnapshot = fresh === undefined && (!online || hasError) && !!snapshot;
  return {
    snapshot: useSnapshot ? snapshot!.data : fresh,
    savedAt: snapshot?.at ?? null,
    isFromCache: useSnapshot,
    online,
  };
}
