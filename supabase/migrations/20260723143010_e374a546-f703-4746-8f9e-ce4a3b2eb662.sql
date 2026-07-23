
-- Restaura GRANTs faltantes no módulo fiscal/financeiro (Data API PostgREST exige GRANT explícito).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fiscal_config TO authenticated;
GRANT ALL ON public.fiscal_config TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fiscal_documents TO authenticated;
GRANT ALL ON public.fiscal_documents TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fiscal_sync_jobs TO authenticated;
GRANT ALL ON public.fiscal_sync_jobs TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.fiscal_test_logs TO authenticated;
GRANT ALL ON public.fiscal_test_logs TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.tax_identities TO authenticated;
GRANT ALL ON public.tax_identities TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_subscriptions TO authenticated;
GRANT ALL ON public.user_subscriptions TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.subscription_plans TO authenticated;
GRANT SELECT ON public.subscription_plans TO anon;
GRANT ALL ON public.subscription_plans TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.plan_change_history TO authenticated;
GRANT ALL ON public.plan_change_history TO service_role;
