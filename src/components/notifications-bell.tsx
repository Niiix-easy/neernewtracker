/**
 * Sino de notificações — fica no header do layout autenticado.
 * Lista o feed local, mostra contador de não-lidas, permite marcar todas
 * como lidas / limpar, e emite uma notificação de demonstração.
 */
import { Bell, Check, Trash2, BellRing } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { useNotifications, type NotificationLevel } from "@/lib/notifications";

const LEVEL_STYLES: Record<NotificationLevel, string> = {
  info: "bg-primary/15 text-primary",
  success: "bg-emerald-500/15 text-emerald-500",
  warning: "bg-yellow-500/15 text-yellow-500",
  error: "bg-destructive/15 text-destructive",
};

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.round(diff / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

export function NotificationsBell() {
  const { items, unread, markAllRead, clear } = useNotifications();
  const navigate = useNavigate();

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label="Notificações">
          {unread > 0 ? <BellRing className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-0">
        <div className="flex items-center justify-between border-b border-border/60 px-3 py-2">
          <div className="text-sm font-medium">Notificações</div>
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={markAllRead} disabled={unread === 0} title="Marcar todas como lidas">
              <Check className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="ghost" onClick={clear} disabled={items.length === 0} title="Limpar">
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
        <ScrollArea className="max-h-80">
          {items.length === 0 ? (
            <div className="p-6 text-center text-sm text-muted-foreground">
              Nenhuma notificação por enquanto.
            </div>
          ) : (
            <ul className="divide-y divide-border/60">
              {items.map((n) => (
                <li key={n.id} className={n.read ? "" : "bg-primary/5"}>
                  <button
                    className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-accent/50"
                    onClick={() => {
                      if (n.href) navigate({ to: n.href });
                    }}
                  >
                    <Badge className={`${LEVEL_STYLES[n.level]} shrink-0 text-[10px]`}>{n.level}</Badge>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{n.title}</div>
                      {n.body && <div className="line-clamp-2 text-xs text-muted-foreground">{n.body}</div>}
                    </div>
                    <div className="shrink-0 text-[10px] text-muted-foreground">{timeAgo(n.createdAt)}</div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </ScrollArea>
        <div className="border-t border-border/60 p-2">
          <Button
            size="sm"
            variant="ghost"
            className="w-full"
            onClick={() => navigate({ to: "/notificacoes" })}
          >
            Preferências
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
