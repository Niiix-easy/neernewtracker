import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/password-input";
import { useAuth } from "@/lib/mock-auth";
import { supabase } from "@/integrations/supabase/client";
import { Loader2 } from "lucide-react";

const schema = z
  .object({
    password: z.string().min(8, "Mínimo 8 caracteres"),
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, {
    message: "As senhas não conferem",
    path: ["confirm"],
  });

type RecoveryState = "checking" | "ready" | "invalid";

function hasRecoveryTokenInUrl() {
  if (typeof window === "undefined") return false;
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const search = new URLSearchParams(window.location.search);
  return (
    hash.get("type") === "recovery" ||
    search.get("type") === "recovery" ||
    hash.has("access_token") ||
    hash.has("refresh_token") ||
    search.has("code")
  );
}

export function ResetPasswordForm() {
  const { resetPassword } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [state, setState] = useState<RecoveryState>("checking");
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { password: "", confirm: "" },
  });

  useEffect(() => {
    let mounted = true;
    const hasToken = hasRecoveryTokenInUrl();
    // Timeout maior quando há token/código na URL — Supabase pode levar
    // alguns segundos para trocar o `code` PKCE por uma sessão.
    const invalidTimer = window.setTimeout(() => {
      if (mounted) setState("invalid");
    }, hasToken ? 8000 : 700);

    const markReady = () => {
      if (!mounted) return;
      window.clearTimeout(invalidTimer);
      setState("ready");
    };

    // Fluxo PKCE: quando o link do e-mail vem como `?code=...`, precisamos
    // trocar o code por uma sessão explicitamente. Em fluxos hash-based o
    // Supabase JS resolve sozinho via detectSessionInUrl.
    const search = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const code = search?.get("code");
    if (code) {
      void supabase.auth.exchangeCodeForSession(window.location.href)
        .then(({ data, error }) => {
          if (!mounted) return;
          if (!error && data.session?.user) markReady();
        })
        .catch(() => {});
    }

    void supabase.auth.getSession().then(({ data }) => {
      if (data.session?.user) markReady();
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (
        event === "PASSWORD_RECOVERY" ||
        event === "SIGNED_IN" ||
        event === "TOKEN_REFRESHED" ||
        session?.user
      ) {
        markReady();
      }
    });
    return () => {
      mounted = false;
      window.clearTimeout(invalidTimer);
      sub.subscription.unsubscribe();
    };
  }, []);

  const onSubmit = form.handleSubmit(async (values) => {
    setLoading(true);
    const { error } = await resetPassword("", values.password);
    if (error) {
      setLoading(false);
      return toast.error(error);
    }
    await supabase.auth.signOut();
    setLoading(false);
    toast.success("Senha atualizada. Faça login com a nova senha.");
    navigate({ to: "/auth", search: { tab: "signin" }, replace: true });
  });

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Definir nova senha</CardTitle>
        </CardHeader>
        <CardContent>
          {state === "checking" ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Validando link de recuperação…
            </div>
          ) : state !== "ready" ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Link de recuperação inválido ou expirado. Solicite um novo link.
              </p>
              <Button asChild variant="outline" className="w-full">
                <Link to="/auth" search={{ tab: "forgot" }}>Solicitar novo link</Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="password">Nova senha</Label>
                <PasswordInput id="password" autoComplete="new-password" {...form.register("password")} />
                {form.formState.errors.password && (
                  <p className="text-xs text-destructive">{form.formState.errors.password.message}</p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm">Confirmar senha</Label>
                <PasswordInput id="confirm" autoComplete="new-password" {...form.register("confirm")} />
                {form.formState.errors.confirm && (
                  <p className="text-xs text-destructive">{form.formState.errors.confirm.message}</p>
                )}
              </div>
              <Button type="submit" className="w-full" disabled={loading}>
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Atualizar senha
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}