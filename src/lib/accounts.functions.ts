/**
 * Server functions para o modelo multi-conta.
 *
 * Um usuário pode ter várias contas — todas vinculadas a uma identidade
 * fiscal (CPF/CNPJ). As contas são isoladas por RLS via
 * `account_members` + `has_account_role`.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const docSchema = z.object({
  document: z.string().trim().min(11).max(20),
  documentType: z.enum(["cpf", "cnpj"]),
  legalName: z.string().trim().min(2).max(200),
  tradeName: z.string().trim().max(200).optional().nullable(),
});

const createAccountSchema = z.object({
  taxIdentityId: z.string().uuid(),
  displayName: z.string().trim().min(2).max(120),
});

export const listMyAccounts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { data: memberships, error: mErr } = await supabase
      .from("account_members")
      .select("account_id, role")
      .eq("user_id", userId);
    if (mErr) throw new Error(mErr.message);
    const accountIds = (memberships ?? []).map((m) => m.account_id);
    if (accountIds.length === 0) {
      const { data: active } = await supabase
        .from("user_active_account")
        .select("account_id")
        .eq("user_id", userId)
        .maybeSingle();
      return { accounts: [], activeAccountId: active?.account_id ?? null };
    }
    const [{ data: accounts, error: aErr }, { data: active }] = await Promise.all([
      supabase
        .from("accounts")
        .select("id, display_name, is_active, tax_identity_id, created_at, tax_identities(document, document_type, legal_name, trade_name)")
        .in("id", accountIds),
      supabase.from("user_active_account").select("account_id").eq("user_id", userId).maybeSingle(),
    ]);
    if (aErr) throw new Error(aErr.message);
    const roleByAccount = new Map((memberships ?? []).map((m) => [m.account_id, m.role]));
    return {
      accounts: (accounts ?? []).map((a: any) => ({
        id: a.id,
        displayName: a.display_name,
        isActive: a.is_active,
        role: roleByAccount.get(a.id) ?? "member",
        taxIdentity: a.tax_identities
          ? {
              document: a.tax_identities.document,
              documentType: a.tax_identities.document_type,
              legalName: a.tax_identities.legal_name,
              tradeName: a.tax_identities.trade_name,
            }
          : null,
        createdAt: a.created_at,
      })),
      activeAccountId: active?.account_id ?? null,
    };
  });

export const listMyTaxIdentities = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { data, error } = await supabase
      .from("tax_identities")
      .select("id, document, document_type, legal_name, trade_name, created_at")
      .eq("owner_user_id", userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((t) => ({
      id: t.id,
      document: t.document,
      documentType: t.document_type,
      legalName: t.legal_name,
      tradeName: t.trade_name,
      createdAt: t.created_at,
    }));
  });

export const upsertTaxIdentity = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => docSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const doc = data.document.replace(/\D/g, "");
    if (data.documentType === "cpf" && doc.length !== 11)
      throw new Error("CPF deve conter 11 dígitos.");
    if (data.documentType === "cnpj" && doc.length !== 14)
      throw new Error("CNPJ deve conter 14 dígitos.");
    const { data: existing } = await supabase
      .from("tax_identities")
      .select("id, owner_user_id")
      .eq("document", doc)
      .maybeSingle();
    if (existing && existing.owner_user_id !== userId) {
      throw new Error("Este documento já está cadastrado por outro usuário.");
    }
    const payload = {
      owner_user_id: userId,
      document: doc,
      document_type: data.documentType,
      legal_name: data.legalName,
      trade_name: data.tradeName ?? null,
    };
    const { data: row, error } = existing
      ? await supabase.from("tax_identities").update(payload).eq("id", existing.id).select("id").single()
      : await supabase.from("tax_identities").insert(payload).select("id").single();
    if (error) throw new Error(error.message);
    return { id: row!.id };
  });

export const createAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => createAccountSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    // Verifica ownership da identidade fiscal (RLS já garante, mas explicita erro claro).
    const { data: ti, error: tiErr } = await supabase
      .from("tax_identities")
      .select("id, owner_user_id")
      .eq("id", data.taxIdentityId)
      .maybeSingle();
    if (tiErr) throw new Error(tiErr.message);
    if (!ti || ti.owner_user_id !== userId)
      throw new Error("Identidade fiscal inexistente ou não pertence a você.");

    const { data: acc, error } = await supabase
      .from("accounts")
      .insert({
        tax_identity_id: data.taxIdentityId,
        display_name: data.displayName,
        is_active: true,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);

    // Registra owner na tabela de membros.
    const { error: memErr } = await supabase
      .from("account_members")
      .insert({ account_id: acc!.id, user_id: userId, role: "owner" });
    if (memErr) throw new Error(memErr.message);

    return { id: acc!.id };
  });

export const setActiveAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ accountId: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    // Confirma que o usuário é membro da conta.
    const { data: member } = await supabase
      .from("account_members")
      .select("account_id")
      .eq("account_id", data.accountId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!member) throw new Error("Você não pertence a esta conta.");

    const { error } = await supabase
      .from("user_active_account")
      .upsert({ user_id: userId, account_id: data.accountId }, { onConflict: "user_id" });
    if (error) throw new Error(error.message);
    return { ok: true };
  });
