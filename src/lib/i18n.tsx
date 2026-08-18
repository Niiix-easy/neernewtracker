/**
 * Multi-idiomas (5 idiomas mais falados + português base).
 *
 * Provider leve, sem dependência externa: dicionário em memória, preferência
 * persistida em localStorage e suporte a RTL (árabe).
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

export const LOCALES = [
  { code: "pt-BR", label: "Português (BR)", flag: "🇧🇷", dir: "ltr" as const },
  { code: "en", label: "English", flag: "🇺🇸", dir: "ltr" as const },
  { code: "zh", label: "中文", flag: "🇨🇳", dir: "ltr" as const },
  { code: "hi", label: "हिन्दी", flag: "🇮🇳", dir: "ltr" as const },
  { code: "es", label: "Español", flag: "🇪🇸", dir: "ltr" as const },
  { code: "ar", label: "العربية", flag: "🇸🇦", dir: "rtl" as const },
];

export type LocaleCode = (typeof LOCALES)[number]["code"];

import { NAV_DICTS } from "@/lib/i18n-nav";

type Dict = Record<string, string>;

const pt: Dict = {
  "tutorial.title": "Guia do Módulo",
  "tutorial.show": "Mostrar",
  "tutorial.hide": "Ocultar",
  "nav.summary": "Resumo",
  "nav.sales": "Vendas",
  "nav.campaigns": "Campanhas",
  "nav.affiliate": "Afiliado",
  "nav.notifications": "Notificações",
  "nav.settings": "Configurações",
  "nav.translator": "Tradutor",
  "nav.analistaCampanha": "Analista de Campanha",
  "nav.moduloIa": "Módulo IA",
  "nav.crmIa": "CRM IA",
  "common.language": "Idioma",
  "common.currency": "Moeda",
  "common.refresh": "Atualizar",
  "common.export": "Exportar",
  "common.status": "Status",
  "common.attempts": "Tentativas",
  "common.error": "Erro",
  "common.loading": "Carregando…",
  "common.empty": "Nenhum registro encontrado.",
  "common.translate": "Traduzir",
  "common.copy": "Copiar",
  "notifications.history": "Histórico de notificações",
  "affiliate.cycles": "Convites e ciclos",
};

const en: Dict = {
  "tutorial.title": "Module Guide",
  "tutorial.show": "Show",
  "tutorial.hide": "Hide",
  "nav.summary": "Overview",
  "nav.sales": "Sales",
  "nav.campaigns": "Campaigns",
  "nav.affiliate": "Affiliate",
  "nav.notifications": "Notifications",
  "nav.settings": "Settings",
  "nav.translator": "Translator",
  "nav.analistaCampanha": "Campaign Analyst",
  "nav.moduloIa": "AI Module",
  "nav.crmIa": "AI CRM",
  "common.language": "Language",
  "common.currency": "Currency",
  "common.refresh": "Refresh",
  "common.export": "Export",
  "common.status": "Status",
  "common.attempts": "Attempts",
  "common.error": "Error",
  "common.loading": "Loading…",
  "common.empty": "No records found.",
  "common.translate": "Translate",
  "common.copy": "Copy",
  "notifications.history": "Notification history",
  "affiliate.cycles": "Invites and cycles",
};

const es: Dict = {
  "tutorial.title": "Guía del Módulo",
  "tutorial.show": "Mostrar",
  "tutorial.hide": "Ocultar",
  "nav.summary": "Resumen",
  "nav.sales": "Ventas",
  "nav.campaigns": "Campañas",
  "nav.affiliate": "Afiliado",
  "nav.notifications": "Notificaciones",
  "nav.settings": "Configuración",
  "nav.translator": "Traductor",
  "nav.analistaCampanha": "Analista de Campaña",
  "nav.moduloIa": "Módulo IA",
  "common.language": "Idioma",
  "common.currency": "Moneda",
  "common.refresh": "Actualizar",
  "common.export": "Exportar",
  "common.status": "Estado",
  "common.attempts": "Intentos",
  "common.error": "Error",
  "common.loading": "Cargando…",
  "common.empty": "No se encontraron registros.",
  "common.translate": "Traducir",
  "common.copy": "Copiar",
  "notifications.history": "Historial de notificaciones",
  "affiliate.cycles": "Invitaciones y ciclos",
};

const zh: Dict = {
  "nav.summary": "概览",
  "nav.sales": "销售",
  "nav.campaigns": "广告系列",
  "nav.affiliate": "推广伙伴",
  "nav.notifications": "通知",
  "nav.settings": "设置",
  "nav.translator": "翻译器",
  "nav.analistaCampanha": "活动分析师",
  "nav.moduloIa": "AI 模块",
  "common.language": "语言",
  "common.currency": "货币",
  "common.refresh": "刷新",
  "common.export": "导出",
  "common.status": "状态",
  "common.attempts": "尝试次数",
  "common.error": "错误",
  "common.loading": "加载中…",
  "common.empty": "未找到记录。",
  "common.translate": "翻译",
  "common.copy": "复制",
  "notifications.history": "通知记录",
  "affiliate.cycles": "邀请与周期",
};

const hi: Dict = {
  "nav.summary": "सारांश",
  "nav.sales": "बिक्री",
  "nav.campaigns": "अभियान",
  "nav.affiliate": "एफिलिएट",
  "nav.notifications": "सूचनाएं",
  "nav.settings": "सेटिंग्स",
  "nav.translator": "अनुवादक",
  "nav.analistaCampanha": "अभियान विश्लेषक",
  "nav.moduloIa": "AI मॉड्यूल",
  "common.language": "भाषा",
  "common.currency": "मुद्रा",
  "common.refresh": "रिफ़्रेश",
  "common.export": "निर्यात",
  "common.status": "स्थिति",
  "common.attempts": "प्रयास",
  "common.error": "त्रुटि",
  "common.loading": "लोड हो रहा है…",
  "common.empty": "कोई रिकॉर्ड नहीं मिला.",
  "common.translate": "अनुवाद करें",
  "common.copy": "कॉपी",
  "notifications.history": "सूचना इतिहास",
  "affiliate.cycles": "आमंत्रण और चक्र",
};

const ar: Dict = {
  "nav.summary": "الملخص",
  "nav.sales": "المبيعات",
  "nav.campaigns": "الحملات",
  "nav.affiliate": "الشريك",
  "nav.notifications": "الإشعارات",
  "nav.settings": "الإعدادات",
  "nav.translator": "المترجم",
  "nav.analistaCampanha": "محلل الحملات",
  "nav.moduloIa": "وحدة الذكاء الاصطناعي",
  "common.language": "اللغة",
  "common.currency": "العملة",
  "common.refresh": "تحديث",
  "common.export": "تصدير",
  "common.status": "الحالة",
  "common.attempts": "المحاولات",
  "common.error": "خطأ",
  "common.loading": "جارٍ التحميل…",
  "common.empty": "لا توجد سجلات.",
  "common.translate": "ترجمة",
  "common.copy": "نسخ",
  "notifications.history": "سجل الإشعارات",
  "affiliate.cycles": "الدعوات والدورات",
};

const RAW_DICTS: Record<string, Dict> = { "pt-BR": pt, en, es, zh, hi, ar };

/** Dicionários finais = base + navegação/tutoriais. */
const DICTS: Record<string, Dict> = Object.fromEntries(
  Object.entries(RAW_DICTS).map(([code, dict]) => [code, { ...dict, ...(NAV_DICTS[code] ?? {}) }]),
);

const STORAGE_KEY = "ner.locale";

export function translateKey(locale: string, key: string): string {
  return DICTS[locale]?.[key] ?? pt[key] ?? key;
}

type I18nValue = {
  locale: string;
  setLocale: (code: string) => void;
  t: (key: string) => string;
  dir: "ltr" | "rtl";
};

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<string>("pt-BR");

  // Força atualização reativa quando o estado muda (útil para componentes fora do fluxo React principal se houver)
  const [, forceUpdate] = useState({});

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && DICTS[saved]) {
        setLocaleState(saved);
      } else {
        // Fallback para Português se nada estiver salvo
        setLocaleState("pt-BR");
      }
    } catch {
      setLocaleState("pt-BR");
    }
  }, []);

  const setLocale = useCallback((code: string) => {
    if (!DICTS[code]) return;
    setLocaleState(code);
    try {
      localStorage.setItem(STORAGE_KEY, code);
      // Dispara evento para sincronizar outras abas/componentes
      window.dispatchEvent(new Event('storage'));
    } catch {
      /* ignore */
    }
  }, []);

  const dir = LOCALES.find((l) => l.code === locale)?.dir ?? "ltr";

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);

  const value = useMemo<I18nValue>(
    () => ({ locale, setLocale, dir, t: (key: string) => translateKey(locale, key) }),
    [locale, setLocale, dir],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    return { locale: "pt-BR", setLocale: () => {}, dir: "ltr", t: (k) => translateKey("pt-BR", k) };
  }
  return ctx;
}
