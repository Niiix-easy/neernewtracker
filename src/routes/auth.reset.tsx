import { createFileRoute } from "@tanstack/react-router";
import { ResetPasswordForm } from "@/components/reset-password-form";

export const Route = createFileRoute("/auth/reset")({
  head: () => ({
    meta: [
      { title: "Nova senha — NerTracker" },
      { name: "description", content: "Crie uma nova senha para voltar a acessar sua conta NerTracker." },
      { property: "og:title", content: "Nova senha — NerTracker" },
      { property: "og:description", content: "Crie uma nova senha para voltar a acessar sua conta NerTracker." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  return <ResetPasswordForm />;
}
