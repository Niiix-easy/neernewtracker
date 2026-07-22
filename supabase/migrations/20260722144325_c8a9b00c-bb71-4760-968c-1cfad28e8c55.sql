-- ============================================================
-- Multi-contas por CPF/CNPJ
-- ============================================================

-- ---------- tax_identities ----------
CREATE TABLE public.tax_identities (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  document TEXT NOT NULL,
  document_type TEXT NOT NULL CHECK (document_type IN ('cpf','cnpj')),
  legal_name TEXT NOT NULL,
  trade_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (owner_user_id, document)
);
CREATE INDEX idx_tax_identities_owner ON public.tax_identities(owner_user_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tax_identities TO authenticated;
GRANT ALL ON public.tax_identities TO service_role;
ALTER TABLE public.tax_identities ENABLE ROW LEVEL SECURITY;

CREATE POLICY "owner reads own tax identities"
  ON public.tax_identities FOR SELECT TO authenticated
  USING (owner_user_id = auth.uid() OR public.has_role(auth.uid(),'admin'));
CREATE POLICY "owner writes own tax identities"
  ON public.tax_identities FOR INSERT TO authenticated
  WITH CHECK (owner_user_id = auth.uid());
CREATE POLICY "owner updates own tax identities"
  ON public.tax_identities FOR UPDATE TO authenticated
  USING (owner_user_id = auth.uid())
  WITH CHECK (owner_user_id = auth.uid());
CREATE POLICY "owner deletes own tax identities"
  ON public.tax_identities FOR DELETE TO authenticated
  USING (owner_user_id = auth.uid());

CREATE TRIGGER trg_tax_identities_updated
  BEFORE UPDATE ON public.tax_identities
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------- accounts ----------
CREATE TABLE public.accounts (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tax_identity_id UUID NOT NULL REFERENCES public.tax_identities(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_accounts_tax_identity ON public.accounts(tax_identity_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.accounts TO authenticated;
GRANT ALL ON public.accounts TO service_role;
ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;

CREATE TRIGGER trg_accounts_updated
  BEFORE UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------- account_members ----------
CREATE TYPE public.account_role AS ENUM ('owner','admin','member');

CREATE TABLE public.account_members (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.account_role NOT NULL DEFAULT 'member',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, user_id)
);
CREATE INDEX idx_account_members_user ON public.account_members(user_id);
CREATE INDEX idx_account_members_account ON public.account_members(account_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_members TO authenticated;
GRANT ALL ON public.account_members TO service_role;
ALTER TABLE public.account_members ENABLE ROW LEVEL SECURITY;

-- Helper: is user member of account?
CREATE OR REPLACE FUNCTION public.is_account_member(_user_id UUID, _account_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.account_members
    WHERE user_id = _user_id AND account_id = _account_id
  );
$$;

CREATE OR REPLACE FUNCTION public.has_account_role(_user_id UUID, _account_id UUID, _role public.account_role)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.account_members
    WHERE user_id = _user_id AND account_id = _account_id AND role = _role
  );
$$;

CREATE POLICY "member reads own account_members"
  ON public.account_members FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_account_member(auth.uid(), account_id) OR public.has_role(auth.uid(),'admin'));
CREATE POLICY "owner/admin manage members"
  ON public.account_members FOR INSERT TO authenticated
  WITH CHECK (
    public.has_account_role(auth.uid(), account_id, 'owner') OR
    public.has_account_role(auth.uid(), account_id, 'admin')
  );
CREATE POLICY "owner/admin update members"
  ON public.account_members FOR UPDATE TO authenticated
  USING (
    public.has_account_role(auth.uid(), account_id, 'owner') OR
    public.has_account_role(auth.uid(), account_id, 'admin')
  );
CREATE POLICY "owner/admin delete members"
  ON public.account_members FOR DELETE TO authenticated
  USING (
    public.has_account_role(auth.uid(), account_id, 'owner') OR
    public.has_account_role(auth.uid(), account_id, 'admin')
  );

-- Accounts policies (dependem de account_members)
CREATE POLICY "member reads own accounts"
  ON public.accounts FOR SELECT TO authenticated
  USING (public.is_account_member(auth.uid(), id) OR public.has_role(auth.uid(),'admin'));
CREATE POLICY "authenticated creates accounts"
  ON public.accounts FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.tax_identities t
      WHERE t.id = tax_identity_id AND t.owner_user_id = auth.uid()
    )
  );
CREATE POLICY "owner updates accounts"
  ON public.accounts FOR UPDATE TO authenticated
  USING (public.has_account_role(auth.uid(), id, 'owner'))
  WITH CHECK (public.has_account_role(auth.uid(), id, 'owner'));
CREATE POLICY "owner deletes accounts"
  ON public.accounts FOR DELETE TO authenticated
  USING (public.has_account_role(auth.uid(), id, 'owner'));

-- ---------- user_active_account ----------
CREATE TABLE public.user_active_account (
  user_id UUID NOT NULL PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_active_account TO authenticated;
GRANT ALL ON public.user_active_account TO service_role;
ALTER TABLE public.user_active_account ENABLE ROW LEVEL SECURITY;

CREATE POLICY "user reads own active account"
  ON public.user_active_account FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY "user upserts own active account"
  ON public.user_active_account FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.is_account_member(auth.uid(), account_id));
CREATE POLICY "user updates own active account"
  ON public.user_active_account FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid() AND public.is_account_member(auth.uid(), account_id));

CREATE TRIGGER trg_user_active_account_updated
  BEFORE UPDATE ON public.user_active_account
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();