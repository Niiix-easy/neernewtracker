import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, useMemo } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import neroLogo from "@/assets/nero-logo.png.asset.json";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/password-input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/lib/mock-auth";
import { normalizeInviteToken, normalizeReferralCode } from "@/lib/referrals";
import { validateInviteCode, attachReferral } from "@/lib/referrals.functions";
import { Loader2, LogOut } from "lucide-react";
import { forceSignOut } from "@/lib/auth-cleanup";

type Search = { tab?: "signin" | "signup" | "forgot"; ref?: string; inv?: string };

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Entrar — NerTracker" },
      { name: "description", content: "Entre ou crie sua conta no NerTracker." },
      { property: "og:title", content: "Entrar — NerTracker" },
      { property: "og:description", content: "Entre ou crie sua conta no NerTracker." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  validateSearch: (s: Record<string, unknown>): Search => {
    const ref = normalizeReferralCode(s.ref as string | undefined);
    const inv = normalizeInviteToken(s.inv as string | undefined);
    return {
      tab: (["signin", "signup", "forgot"] as const).includes(s.tab as never)
        ? (s.tab as Search["tab"])
        : "signin",
      ...(ref ? { ref } : {}),
      ...(inv ? { inv } : {}),
    };
  },
  component: AuthPage,
});

const signInSchema = z.object({
  email: z.string().email("E-mail inválido"),
  password: z.string().min(6, "Mínimo 6 caracteres"),
});
const signUpSchema = z.object({
  name: z.string().min(2, "Nome muito curto"),
  email: z.string().email("E-mail inválido"),
  password: z.string().min(8, "Mínimo 8 caracteres"),
  invite: z
    .string()
    .trim()
    .min(4, "Informe o código de convite")
    .max(24, "Código de convite inválido"),
});
const forgotSchema = z.object({ email: z.string().email("E-mail inválido") });

function AuthPage() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const { tab } = Route.useSearch();

  useEffect(() => {
    if (!loading && user) {
      console.log("[auth] User detected on auth page, redirecting to /resumo");
      navigate({ to: "/resumo", replace: true });
    }
  }, [loading, user, navigate]);

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden lg:block">
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(600px circle at 30% 30%, oklch(0.72 0.19 155 / 0.3), transparent 45%), radial-gradient(600px circle at 70% 70%, oklch(0.65 0.22 295 / 0.25), transparent 45%), oklch(0.13 0.02 265)",
          }}
        />
        <div className="relative flex h-full flex-col justify-between p-10">
          <Link to="/" className="flex items-center gap-2">
            <img src={neroLogo.url} alt="NerTracker" className="h-9 w-auto drop-shadow-[0_0_18px_oklch(0.72_0.19_155/0.5)]" />
            <span className="sr-only">NerTracker</span>
          </Link>
          <blockquote className="max-w-sm text-muted-foreground">
            <p className="text-lg text-foreground">
              "Descobri em 2 dias que uma das minhas campanhas de melhor CTR era
              a de pior ROAS. Trocou o jogo aqui."
            </p>
            <footer className="mt-2 text-sm">— Beta tester NerTracker</footer>
          </blockquote>
        </div>
      </div>

      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-md">
          <Link to="/" className="mb-6 inline-flex items-center gap-2 lg:hidden">
            <img src={neroLogo.url} alt="NerTracker" className="h-8 w-auto" />
            <span className="sr-only">NerTracker</span>
          </Link>
          <Tabs value={tab} onValueChange={(v) => navigate({ to: "/auth", search: { tab: v as Search["tab"] } })}>
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="signin">Entrar</TabsTrigger>
              <TabsTrigger value="signup">Criar conta</TabsTrigger>
              <TabsTrigger value="forgot">Esqueci</TabsTrigger>
            </TabsList>
            <TabsContent value="signin"><SignInForm /></TabsContent>
            <TabsContent value="signup"><SignUpForm /></TabsContent>
            <TabsContent value="forgot"><ForgotForm /></TabsContent>
          </Tabs>
          
          <div className="mt-8 pt-6 border-t border-border/40 text-center">
            <p className="text-xs text-muted-foreground mb-4">
              Problemas para entrar? Tente limpar os dados de acesso.
            </p>
            <Button 
              variant="outline" 
              size="sm" 
              onClick={() => forceSignOut()}
              className="text-xs h-8 border-destructive/20 hover:bg-destructive/10 hover:text-destructive"
            >
              <LogOut className="mr-2 h-3.5 w-3.5" />
              Limpar sessão e tentar novamente
            </Button>
          </div>

          <p className="mt-8 text-center text-[10px] text-muted-foreground uppercase tracking-widest opacity-60">
            Autenticação Segura via Lovable Cloud
          </p>
        </div>
      </div>
    </div>
  );
}

/**
 * Enquanto a página não hidrata, um clique em "submit" faz o navegador
 * enviar o formulário nativamente (GET), vazando e-mail e senha na URL e
 * derrubando o login. Bloqueamos o submit até o JS assumir o controle.
 */
function useHydrated() {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  return hydrated;
}

function SignInForm() {
  const hydrated = useHydrated();
  const { signIn, user } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const form = useForm({ resolver: zodResolver(signInSchema), defaultValues: { email: "", password: "" } });

  // Se já está logado mas caiu no form de signin (ex: por causa de cache)
  useEffect(() => {
    if (user) {
      navigate({ to: "/resumo", replace: true });
    }
  }, [user, navigate]);

  const onSubmit = form.handleSubmit(async (values) => {
    setLoading(true);
    try {
      const { error } = await signIn(values.email, values.password);
      if (error) {
        setLoading(false);
        // Se o erro for de rede, dá uma dica ao usuário
        if (error.toLowerCase().includes("fetch")) {
          return toast.error("Erro de conexão (Failed to fetch)", {
            description: "Verifique sua internet ou tente limpar a sessão abaixo."
          });
        }
        return toast.error(error);
      }
      toast.success("Bem-vindo de volta!");
      navigate({ to: "/resumo", replace: true });
    } catch (e) {
      setLoading(false);
      toast.error("Erro inesperado ao entrar. Tente novamente.");
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Entrar na conta</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email">E-mail</Label>
            <Input id="email" type="email" autoComplete="email" {...form.register("email")} />
            {form.formState.errors.email && (
              <p className="text-xs text-destructive">{form.formState.errors.email.message}</p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Senha</Label>
            <PasswordInput id="password" autoComplete="current-password" {...form.register("password")} />
            {form.formState.errors.password && (
              <p className="text-xs text-destructive">{form.formState.errors.password.message}</p>
            )}
          </div>
          <Button type="submit" className="w-full" disabled={loading || !hydrated}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Entrar
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function SignUpForm() {
  const hydrated = useHydrated();
  const { signUp } = useAuth();
  const navigate = useNavigate();
  const { ref, inv } = Route.useSearch();
  const [loading, setLoading] = useState(false);
  const form = useForm({
    resolver: zodResolver(signUpSchema),
    defaultValues: { name: "", email: "", password: "", invite: ref ?? "" },
  });

  useEffect(() => {
    if (ref) form.setValue("invite", ref);
  }, [ref, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    const code = normalizeReferralCode(values.invite);
    if (!code) {
      return form.setError("invite", { message: "Código de convite inválido" });
    }
    setLoading(true);
    // Cadastro é somente por convite: valida o código antes de criar a conta.
    try {
      const check = await validateInviteCode({ data: { code, token: inv } });
      if (!check.valid) {
        setLoading(false);
        return form.setError("invite", {
          message:
            check.reason === "convite_expirado"
              ? "Este convite expirou — links de convite valem 24 horas"
              : check.reason === "convite_ja_utilizado"
                ? "Este link de convite já foi utilizado"
                : "Convite não encontrado ou expirado",
        });
      }
    } catch {
      setLoading(false);
      return toast.error("Não foi possível validar o convite agora. Tente novamente.");
    }

    const { error } = await signUp(values.name, values.email, values.password);
    if (error) {
      setLoading(false);
      return toast.error(error);
    }
    try {
      await attachReferral({ data: { code, token: inv } });
    } catch {
      // A conta já existe; o vínculo pode ser refeito depois pelo afiliado.
    }
    setLoading(false);
    toast.success("Conta criada! Seu acesso pelo convite vale 15 minutos (somente leitura).");
    navigate({ to: "/resumo", replace: true });
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Criar conta</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="name">Nome</Label>
            <Input id="name" autoComplete="name" {...form.register("name")} />
            {form.formState.errors.name && (
              <p className="text-xs text-destructive">{form.formState.errors.name.message}</p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="email-su">E-mail</Label>
            <Input id="email-su" type="email" autoComplete="email" {...form.register("email")} />
            {form.formState.errors.email && (
              <p className="text-xs text-destructive">{form.formState.errors.email.message}</p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="invite-su">Código de convite</Label>
            <Input
              id="invite-su"
              placeholder="NERXXXXXXXX"
              readOnly={Boolean(ref)}
              {...form.register("invite")}
              data-testid="signup-invite"
            />
            <p className="text-xs text-muted-foreground">
              O cadastro é apenas por convite — use o link de um afiliado.
            </p>
            {form.formState.errors.invite && (
              <p className="text-xs text-destructive">{String(form.formState.errors.invite.message ?? "")}</p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="password-su">Senha</Label>
            <PasswordInput id="password-su" autoComplete="new-password" {...form.register("password")} />
            {form.formState.errors.password && (
              <p className="text-xs text-destructive">{form.formState.errors.password.message}</p>
            )}
          </div>
          <Button type="submit" className="w-full" disabled={loading || !hydrated}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Criar conta
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function ForgotForm() {
  const hydrated = useHydrated();
  const { requestPasswordReset } = useAuth();
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const form = useForm({ resolver: zodResolver(forgotSchema), defaultValues: { email: "" } });

  const onSubmit = form.handleSubmit(async (values) => {
    setLoading(true);
    const { error } = await requestPasswordReset(values.email);
    setLoading(false);
    if (error) return toast.error(error);
    setSent(true);
    toast.success("Link de recuperação enviado.");
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Recuperar senha</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email-fg">E-mail</Label>
            <Input id="email-fg" type="email" autoComplete="email" {...form.register("email")} />
            {form.formState.errors.email && (
              <p className="text-xs text-destructive">{form.formState.errors.email.message}</p>
            )}
          </div>
          <Button type="submit" className="w-full" disabled={loading || !hydrated}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Enviar link
          </Button>
          {sent && (
            <div className="rounded-md border border-border/60 bg-muted/40 p-3 text-xs text-muted-foreground">
              Se o e-mail existir, você receberá um link para redefinir a senha em instantes.
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
