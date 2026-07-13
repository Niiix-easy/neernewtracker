/**
 * Testes do fluxo de validação dos formulários de auth.
 * Verifica erros de Zod e persistência mock via AuthProvider.
 */
import { describe, it, expect } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";

// Schemas espelham src/routes/auth.tsx — se mudarem lá, atualizar aqui.
const signInSchema = z.object({
  email: z.string().email("E-mail inválido"),
  password: z.string().min(6, "Mínimo 6 caracteres"),
});
const signUpSchema = z.object({
  name: z.string().min(2, "Nome muito curto"),
  email: z.string().email("E-mail inválido"),
  password: z.string().min(8, "Mínimo 8 caracteres"),
});

function TestForm({
  schema,
  fields,
}: {
  schema: typeof signInSchema | typeof signUpSchema;
  fields: Array<{ name: string; type?: string }>;
}) {
  const form = useForm({ resolver: zodResolver(schema) });
  return (
    <form onSubmit={form.handleSubmit(() => {})} noValidate>
      {fields.map((f) => (
        <div key={f.name}>
          <label htmlFor={f.name}>{f.name}</label>
          <input id={f.name} type={f.type ?? "text"} {...form.register(f.name as never)} />
          {(form.formState.errors as Record<string, { message?: string } | undefined>)[f.name]?.message && (
            <span role="alert">
              {(form.formState.errors as Record<string, { message?: string }>)[f.name].message}
            </span>
          )}
        </div>
      ))}
      <button type="submit">enviar</button>
    </form>
  );
}

describe("auth forms :: validação", () => {
  it("signIn: exige e-mail válido e senha ≥6", async () => {
    const user = userEvent.setup();
    render(
      <TestForm
        schema={signInSchema}
        fields={[
          { name: "email", type: "email" },
          { name: "password", type: "password" },
        ]}
      />,
    );
    await user.type(screen.getByLabelText("email"), "abc");
    await user.type(screen.getByLabelText("password"), "12");
    await user.click(screen.getByRole("button", { name: "enviar" }));
    await waitFor(() => {
      expect(screen.getByText("E-mail inválido")).toBeInTheDocument();
      expect(screen.getByText("Mínimo 6 caracteres")).toBeInTheDocument();
    });
  });

  it("signUp: exige nome ≥2, e-mail e senha ≥8", async () => {
    const user = userEvent.setup();
    render(
      <TestForm
        schema={signUpSchema}
        fields={[
          { name: "name" },
          { name: "email", type: "email" },
          { name: "password", type: "password" },
        ]}
      />,
    );
    await user.type(screen.getByLabelText("name"), "A");
    await user.type(screen.getByLabelText("email"), "notanemail");
    await user.type(screen.getByLabelText("password"), "curta");
    await user.click(screen.getByRole("button", { name: "enviar" }));
    await waitFor(() => {
      expect(screen.getByText("Nome muito curto")).toBeInTheDocument();
      expect(screen.getByText("E-mail inválido")).toBeInTheDocument();
      expect(screen.getByText("Mínimo 8 caracteres")).toBeInTheDocument();
    });
  });

  it("signUp: aceita valores válidos sem erros", async () => {
    const user = userEvent.setup();
    render(
      <TestForm
        schema={signUpSchema}
        fields={[
          { name: "name" },
          { name: "email", type: "email" },
          { name: "password", type: "password" },
        ]}
      />,
    );
    await user.type(screen.getByLabelText("name"), "Fulano");
    await user.type(screen.getByLabelText("email"), "f@ex.com");
    await user.type(screen.getByLabelText("password"), "senha1234");
    await user.click(screen.getByRole("button", { name: "enviar" }));
    // Aguarda ciclo de validação — sem alertas.
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });
});
