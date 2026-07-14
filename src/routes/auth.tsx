import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/password-input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/lib/mock-auth";
import { Loader2 } from "lucide-react";

type Search = { tab?: "signin" | "signup" | "forgot" };

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Entrar — NeerTracker" },
      { name: "description", content: "Entre ou crie sua conta no NeerTracker." },
      { name: "robots", content: "noindex" },
    ],
  }),
  validateSearch: (s: Record<string, unknown>): Search => ({
    tab: (["signin", "signup", "forgot"] as const).includes(s.tab as never)
      ? (s.tab as Search["tab"])
      : "signin",
  }),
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
});
const forgotSchema = z.object({ email: z.string().email("E-mail inválido") });

function AuthPage() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const { tab } = Route.useSearch();

  useEffect(() => {
    if (!loading && user) navigate({ to: "/resumo", replace: true });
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
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-primary-foreground font-bold">
              N
            </div>
            <span className="text-lg font-semibold">NeerTracker</span>
          </Link>
          <blockquote className="max-w-sm text-muted-foreground">
            <p className="text-lg text-foreground">
              "Descobri em 2 dias que uma das minhas campanhas de melhor CTR era
              a de pior ROAS. Trocou o jogo aqui."
            </p>
            <footer className="mt-2 text-sm">— Beta tester NeerTracker</footer>
          </blockquote>
        </div>
      </div>

      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-md">
          <Link to="/" className="mb-6 inline-flex items-center gap-2 lg:hidden">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground font-bold">
              N
            </div>
            <span className="font-semibold">NeerTracker</span>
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
          <p className="mt-6 text-center text-xs text-muted-foreground">
            Ativação do Lovable Cloud pendente — autenticação usa persistência
            local (mock) até a ativação.
          </p>
        </div>
      </div>
    </div>
  );
}

function SignInForm() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const form = useForm({ resolver: zodResolver(signInSchema), defaultValues: { email: "", password: "" } });

  const onSubmit = form.handleSubmit(async (values) => {
    setLoading(true);
    const { error } = await signIn(values.email, values.password);
    setLoading(false);
    if (error) return toast.error(error);
    toast.success("Bem-vindo de volta!");
    navigate({ to: "/resumo", replace: true });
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
          <Button type="submit" className="w-full" disabled={loading}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Entrar
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function SignUpForm() {
  const { signUp } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const form = useForm({ resolver: zodResolver(signUpSchema), defaultValues: { name: "", email: "", password: "" } });

  const onSubmit = form.handleSubmit(async (values) => {
    setLoading(true);
    const { error } = await signUp(values.name, values.email, values.password);
    setLoading(false);
    if (error) return toast.error(error);
    toast.success("Conta criada!");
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
            <Label htmlFor="password-su">Senha</Label>
            <PasswordInput id="password-su" autoComplete="new-password" {...form.register("password")} />
            {form.formState.errors.password && (
              <p className="text-xs text-destructive">{form.formState.errors.password.message}</p>
            )}
          </div>
          <Button type="submit" className="w-full" disabled={loading}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Criar conta
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function ForgotForm() {
  const { requestPasswordReset } = useAuth();
  const [loading, setLoading] = useState(false);
  const [sentLink, setSentLink] = useState<string | null>(null);
  const form = useForm({ resolver: zodResolver(forgotSchema), defaultValues: { email: "" } });

  const onSubmit = form.handleSubmit(async (values) => {
    setLoading(true);
    const { error, token } = await requestPasswordReset(values.email);
    setLoading(false);
    if (error) return toast.error(error);
    const url = `${window.location.origin}/auth/reset?token=${token}`;
    setSentLink(url);
    toast.success("Link de recuperação gerado.");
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
          <Button type="submit" className="w-full" disabled={loading}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Enviar link
          </Button>
          {sentLink && (
            <div className="rounded-md border border-border/60 bg-muted/40 p-3 text-xs">
              <p className="mb-2 text-muted-foreground">
                Mock: no ambiente real, este link vai por e-mail. Copie e abra:
              </p>
              <a href={sentLink} className="break-all text-primary underline">
                {sentLink}
              </a>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
