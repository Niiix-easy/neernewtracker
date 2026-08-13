/**
 * Multi-moedas: as 5 moedas mais usadas no mundo + BRL (moeda base do app).
 *
 * Os valores do produto são armazenados em BRL (centavos). A conversão usa
 * taxas de referência configuráveis; a moeda escolhida fica no localStorage.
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

export type CurrencyCode = "BRL" | "USD" | "EUR" | "JPY" | "GBP" | "CNY";

export type CurrencyDef = {
  code: CurrencyCode;
  label: string;
  symbol: string;
  locale: string;
  /** Quantas unidades desta moeda equivalem a 1 BRL. */
  perBRL: number;
};

export const CURRENCIES: CurrencyDef[] = [
  { code: "BRL", label: "Real brasileiro", symbol: "R$", locale: "pt-BR", perBRL: 1 },
  { code: "USD", label: "US Dollar", symbol: "$", locale: "en-US", perBRL: 0.185 },
  { code: "EUR", label: "Euro", symbol: "€", locale: "de-DE", perBRL: 0.17 },
  { code: "JPY", label: "Japanese Yen", symbol: "¥", locale: "ja-JP", perBRL: 28.5 },
  { code: "GBP", label: "British Pound", symbol: "£", locale: "en-GB", perBRL: 0.145 },
  { code: "CNY", label: "Chinese Yuan", symbol: "¥", locale: "zh-CN", perBRL: 1.33 },
];

export function getCurrency(code: string): CurrencyDef {
  return CURRENCIES.find((c) => c.code === code) ?? CURRENCIES[0];
}

/** Converte centavos de BRL para a moeda escolhida (valor decimal). */
export function convertFromBRLCents(cents: number, code: string): number {
  return (cents / 100) * getCurrency(code).perBRL;
}

export function formatMoney(value: number, code: string): string {
  const c = getCurrency(code);
  try {
    return new Intl.NumberFormat(c.locale, {
      style: "currency",
      currency: c.code,
      maximumFractionDigits: c.code === "JPY" ? 0 : 2,
    }).format(value);
  } catch {
    return `${c.symbol} ${value.toFixed(2)}`;
  }
}

const STORAGE_KEY = "ner.currency";

type CurrencyValue = {
  currency: CurrencyCode;
  setCurrency: (code: CurrencyCode) => void;
  /** Formata centavos em BRL na moeda selecionada. */
  formatBRLCents: (cents: number) => string;
  /** Formata um valor já em BRL (decimal) na moeda selecionada. */
  formatBRL: (value: number) => string;
  definition: CurrencyDef;
};

const CurrencyContext = createContext<CurrencyValue | null>(null);

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [currency, setCurrencyState] = useState<CurrencyCode>("BRL");

  // Força atualização reativa
  const [, forceUpdate] = useState({});

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY) as CurrencyCode | null;
      if (saved && CURRENCIES.some((c) => c.code === saved)) {
        setCurrencyState(saved);
      } else {
        setCurrencyState("BRL");
      }
    } catch {
      setCurrencyState("BRL");
    }
  }, []);

  const setCurrency = useCallback((code: CurrencyCode) => {
    if (!CURRENCIES.some((c) => c.code === code)) return;
    setCurrencyState(code);
    try {
      localStorage.setItem(STORAGE_KEY, code);
      window.dispatchEvent(new Event('storage'));
    } catch {
      /* ignore */
    }
  }, []);

  const value = useMemo<CurrencyValue>(
    () => ({
      currency,
      setCurrency,
      definition: getCurrency(currency),
      formatBRLCents: (cents: number) => formatMoney(convertFromBRLCents(cents, currency), currency),
      formatBRL: (v: number) => formatMoney(v * getCurrency(currency).perBRL, currency),
    }),
    [currency, setCurrency],
  );

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export function useCurrency(): CurrencyValue {
  const ctx = useContext(CurrencyContext);
  if (!ctx) {
    return {
      currency: "BRL",
      setCurrency: () => {},
      definition: CURRENCIES[0],
      formatBRLCents: (cents: number) => formatMoney(cents / 100, "BRL"),
      formatBRL: (v: number) => formatMoney(v, "BRL"),
    };
  }
  return ctx;
}
