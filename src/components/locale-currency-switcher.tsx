import { Globe, Coins } from "lucide-react";
import { LOCALES, useI18n } from "@/lib/i18n";
import { CURRENCIES, useCurrency, type CurrencyCode } from "@/lib/currency";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** Seletores de idioma e moeda exibidos no cabeçalho da área logada. */
export function LocaleCurrencySwitcher() {
  const { locale, setLocale, t } = useI18n();
  const { currency, setCurrency } = useCurrency();

  return (
    <div className="flex items-center gap-2">
      <Select value={locale} onValueChange={setLocale}>
        <SelectTrigger className="h-8 w-[124px] gap-1 text-xs" aria-label={t("common.language")}>
          <Globe className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {LOCALES.map((l) => (
            <SelectItem key={l.code} value={l.code} className="text-xs">
              {l.flag} {l.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select value={currency} onValueChange={(v) => setCurrency(v as CurrencyCode)}>
        <SelectTrigger className="h-8 w-[104px] gap-1 text-xs" aria-label={t("common.currency")}>
          <Coins className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {CURRENCIES.map((c) => (
            <SelectItem key={c.code} value={c.code} className="text-xs">
              {c.symbol} {c.code}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
