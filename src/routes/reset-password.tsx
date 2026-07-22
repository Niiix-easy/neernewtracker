import { createFileRoute } from "@tanstack/react-router";
import { ResetPasswordForm } from "@/components/reset-password-form";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Redefinir senha — NerTracker" },
      { name: "description", content: "Defina uma nova senha para acessar sua conta NerTracker." },
      { property: "og:title", content: "Redefinir senha — NerTracker" },
      { property: "og:description", content: "Defina uma nova senha para acessar sua conta NerTracker." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ResetPasswordForm,
});